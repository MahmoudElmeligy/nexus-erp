import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Param, Patch, Post, Put, Delete, NotFoundException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { PLANS } from '../common/permissions';

class UpdateOrgDto { @IsOptional() @IsString() @Length(2, 100) name?: string; }
class PlanDto { @IsIn(Object.keys(PLANS)) plan: string; }
class BranchDto { @IsString() @Length(2, 100) name: string; @IsOptional() @IsString() @Length(1, 100) city?: string; @IsOptional() @IsString() @Length(1, 200) address?: string; }
class BranchUpdateDto { @IsOptional() @IsString() @Length(2, 100) name?: string; @IsOptional() @IsString() @Length(1, 100) city?: string; @IsOptional() @IsString() @Length(1, 200) address?: string; }
class DeptDto { @IsString() @Length(2, 100) name: string; @IsOptional() @IsString() branchId?: string; }
class DeptUpdateDto { @IsOptional() @IsString() @Length(2, 100) name?: string; @IsOptional() @IsString() branchId?: string; }

@ApiTags('organization') @ApiBearerAuth() @Controller()
export class OrganizationsController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  @Get('organization') @RequirePermissions('organization:read')
  async get(@CurrentUser() u: AuthUser) {
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: u.organizationId } });
    const [members, branches] = await Promise.all([
      this.prisma.organizationMember.count({ where: { organizationId: org.id } }),
      this.prisma.branch.count({ where: { organizationId: org.id, deletedAt: null } })]);
    return { id: org.id, name: org.name, slug: org.slug, plan: org.plan, limits: JSON.parse(JSON.stringify(PLANS[org.plan], (_k, v) => (v === Infinity ? 'unlimited' : v))), usage: { members, branches } };
  }

  @Patch('organization') @RequirePermissions('organization:manage')
  async update(@CurrentUser() u: AuthUser, @Body() dto: UpdateOrgDto) {
    const org = await this.prisma.organization.update({ where: { id: u.organizationId }, data: dto });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'organization.update', metadata: dto });
    return { id: org.id, name: org.name };
  }

  /** No payments yet: plan change is a plain switch. Downgrades are refused if current usage exceeds the new limits. */
  @Put('organization/plan') @RequirePermissions('organization:manage')
  async plan(@CurrentUser() u: AuthUser, @Body() dto: PlanDto) {
    const lim = PLANS[dto.plan];
    const [members, branches] = await Promise.all([
      this.prisma.organizationMember.count({ where: { organizationId: u.organizationId } }),
      this.prisma.branch.count({ where: { organizationId: u.organizationId, deletedAt: null } })]);
    if (members > lim.members || branches > lim.branches) throw new BadRequestException('Current usage exceeds the limits of that plan');
    await this.prisma.organization.update({ where: { id: u.organizationId }, data: { plan: dto.plan } });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'organization.plan', metadata: { plan: dto.plan } });
    return { plan: dto.plan };
  }

  // ---------- branches ----------
  @Get('branches') @RequirePermissions('branches:read')
  branches(@CurrentUser() u: AuthUser) { return this.prisma.branch.findMany({ where: { organizationId: u.organizationId, deletedAt: null }, orderBy: { createdAt: 'asc' } }); }

  @Post('branches') @RequirePermissions('branches:manage')
  async createBranch(@CurrentUser() u: AuthUser, @Body() dto: BranchDto) {
    // Serializable transaction so two parallel requests cannot both slip under the plan limit.
    const b = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.findUniqueOrThrow({ where: { id: u.organizationId } });
      const count = await tx.branch.count({ where: { organizationId: org.id, deletedAt: null } });
      if (count >= PLANS[org.plan].branches) throw new ForbiddenException(`Your ${org.plan} plan allows ${PLANS[org.plan].branches} branch(es). Upgrade to add more.`);
      return tx.branch.create({ data: { ...dto, organizationId: org.id } });
    }, { isolationLevel: 'Serializable' });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'branch.create', entity: 'branch', entityId: b.id });
    return b;
  }

  private async ownBranch(u: AuthUser, id: string) {
    const b = await this.prisma.branch.findFirst({ where: { id, organizationId: u.organizationId, deletedAt: null } });
    if (!b) throw new NotFoundException('Branch not found');
    return b;
  }

  @Patch('branches/:id') @RequirePermissions('branches:manage')
  async updateBranch(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: BranchUpdateDto) {
    await this.ownBranch(u, id);
    return this.prisma.branch.update({ where: { id }, data: dto });
  }

  @Delete('branches/:id') @RequirePermissions('branches:manage') @HttpCode(204)
  async deleteBranch(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.ownBranch(u, id);
    // Soft delete: the row stays for history, but it is hidden from every list.
    await this.prisma.branch.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'branch.delete', entity: 'branch', entityId: id });
  }

  // ---------- departments ----------
  @Get('departments') @RequirePermissions('departments:read')
  departments(@CurrentUser() u: AuthUser) { return this.prisma.department.findMany({ where: { organizationId: u.organizationId, deletedAt: null }, orderBy: { createdAt: 'asc' } }); }

  @Post('departments') @RequirePermissions('departments:manage')
  async createDept(@CurrentUser() u: AuthUser, @Body() dto: DeptDto) {
    if (dto.branchId) await this.ownBranch(u, dto.branchId);
    return this.prisma.department.create({ data: { ...dto, organizationId: u.organizationId } });
  }

  private async ownDept(u: AuthUser, id: string) {
    const d = await this.prisma.department.findFirst({ where: { id, organizationId: u.organizationId, deletedAt: null } });
    if (!d) throw new NotFoundException('Department not found');
    return d;
  }

  @Patch('departments/:id') @RequirePermissions('departments:manage')
  async updateDept(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: DeptUpdateDto) {
    await this.ownDept(u, id);
    if (dto.branchId) await this.ownBranch(u, dto.branchId);
    return this.prisma.department.update({ where: { id }, data: dto });
  }

  @Delete('departments/:id') @RequirePermissions('departments:manage') @HttpCode(204)
  async deleteDept(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.ownDept(u, id);
    await this.prisma.department.update({ where: { id }, data: { deletedAt: new Date() } });
  }
}
