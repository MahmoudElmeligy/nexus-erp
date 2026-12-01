import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDateString, IsEmail, IsInt, IsNumber, IsOptional, IsString, Length, Max, Min } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';

class EmployeeDto {
  @IsString() @Length(2, 100) fullName: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @Length(1, 100) jobTitle?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) salary?: number;
  @IsOptional() @IsDateString() hiredAt?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() departmentId?: string;
}
class EmployeeUpdateDto {
  @IsOptional() @IsString() @Length(2, 100) fullName?: string;
  @IsOptional() @IsEmail() email?: string;
  @IsOptional() @IsString() @Length(1, 100) jobTitle?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) salary?: number;
  @IsOptional() @IsDateString() hiredAt?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() departmentId?: string;
}
class ListQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsString() search?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() departmentId?: string;
}

@ApiTags('employees') @ApiBearerAuth() @Controller('employees')
export class EmployeesController {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  /** Every foreign id sent by the client must belong to the caller's own organization. */
  private async checkRefs(u: AuthUser, d: { branchId?: string; departmentId?: string }) {
    if (d.branchId && !(await this.prisma.branch.findFirst({ where: { id: d.branchId, organizationId: u.organizationId, deletedAt: null } }))) throw new NotFoundException('Branch not found');
    if (d.departmentId && !(await this.prisma.department.findFirst({ where: { id: d.departmentId, organizationId: u.organizationId, deletedAt: null } }))) throw new NotFoundException('Department not found');
  }
  private view(e: any, canSeeSalary: boolean) { const { salary, ...rest } = e; return canSeeSalary ? { ...rest, salary: salary === null ? null : Number(salary) } : rest; }

  @Get() @RequirePermissions('employees:read')
  async list(@CurrentUser() u: AuthUser, @Query() q: ListQuery) {
    const page = q.page ?? 1, pageSize = q.pageSize ?? 20;
    const where: any = { organizationId: u.organizationId, deletedAt: null, ...(q.branchId && { branchId: q.branchId }), ...(q.departmentId && { departmentId: q.departmentId }),
      ...(q.search && { OR: [{ fullName: { contains: q.search, mode: 'insensitive' } }, { email: { contains: q.search, mode: 'insensitive' } }] }) };
    const [items, total] = await Promise.all([
      this.prisma.employee.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.employee.count({ where })]);
    const sal = u.permissions.has('employees:manage');
    return { items: items.map((e) => this.view(e, sal)), total, page, pageSize };
  }

  @Post() @RequirePermissions('employees:manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: EmployeeDto) {
    await this.checkRefs(u, dto);
    const e = await this.prisma.employee.create({ data: { ...dto, hiredAt: dto.hiredAt ? new Date(dto.hiredAt) : undefined, organizationId: u.organizationId } });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'employee.create', entity: 'employee', entityId: e.id });
    return this.view(e, true);
  }

  private async own(u: AuthUser, id: string) {
    const e = await this.prisma.employee.findFirst({ where: { id, organizationId: u.organizationId, deletedAt: null } });
    if (!e) throw new NotFoundException('Employee not found');
    return e;
  }

  @Get(':id') @RequirePermissions('employees:read')
  async get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.view(await this.own(u, id), u.permissions.has('employees:manage')); }

  @Patch(':id') @RequirePermissions('employees:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: EmployeeUpdateDto) {
    await this.own(u, id); await this.checkRefs(u, dto);
    const e = await this.prisma.employee.update({ where: { id }, data: { ...dto, hiredAt: dto.hiredAt ? new Date(dto.hiredAt) : undefined } });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'employee.update', entity: 'employee', entityId: id });
    return this.view(e, true);
  }

  @Delete(':id') @RequirePermissions('employees:manage') @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.own(u, id);
    await this.prisma.employee.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'employee.delete', entity: 'employee', entityId: id });
  }
}
