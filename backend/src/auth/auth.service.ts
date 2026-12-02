import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { MailService } from '../mail/mail.service';
import { DEFAULT_ROLES, PERMISSIONS } from '../common/permissions';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const newToken = () => randomBytes(48).toString('base64url');
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

export interface ReqMeta { ip?: string; userAgent?: string; }

@Injectable()
export class AuthService {
  constructor(private prisma: PrismaService, private jwt: JwtService, private audit: AuditService, private mail: MailService) {}

  private get refreshTtlMs() { return Number(process.env.REFRESH_TTL_DAYS ?? 30) * 86400_000; }

  private slugify(name: string) {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'company';
    return `${base}-${randomBytes(3).toString('hex')}`;
  }

  async register(dto: { email: string; password: string; fullName: string; organizationName: string }, meta: ReqMeta) {
    const email = dto.email.toLowerCase();
    if (await this.prisma.user.findUnique({ where: { email } })) throw new ConflictException('Email already registered');
    const passwordHash = await argon2.hash(dto.password);

    // One transaction: a company never exists without its owner and roles.
    const { user, org, verifyToken } = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { email, passwordHash, fullName: dto.fullName } });
      const org = await tx.organization.create({ data: { name: dto.organizationName, slug: this.slugify(dto.organizationName) } });
      await tx.organizationMember.create({ data: { organizationId: org.id, userId: user.id } });

      await this.ensurePermissions(tx);
      const perms = await tx.permission.findMany();
      const byCode = new Map(perms.map((p) => [p.code, p.id]));
      let ownerRoleId = '';
      for (const [name, codes] of Object.entries(DEFAULT_ROLES)) {
        const role = await tx.role.create({
          data: { organizationId: org.id, name, isSystem: true,
            rolePermissions: { create: codes.map((c) => ({ permissionId: byCode.get(c)! })) } },
        });
        if (name === 'Owner') ownerRoleId = role.id;
      }
      await tx.userRole.create({ data: { userId: user.id, roleId: ownerRoleId, organizationId: org.id } });

      const verifyToken = newToken();
      await tx.oneTimeToken.create({ data: { userId: user.id, purpose: 'verify_email', tokenHash: sha256(verifyToken), expiresAt: new Date(Date.now() + 24 * 3600_000) } });
      return { user, org, verifyToken };
    });

    this.mail.send(email, 'Verify your Nexus ERP email', verifyToken);
    await this.audit.log({ organizationId: org.id, userId: user.id, action: 'auth.register', ip: meta.ip });
    const tokens = await this.issueTokens(user.id, org.id, meta);
    return { user: this.publicUser(user), organization: { id: org.id, name: org.name, slug: org.slug }, ...tokens };
  }

  private async ensurePermissions(tx: any) {
    for (const [code, description] of Object.entries(PERMISSIONS)) {
      await tx.permission.upsert({ where: { code }, update: {}, create: { code, description } });
    }
  }

  async login(email: string, password: string, meta: ReqMeta) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    // Same error for unknown email and wrong password: do not reveal which emails exist.
    const bad = new UnauthorizedException('Invalid email or password');
    if (!user || user.deletedAt) { await argon2.hash(password).catch(() => 0); throw bad; }
    if (user.lockedUntil && user.lockedUntil > new Date() && !(process.env.DEMO_MODE === 'true' && user.email === (process.env.DEMO_EMAIL ?? 'demo@nexus-erp-demo.dev').toLowerCase())) throw new UnauthorizedException('Account temporarily locked. Try again later.');
    if (!(await argon2.verify(user.passwordHash, password))) {
      const failed = user.failedLogins + 1;
      // Demo account is never locked out by strangers' wrong guesses (the per-IP throttle still applies).
      if (process.env.DEMO_MODE === 'true' && user.email === (process.env.DEMO_EMAIL ?? 'demo@nexus-erp-demo.dev').toLowerCase()) throw bad;
      await this.prisma.user.update({ where: { id: user.id }, data: failed >= MAX_FAILED
        ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } : { failedLogins: failed } });
      await this.audit.log({ userId: user.id, action: 'auth.login_failed', ip: meta.ip });
      throw bad;
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });
    const member = await this.prisma.organizationMember.findFirst({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } });
    if (!member) throw new UnauthorizedException('User has no organization');
    await this.audit.log({ organizationId: member.organizationId, userId: user.id, action: 'auth.login', ip: meta.ip });
    return { user: this.publicUser(user), ...(await this.issueTokens(user.id, member.organizationId, meta)) };
  }

  private async issueTokens(userId: string, organizationId: string, meta: ReqMeta, familyId: string = randomUUID()) {
    const accessToken = await this.jwt.signAsync({ sub: userId, org: organizationId });
    const refreshToken = newToken();
    const row = await this.prisma.refreshToken.create({ data: {
      userId, organizationId, familyId, tokenHash: sha256(refreshToken),
      userAgent: meta.userAgent?.slice(0, 255), ip: meta.ip, expiresAt: new Date(Date.now() + this.refreshTtlMs) } });
    return { accessToken, refreshToken, sessionId: row.id, expiresIn: Number(process.env.ACCESS_TTL_SECONDS ?? 900) };
  }

  /**
   * Refresh token rotation: each refresh token works ONCE. Using it returns a new pair.
   * If an OLD (already used) token shows up again, someone copied it, so we revoke the whole family.
   */
  async refresh(token: string | undefined, meta: ReqMeta) {
    if (!token) throw new UnauthorizedException('Missing refresh token');
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!row) throw new UnauthorizedException('Invalid refresh token');
    if (row.revokedAt) {
      await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.log({ organizationId: row.organizationId, userId: row.userId, action: 'auth.refresh_reuse_detected', ip: meta.ip });
      throw new UnauthorizedException('Refresh token reuse detected. Please log in again.');
    }
    if (row.expiresAt < new Date()) throw new UnauthorizedException('Refresh token expired');

    // Atomic claim: only one concurrent request can flip revokedAt from null.
    const claimed = await this.prisma.refreshToken.updateMany({ where: { id: row.id, revokedAt: null }, data: { revokedAt: new Date(), lastUsedAt: new Date() } });
    if (claimed.count !== 1) throw new UnauthorizedException('Refresh token already used');
    const next = await this.issueTokens(row.userId, row.organizationId, meta, row.familyId);
    await this.prisma.refreshToken.update({ where: { id: row.id }, data: { replacedById: next.sessionId } });
    return next;
  }

  /** Move to another organization the user belongs to: new tokens scoped to that organization. */
  async switchOrg(userId: string, organizationId: string, currentRefresh: string | undefined, meta: ReqMeta) {
    const m = await this.prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } } });
    if (!m) throw new UnauthorizedException('Not a member of that organization');
    await this.logout(currentRefresh);
    return this.issueTokens(userId, organizationId, meta);
  }

  listOrganizations(userId: string) {
    return this.prisma.organizationMember.findMany({ where: { userId }, select: { organization: { select: { id: true, name: true } } } }).then((r) => r.map((x) => x.organization));
  }

  async logout(token: string | undefined) {
    if (!token) return;
    const row = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (row) await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  listSessions(userId: string, organizationId: string) {
    return this.prisma.refreshToken.findMany({
      where: { userId, organizationId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, userAgent: true, ip: true, createdAt: true, lastUsedAt: true }, orderBy: { createdAt: 'desc' } });
  }

  async revokeSession(userId: string, sessionId: string) {
    // userId in the filter: you can only revoke your own sessions.
    const row = await this.prisma.refreshToken.findFirst({ where: { id: sessionId, userId } });
    if (!row) throw new BadRequestException('Session not found');
    await this.prisma.refreshToken.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async verifyEmail(token: string) {
    const row = await this.consumeToken(token, 'verify_email');
    await this.prisma.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: new Date() } });
  }

  async requestPasswordReset(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user) return; // always same response
    if (process.env.DEMO_MODE === 'true' && user.email === (process.env.DEMO_EMAIL ?? 'demo@nexus-erp-demo.dev').toLowerCase()) return; // demo account: no reset tokens
    const token = newToken();
    await this.prisma.oneTimeToken.create({ data: { userId: user.id, purpose: 'reset_password', tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3600_000) } });
    this.mail.send(user.email, 'Reset your Nexus ERP password', token);
  }

  async resetPassword(token: string, newPassword: string) {
    const row = await this.consumeToken(token, 'reset_password');
    if (process.env.DEMO_MODE === 'true') {
      const u = await this.prisma.user.findUnique({ where: { id: row.userId } });
      if (u?.email === (process.env.DEMO_EMAIL ?? 'demo@nexus-erp-demo.dev').toLowerCase()) throw new BadRequestException('Invalid or expired token');
    }
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: row.userId }, data: { passwordHash: await argon2.hash(newPassword), failedLogins: 0, lockedUntil: null } }),
      // Password changed: kill every session.
      this.prisma.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.log({ userId: row.userId, action: 'auth.password_reset' });
  }

  private async consumeToken(token: string, purpose: string) {
    const row = await this.prisma.oneTimeToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!row || row.purpose !== purpose || row.usedAt || row.expiresAt < new Date()) throw new BadRequestException('Invalid or expired token');
    const claimed = await this.prisma.oneTimeToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (claimed.count !== 1) throw new BadRequestException('Invalid or expired token');
    return row;
  }

  publicUser(u: { id: string; email: string; fullName: string; emailVerifiedAt: Date | null }) {
    return { id: u.id, email: u.email, fullName: u.fullName, emailVerified: !!u.emailVerifiedAt };
  }
}
