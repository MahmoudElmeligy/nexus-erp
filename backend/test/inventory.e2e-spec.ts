import { INestApplication } from '@nestjs/common';
import { createApp, registerCompany, request, auth } from './helpers';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Inventory and stock concurrency', () => {
  let app: INestApplication; let prisma: PrismaService;
  beforeAll(async () => { ({ app } = await createApp()); prisma = app.get(PrismaService); });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());

  async function setup(name = 'Inv Co') {
    const a = await registerCompany(app, name);
    const t = a.accessToken;
    const product = (await http().post('/products').set(auth(t)).send({ sku: 'SKU-1', name: 'Widget', costPrice: 10, salePrice: 15.5, reorderLevel: 5 }).expect(201)).body;
    const w1 = (await http().post('/warehouses').set(auth(t)).send({ name: 'Main' }).expect(201)).body;
    const w2 = (await http().post('/warehouses').set(auth(t)).send({ name: 'Second' }).expect(201)).body;
    return { a, t, product, w1, w2 };
  }
  const qty = async (t: string, productId: string, warehouseId: string) => {
    const r = (await http().get(`/stock?productId=${productId}&warehouseId=${warehouseId}`).set(auth(t)).expect(200)).body;
    return r.length ? r[0].quantity : 0;
  };

  it('categories and products CRUD, unique SKU per company, same SKU allowed in another company', async () => {
    const { t, product, a } = await setup();
    const cat = (await http().post('/categories').set(auth(t)).send({ name: 'Tools' }).expect(201)).body;
    await http().post('/categories').set(auth(t)).send({ name: 'Tools' }).expect(409);
    await http().patch(`/products/${product.id}`).set(auth(t)).send({ categoryId: cat.id, salePrice: 20 }).expect(200);
    await http().post('/products').set(auth(t)).send({ sku: 'SKU-1', name: 'Dup' }).expect(409);
    const b = await registerCompany(app, 'Other Co');
    await http().post('/products').set(auth(b.accessToken)).send({ sku: 'SKU-1', name: 'Same sku other company' }).expect(201);
    const list = await http().get('/products?search=widg').set(auth(t)).expect(200);
    expect(list.body.total).toBe(1); expect(list.body.items[0].salePrice).toBe(20);
    await http().post('/products').set(auth(t)).send({ sku: 'N', name: 'Neg', costPrice: -1 }).expect(400);
    expect(a.user.id).toBeDefined();
  });

  it('stock in/out updates balance and writes ledger rows; cannot go below zero', async () => {
    const { t, product, w1 } = await setup();
    await http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 10 }).expect(201);
    await http().post('/stock/out').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 4 }).expect(201);
    expect(await qty(t, product.id, w1.id)).toBe(6);
    const bad = await http().post('/stock/out').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 7 }).expect(400);
    expect(bad.body.message).toMatch(/Insufficient/);
    expect(await qty(t, product.id, w1.id)).toBe(6);
    await http().post('/stock/out').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 0 }).expect(400);
    await http().post('/stock/out').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: -3 }).expect(400);
    const mv = (await http().get('/stock/movements').set(auth(t)).expect(200)).body;
    expect(mv.total).toBe(2); expect(mv.items.map((m: any) => m.quantity).sort()).toEqual([-4, 10]);
  });

  it('CONCURRENCY: 20 parallel sales of 1 unit with only 5 in stock -> exactly 5 succeed, balance 0', async () => {
    const { t, product, w1 } = await setup();
    await http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 5 }).expect(201);
    const res = await Promise.all(Array.from({ length: 20 }, () => http().post('/stock/out').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 1 })));
    expect(res.filter((r) => r.status === 201).length).toBe(5);
    expect(res.filter((r) => r.status === 400).length).toBe(15);
    expect(await qty(t, product.id, w1.id)).toBe(0);
    const mv = (await http().get('/stock/movements?pageSize=100').set(auth(t))).body;
    expect(mv.total).toBe(6); // 1 in + 5 out, failed ones left no trace
  });

  it('CONCURRENCY: parallel stock-ins from nothing are all counted (no lost updates)', async () => {
    const { t, product, w1 } = await setup();
    const res = await Promise.all(Array.from({ length: 15 }, () => http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 2 })));
    expect(res.every((r) => r.status === 201)).toBe(true);
    expect(await qty(t, product.id, w1.id)).toBe(30);
  });

  it('ledger always equals balance (sum of movements = quantity) after mixed concurrent operations', async () => {
    const { t, product, w1, w2 } = await setup();
    await http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 50 }).expect(201);
    await Promise.all([
      ...Array.from({ length: 10 }, () => http().post('/stock/out').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 3 })),
      ...Array.from({ length: 10 }, () => http().post('/stock/transfer').set(auth(t)).send({ productId: product.id, fromWarehouseId: w1.id, toWarehouseId: w2.id, quantity: 2 })),
      ...Array.from({ length: 5 }, () => http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w2.id, quantity: 1 })),
    ]);
    for (const w of [w1, w2]) {
      const sum = await prisma.stockMovement.aggregate({ where: { productId: product.id, warehouseId: w.id }, _sum: { quantity: true } });
      expect(Number(sum._sum.quantity)).toBe(await qty(t, product.id, w.id));
    }
  });

  it('transfer moves stock atomically; failed transfer changes nothing; same-warehouse rejected', async () => {
    const { t, product, w1, w2 } = await setup();
    await http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 8 }).expect(201);
    await http().post('/stock/transfer').set(auth(t)).send({ productId: product.id, fromWarehouseId: w1.id, toWarehouseId: w2.id, quantity: 3 }).expect(201);
    expect([await qty(t, product.id, w1.id), await qty(t, product.id, w2.id)]).toEqual([5, 3]);
    await http().post('/stock/transfer').set(auth(t)).send({ productId: product.id, fromWarehouseId: w1.id, toWarehouseId: w2.id, quantity: 99 }).expect(400);
    expect([await qty(t, product.id, w1.id), await qty(t, product.id, w2.id)]).toEqual([5, 3]);
    await http().post('/stock/transfer').set(auth(t)).send({ productId: product.id, fromWarehouseId: w1.id, toWarehouseId: w1.id, quantity: 1 }).expect(400);
    const mv = (await http().get('/stock/movements?pageSize=100').set(auth(t))).body.items.filter((m: any) => m.transferId);
    expect(mv.length).toBe(2); expect(mv[0].transferId).toBe(mv[1].transferId);
  });

  it('adjustments need a reason and can be negative; low stock flag works', async () => {
    const { t, product, w1 } = await setup();
    await http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 10 }).expect(201);
    await http().post('/stock/adjust').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, delta: -6 }).expect(400);
    await http().post('/stock/adjust').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, delta: -6, reason: 'Stock count' }).expect(201);
    const b = (await http().get('/stock').set(auth(t))).body[0];
    expect(b.quantity).toBe(4); expect(b.lowStock).toBe(true); // reorderLevel 5
    await http().post('/stock/adjust').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, delta: -50, reason: 'Too much' }).expect(400);
  });

  it('decimal quantities work (no float drift)', async () => {
    const { t, product, w1 } = await setup();
    for (let i = 0; i < 3; i++) await http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 0.1 }).expect(201);
    expect(await qty(t, product.id, w1.id)).toBe(0.3);
  });

  it('database CHECK constraint blocks negative balances even bypassing the app', async () => {
    const { t, a, product, w1 } = await setup();
    await http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 1 }).expect(201);
    await expect(prisma.$executeRaw`UPDATE stock_balances SET quantity = -1 WHERE "productId" = ${product.id}`).rejects.toThrow();
    expect(a.organization.id).toBeDefined();
  });

  it('cannot delete product or warehouse that still has stock; soft delete works when empty', async () => {
    const { t, product, w1 } = await setup();
    await http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 2 }).expect(201);
    await http().delete(`/products/${product.id}`).set(auth(t)).expect(400);
    await http().delete(`/warehouses/${w1.id}`).set(auth(t)).expect(400);
    await http().post('/stock/out').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 2 }).expect(201);
    await http().delete(`/products/${product.id}`).set(auth(t)).expect(204);
    await http().get(`/products/${product.id}`).set(auth(t)).expect(404);
    await http().post('/stock/in').set(auth(t)).send({ productId: product.id, warehouseId: w1.id, quantity: 1 }).expect(404);
  });

  it('tenant isolation: other company cannot read or move my stock', async () => {
    const mine = await setup('Mine Co'); const other = await registerCompany(app, 'Other Co');
    await http().post('/stock/in').set(auth(mine.t)).send({ productId: mine.product.id, warehouseId: mine.w1.id, quantity: 5 }).expect(201);
    const o = other.accessToken;
    await http().get(`/products/${mine.product.id}`).set(auth(o)).expect(404);
    await http().patch(`/products/${mine.product.id}`).set(auth(o)).send({ name: 'Hacked' }).expect(404);
    await http().post('/stock/in').set(auth(o)).send({ productId: mine.product.id, warehouseId: mine.w1.id, quantity: 1 }).expect(404);
    await http().post('/stock/out').set(auth(o)).send({ productId: mine.product.id, warehouseId: mine.w1.id, quantity: 1 }).expect(404);
    const ow = (await http().post('/warehouses').set(auth(o)).send({ name: 'Mine' }).expect(201)).body; // same name allowed per company
    await http().post('/stock/transfer').set(auth(o)).send({ productId: mine.product.id, fromWarehouseId: ow.id, toWarehouseId: ow.id, quantity: 1 }).expect(400);
    await http().post('/stock/transfer').set(auth(o)).send({ productId: mine.product.id, fromWarehouseId: mine.w1.id, toWarehouseId: ow.id, quantity: 1 }).expect(404);
    expect((await http().get('/stock').set(auth(o))).body).toEqual([]);
    expect((await http().get('/stock/movements').set(auth(o))).body.total).toBe(0);
    expect(await qty(mine.t, mine.product.id, mine.w1.id)).toBe(5);
  });

  it('permissions: Member can read stock but not change it', async () => {
    const { a, t } = await setup();
    const roles = (await http().get('/roles').set(auth(t))).body;
    const roleId = roles.find((r: any) => r.name === 'Member').id;
    await http().post('/invites').set(auth(t)).send({ email: 'viewer-inv@x.com', roleId }).expect(201);
    const { MailService } = await import('../src/mail/mail.service');
    const token = app.get(MailService).outbox.filter((m) => m.to === 'viewer-inv@x.com').pop()!.token;
    await http().post('/invites/accept').send({ token, fullName: 'View Er', password: 'Str0ngPass1' }).expect(200);
    const l = await http().post('/auth/login').send({ email: 'viewer-inv@x.com', password: 'Str0ngPass1' }).expect(200);
    const m = l.body.accessToken;
    await http().get('/stock').set(auth(m)).expect(200);
    await http().get('/products').set(auth(m)).expect(200);
    await http().post('/stock/in').set(auth(m)).send({ productId: 'x', warehouseId: 'y', quantity: 1 }).expect(403);
    await http().post('/products').set(auth(m)).send({ sku: 'Z', name: 'Zed' }).expect(403);
    expect(a.organization.id).toBeDefined();
  });
});
