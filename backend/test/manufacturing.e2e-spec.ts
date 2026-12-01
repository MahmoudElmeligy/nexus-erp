import { INestApplication } from '@nestjs/common';
import { createApp, registerCompany, request, auth } from './helpers';

describe('Manufacturing', () => {
  let app: INestApplication;
  beforeAll(async () => { ({ app } = await createApp()); });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());

  async function setup(name = 'Make Co') {
    const a = await registerCompany(app, name); const t = a.accessToken;
    const mk = async (sku: string) => (await http().post('/products').set(auth(t)).send({ sku, name: sku }).expect(201)).body;
    const wood = await mk('WOOD'), screw = await mk('SCREW'), chair = await mk('CHAIR');
    const wh = (await http().post('/warehouses').set(auth(t)).send({ name: 'Factory' }).expect(201)).body;
    await http().post('/stock/in').set(auth(t)).send({ productId: wood.id, warehouseId: wh.id, quantity: 20 }).expect(201);
    await http().post('/stock/in').set(auth(t)).send({ productId: screw.id, warehouseId: wh.id, quantity: 100 }).expect(201);
    const bom = (await http().post('/boms').set(auth(t)).send({ productId: chair.id, name: 'Chair v1', outputQuantity: 2, components: [{ productId: wood.id, quantity: 3 }, { productId: screw.id, quantity: 8 }] }).expect(201)).body;
    return { a, t, wood, screw, chair, wh, bom };
  }
  const stock = async (t: string, productId: string) => (await http().get(`/stock?productId=${productId}`).set(auth(t))).body.reduce((s: number, x: any) => s + x.quantity, 0);

  it('BOM validation', async () => {
    const { t, wood, chair } = await setup();
    await http().post('/boms').set(auth(t)).send({ productId: chair.id, name: 'Bad', components: [] }).expect(400);
    await http().post('/boms').set(auth(t)).send({ productId: chair.id, name: 'Self', components: [{ productId: chair.id, quantity: 1 }] }).expect(400);
    await http().post('/boms').set(auth(t)).send({ productId: chair.id, name: 'Dup', components: [{ productId: wood.id, quantity: 1 }, { productId: wood.id, quantity: 2 }] }).expect(400);
  });

  it('full cycle: start consumes materials, complete adds finished goods (batches x output)', async () => {
    const { t, wood, screw, chair, wh, bom } = await setup();
    const o = (await http().post('/production-orders').set(auth(t)).send({ bomId: bom.id, warehouseId: wh.id, batches: 5 }).expect(201)).body;
    expect(o.number).toBe(1); expect(o.status).toBe('PLANNED');
    await http().post(`/production-orders/${o.id}/complete`).set(auth(t)).expect(400);
    const s = (await http().post(`/production-orders/${o.id}/start`).set(auth(t)).expect(200)).body;
    expect(s.status).toBe('IN_PROGRESS'); expect(s.materials.length).toBe(2);
    expect([await stock(t, wood.id), await stock(t, screw.id)]).toEqual([5, 60]);
    await http().post(`/production-orders/${o.id}/start`).set(auth(t)).expect(400);
    const c = (await http().post(`/production-orders/${o.id}/complete`).set(auth(t)).expect(200)).body;
    expect(c.status).toBe('COMPLETED'); expect(c.outputs[0].quantity).toBe(10);
    expect(await stock(t, chair.id)).toBe(10);
    await http().post(`/production-orders/${o.id}/cancel`).set(auth(t)).expect(400);
  });

  it('start is all-or-nothing when one material is short', async () => {
    const { t, wood, screw, wh, bom } = await setup();
    const o = (await http().post('/production-orders').set(auth(t)).send({ bomId: bom.id, warehouseId: wh.id, batches: 7 }).expect(201)).body; // wood 21 > 20
    const r = await http().post(`/production-orders/${o.id}/start`).set(auth(t)).expect(400);
    expect(r.body.message).toMatch(/Insufficient/);
    expect([await stock(t, wood.id), await stock(t, screw.id)]).toEqual([20, 100]);
    expect((await http().get(`/production-orders/${o.id}`).set(auth(t))).body.status).toBe('PLANNED');
  });

  it('CONCURRENCY: 4 orders needing 9 wood each against 20 wood -> exactly 2 can start; same order started twice consumes once', async () => {
    const { t, wood, wh, bom } = await setup();
    const orders = await Promise.all(Array.from({ length: 4 }, () => http().post('/production-orders').set(auth(t)).send({ bomId: bom.id, warehouseId: wh.id, batches: 3 }).then((r) => r.body)));
    const rs = await Promise.all(orders.map((o) => http().post(`/production-orders/${o.id}/start`).set(auth(t))));
    expect(rs.filter((r) => r.status === 200).length).toBe(2);
    expect(await stock(t, wood.id)).toBe(2);
    const one = (await http().post('/production-orders').set(auth(t)).send({ bomId: bom.id, warehouseId: wh.id, batches: 0.5 }).expect(201)).body; // 1.5 wood
    const twice = await Promise.all([1, 2, 3].map(() => http().post(`/production-orders/${one.id}/start`).set(auth(t))));
    expect(twice.filter((r) => r.status === 200).length).toBe(1);
    expect(await stock(t, wood.id)).toBe(0.5);
  });

  it('cancel in progress returns materials; cancel planned changes nothing', async () => {
    const { t, wood, screw, wh, bom } = await setup();
    const o = (await http().post('/production-orders').set(auth(t)).send({ bomId: bom.id, warehouseId: wh.id, batches: 2 }).expect(201)).body;
    await http().post(`/production-orders/${o.id}/start`).set(auth(t)).expect(200);
    expect([await stock(t, wood.id), await stock(t, screw.id)]).toEqual([14, 84]);
    await http().post(`/production-orders/${o.id}/cancel`).set(auth(t)).expect(200);
    expect([await stock(t, wood.id), await stock(t, screw.id)]).toEqual([20, 100]);
    const p = (await http().post('/production-orders').set(auth(t)).send({ bomId: bom.id, warehouseId: wh.id, batches: 1 }).expect(201)).body;
    await http().post(`/production-orders/${p.id}/cancel`).set(auth(t)).expect(200);
    await http().post(`/production-orders/${p.id}/start`).set(auth(t)).expect(400);
  });

  it('tenant isolation and permissions', async () => {
    const mine = await setup('Mine Co'); const other = await setup('Other Co'); const o = other.t;
    const po = (await http().post('/production-orders').set(auth(mine.t)).send({ bomId: mine.bom.id, warehouseId: mine.wh.id, batches: 1 }).expect(201)).body;
    await http().get(`/production-orders/${po.id}`).set(auth(o)).expect(404);
    await http().post(`/production-orders/${po.id}/start`).set(auth(o)).expect(404);
    await http().post('/production-orders').set(auth(o)).send({ bomId: mine.bom.id, warehouseId: other.wh.id, batches: 1 }).expect(404);
    await http().post('/production-orders').set(auth(o)).send({ bomId: other.bom.id, warehouseId: mine.wh.id, batches: 1 }).expect(404);
    await http().post('/boms').set(auth(o)).send({ productId: mine.chair.id, name: 'Steal', components: [{ productId: other.wood.id, quantity: 1 }] }).expect(404);
    expect((await http().get('/boms').set(auth(o))).body.length).toBe(1);
    const member = (await http().get('/roles').set(auth(mine.t))).body.find((r: any) => r.name === 'Member').id;
    await http().post('/invites').set(auth(mine.t)).send({ email: 'mf@x.com', roleId: member }).expect(201);
    const { MailService } = await import('../src/mail/mail.service');
    const token = app.get(MailService).outbox.filter((m) => m.to === 'mf@x.com').pop()!.token;
    await http().post('/invites/accept').send({ token, fullName: 'Mf Worker', password: 'Str0ngPass1' }).expect(200);
    const l = (await http().post('/auth/login').send({ email: 'mf@x.com', password: 'Str0ngPass1' }).expect(200)).body.accessToken;
    await http().get('/boms').set(auth(l)).expect(403);
    await http().post(`/production-orders/${po.id}/start`).set(auth(l)).expect(403);
  });
});
