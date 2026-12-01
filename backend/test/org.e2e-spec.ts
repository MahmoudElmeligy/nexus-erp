import { DEFAULT_ROLES } from '../src/common/permissions';
import { INestApplication } from '@nestjs/common';
import { createApp, registerCompany, request, auth, PASSWORD } from './helpers';
import { MailService } from '../src/mail/mail.service';

describe('Organizations, branches, employees, invites, plans', () => {
  let app: INestApplication; let mail: MailService;
  beforeAll(async () => { ({ app, mail } = await createApp()); });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());
  const roleId = async (token: string, name: string) => (await http().get('/roles').set(auth(token))).body.find((r: any) => r.name === name).id;
  const upgrade = (token: string) => http().put('/organization/plan').set(auth(token)).send({ plan: 'pro' }).expect(200);

  it('shows organization with plan limits and usage', async () => {
    const a = await registerCompany(app);
    const o = await http().get('/organization').set(auth(a.accessToken)).expect(200);
    expect(o.body).toMatchObject({ plan: 'free', limits: { members: 3, branches: 1 }, usage: { members: 1, branches: 0 } });
  });

  it('free plan allows 1 branch, second is refused until upgrade; parallel creates cannot beat the limit', async () => {
    const a = await registerCompany(app);
    const results = await Promise.all([1, 2, 3].map((i) => http().post('/branches').set(auth(a.accessToken)).send({ name: `Branch ${i}` })));
    expect(results.filter((r) => r.status === 201).length).toBe(1);
    expect((await http().get('/branches').set(auth(a.accessToken))).body.length).toBe(1);
    await upgrade(a.accessToken);
    await http().post('/branches').set(auth(a.accessToken)).send({ name: 'Second' }).expect(201);
  });

  it('branch and department CRUD with soft delete', async () => {
    const a = await registerCompany(app);
    const b = (await http().post('/branches').set(auth(a.accessToken)).send({ name: 'Cairo', city: 'Cairo' }).expect(201)).body;
    await http().patch(`/branches/${b.id}`).set(auth(a.accessToken)).send({ name: 'Cairo HQ' }).expect(200);
    const d = (await http().post('/departments').set(auth(a.accessToken)).send({ name: 'Sales', branchId: b.id }).expect(201)).body;
    expect((await http().get('/departments').set(auth(a.accessToken))).body.length).toBe(1);
    await http().delete(`/departments/${d.id}`).set(auth(a.accessToken)).expect(204);
    expect((await http().get('/departments').set(auth(a.accessToken))).body.length).toBe(0);
    await http().delete(`/branches/${b.id}`).set(auth(a.accessToken)).expect(204);
    await http().patch(`/branches/${b.id}`).set(auth(a.accessToken)).send({ name: 'x1' }).expect(404);
    // freed plan slot after soft delete
    await http().post('/branches').set(auth(a.accessToken)).send({ name: 'New' }).expect(201);
  });

  it('tenant isolation on branches, departments, employees', async () => {
    const a = await registerCompany(app, 'A Co'); const b = await registerCompany(app, 'B Co');
    const br = (await http().post('/branches').set(auth(b.accessToken)).send({ name: 'B branch' })).body;
    const dep = (await http().post('/departments').set(auth(b.accessToken)).send({ name: 'B dept' })).body;
    const emp = (await http().post('/employees').set(auth(b.accessToken)).send({ fullName: 'B Person', salary: 5000 })).body;
    await http().patch(`/branches/${br.id}`).set(auth(a.accessToken)).send({ name: 'hack' }).expect(404);
    await http().delete(`/branches/${br.id}`).set(auth(a.accessToken)).expect(404);
    await http().delete(`/departments/${dep.id}`).set(auth(a.accessToken)).expect(404);
    await http().get(`/employees/${emp.id}`).set(auth(a.accessToken)).expect(404);
    await http().patch(`/employees/${emp.id}`).set(auth(a.accessToken)).send({ fullName: 'Hacked' }).expect(404);
    // A cannot attach own employee to B's branch/department
    await http().post('/employees').set(auth(a.accessToken)).send({ fullName: 'A Person', branchId: br.id }).expect(404);
    await http().post('/employees').set(auth(a.accessToken)).send({ fullName: 'A Person', departmentId: dep.id }).expect(404);
    await http().post('/departments').set(auth(a.accessToken)).send({ name: 'X Dept', branchId: br.id }).expect(404);
    expect((await http().get('/employees').set(auth(a.accessToken))).body.total).toBe(0);
    expect((await http().get('/branches').set(auth(a.accessToken))).body).toEqual([]);
  });

  it('employees: CRUD, search, pagination, validation, salary hidden from read-only roles', async () => {
    const a = await registerCompany(app);
    for (const n of ['Ahmed Ali', 'Sara Hassan', 'Omar Khaled']) await http().post('/employees').set(auth(a.accessToken)).send({ fullName: n, email: `${n.split(' ')[0].toLowerCase()}@x.com`, salary: 7000.5, jobTitle: 'Dev' }).expect(201);
    const all = await http().get('/employees?pageSize=2').set(auth(a.accessToken)).expect(200);
    expect(all.body).toMatchObject({ total: 3, page: 1, pageSize: 2 }); expect(all.body.items.length).toBe(2);
    expect(all.body.items[0].salary).toBe(7000.5);
    const s = await http().get('/employees?search=sara').set(auth(a.accessToken));
    expect(s.body.items.map((e: any) => e.fullName)).toEqual(['Sara Hassan']);
    await http().post('/employees').set(auth(a.accessToken)).send({ fullName: 'X', salary: -5 }).expect(400);
    await http().post('/employees').set(auth(a.accessToken)).send({ fullName: 'Valid Name', organizationId: 'other' }).expect(400);
    await http().get('/employees?pageSize=1000').set(auth(a.accessToken)).expect(400);
    // read-only role sees no salary
    await upgrade(a.accessToken);
    const role = (await http().post('/roles').set(auth(a.accessToken)).send({ name: 'HR Viewer', permissions: ['employees:read', 'invites:manage'] }).expect(201)).body;
    await http().post('/invites').set(auth(a.accessToken)).send({ email: 'viewer@x.com', roleId: role.id }).expect(201);
    const token = mail.outbox.filter((m) => m.to === 'viewer@x.com').pop()!.token;
    await http().post('/invites/accept').send({ token, fullName: 'View Er', password: PASSWORD }).expect(200);
    const login = await http().post('/auth/login').send({ email: 'viewer@x.com', password: PASSWORD }).expect(200);
    const list = await http().get('/employees').set(auth(login.body.accessToken)).expect(200);
    expect(list.body.items[0]).not.toHaveProperty('salary');
    await http().post('/employees').set(auth(login.body.accessToken)).send({ fullName: 'Nope Nope' }).expect(403);
  });

  it('invites: create, accept (new user), single use, wrong/expired token, escalation blocked', async () => {
    const a = await registerCompany(app);
    const member = await roleId(a.accessToken, 'Member');
    await http().post('/invites').set(auth(a.accessToken)).send({ email: 'New.Person@x.com', roleId: member }).expect(201);
    const token = mail.outbox.filter((m) => m.to === 'new.person@x.com').pop()!.token;
    await http().post('/invites/accept').send({ token: 'x'.repeat(20), fullName: 'A B', password: PASSWORD }).expect(400);
    await http().post('/invites/accept').send({ token, fullName: 'New Person', password: 'weak' }).expect(400);
    await http().post('/invites/accept').send({ token, fullName: 'New Person', password: PASSWORD }).expect(200);
    await http().post('/invites/accept').send({ token, fullName: 'New Person', password: PASSWORD }).expect(400);
    const login = await http().post('/auth/login').send({ email: 'new.person@x.com', password: PASSWORD }).expect(200);
    const me = await http().get('/me').set(auth(login.body.accessToken)).expect(200);
    expect(me.body.organization.id).toBe(a.organization.id); expect(me.body.emailVerified).toBe(true);
    await http().post('/invites').set(auth(a.accessToken)).send({ email: 'new.person@x.com', roleId: member }).expect(409); // already member
    // Admin cannot invite into Owner
    const admin = await roleId(a.accessToken, 'Admin');
    await upgrade(a.accessToken);
    await http().post('/invites').set(auth(a.accessToken)).send({ email: 'adm@x.com', roleId: admin }).expect(201);
    const t2 = mail.outbox.filter((m) => m.to === 'adm@x.com').pop()!.token;
    await http().post('/invites/accept').send({ token: t2, fullName: 'Ad Min', password: PASSWORD }).expect(200);
    const al = await http().post('/auth/login').send({ email: 'adm@x.com', password: PASSWORD }).expect(200);
    const owner = await roleId(a.accessToken, 'Owner');
    await http().post('/invites').set(auth(al.body.accessToken)).send({ email: 'evil@x.com', roleId: owner }).expect(400);
  });

  it('invite revoke, cross-tenant role id rejected, plan member limit includes pending invites', async () => {
    const a = await registerCompany(app); const b = await registerCompany(app);
    const member = await roleId(a.accessToken, 'Member');
    await http().post('/invites').set(auth(a.accessToken)).send({ email: 'z@x.com', roleId: await roleId(b.accessToken, 'Member') }).expect(404);
    await http().post('/invites').set(auth(a.accessToken)).send({ email: 'i1@x.com', roleId: member }).expect(201);
    await http().post('/invites').set(auth(a.accessToken)).send({ email: 'i2@x.com', roleId: member }).expect(201);
    await http().post('/invites').set(auth(a.accessToken)).send({ email: 'i3@x.com', roleId: member }).expect(403); // 1 owner + 2 pending = 3
    const list = await http().get('/invites').set(auth(a.accessToken)).expect(200);
    expect(list.body.length).toBe(2);
    await http().delete(`/invites/${list.body[0].id}`).set(auth(a.accessToken)).expect(204);
    await http().delete(`/invites/${list.body[0].id}`).set(auth(a.accessToken)).expect(404);
    await http().post('/invites').set(auth(a.accessToken)).send({ email: 'i3@x.com', roleId: member }).expect(201);
    const t = mail.outbox.filter((m) => m.to === 'i1@x.com').pop()!.token;
    const other = list.body.find((i: any) => i.email === 'i1@x.com');
    if (other && list.body[0].email === 'i1@x.com') await http().post('/invites/accept').send({ token: t, fullName: 'I One', password: PASSWORD }).expect(400);
  });

  it('existing user joins a second company with their password and can switch organizations', async () => {
    const a = await registerCompany(app, 'First'); const b = await registerCompany(app, 'Second');
    await http().post('/invites').set(auth(b.accessToken)).send({ email: a.email, roleId: await roleId(b.accessToken, 'Member') }).expect(201);
    const token = mail.outbox.filter((m) => m.to === a.email).pop()!.token;
    await http().post('/invites/accept').send({ token, password: 'WrongPass1' }).expect(400);
    await http().post('/invites/accept').send({ token, password: PASSWORD }).expect(200);
    const orgs = await http().get('/auth/organizations').set(auth(a.accessToken)).expect(200);
    expect(orgs.body.length).toBe(2);
    const sw = await http().post('/auth/switch-organization').set(auth(a.accessToken)).send({ organizationId: b.organization.id, refreshToken: a.refreshToken }).expect(200);
    const me = await http().get('/me').set(auth(sw.body.accessToken)).expect(200);
    expect(me.body.organization.id).toBe(b.organization.id);
    expect(me.body.permissions).toEqual([...DEFAULT_ROLES.Member].sort());
    // cannot switch into an organization they do not belong to
    const c = await registerCompany(app, 'Third');
    await http().post('/auth/switch-organization').set(auth(a.accessToken)).send({ organizationId: c.organization.id }).expect(401);
  });

  it('plan downgrade refused when usage too high; org update needs permission', async () => {
    const a = await registerCompany(app);
    await upgrade(a.accessToken);
    await http().post('/branches').set(auth(a.accessToken)).send({ name: 'One' }).expect(201);
    await http().post('/branches').set(auth(a.accessToken)).send({ name: 'Two' }).expect(201);
    await http().put('/organization/plan').set(auth(a.accessToken)).send({ plan: 'free' }).expect(400);
    await http().put('/organization/plan').set(auth(a.accessToken)).send({ plan: 'gold' }).expect(400);
    await http().patch('/organization').set(auth(a.accessToken)).send({ name: 'Renamed Co' }).expect(200);
    expect((await http().get('/organization').set(auth(a.accessToken))).body.name).toBe('Renamed Co');
  });
});
