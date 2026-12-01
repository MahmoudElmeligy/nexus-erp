import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsString, Length } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';

class CreateRoleDto { @IsString() @Length(2, 50) name: string; @IsArray() @ArrayUnique() @IsString({ each: true }) permissions: string[]; }
class SetPermsDto { @IsArray() @ArrayUnique() @IsString({ each: true }) permissions: string[]; }

@ApiTags('rbac') @ApiBearerAuth() @Controller()
export class RbacController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  @Get('permissions') @RequirePermissions('roles:read')
  permissions() { return this.prisma.permission.findMany({ orderBy: { code: 'asc' } }); }

  @Get('roles') @RequirePermissions('roles:read')
  async roles(@CurrentUser() u: AuthUser) {
    const roles = await this.prisma.role.findMany({ where: { organizationId: u.organizationId },
      include: { rolePermissions: { include: { permission: true } } }, orderBy: { name: 'asc' } });
    return roles.map((r) => ({ id: r.id, name: r.name, isSystem: r.isSystem, permissions: r.rolePermissions.map((x) => x.permission.code).sort() }));
  }

  private async permIds(codes: string[]) {
    const found = await this.prisma.permission.findMany({ where: { code: { in: codes } } });
    if (found.length !== codes.length) throw new BadRequestException('Unknown permission code');
    return found.map((p) => p.id);
  }

  /** Find a role only inside the caller's organization (404 otherwise, never leak other tenants). */
  private async ownRole(u: AuthUser, id: string) {
    const role = await this.prisma.role.findFirst({ where: { id, organizationId: u.organizationId } });
    if (!role) throw new NotFoundException('Role not found');
    return role;
  }

  @Post('roles') @RequirePermissions('roles:manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: CreateRoleDto) {
    this.assertCanGrant(u, dto.permissions);
    const ids = await this.permIds(dto.permissions);
    const role = await this.prisma.role.create({ data: { organizationId: u.organizationId, name: dto.name,
      rolePermissions: { create: ids.map((permissionId) => ({ permissionId })) } } });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'role.create', entity: 'role', entityId: role.id });
    return { id: role.id, name: role.name };
  }

  // You cannot hand out a permission you do not have yourself (prevents privilege escalation).
  private assertCanGrant(u: AuthUser, codes: string[]) {
    const extra = codes.filter((c) => !u.permissions.has(c));
    if (extra.length) throw new BadRequestException(`Cannot grant permissions you do not have: ${extra.join(', ')}`);
  }

  @Put('roles/:id/permissions') @RequirePermissions('roles:manage')
  async setPerms(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: SetPermsDto) {
    const role = await this.ownRole(u, id);
    if (role.isSystem) throw new BadRequestException('System roles cannot be edited');
    this.assertCanGrant(u, dto.permissions);
    const ids = await this.permIds(dto.permissions);
    await this.prisma.$transaction([
      this.prisma.rolePermission.deleteMany({ where: { roleId: id } }),
      this.prisma.rolePermission.createMany({ data: ids.map((permissionId) => ({ roleId: id, permissionId })) }),
    ]);
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'role.set_permissions', entity: 'role', entityId: id, metadata: { permissions: dto.permissions } });
  }

  private async assertMember(u: AuthUser, userId: string) {
    const m = await this.prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: u.organizationId, userId } } });
    if (!m) throw new NotFoundException('User not found in your organization');
  }

  @Post('users/:userId/roles/:roleId') @RequirePermissions('users:manage') @HttpCode(204)
  async assign(@CurrentUser() u: AuthUser, @Param('userId') userId: string, @Param('roleId') roleId: string) {
    await this.assertMember(u, userId);
    const role = await this.ownRole(u, roleId);
    const perms = await this.prisma.rolePermission.findMany({ where: { roleId }, include: { permission: true } });
    this.assertCanGrant(u, perms.map((p) => p.permission.code));
    await this.prisma.userRole.upsert({ where: { userId_roleId: { userId, roleId } }, update: {}, create: { userId, roleId, organizationId: u.organizationId } });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'user.assign_role', entity: 'user', entityId: userId, metadata: { role: role.name } });
  }

  @Delete('users/:userId/roles/:roleId') @RequirePermissions('users:manage') @HttpCode(204)
  async unassign(@CurrentUser() u: AuthUser, @Param('userId') userId: string, @Param('roleId') roleId: string) {
    await this.assertMember(u, userId);
    const role = await this.ownRole(u, roleId);
    if (role.name === 'Owner') {
      const owners = await this.prisma.userRole.count({ where: { roleId } });
      if (owners <= 1) throw new BadRequestException('Cannot remove the last Owner');
    }
    await this.prisma.userRole.deleteMany({ where: { userId, roleId, organizationId: u.organizationId } });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'user.unassign_role', entity: 'user', entityId: userId, metadata: { role: role.name } });
  }

  @Get('audit-logs') @RequirePermissions('audit:read')
  audits(@CurrentUser() u: AuthUser) {
    return this.prisma.auditLog.findMany({ where: { organizationId: u.organizationId }, orderBy: { createdAt: 'desc' }, take: 100 });
  }
}
