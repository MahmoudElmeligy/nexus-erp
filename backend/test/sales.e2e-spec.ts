import { INestApplication } from '@nestjs/common';
import { createApp, registerCompany, request, auth } from './helpers';

describe('Sales', () => {
  let app: INestApplication;
  beforeAll(async () => { ({ app } = await createApp()); });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());

  async function setup(name = 'Sell Co', stockQty = 10) {
    const a = await registerCompany(app, name); const t = a.accessToken;
    const customer = (await http().post('/customers').set(auth(t)).send({ name: 'Customer One' }).expect(201)).body;
    const p1 = (await http().post('/products').set(auth(t)).send({ sku: 'P1', name: 'Bolt', salePrice: 5 }).expect(201)).body;
    const p2 = (await http().post('/products').set(auth(t)).send({ sku: 'P2', name: 'Nut', salePrice: 2.5 }).expect(201)).body;
    const wh = (await http().post('/warehouses').set(auth(t)).send({ name: 'Main' }).expect(201)).body;
    for (const p of [p1, p2]) await http().post('/stock/in').set(auth(t)).send({ productId: p.id, warehouseId: wh.id, quantity: stockQty }).expect(201);
    return { a, t, customer, p1, p2, wh };
  }
  const order = async (t: string, customerId: string, items: any[]) => (await http().post('/sales-orders').set(auth(t)).send({ customerId, items }).expect(201)).body;
  const stock = async (t: string, productId: string) => (await http().get(`/stock?productId=${productId}`).set(auth(t))).body.reduce((s: number, x: any) => s + x.quantity, 0);

  it('creates order using product price by default, explicit price overrides, totals are exact', async () => {
    const { t, customer, p1, p2 } = await setup();
    const o = await order(t, customer.id, [{ productId: p1.id, quantity: 3 }, { productId: p2.id, quantity: 2, unitPrice: 3 }]);
    expect(o.total).toBe(21); expect(o.status).toBe('DRAFT'); expect(o.number).toBe(1);
    await http().post('/sales-orders').set(auth(t)).send({ customerId: customer.id, items: [] }).expect(400);
    await http().post('/sales-orders').set(auth(t)).send({ customerId: customer.id, items: [{ productId: p1.id, quantity: -1 }] }).expect(400);
  });

  it('confirm deducts stock, issues invoice; cannot confirm twice', async () => {
    const { t, customer, p1, p2, wh } = await setup();
    const o = await order(t, customer.id, [{ productId: p1.id, quantity: 4 }, { productId: p2.id, quantity: 1 }]);
    const c = (await http().post(`/sales-orders/${o.id}/confirm`).set(auth(t)).send({ warehouseId: wh.id }).expect(200)).body;
    expect(c.status).toBe('CONFIRMED'); expect(c.invoice).toMatchObject({ number: 1, status: 'UNPAID', total: 22.5 });
    expect([await stock(t, p1.id), await stock(t, p2.id)]).toEqual([6, 9]);
    await http().post(`/sales-orders/${o.id}/confirm`).set(auth(t)).send({ warehouseId: wh.id }).expect(400);
    expect((await http().get('/invoices').set(auth(t))).body.length).toBe(1);
  });

  it('confirm is all-or-nothing when one line lacks stock', async () => {
    const { t, customer, p1, p2, wh } = await setup('AON Co', 5);
    const o = await order(t, customer.id, [{ productId: p1.id, quantity: 3 }, { productId: p2.id, quantity: 50 }]);
    const r = await http().post(`/sales-orders/${o.id}/confirm`).set(auth(t)).send({ warehouseId: wh.id }).expect(400);
    expect(r.body.message).toMatch(/Insufficient/);
    expect([await stock(t, p1.id), await stock(t, p2.id)]).toEqual([5, 5]);
    expect((await http().get(`/sales-orders/${o.id}`).set(auth(t))).body.status).toBe('DRAFT');
    expect((await http().get('/invoices').set(auth(t))).body.length).toBe(0);
  });

  it('CONCURRENCY: 6 orders of 2 units with 10 in stock confirmed in parallel -> exactly 5 win, stock 0, 5 invoices', async () => {
    const { t, customer, p1, wh } = await setup();
    const orders = await Promise.all(Array.from({ length: 6 }, () => order(t, customer.id, [{ productId: p1.id, quantity: 2 }])));
    const rs = await Promise.all(orders.map((o) => http().post(`/sales-orders/${o.id}/confirm`).set(auth(t)).send({ warehouseId: wh.id })));
    expect(rs.filter((r) => r.status === 200).length).toBe(5);
    expect(await stock(t, p1.id)).toBe(0);
    const inv = (await http().get('/invoices').set(auth(t))).body;
    expect(inv.length).toBe(5); expect(new Set(inv.map((i: any) => i.number)).size).toBe(5);
    expect((await http().get('/sales-orders?status=DRAFT').set(auth(t))).body.total).toBe(1);
  });

  it('CONCURRENCY: same order confirmed twice in parallel deducts stock once', async () => {
    const { t, customer, p1, wh } = await setup();
    const o = await order(t, customer.id, [{ productId: p1.id, quantity: 3 }]);
    const rs = await Promise.all([1, 2, 3].map(() => http().post(`/sales-orders/${o.id}/confirm`).set(auth(t)).send({ warehouseId: wh.id })));
    expect(rs.filter((r) => r.status === 200).length).toBe(1);
    expect(await stock(t, p1.id)).toBe(7);
    expect((await http().get('/invoices').set(auth(t))).body.length).toBe(1);
  });

  it('cancel draft; cancel confirmed restocks and voids the invoice', async () => {
    const { t, customer, p1, wh } = await setup();
    const d = await order(t, customer.id, [{ productId: p1.id, quantity: 1 }]);
    await http().post(`/sales-orders/${d.id}/cancel`).set(auth(t)).expect(200);
    await http().post(`/sales-orders/${d.id}/cancel`).set(auth(t)).expect(400);
    const o = await order(t, customer.id, [{ productId: p1.id, quantity: 4 }]);
    await http().post(`/sales-orders/${o.id}/confirm`).set(auth(t)).send({ warehouseId: wh.id }).expect(200);
    expect(await stock(t, p1.id)).toBe(6);
    const c = (await http().post(`/sales-orders/${o.id}/cancel`).set(auth(t)).expect(200)).body;
    expect(c.status).toBe('CANCELLED'); expect(c.invoice.status).toBe('VOID');
    expect(await stock(t, p1.id)).toBe(10);
  });

  it('returns: restock, credit amount, cannot exceed sold quantity (even in parallel), cancel after return restocks only the remainder', async () => {
    const { t, customer, p1, wh } = await setup();
    const o = await order(t, customer.id, [{ productId: p1.id, quantity: 5 }]);
    const conf = (await http().post(`/sales-orders/${o.id}/confirm`).set(auth(t)).send({ warehouseId: wh.id }).expect(200)).body;
    const line = conf.items[0].id;
    const r1 = (await http().post(`/invoices/${conf.invoice.id}/returns`).set(auth(t)).send({ warehouseId: wh.id, items: [{ soItemId: line, quantity: 2 }] }).expect(201)).body;
    expect(r1.creditTotal).toBe(10); expect(await stock(t, p1.id)).toBe(7);
    const rs = await Promise.all([1, 2, 3].map(() => http().post(`/invoices/${conf.invoice.id}/returns`).set(auth(t)).send({ warehouseId: wh.id, items: [{ soItemId: line, quantity: 2 }] })));
    expect(rs.filter((r) => r.status === 201).length).toBe(1); // 2 + 2 = 4 <= 5, a second 2 would be 6
    expect(await stock(t, p1.id)).toBe(9);
    await http().post(`/invoices/${conf.invoice.id}/returns`).set(auth(t)).send({ warehouseId: wh.id, items: [{ soItemId: line, quantity: 2 }] }).expect(400);
    const c = (await http().post(`/sales-orders/${o.id}/cancel`).set(auth(t)).expect(200)).body;
    expect(c.status).toBe('CANCELLED'); expect(await stock(t, p1.id)).toBe(10);
  });

  it('tenant isolation: customers, orders, invoices, returns', async () => {
    const mine = await setup('Mine Co'); const other = await setup('Other Co'); const o = other.t;
    const so = await order(mine.t, mine.customer.id, [{ productId: mine.p1.id, quantity: 1 }]);
    await http().get(`/sales-orders/${so.id}`).set(auth(o)).expect(404);
    await http().post(`/sales-orders/${so.id}/confirm`).set(auth(o)).send({ warehouseId: other.wh.id }).expect(404);
    await http().post(`/sales-orders/${so.id}/cancel`).set(auth(o)).expect(404);
    await http().post('/sales-orders').set(auth(o)).send({ customerId: mine.customer.id, items: [{ productId: other.p1.id, quantity: 1 }] }).expect(404);
    await http().post('/sales-orders').set(auth(o)).send({ customerId: other.customer.id, items: [{ productId: mine.p1.id, quantity: 1 }] }).expect(404);
    await http().patch(`/customers/${mine.customer.id}`).set(auth(o)).send({ name: 'Hacked' }).expect(404);
    // other company's order confirmed against MY warehouse: must fail and leave my stock alone
    const oo = await order(o, other.customer.id, [{ productId: other.p1.id, quantity: 1 }]);
    await http().post(`/sales-orders/${oo.id}/confirm`).set(auth(o)).send({ warehouseId: mine.wh.id }).expect(404);
    expect(await stock(mine.t, mine.p1.id)).toBe(10);
    const conf = (await http().post(`/sales-orders/${so.id}/confirm`).set(auth(mine.t)).send({ warehouseId: mine.wh.id }).expect(200)).body;
    await http().post(`/invoices/${conf.invoice.id}/returns`).set(auth(o)).send({ warehouseId: other.wh.id, items: [{ soItemId: conf.items[0].id, quantity: 1 }] }).expect(404);
    expect((await http().get('/invoices').set(auth(o))).body).toEqual([]);
  });

  it('permissions: confirm and return need their own permissions', async () => {
    const { t, customer, p1 } = await setup();
    const role = (await http().post('/roles').set(auth(t)).send({ name: 'Sales Rep', permissions: ['sales:read', 'sales:manage', 'customers:read', 'invites:manage'] }).expect(201)).body;
    await http().put('/organization/plan').set(auth(t)).send({ plan: 'pro' }).expect(200);
    await http().post('/invites').set(auth(t)).send({ email: 'rep@x.com', roleId: role.id }).expect(201);
    const { MailService } = await import('../src/mail/mail.service');
    const token = app.get(MailService).outbox.filter((m) => m.to === 'rep@x.com').pop()!.token;
    await http().post('/invites/accept').send({ token, fullName: 'Rep Resentative', password: 'Str0ngPass1' }).expect(200);
    const l = (await http().post('/auth/login').send({ email: 'rep@x.com', password: 'Str0ngPass1' }).expect(200)).body.accessToken;
    const so = await order(l, customer.id, [{ productId: p1.id, quantity: 1 }]);
    await http().post(`/sales-orders/${so.id}/confirm`).set(auth(l)).send({ warehouseId: 'x' }).expect(403);
    await http().post('/customers').set(auth(l)).send({ name: 'Nope Co' }).expect(403);
  });

  it('customer search matches name, email or phone, case-insensitive, tenant-scoped', async () => {
    const { t } = await setup('Search Co');
    await http().post('/customers').set(auth(t)).send({ name: 'Delta Trading', email: 'sales@delta.example', phone: '0100' }).expect(201);
    await http().post('/customers').set(auth(t)).send({ name: 'Zeta Industries', email: 'hi@zeta.example', phone: '0200' }).expect(201);
    const all = (await http().get('/customers').set(auth(t)).expect(200)).body;
    expect(all.length).toBe(3);
    const byName = (await http().get('/customers?search=delta').set(auth(t)).expect(200)).body;
    expect(byName.map((c: any) => c.name)).toEqual(['Delta Trading']);
    const byEmail = (await http().get('/customers?search=ZETA.EXAMPLE').set(auth(t)).expect(200)).body;
    expect(byEmail.map((c: any) => c.name)).toEqual(['Zeta Industries']);
    const byPhone = (await http().get('/customers?search=0200').set(auth(t)).expect(200)).body;
    expect(byPhone.map((c: any) => c.name)).toEqual(['Zeta Industries']);
    const none = (await http().get('/customers?search=nosuchthing').set(auth(t)).expect(200)).body;
    expect(none).toEqual([]);
    const other = await registerCompany(app, 'Other Search Co');
    expect((await http().get('/customers?search=delta').set(auth(other.accessToken)).expect(200)).body).toEqual([]);
  });
});
