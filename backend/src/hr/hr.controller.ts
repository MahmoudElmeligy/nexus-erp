import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { FinanceService } from '../finance/finance.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';

class CheckDto { @IsString() employeeId: string; }
class LeaveDto { @IsString() employeeId: string; @IsIn(['ANNUAL', 'SICK', 'UNPAID']) type: string; @IsDateString() startDate: string; @IsDateString() endDate: string; }
class RunDto { @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) period: string; }
class MonthQuery { @IsOptional() @Matches(/^\d{4}-(0[1-9]|1[0-2])$/) period?: string; @IsOptional() @IsString() employeeId?: string; }

const dayOf = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const daysBetween = (a: Date, b: Date) => Math.round((b.getTime() - a.getTime()) / 86400000) + 1;
const n = (d: any) => (d === null || d === undefined ? d : Number(d));

@ApiTags('hr') @ApiBearerAuth() @Controller()
export class HrController {
  constructor(private prisma: PrismaService, private audit: AuditService, private fin: FinanceService) {}

  private async emp(u: AuthUser, id: string) {
    const e = await this.prisma.employee.findFirst({ where: { id, organizationId: u.organizationId, deletedAt: null } });
    if (!e) throw new NotFoundException('Employee not found');
    return e;
  }

  // ---------- attendance (one row per employee per day, enforced by a unique index) ----------
  @Post('attendance/check-in') @RequirePermissions('attendance:manage')
  async checkIn(@CurrentUser() u: AuthUser, @Body() dto: CheckDto) {
    await this.emp(u, dto.employeeId);
    const now = new Date();
    try { return await this.prisma.attendance.create({ data: { organizationId: u.organizationId, employeeId: dto.employeeId, day: dayOf(now), checkIn: now } }); }
    catch (e: any) { if (e.code === 'P2002') throw new BadRequestException('Already checked in today'); throw e; }
  }

  @Post('attendance/check-out') @RequirePermissions('attendance:manage') @HttpCode(200)
  async checkOut(@CurrentUser() u: AuthUser, @Body() dto: CheckDto) {
    await this.emp(u, dto.employeeId);
    const r = await this.prisma.attendance.updateMany({ where: { organizationId: u.organizationId, employeeId: dto.employeeId, day: dayOf(new Date()), checkOut: null }, data: { checkOut: new Date() } });
    if (!r.count) throw new BadRequestException('No open check-in for today');
    return this.prisma.attendance.findFirst({ where: { employeeId: dto.employeeId, day: dayOf(new Date()) } });
  }

  @Get('attendance') @RequirePermissions('attendance:manage')
  attendance(@CurrentUser() u: AuthUser, @Query() q: MonthQuery) {
    return this.prisma.attendance.findMany({ where: { organizationId: u.organizationId, ...(q.employeeId && { employeeId: q.employeeId }) }, orderBy: { day: 'desc' }, take: 200 });
  }

  // ---------- leaves ----------
  @Post('leaves') @RequirePermissions('leaves:request')
  async requestLeave(@CurrentUser() u: AuthUser, @Body() dto: LeaveDto) {
    await this.emp(u, dto.employeeId);
    const start = dayOf(new Date(dto.startDate)), end = dayOf(new Date(dto.endDate));
    if (end < start) throw new BadRequestException('End date is before start date');
    const clash = await this.prisma.leave.findFirst({ where: { organizationId: u.organizationId, employeeId: dto.employeeId, status: { in: ['PENDING', 'APPROVED'] }, startDate: { lte: end }, endDate: { gte: start } } });
    if (clash) throw new BadRequestException('Overlaps another leave request');
    return this.prisma.leave.create({ data: { organizationId: u.organizationId, employeeId: dto.employeeId, type: dto.type, startDate: start, endDate: end, days: daysBetween(start, end) } });
  }

  @Get('leaves') @RequirePermissions('leaves:read')
  leaves(@CurrentUser() u: AuthUser) { return this.prisma.leave.findMany({ where: { organizationId: u.organizationId }, orderBy: { createdAt: 'desc' }, take: 200 }); }

  private async decide(u: AuthUser, id: string, status: 'APPROVED' | 'REJECTED') {
    // only a PENDING request can be decided, and only once (conditional update)
    const r = await this.prisma.leave.updateMany({ where: { id, organizationId: u.organizationId, status: 'PENDING' }, data: { status, decidedById: u.userId } });
    if (!r.count) { if (!(await this.prisma.leave.findFirst({ where: { id, organizationId: u.organizationId } }))) throw new NotFoundException('Leave not found'); throw new BadRequestException('Leave already decided'); }
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: `leave.${status.toLowerCase()}`, entity: 'leave', entityId: id });
    return this.prisma.leave.findUnique({ where: { id } });
  }
  @Post('leaves/:id/approve') @RequirePermissions('leaves:approve') @HttpCode(200) approve(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.decide(u, id, 'APPROVED'); }
  @Post('leaves/:id/reject') @RequirePermissions('leaves:approve') @HttpCode(200) reject(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.decide(u, id, 'REJECTED'); }

  // ---------- payroll ----------
  /**
   * Monthly run. Net = salary - (salary / 30 x approved UNPAID leave days in the month).
   * The unique index (company, employee, period) makes the run idempotent: running twice, or twice in parallel, creates each payslip once.
   * Accounting: Dr Salaries Expense / Cr Salaries Payable for the total net of NEW payslips.
   */
  @Post('payroll/run') @RequirePermissions('payroll:manage') @HttpCode(200)
  async run(@CurrentUser() u: AuthUser, @Body() dto: RunDto) {
    const [y, m] = dto.period.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1)), last = new Date(Date.UTC(y, m, 0));
    const result = await this.prisma.$transaction(async (tx) => {
      const employees = await tx.employee.findMany({ where: { organizationId: u.organizationId, deletedAt: null, salary: { not: null } } });
      const leaves = await tx.leave.findMany({ where: { organizationId: u.organizationId, status: 'APPROVED', type: 'UNPAID', startDate: { lte: last }, endDate: { gte: first } } });
      let created = 0; let total = new Prisma.Decimal(0);
      for (const e of employees) {
        const unpaid = leaves.filter((l) => l.employeeId === e.id).reduce((s, l) => s + daysBetween(l.startDate < first ? first : l.startDate, l.endDate > last ? last : l.endDate), 0);
        const base = new Prisma.Decimal(e.salary!);
        const ded = base.div(30).times(Math.min(unpaid, 30)).toDecimalPlaces(2);
        const net = base.minus(ded);
        const ins = await tx.payroll.createMany({ data: [{ organizationId: u.organizationId, employeeId: e.id, period: dto.period, baseSalary: base, deductions: ded, net }], skipDuplicates: true });
        if (ins.count === 1) { created++; total = total.plus(net); }
      }
      if (total.gt(0)) await this.fin.post(tx, { organizationId: u.organizationId, memo: `Payroll ${dto.period}`, refType: 'payroll', refId: dto.period, userId: u.userId, lines: [{ code: '5200', debit: total }, { code: '2100', credit: total }] });
      return { created, total: Number(total) };
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'payroll.run', metadata: { period: dto.period, ...result } });
    return { period: dto.period, ...result };
  }

  @Get('payroll') @RequirePermissions('payroll:read')
  async payrolls(@CurrentUser() u: AuthUser, @Query() q: MonthQuery) {
    const rows = await this.prisma.payroll.findMany({ where: { organizationId: u.organizationId, ...(q.period && { period: q.period }) }, orderBy: [{ period: 'desc' }, { createdAt: 'asc' }], take: 500 });
    return rows.map((r) => ({ ...r, baseSalary: n(r.baseSalary), deductions: n(r.deductions), net: n(r.net) }));
  }

  @Post('payroll/:id/pay') @RequirePermissions('payroll:manage') @HttpCode(200)
  async pay(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const p = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.payroll.updateMany({ where: { id, organizationId: u.organizationId, status: 'PENDING' }, data: { status: 'PAID', paidAt: new Date() } });
      const row = await tx.payroll.findFirst({ where: { id, organizationId: u.organizationId } });
      if (!row) throw new NotFoundException('Payslip not found');
      if (claim.count !== 1) throw new BadRequestException('Payslip already paid');
      await this.fin.post(tx, { organizationId: u.organizationId, memo: `Salary paid ${row.period}`, refType: 'payroll_pay', refId: id, userId: u.userId, lines: [{ code: '2100', debit: row.net }, { code: '1000', credit: row.net }] });
      return row;
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'payroll.pay', entity: 'payroll', entityId: id });
    return { id: p.id, status: 'PAID', net: Number(p.net) };
  }
}
