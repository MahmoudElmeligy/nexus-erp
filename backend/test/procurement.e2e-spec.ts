import { INestApplication } from '@nestjs/common';
import { createApp, registerCompany, request, auth } from './helpers';

describe('Procurement', () => {
  let app: INestApplication;
  beforeAll(async () => { ({ app } = await createApp()); });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());

  async function setup(name = 'Buy Co') {
    const a = await registerCompany(app, name); const t = a.accessToken;
    const supplier = (await http().post('/suppliers').set(auth(t)).send({ name: 'ACME Supplies', email: 's@acme.com' }).expect(201)).body;
    const p1 = (await http().post('/products').set(auth(t)).send({ sku: 'P1', name: 'Bolt' }).expect(201)).body;
    const p2 = (await http().post('/products').set(auth(t)).send({ sku: 'P2', name: 'Nut' }).expect(201)).body;
    const wh = (await http().post('/warehouses').set(auth(t)).send({ name: 'Main' }).expect(201)).body;
    const po = (await http().post('/purchase-orders').set(auth(t)).send({ supplierId: supplier.id, items: [{ productId: p1.id, quantity: 10, unitCost: 2.5 }, { productId: p2.id, quantity: 4, unitCost: 1 }] }).expect(201)).body;
    return { a, t, supplier, p1, p2, wh, po };
  }
  const stock = async (t: string, productId: string) => {
    const r = (await http().get(`/stock?productId=${productId}`).set(auth(t))).body; return r.reduce((s: number, x: any) => s + x.quantity, 0);
  };

  it('creates PO with computed total, numbers per company, and validates input', async () => {
    const { t, supplier, p1, po } = await setup();
    expect(po.total).toBe(29); expect(po.status).toBe('DRAFT'); expect(po.number).toBe(1);
    const po2 = (await http().post('/purchase-orders').set(auth(t)).send({ supplierId: supplier.id, items: [{ productId: p1.id, quantity: 1, unitCost: 1 }] }).expect(201)).body;
    expect(po2.number).toBe(2);
    await http().post('/purchase-orders').set(auth(t)).send({ supplierId: supplier.id, items: [] }).expect(400);
    await http().post('/purchase-orders').set(auth(t)).send({ supplierId: supplier.id, items: [{ productId: p1.id, quantity: 0, unitCost: 1 }] }).expect(400);
    await http().post('/purchase-orders').set(auth(t)).send({ supplierId: supplier.id, items: [{ productId: p1.id, quantity: 1, unitCost: 1 }, { productId: p1.id, quantity: 1, unitCost: 1 }] }).expect(400);
  });

  it('parallel PO creation gets unique numbers', async () => {
    const { t, supplier, p1 } = await setup();
    const rs = await Promise.all(Array.from({ length: 8 }, () => http().post('/purchase-orders').set(auth(t)).send({ supplierId: supplier.id, items: [{ productId: p1.id, quantity: 1, unitCost: 1 }] })));
    expect(rs.every((r) => r.status === 201)).toBe(true);
    expect(new Set(rs.map((r) => r.body.number)).size).toBe(8);
  });

  it('workflow: cannot receive before approval; approve; partial then full receipt updates stock and status', async () => {
    const { t, po, wh, p1, p2 } = await setup();
    const line1 = po.items.find((i: any) => i.productId === p1.id).id; const line2 = po.items.find((i: any) => i.productId === p2.id).id;
    await http().post(`/purchase-orders/${po.id}/receive`).set(auth(t)).send({ warehouseId: wh.id, items: [{ poItemId: line1, quantity: 1 }] }).expect(400);
    await http().post(`/purchase-orders/${po.id}/approve`).set(auth(t)).expect(200);
    await http().post(`/purchase-orders/${po.id}/approve`).set(auth(t)).expect(400);
    const r1 = await http().post(`/purchase-orders/${po.id}/receive`).set(auth(t)).send({ warehouseId: wh.id, items: [{ poItemId: line1, quantity: 6 }] }).expect(201);
    expect(r1.body.order.status).toBe('PARTIALLY_RECEIVED'); expect(await stock(t, p1.id)).toBe(6);
    await http().post(`/purchase-orders/${po.id}/cancel`).set(auth(t)).expect(400);
    await http().post(`/purchase-orders/${po.id}/receive`).set(auth(t)).send({ warehouseId: wh.id, items: [{ poItemId: line1, quantity: 5 }] }).expect(400); // 6+5 > 10
    expect(await stock(t, p1.id)).toBe(6);
    const r2 = await http().post(`/purchase-orders/${po.id}/receive`).set(auth(t)).send({ warehouseId: wh.id, items: [{ poItemId: line1, quantity: 4 }, { poItemId: line2, quantity: 4 }] }).expect(201);
    expect(r2.body.order.status).toBe('RECEIVED'); expect(await stock(t, p1.id)).toBe(10); expect(await stock(t, p2.id)).toBe(4);
    await http().post(`/purchase-orders/${po.id}/receive`).set(auth(t)).send({ warehouseId: wh.id, items: [{ poItemId: line1, quantity: 1 }] }).expect(400);
    const mv = (await http().get('/stock/movements').set(auth(t))).body;
    expect(mv.items.every((m: any) => m.refType === 'goods_receipt')).toBe(true);
  });

  it('CONCURRENCY: 6 parallel receipts of 2 on a line of 10 -> exactly 5 succeed, stock = 10', async () => {
    const { t, po, wh, p1 } = await setup();
    const line1 = po.items.find((i: any) => i.productId === p1.id).id;
    await http().post(`/purchase-orders/${po.id}/approve`).set(auth(t)).expect(200);
    const rs = await Promise.all(Array.from({ length: 6 }, () => http().post(`/purchase-orders/${po.id}/receive`).set(auth(t)).send({ warehouseId: wh.id, items: [{ poItemId: line1, quantity: 2 }] })));
    expect(rs.filter((r) => r.status === 201).length).toBe(5);
    expect(await stock(t, p1.id)).toBe(10);
    const o = (await http().get(`/purchase-orders/${po.id}`).set(auth(t))).body;
    expect(o.items.find((i: any) => i.id === line1).receivedQuantity).toBe(10);
  });

  it('failed receipt is all-or-nothing (second line invalid -> first line not received)', async () => {
    const { t, po, wh, p1, p2 } = await setup();
    const line1 = po.items.find((i: any) => i.productId === p1.id).id; const line2 = po.items.find((i: any) => i.productId === p2.id).id;
    await http().post(`/purchase-orders/${po.id}/approve`).set(auth(t)).expect(200);
    await http().post(`/purchase-orders/${po.id}/receive`).set(auth(t)).send({ warehouseId: wh.id, items: [{ poItemId: line1, quantity: 3 }, { poItemId: line2, quantity: 99 }] }).expect(400);
    expect(await stock(t, p1.id)).toBe(0);
    expect((await http().get('/goods-receipts').set(auth(t))).body.length).toBe(0);
  });

  it('cancel works on draft/approved only; supplier with open orders cannot be deleted', async () => {
    const { t, po, supplier } = await setup();
    await http().delete(`/suppliers/${supplier.id}`).set(auth(t)).expect(400);
    await http().post(`/purchase-orders/${po.id}/cancel`).set(auth(t)).expect(200);
    await http().post(`/purchase-orders/${po.id}/approve`).set(auth(t)).expect(400);
    await http().delete(`/suppliers/${supplier.id}`).set(auth(t)).expect(204);
  });

  it('tenant isolation on suppliers, orders, receiving', async () => {
    const mine = await setup('Mine Co'); const other = await registerCompany(app, 'Other Co'); const o = other.accessToken;
    await http().post(`/purchase-orders/${mine.po.id}/approve`).set(auth(mine.t)).expect(200);
    await http().get(`/purchase-orders/${mine.po.id}`).set(auth(o)).expect(404);
    await http().post(`/purchase-orders/${mine.po.id}/approve`).set(auth(o)).expect(404);
    await http().post(`/purchase-orders/${mine.po.id}/cancel`).set(auth(o)).expect(404);
    await http().post(`/purchase-orders/${mine.po.id}/receive`).set(auth(o)).send({ warehouseId: mine.wh.id, items: [{ poItemId: mine.po.items[0].id, quantity: 1 }] }).expect(404);
    await http().patch(`/suppliers/${mine.supplier.id}`).set(auth(o)).send({ name: 'Hack Co' }).expect(404);
    await http().post('/purchase-orders').set(auth(o)).send({ supplierId: mine.supplier.id, items: [{ productId: mine.p1.id, quantity: 1, unitCost: 1 }] }).expect(404);
    const ow = (await http().post('/warehouses').set(auth(o)).send({ name: 'Mine' }).expect(201)).body;
    const os = (await http().post('/suppliers').set(auth(o)).send({ name: 'Other Sup' }).expect(201)).body;
    const op = (await http().post('/products').set(auth(o)).send({ sku: 'X', name: 'Xp' }).expect(201)).body;
    const opo = (await http().post('/purchase-orders').set(auth(o)).send({ supplierId: os.id, items: [{ productId: op.id, quantity: 1, unitCost: 1 }] }).expect(201)).body;
    await http().post(`/purchase-orders/${opo.id}/approve`).set(auth(o)).expect(200);
    // my warehouse id inside other company's receipt
    await http().post(`/purchase-orders/${opo.id}/receive`).set(auth(o)).send({ warehouseId: mine.wh.id, items: [{ poItemId: opo.items[0].id, quantity: 1 }] }).expect(404);
    // other company's order line inside my receipt
    await http().post(`/purchase-orders/${mine.po.id}/receive`).set(auth(mine.t)).send({ warehouseId: mine.wh.id, items: [{ poItemId: opo.items[0].id, quantity: 1 }] }).expect(404);
    expect((await http().get('/purchase-orders').set(auth(o))).body.total).toBe(1);
    expect(ow.id).toBeDefined();
  });

  it('permission split: receiving requires purchasing:receive', async () => {
    const { t, po, wh, p1 } = await setup();
    await http().post(`/purchase-orders/${po.id}/approve`).set(auth(t)).expect(200);
    const role = (await http().post('/roles').set(auth(t)).send({ name: 'Buyer', permissions: ['purchasing:read', 'purchasing:manage', 'invites:manage'] }).expect(201)).body;
    await http().put('/organization/plan').set(auth(t)).send({ plan: 'pro' }).expect(200);
    await http().post('/invites').set(auth(t)).send({ email: 'buyer@x.com', roleId: role.id }).expect(201);
    const { MailService } = await import('../src/mail/mail.service');
    const token = app.get(MailService).outbox.filter((m) => m.to === 'buyer@x.com').pop()!.token;
    await http().post('/invites/accept').send({ token, fullName: 'Buy Er', password: 'Str0ngPass1' }).expect(200);
    const l = (await http().post('/auth/login').send({ email: 'buyer@x.com', password: 'Str0ngPass1' }).expect(200)).body.accessToken;
    await http().get('/purchase-orders').set(auth(l)).expect(200);
    await http().post(`/purchase-orders/${po.id}/receive`).set(auth(l)).send({ warehouseId: wh.id, items: [{ poItemId: po.items.find((i: any) => i.productId === p1.id).id, quantity: 1 }] }).expect(403);
    await http().post('/suppliers').set(auth(l)).send({ name: 'Nope Co' }).expect(403);
  });

  it('supplier search matches name, email or phone, case-insensitive, tenant-scoped', async () => {
    const { t } = await setup('Sup Search Co');
    await http().post('/suppliers').set(auth(t)).send({ name: 'Alpha Parts', email: 'orders@alpha.example', phone: '0300' }).expect(201);
    await http().post('/suppliers').set(auth(t)).send({ name: 'Beta Supply', email: 'hello@beta.example', phone: '0400' }).expect(201);
    const all = (await http().get('/suppliers').set(auth(t)).expect(200)).body;
    expect(all.length).toBe(3);
    const byName = (await http().get('/suppliers?search=alpha').set(auth(t)).expect(200)).body;
    expect(byName.map((x: any) => x.name)).toEqual(['Alpha Parts']);
    const byEmail = (await http().get('/suppliers?search=BETA.EXAMPLE').set(auth(t)).expect(200)).body;
    expect(byEmail.map((x: any) => x.name)).toEqual(['Beta Supply']);
    const none = (await http().get('/suppliers?search=nosuchthing').set(auth(t)).expect(200)).body;
    expect(none).toEqual([]);
    const other = await registerCompany(app, 'Other Sup Co');
    expect((await http().get('/suppliers?search=alpha').set(auth(other.accessToken)).expect(200)).body).toEqual([]);
  });
});
