import { INestApplication } from '@nestjs/common';
import { createApp, registerCompany, request, auth } from './helpers';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Finance (double-entry)', () => {
  let app: INestApplication; let prisma: PrismaService;
  beforeAll(async () => { ({ app } = await createApp()); prisma = app.get(PrismaService); });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());

  async function setup(name = 'Fin Co') {
    const a = await registerCompany(app, name); const t = a.accessToken;
    const customer = (await http().post('/customers').set(auth(t)).send({ name: 'Cust' }).expect(201)).body;
    const supplier = (await http().post('/suppliers').set(auth(t)).send({ name: 'Supp' }).expect(201)).body;
    const p = (await http().post('/products').set(auth(t)).send({ sku: 'P1', name: 'Gadget', costPrice: 6, salePrice: 10 }).expect(201)).body;
    const wh = (await http().post('/warehouses').set(auth(t)).send({ name: 'Main' }).expect(201)).body;
    return { a, t, customer, supplier, p, wh };
  }
  const bal = async (t: string) => {
    const tb = (await http().get('/finance/trial-balance').set(auth(t)).expect(200)).body;
    return { tb, by: Object.fromEntries(tb.accounts.map((x: any) => [x.code, x.balance])) as Record<string, number> };
  };
  async function buy(t: string, s: any, qty = 10) {
    const po = (await http().post('/purchase-orders').set(auth(t)).send({ supplierId: s.supplier.id, items: [{ productId: s.p.id, quantity: qty, unitCost: 6 }] }).expect(201)).body;
    await http().post(`/purchase-orders/${po.id}/approve`).set(auth(t)).expect(200);
    await http().post(`/purchase-orders/${po.id}/receive`).set(auth(t)).send({ warehouseId: s.wh.id, items: [{ poItemId: po.items[0].id, quantity: qty }] }).expect(201);
    return po;
  }
  async function sell(t: string, s: any, qty = 4) {
    const so = (await http().post('/sales-orders').set(auth(t)).send({ customerId: s.customer.id, items: [{ productId: s.p.id, quantity: qty }] }).expect(201)).body;
    return (await http().post(`/sales-orders/${so.id}/confirm`).set(auth(t)).send({ warehouseId: s.wh.id }).expect(200)).body;
  }

  it('default chart of accounts is created and trial balance starts empty and balanced', async () => {
    const { t } = await setup();
    const accounts = (await http().get('/accounts').set(auth(t)).expect(200)).body;
    expect(accounts.map((a: any) => a.code)).toEqual(['1000', '1100', '1200', '2000', '2100', '3000', '4000', '5000', '5100', '5200']);
    const { tb } = await bal(t); expect(tb.balanced).toBe(true); expect(tb.totalDebit).toBe(0);
  });

  it('purchase receipt posts Dr Inventory / Cr Payables; sale posts revenue, receivable and COGS; books stay balanced', async () => {
    const s = await setup();
    await buy(s.t, s, 10);
    let b = await bal(s.t);
    expect(b.by['1200']).toBe(60); expect(b.by['2000']).toBe(60);
    const inv = await sell(s.t, s, 4);
    b = await bal(s.t);
    expect(b.by).toMatchObject({ '1100': 40, '4000': 40, '5000': 24, '1200': 36 });
    expect(b.tb.balanced).toBe(true);
    const is = (await http().get('/finance/income-statement').set(auth(s.t))).body;
    expect(is).toMatchObject({ totalRevenue: 40, totalExpenses: 24, netIncome: 16 });
    expect(inv.invoice.total).toBe(40);
  });

  it('customer payments: partial then full, cannot overpay, parallel overpay blocked, cash and receivable updated', async () => {
    const s = await setup(); await buy(s.t, s, 10);
    const { invoice } = await sell(s.t, s, 4); // 40
    await http().post('/payments').set(auth(s.t)).send({ direction: 'RECEIVED', invoiceId: invoice.id, amount: 15 }).expect(201);
    let inv = (await http().get('/invoices').set(auth(s.t))).body[0];
    expect(inv.status).toBe('PARTIALLY_PAID'); expect(inv.paidAmount).toBe(15);
    await http().post('/payments').set(auth(s.t)).send({ direction: 'RECEIVED', invoiceId: invoice.id, amount: 30 }).expect(400);
    const rs = await Promise.all([1, 2, 3].map(() => http().post('/payments').set(auth(s.t)).send({ direction: 'RECEIVED', invoiceId: invoice.id, amount: 15 })));
    expect(rs.filter((r) => r.status === 201).length).toBe(1); // 15 + 15 = 30, a second 15 would make 45 > 40
    await http().post('/payments').set(auth(s.t)).send({ direction: 'RECEIVED', invoiceId: invoice.id, amount: 10 }).expect(201);
    inv = (await http().get('/invoices').set(auth(s.t))).body[0];
    expect(inv.status).toBe('PAID'); expect(inv.paidAmount).toBe(40);
    const b = await bal(s.t); expect(b.by['1000']).toBe(40); expect(b.by['1100']).toBe(0); expect(b.tb.balanced).toBe(true);
    await http().post(`/sales-orders/${(await http().get('/sales-orders').set(auth(s.t))).body.items[0].id}/cancel`).set(auth(s.t)).expect(400); // paid invoice cannot be cancelled
  });

  it('supplier payments are limited to value received', async () => {
    const s = await setup();
    const po = (await http().post('/purchase-orders').set(auth(s.t)).send({ supplierId: s.supplier.id, items: [{ productId: s.p.id, quantity: 10, unitCost: 6 }] }).expect(201)).body;
    await http().post(`/purchase-orders/${po.id}/approve`).set(auth(s.t)).expect(200);
    await http().post('/payments').set(auth(s.t)).send({ direction: 'PAID', purchaseOrderId: po.id, amount: 1 }).expect(400); // nothing received yet
    await http().post(`/purchase-orders/${po.id}/receive`).set(auth(s.t)).send({ warehouseId: s.wh.id, items: [{ poItemId: po.items[0].id, quantity: 5 }] }).expect(201); // 30 owed
    await http().post('/payments').set(auth(s.t)).send({ direction: 'PAID', purchaseOrderId: po.id, amount: 31 }).expect(400);
    await http().post('/payments').set(auth(s.t)).send({ direction: 'PAID', purchaseOrderId: po.id, amount: 30 }).expect(201);
    const b = await bal(s.t); expect(b.by['2000']).toBe(0); expect(b.tb.balanced).toBe(true);
    await http().post('/payments').set(auth(s.t)).send({ direction: 'RECEIVED', purchaseOrderId: po.id, amount: 5 }).expect(400);
    await http().post('/payments').set(auth(s.t)).send({ direction: 'PAID', amount: 5 }).expect(400);
  });

  it('returns and voids keep accounting consistent', async () => {
    const s = await setup(); await buy(s.t, s, 10);
    const so = await sell(s.t, s, 4);
    await http().post(`/invoices/${so.invoice.id}/returns`).set(auth(s.t)).send({ warehouseId: s.wh.id, items: [{ soItemId: so.items[0].id, quantity: 1 }] }).expect(201);
    let b = await bal(s.t);
    expect(b.by).toMatchObject({ '1100': 30, '4000': 30, '5000': 18, '1200': 42 });
    await http().post(`/sales-orders/${so.id}/cancel`).set(auth(s.t)).expect(200);
    b = await bal(s.t);
    expect(b.by).toMatchObject({ '1100': 0, '4000': 0, '5000': 0, '1200': 60 }); expect(b.tb.balanced).toBe(true);
  });

  it('expenses post Dr Expense / Cr Cash and need an expense account', async () => {
    const { t } = await setup();
    const acc = (await http().get('/accounts').set(auth(t))).body;
    const exp = acc.find((a: any) => a.code === '5100').id; const rev = acc.find((a: any) => a.code === '4000').id;
    await http().post('/expenses').set(auth(t)).send({ accountId: exp, amount: 125.5, description: 'Office rent' }).expect(201);
    await http().post('/expenses').set(auth(t)).send({ accountId: rev, amount: 5, description: 'Wrong account' }).expect(400);
    await http().post('/expenses').set(auth(t)).send({ accountId: exp, amount: -5, description: 'Negative' }).expect(400);
    const b = await bal(t); expect(b.by['5100']).toBe(125.5); expect(b.by['1000']).toBe(-125.5);
  });

  it('manual journal: must balance, no mixed lines, accounts must be yours, reversal once', async () => {
    const s = await setup(); const t = s.t;
    const acc = (await http().get('/accounts').set(auth(t))).body; const id = (c: string) => acc.find((a: any) => a.code === c).id;
    await http().post('/finance/journal').set(auth(t)).send({ memo: 'Unbalanced', lines: [{ accountId: id('1000'), debit: 100 }, { accountId: id('3000'), credit: 90 }] }).expect(400);
    await http().post('/finance/journal').set(auth(t)).send({ memo: 'Mixed', lines: [{ accountId: id('1000'), debit: 100, credit: 100 }, { accountId: id('3000'), credit: 0 }] }).expect(400);
    const other = await registerCompany(app, 'Other Co');
    const otherAcc = (await http().get('/accounts').set(auth(other.accessToken))).body;
    await http().post('/finance/journal').set(auth(t)).send({ memo: 'Foreign', lines: [{ accountId: id('1000'), debit: 100 }, { accountId: otherAcc[0].id, credit: 100 }] }).expect(400);
    const je = (await http().post('/finance/journal').set(auth(t)).send({ memo: 'Capital', lines: [{ accountId: id('1000'), debit: 1000 }, { accountId: id('3000'), credit: 1000 }] }).expect(201)).body;
    expect((await bal(t)).by['3000']).toBe(1000);
    await http().post(`/finance/journal/${je.id}/reverse`).set(auth(t)).expect(201);
    await http().post(`/finance/journal/${je.id}/reverse`).set(auth(t)).expect(400);
    expect((await bal(t)).by['3000']).toBe(0);
    const j = (await http().get('/finance/journal').set(auth(t))).body;
    const rev = j.items.find((x: any) => x.reversesId === je.id); await http().post(`/finance/journal/${rev.id}/reverse`).set(auth(t)).expect(400);
    await http().post(`/finance/journal/${je.id}/reverse`).set(auth(other.accessToken)).expect(404);
  });

  it('DATABASE enforces balance: raw unbalanced insert is rejected at commit', async () => {
    const s = await setup(); const t = s.t;
    const acc = (await http().get('/accounts').set(auth(t))).body;
    await expect(prisma.$transaction(async (tx) => {
      const org = s.a.organization.id;
      const je = await tx.journalEntry.create({ data: { organizationId: org, number: 9999, memo: 'sneaky' } });
      await tx.journalEntryLine.create({ data: { journalEntryId: je.id, accountId: acc[0].id, debit: 50 } });
    })).rejects.toThrow(/not balanced/);
    await expect(prisma.journalEntryLine.create({ data: { journalEntryId: 'x', accountId: acc[0].id, debit: -5 } })).rejects.toThrow();
  });

  it('parallel sales keep the books balanced and equal to stock value', async () => {
    const s = await setup(); await buy(s.t, s, 10);
    const sts = (await Promise.all(Array.from({ length: 6 }, () => http().post('/sales-orders').set(auth(s.t)).send({ customerId: s.customer.id, items: [{ productId: s.p.id, quantity: 2 }] }).then((r) => http().post(`/sales-orders/${r.body.id}/confirm`).set(auth(s.t)).send({ warehouseId: s.wh.id }))))).map((r) => r.status);
    const b = await bal(s.t); expect(b.tb.balanced).toBe(true);
    const stockQty = (await http().get('/stock').set(auth(s.t))).body.reduce((x: number, r: any) => x + r.quantity, 0);
    expect(b.by['1200']).toBe(stockQty * 6); // inventory account = units on hand x cost
  });

  it('tenant isolation and permissions', async () => {
    const mine = await setup('Mine Co'); await buy(mine.t, mine);
    const other = await registerCompany(app, 'Other Co'); const o = other.accessToken;
    const inv = await sell(mine.t, mine);
    await http().post('/payments').set(auth(o)).send({ direction: 'RECEIVED', invoiceId: inv.invoice.id, amount: 1 }).expect(404);
    await http().post('/payments').set(auth(o)).send({ direction: 'PAID', purchaseOrderId: 'nope', amount: 1 }).expect(404);
    expect((await bal(o)).tb.totalDebit).toBe(0);
    expect((await http().get('/finance/journal').set(auth(o))).body.total).toBe(0);
    expect((await http().get('/payments').set(auth(o))).body).toEqual([]);
    // Admin can read finance but cannot post manual journals
    const admin = (await http().get('/roles').set(auth(mine.t))).body.find((r: any) => r.name === 'Admin').id;
    await http().put('/organization/plan').set(auth(mine.t)).send({ plan: 'pro' }).expect(200);
    await http().post('/invites').set(auth(mine.t)).send({ email: 'acct@x.com', roleId: admin }).expect(201);
    const { MailService } = await import('../src/mail/mail.service');
    const token = app.get(MailService).outbox.filter((m) => m.to === 'acct@x.com').pop()!.token;
    await http().post('/invites/accept').send({ token, fullName: 'Ac Count', password: 'Str0ngPass1' }).expect(200);
    const l = (await http().post('/auth/login').send({ email: 'acct@x.com', password: 'Str0ngPass1' }).expect(200)).body.accessToken;
    await http().get('/finance/trial-balance').set(auth(l)).expect(200);
    await http().post('/finance/journal').set(auth(l)).send({ memo: 'No way', lines: [] }).expect(403);
    await http().post('/accounts').set(auth(l)).send({ code: '9000', name: 'Nope', type: 'ASSET' }).expect(403);
  });
});
