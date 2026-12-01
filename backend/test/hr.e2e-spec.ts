import { INestApplication } from '@nestjs/common';
import { createApp, registerCompany, request, auth } from './helpers';

describe('HR: attendance, leaves, payroll', () => {
  let app: INestApplication;
  beforeAll(async () => { ({ app } = await createApp()); });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());

  async function setup(name = 'Hr Co') {
    const a = await registerCompany(app, name); const t = a.accessToken;
    const e1 = (await http().post('/employees').set(auth(t)).send({ fullName: 'Ahmed Ali', salary: 3000 }).expect(201)).body;
    const e2 = (await http().post('/employees').set(auth(t)).send({ fullName: 'Sara Hassan', salary: 6000 }).expect(201)).body;
    await http().post('/employees').set(auth(t)).send({ fullName: 'Volunteer Person' }).expect(201); // no salary
    return { a, t, e1, e2 };
  }
  const bal = async (t: string) => Object.fromEntries((await http().get('/finance/trial-balance').set(auth(t))).body.accounts.map((x: any) => [x.code, x.balance]));

  it('attendance: one check-in per day, check-out once, parallel check-ins create one row', async () => {
    const { t, e1 } = await setup();
    const rs = await Promise.all([1, 2, 3].map(() => http().post('/attendance/check-in').set(auth(t)).send({ employeeId: e1.id })));
    expect(rs.filter((r) => r.status === 201).length).toBe(1);
    await http().post('/attendance/check-out').set(auth(t)).send({ employeeId: e1.id }).expect(200);
    await http().post('/attendance/check-out').set(auth(t)).send({ employeeId: e1.id }).expect(400);
    expect((await http().get('/attendance').set(auth(t))).body.length).toBe(1);
  });

  it('leaves: validation, overlap blocked, approve once', async () => {
    const { t, e1 } = await setup();
    const body = { employeeId: e1.id, type: 'ANNUAL', startDate: '2026-12-10', endDate: '2026-12-12' };
    const l = (await http().post('/leaves').set(auth(t)).send(body).expect(201)).body;
    expect(l.days).toBe(3);
    await http().post('/leaves').set(auth(t)).send({ ...body, startDate: '2026-12-12', endDate: '2026-12-14' }).expect(400);
    await http().post('/leaves').set(auth(t)).send({ ...body, startDate: '2026-12-20', endDate: '2026-12-15' }).expect(400);
    await http().post('/leaves').set(auth(t)).send({ ...body, type: 'MAGIC' }).expect(400);
    const rs = await Promise.all([1, 2].map(() => http().post(`/leaves/${l.id}/approve`).set(auth(t))));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 400]);
    await http().post(`/leaves/${l.id}/reject`).set(auth(t)).expect(400);
  });

  it('payroll: unpaid leave deduction, idempotent run, parallel runs create each payslip once, books balanced', async () => {
    const { t, e1, e2 } = await setup();
    const lv = (await http().post('/leaves').set(auth(t)).send({ employeeId: e1.id, type: 'UNPAID', startDate: '2026-11-10', endDate: '2026-11-12' }).expect(201)).body;
    await http().post(`/leaves/${lv.id}/approve`).set(auth(t)).expect(200);
    const runs = await Promise.all([1, 2, 3].map(() => http().post('/payroll/run').set(auth(t)).send({ period: '2026-11' })));
    expect(runs.reduce((s, r) => s + (r.status === 200 ? r.body.created : 0), 0)).toBe(2);
    const rows = (await http().get('/payroll?period=2026-11').set(auth(t))).body;
    expect(rows.length).toBe(2);
    const a = rows.find((r: any) => r.employeeId === e1.id), s = rows.find((r: any) => r.employeeId === e2.id);
    expect([a.deductions, a.net]).toEqual([300, 2700]); expect([s.deductions, s.net]).toEqual([0, 6000]);
    expect((await http().post('/payroll/run').set(auth(t)).send({ period: '2026-11' }).expect(200)).body.created).toBe(0);
    let b = await bal(t); expect(b['5200']).toBe(8700); expect(b['2100']).toBe(8700);
    await http().post(`/payroll/${a.id}/pay`).set(auth(t)).expect(200);
    await http().post(`/payroll/${a.id}/pay`).set(auth(t)).expect(400);
    b = await bal(t); expect(b['2100']).toBe(6000); expect(b['1000']).toBe(-2700);
    await http().post('/payroll/run').set(auth(t)).send({ period: '2026-13' }).expect(400);
  });

  it('tenant isolation and permissions (Member cannot see payroll)', async () => {
    const mine = await setup('Mine Co'); const other = await registerCompany(app, 'Other Co'); const o = other.accessToken;
    await http().post('/payroll/run').set(auth(mine.t)).send({ period: '2026-10' }).expect(200);
    const row = (await http().get('/payroll').set(auth(mine.t))).body[0];
    await http().post(`/payroll/${row.id}/pay`).set(auth(o)).expect(404);
    expect((await http().get('/payroll').set(auth(o))).body).toEqual([]);
    await http().post('/attendance/check-in').set(auth(o)).send({ employeeId: mine.e1.id }).expect(404);
    await http().post('/leaves').set(auth(o)).send({ employeeId: mine.e1.id, type: 'SICK', startDate: '2026-12-01', endDate: '2026-12-02' }).expect(404);
    const member = (await http().get('/roles').set(auth(mine.t))).body.find((r: any) => r.name === 'Member').id;
    await http().post('/invites').set(auth(mine.t)).send({ email: 'hr@x.com', roleId: member }).expect(201);
    const { MailService } = await import('../src/mail/mail.service');
    const token = app.get(MailService).outbox.filter((m) => m.to === 'hr@x.com').pop()!.token;
    await http().post('/invites/accept').send({ token, fullName: 'Hr Member', password: 'Str0ngPass1' }).expect(200);
    const l = (await http().post('/auth/login').send({ email: 'hr@x.com', password: 'Str0ngPass1' }).expect(200)).body.accessToken;
    await http().get('/payroll').set(auth(l)).expect(403);
    await http().post('/payroll/run').set(auth(l)).send({ period: '2026-10' }).expect(403);
  });
});
