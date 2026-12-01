import { INestApplication } from '@nestjs/common';
import { createApp, registerCompany, request, auth } from './helpers';

describe('Reports and CSV export', () => {
  let app: INestApplication;
  beforeAll(async () => { ({ app } = await createApp()); });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());

  async function setup(name = 'Rep Co') {
    const a = await registerCompany(app, name); const t = a.accessToken;
    const customer = (await http().post('/customers').set(auth(t)).send({ name: '=HYPERLINK("evil")' }).expect(201)).body;
    const p = (await http().post('/products').set(auth(t)).send({ sku: 'P1', name: 'Bolt', salePrice: 5, costPrice: 2, reorderLevel: 8 }).expect(201)).body;
    const wh = (await http().post('/warehouses').set(auth(t)).send({ name: 'Main' }).expect(201)).body;
    await http().post('/stock/in').set(auth(t)).send({ productId: p.id, warehouseId: wh.id, quantity: 10 }).expect(201);
    const o = (await http().post('/sales-orders').set(auth(t)).send({ customerId: customer.id, items: [{ productId: p.id, quantity: 4 }] }).expect(201)).body;
    await http().post(`/sales-orders/${o.id}/confirm`).set(auth(t)).send({ warehouseId: wh.id }).expect(200);
    return { t, p, wh };
  }

  it('dashboard numbers match the data, low stock detected', async () => {
    const { t } = await setup();
    const d = (await http().get('/reports/dashboard').set(auth(t)).expect(200)).body;
    expect(d.sales).toMatchObject({ invoices: 1, invoiced: 20, collected: 0, outstanding: 20 });
    expect(d.inventory).toEqual({ stockValueAtCost: 12, lowStockLines: 1 }); // 6 units x cost 2, 6 <= reorder 8
    expect(d.finance.revenue).toBe(20);
    expect(d.counts.customers).toBe(1);
    const low = (await http().get('/reports/low-stock').set(auth(t))).body;
    expect(low).toEqual([{ sku: 'P1', name: 'Bolt', warehouse: 'Main', quantity: 6, reorderLevel: 8 }]);
    const top = (await http().get('/reports/top-products').set(auth(t))).body;
    expect(top[0]).toMatchObject({ sku: 'P1', units: 4, revenue: 20 });
    const days = (await http().get('/reports/sales-by-day').set(auth(t))).body;
    expect(days.reduce((s: number, x: any) => s + x.total, 0)).toBe(20);
    await http().get('/reports/sales-by-day?from=2030-01-02&to=2030-01-01').set(auth(t)).expect(400);
  });

  it('CSV export has BOM, headers, and neutralises formula injection', async () => {
    const { t } = await setup('Csv Co');
    const r = await http().get('/reports/export/invoices').set(auth(t)).expect(200);
    expect(r.headers['content-type']).toMatch(/text\/csv/);
    expect(r.headers['content-disposition']).toMatch(/invoices\.csv/);
    expect(r.text.charCodeAt(0)).toBe(0xfeff);
    expect(r.text).toContain('Invoice,Customer,Status,Total,Paid,Issued');
    expect(r.text).toContain(`"'=HYPERLINK(""evil"")"`);
    expect((await http().get('/reports/export/stock').set(auth(t)).expect(200)).text).toContain('P1,Bolt,Main,6,2,12');
    await http().get('/reports/export/payroll').set(auth(t)).expect(200);
    await http().get('/reports/export/secrets').set(auth(t)).expect(400);
  });

  it('is tenant-isolated and permission-protected', async () => {
    const mine = await setup('Iso Co'); const other = await registerCompany(app, 'Empty Co');
    const d = (await http().get('/reports/dashboard').set(auth(other.accessToken)).expect(200)).body;
    expect(d.sales.invoices).toBe(0); expect(d.inventory.stockValueAtCost).toBe(0);
    expect((await http().get('/reports/export/invoices').set(auth(other.accessToken))).text).not.toContain('Bolt');
    const member = (await http().get('/roles').set(auth(mine.t))).body.find((r: any) => r.name === 'Member').id;
    await http().post('/invites').set(auth(mine.t)).send({ email: 'rep@x.com', roleId: member }).expect(201);
    const { MailService } = await import('../src/mail/mail.service');
    const token = app.get(MailService).outbox.filter((m) => m.to === 'rep@x.com').pop()!.token;
    await http().post('/invites/accept').send({ token, fullName: 'Rep Member', password: 'Str0ngPass1' }).expect(200);
    const l = (await http().post('/auth/login').send({ email: 'rep@x.com', password: 'Str0ngPass1' }).expect(200)).body.accessToken;
    await http().get('/reports/dashboard').set(auth(l)).expect(403);
    await http().get('/reports/export/invoices').set(auth(l)).expect(403);
    await http().get('/reports/dashboard').expect(401);
  });
});
