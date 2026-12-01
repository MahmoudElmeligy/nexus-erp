import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, Length, Matches } from 'class-validator';
import * as argon2 from 'argon2';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { MailService } from '../mail/mail.service';
import { AuthUser, CurrentUser, Public, RequirePermissions } from '../common/decorators';
import { PLANS } from '../common/permissions';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
class InviteDto { @IsEmail() email: string; @IsString() roleId: string; }
class AcceptDto {
  @IsString() @Length(10, 200) token: string;
  @IsOptional() @IsString() @Length(2, 100) fullName?: string;
  @IsString() @Length(8, 72) password: string;
}

@ApiTags('invites') @Controller()
export class InvitesController {
  constructor(private prisma: PrismaService, private audit: AuditService, private mail: MailService) {}

  @ApiBearerAuth() @Get('invites') @RequirePermissions('invites:manage')
  list(@CurrentUser() u: AuthUser) {
    return this.prisma.invite.findMany({ where: { organizationId: u.organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true, email: true, roleId: true, expiresAt: true, createdAt: true }, orderBy: { createdAt: 'desc' } });
  }

  @ApiBearerAuth() @Post('invites') @RequirePermissions('invites:manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: InviteDto) {
    const email = dto.email.toLowerCase();
    const role = await this.prisma.role.findFirst({ where: { id: dto.roleId, organizationId: u.organizationId }, include: { rolePermissions: { include: { permission: true } } } });
    if (!role) throw new NotFoundException('Role not found');
    // Cannot invite someone into a role more powerful than yourself.
    const extra = role.rolePermissions.map((r) => r.permission.code).filter((c) => !u.permissions.has(c));
    if (extra.length) throw new BadRequestException(`Cannot invite into a role with permissions you do not have: ${extra.join(', ')}`);
    const token = randomBytes(32).toString('base64url');
    await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({ where: { id: u.organizationId } });
      const existing = await tx.user.findUnique({ where: { email }, include: { memberships: { where: { organizationId: org.id } } } });
      if (existing?.memberships.length) throw new ConflictException('User is already a member');
      const members = await tx.organizationMember.count({ where: { organizationId: org.id } });
      const pending = await tx.invite.count({ where: { organizationId: org.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } } });
      if (members + pending >= PLANS[org.plan].members) throw new ForbiddenException(`Your ${org.plan} plan allows ${PLANS[org.plan].members} members including pending invites. Upgrade to add more.`);
      await tx.invite.updateMany({ where: { organizationId: org.id, email, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
      await tx.invite.create({ data: { organizationId: org.id, email, roleId: role.id, invitedById: u.userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 7 * 86400_000) } });
    }, { isolationLevel: 'Serializable' });
    this.mail.send(email, 'You are invited to Nexus ERP', token);
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'invite.create', metadata: { email, role: role.name } });
    return { email };
  }

  @ApiBearerAuth() @Delete('invites/:id') @RequirePermissions('invites:manage') @HttpCode(204)
  async revoke(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const r = await this.prisma.invite.updateMany({ where: { id, organizationId: u.organizationId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!r.count) throw new NotFoundException('Invite not found');
  }

  /** Public. New email: creates the account. Existing email: must prove ownership with the account password. */
  @Public() @Post('invites/accept') @HttpCode(200)
  async accept(@Body() dto: AcceptDto) {
    const inv = await this.prisma.invite.findUnique({ where: { tokenHash: sha256(dto.token) } });
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw new BadRequestException('Invalid or expired invite');
    let user = await this.prisma.user.findUnique({ where: { email: inv.email } });
    if (user) {
      if (!(await argon2.verify(user.passwordHash, dto.password))) throw new BadRequestException('Invalid or expired invite');
    } else {
      if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,72}$/.test(dto.password)) throw new BadRequestException('Password must be 8-72 chars with upper, lower and a digit');
      if (!dto.fullName) throw new BadRequestException('fullName is required for new accounts');
    }
    const passwordHash = user ? '' : await argon2.hash(dto.password);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.invite.updateMany({ where: { id: inv.id, acceptedAt: null, revokedAt: null }, data: { acceptedAt: new Date() } });
      if (claimed.count !== 1) throw new BadRequestException('Invalid or expired invite');
      // Plan limit rechecked at acceptance time.
      const org = await tx.organization.findUniqueOrThrow({ where: { id: inv.organizationId } });
      if (await tx.organizationMember.count({ where: { organizationId: org.id } }) >= PLANS[org.plan].members) throw new ForbiddenException('Organization plan member limit reached');
      if (!user) user = await tx.user.create({ data: { email: inv.email, passwordHash, fullName: dto.fullName!, emailVerifiedAt: new Date() } }); // invite link proves email
      await tx.organizationMember.create({ data: { organizationId: org.id, userId: user.id } });
      await tx.userRole.create({ data: { userId: user.id, roleId: inv.roleId, organizationId: org.id } });
    });
    await this.audit.log({ organizationId: inv.organizationId, userId: user!.id, action: 'invite.accept' });
    return { ok: true, email: inv.email };
  }
}
