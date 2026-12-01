import { DEFAULT_ROLES } from '../src/common/permissions';
import { INestApplication } from '@nestjs/common';
import { createApp, registerCompany, request, auth } from './helpers';
import { PrismaService } from '../src/prisma/prisma.service';

describe('RBAC and tenant isolation', () => {
  let app: INestApplication; let prisma: PrismaService;
  beforeAll(async () => { ({ app } = await createApp()); prisma = app.get(PrismaService); });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());

  async function addMember(orgId: string, roleName: string) {
    const u = await prisma.user.create({ data: { email: `m${Date.now()}${Math.random()}@x.com`, passwordHash: 'x', fullName: 'Member' } });
    await prisma.organizationMember.create({ data: { organizationId: orgId, userId: u.id } });
    const role = await prisma.role.findFirstOrThrow({ where: { organizationId: orgId, name: roleName } });
    await prisma.userRole.create({ data: { userId: u.id, roleId: role.id, organizationId: orgId } });
    const { JwtService } = await import('@nestjs/jwt');
    const token = await app.get(JwtService).signAsync({ sub: u.id, org: orgId });
    return { id: u.id, token };
  }

  it('creates default roles per company with correct permissions', async () => {
    const a = await registerCompany(app);
    const roles = await http().get('/roles').set(auth(a.accessToken)).expect(200);
    expect(roles.body.map((r: any) => r.name).sort()).toEqual(['Admin', 'Member', 'Owner']);
    const member = roles.body.find((r: any) => r.name === 'Member');
    expect(member.permissions).toEqual([...DEFAULT_ROLES.Member].sort());
  });

  it('Member is forbidden (403) from admin endpoints, Admin allowed', async () => {
    const a = await registerCompany(app);
    const m = await addMember(a.organization.id, 'Member');
    await http().get('/roles').set(auth(m.token)).expect(403);
    await http().get('/users').set(auth(m.token)).expect(403);
    await http().get('/me').set(auth(m.token)).expect(200);
    const adm = await addMember(a.organization.id, 'Admin');
    await http().get('/users').set(auth(adm.token)).expect(200);
    await http().post('/roles').set(auth(adm.token)).send({ name: 'X', permissions: [] }).expect(403);
  });

  it('company A cannot see company B users, roles or audit logs', async () => {
    const a = await registerCompany(app, 'A Co'); const b = await registerCompany(app, 'B Co');
    const usersA = await http().get('/users').set(auth(a.accessToken)).expect(200);
    expect(usersA.body.map((u: any) => u.email)).toEqual([a.email]);
    const rolesB = await http().get('/roles').set(auth(b.accessToken)).expect(200);
    const logsA = await http().get('/audit-logs').set(auth(a.accessToken)).expect(200);
    expect(logsA.body.every((l: any) => l.organizationId === a.organization.id)).toBe(true);
    // A tries to use B's role ids and B's user id
    const bOwnerRole = rolesB.body.find((r: any) => r.name === 'Owner').id;
    await http().put(`/roles/${bOwnerRole}/permissions`).set(auth(a.accessToken)).send({ permissions: [] }).expect(404);
    await http().post(`/users/${b.user.id}/roles/${bOwnerRole}`).set(auth(a.accessToken)).expect(404);
    const rolesA = await http().get('/roles').set(auth(a.accessToken));
    const aMember = rolesA.body.find((r: any) => r.name === 'Member').id;
    await http().post(`/users/${b.user.id}/roles/${aMember}`).set(auth(a.accessToken)).expect(404);
  });

  it('custom role: create, assign, change takes effect immediately, unassign', async () => {
    const a = await registerCompany(app);
    const m = await addMember(a.organization.id, 'Member');
    const role = await http().post('/roles').set(auth(a.accessToken)).send({ name: 'Auditor', permissions: ['audit:read'] }).expect(201);
    await http().get('/audit-logs').set(auth(m.token)).expect(403);
    await http().post(`/users/${m.id}/roles/${role.body.id}`).set(auth(a.accessToken)).expect(204);
    await http().get('/audit-logs').set(auth(m.token)).expect(200);
    await http().put(`/roles/${role.body.id}/permissions`).set(auth(a.accessToken)).send({ permissions: [] }).expect(200);
    await http().get('/audit-logs').set(auth(m.token)).expect(403);
    await http().delete(`/users/${m.id}/roles/${role.body.id}`).set(auth(a.accessToken)).expect(204);
  });

  it('blocks privilege escalation and unknown permissions, protects system roles', async () => {
    const a = await registerCompany(app);
    const adm = await addMember(a.organization.id, 'Admin');
    // give admin roles:manage via a custom role created by owner
    const r = await http().post('/roles').set(auth(a.accessToken)).send({ name: 'RoleMgr', permissions: ['roles:read', 'roles:manage', 'users:manage'] }).expect(201);
    await http().post(`/users/${adm.id}/roles/${r.body.id}`).set(auth(a.accessToken)).expect(204);
    // admin lacks organization:manage so cannot grant it
    await http().post('/roles').set(auth(adm.token)).send({ name: 'Sneaky', permissions: ['organization:manage'] }).expect(400);
    await http().post('/roles').set(auth(a.accessToken)).send({ name: 'Bad', permissions: ['nope:nope'] }).expect(400);
    const roles = await http().get('/roles').set(auth(a.accessToken));
    const owner = roles.body.find((x: any) => x.name === 'Owner');
    await http().put(`/roles/${owner.id}/permissions`).set(auth(a.accessToken)).send({ permissions: [] }).expect(400);
  });

  it('cannot remove the last Owner', async () => {
    const a = await registerCompany(app);
    const roles = await http().get('/roles').set(auth(a.accessToken));
    const owner = roles.body.find((x: any) => x.name === 'Owner').id;
    await http().delete(`/users/${a.user.id}/roles/${owner}`).set(auth(a.accessToken)).expect(400);
  });

  it('records audit logs for role changes', async () => {
    const a = await registerCompany(app);
    await http().post('/roles').set(auth(a.accessToken)).send({ name: 'Temp', permissions: [] }).expect(201);
    const logs = await http().get('/audit-logs').set(auth(a.accessToken)).expect(200);
    expect(logs.body.map((l: any) => l.action)).toEqual(expect.arrayContaining(['auth.register', 'role.create']));
  });

  it('a deleted/removed member token stops working immediately', async () => {
    const a = await registerCompany(app);
    const m = await addMember(a.organization.id, 'Member');
    await http().get('/me').set(auth(m.token)).expect(200);
    await prisma.organizationMember.deleteMany({ where: { userId: m.id } });
    await http().get('/me').set(auth(m.token)).expect(401);
  });

  it('health endpoint is public and hits the DB', async () => {
    await http().get('/health').expect(200);
  });
});
