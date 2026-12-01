import { INestApplication } from '@nestjs/common';
import { createApp, registerCompany, request, PASSWORD, auth } from './helpers';
import { MailService } from '../src/mail/mail.service';

describe('Auth', () => {
  let app: INestApplication; let mail: MailService;
  beforeAll(async () => { ({ app, mail } = await createApp()); });
  afterAll(() => app.close());
  const http = () => request(app.getHttpServer());

  it('registers a company with owner, returns tokens, never returns password hash', async () => {
    const r = await registerCompany(app);
    expect(r.accessToken).toBeDefined(); expect(r.refreshToken).toBeDefined();
    expect(JSON.stringify(r)).not.toMatch(/passwordHash|argon2/);
    const me = await http().get('/me').set(auth(r.accessToken)).expect(200);
    expect(me.body.permissions).toContain('roles:manage');
    expect(me.body.emailVerified).toBe(false);
  });

  it('rejects duplicate email, weak password, unknown fields', async () => {
    const r = await registerCompany(app);
    await http().post('/auth/register').send({ email: r.email, password: PASSWORD, fullName: 'X Y', organizationName: 'Z Co' }).expect(409);
    await http().post('/auth/register').send({ email: 'a@b.com', password: 'weak', fullName: 'X Y', organizationName: 'Z Co' }).expect(400);
    await http().post('/auth/register').send({ email: 'c@d.com', password: PASSWORD, fullName: 'X Y', organizationName: 'Z Co', isAdmin: true }).expect(400);
  });

  it('stores passwords hashed with argon2', async () => {
    const r = await registerCompany(app);
    const { PrismaService } = await import('../src/prisma/prisma.service');
    const u = await app.get(PrismaService).user.findUnique({ where: { email: r.email } });
    expect(u!.passwordHash.startsWith('$argon2')).toBe(true);
  });

  it('logs in, rejects wrong password with a generic message', async () => {
    const r = await registerCompany(app);
    await http().post('/auth/login').send({ email: r.email, password: PASSWORD }).expect(200);
    const bad = await http().post('/auth/login').send({ email: r.email, password: 'Wrong1234' }).expect(401);
    const unknown = await http().post('/auth/login').send({ email: 'nobody@example.com', password: 'Wrong1234' }).expect(401);
    expect(bad.body.message).toBe(unknown.body.message);
  });

  it('locks the account after 5 failed logins', async () => {
    const r = await registerCompany(app);
    for (let i = 0; i < 5; i++) await http().post('/auth/login').send({ email: r.email, password: 'Wrong1234' }).expect(401);
    const res = await http().post('/auth/login').send({ email: r.email, password: PASSWORD }).expect(401);
    expect(res.body.message).toMatch(/locked/i);
  });

  it('protects routes: no token, garbage token, tampered token', async () => {
    await http().get('/me').expect(401);
    await http().get('/me').set(auth('garbage')).expect(401);
    const r = await registerCompany(app);
    const tampered = r.accessToken.slice(0, -3) + 'abc';
    await http().get('/me').set(auth(tampered)).expect(401);
  });

  it('rotates refresh tokens and detects reuse (revokes the whole family)', async () => {
    const r = await registerCompany(app);
    const first = await http().post('/auth/refresh').send({ refreshToken: r.refreshToken }).expect(200);
    expect(first.body.refreshToken).not.toBe(r.refreshToken);
    // Reusing the OLD token = theft signal
    await http().post('/auth/refresh').send({ refreshToken: r.refreshToken }).expect(401);
    // ...and now even the NEW token is dead
    await http().post('/auth/refresh').send({ refreshToken: first.body.refreshToken }).expect(401);
  });

  it('only one of two concurrent refreshes with the same token wins', async () => {
    const r = await registerCompany(app);
    const [a, b] = await Promise.all([
      http().post('/auth/refresh').send({ refreshToken: r.refreshToken }),
      http().post('/auth/refresh').send({ refreshToken: r.refreshToken }) ]);
    expect([a.status, b.status].sort()).toEqual([200, 401]);
  });

  it('works with the httpOnly refresh cookie', async () => {
    const r = await registerCompany(app);
    const login = await http().post('/auth/login').send({ email: r.email, password: PASSWORD }).expect(200);
    const cookie = login.headers['set-cookie'][0];
    expect(cookie).toMatch(/HttpOnly/i); expect(cookie).toMatch(/SameSite=Strict/i);
    await http().post('/auth/refresh').set('Cookie', cookie).send({}).expect(200);
  });

  it('logout revokes the refresh token', async () => {
    const r = await registerCompany(app);
    await http().post('/auth/logout').send({ refreshToken: r.refreshToken }).expect(204);
    await http().post('/auth/refresh').send({ refreshToken: r.refreshToken }).expect(401);
  });

  it('lists and revokes sessions (own only)', async () => {
    const r = await registerCompany(app);
    const l2 = await http().post('/auth/login').send({ email: r.email, password: PASSWORD }).expect(200);
    const sessions = await http().get('/auth/sessions').set(auth(r.accessToken)).expect(200);
    expect(sessions.body.length).toBe(2);
    await http().delete(`/auth/sessions/${sessions.body[0].id}`).set(auth(r.accessToken)).expect(204);
    const other = await registerCompany(app, 'Other');
    await http().delete(`/auth/sessions/${sessions.body[1].id}`).set(auth(other.accessToken)).expect(400);
    expect(l2.body.accessToken).toBeDefined();
  });

  it('verifies email with a one-time token', async () => {
    const r = await registerCompany(app);
    const token = [...mail.outbox].reverse().find((m) => m.to === r.email)!.token;
    await http().post('/auth/verify-email').send({ token }).expect(204);
    const me = await http().get('/me').set(auth(r.accessToken)).expect(200);
    expect(me.body.emailVerified).toBe(true);
    await http().post('/auth/verify-email').send({ token }).expect(400); // single use
  });

  it('resets password, kills old sessions, token is single use', async () => {
    const r = await registerCompany(app);
    await http().post('/auth/forgot-password').send({ email: r.email }).expect(204);
    await http().post('/auth/forgot-password').send({ email: 'ghost@example.com' }).expect(204); // no enumeration
    const token = [...mail.outbox].reverse().find((m) => m.to === r.email && /Reset/.test(m.subject))!.token;
    await http().post('/auth/reset-password').send({ token, newPassword: 'NewPassw0rd' }).expect(204);
    await http().post('/auth/reset-password').send({ token, newPassword: 'NewPassw0rd2' }).expect(400);
    await http().post('/auth/refresh').send({ refreshToken: r.refreshToken }).expect(401);
    await http().post('/auth/login').send({ email: r.email, password: PASSWORD }).expect(401);
    await http().post('/auth/login').send({ email: r.email, password: 'NewPassw0rd' }).expect(200);
  });
});
