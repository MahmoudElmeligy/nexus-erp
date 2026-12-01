import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { ACCOUNT_TYPES, FinanceService } from './finance.service';

class AccountDto { @Matches(/^[0-9]{3,8}$/) code: string; @IsString() @Length(2, 100) name: string; @IsIn(ACCOUNT_TYPES) type: string; }
class LineDto { @IsString() accountId: string; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) debit?: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) credit?: number; }
class JournalDto { @IsString() @Length(2, 200) memo: string; @IsOptional() @IsDateString() date?: string; @IsArray() @ArrayMinSize(2) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => LineDto) lines: LineDto[]; }
class ExpenseDto { @IsString() accountId: string; @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() amount: number; @IsString() @Length(2, 200) description: string; @IsOptional() @IsDateString() date?: string; }
class PaymentDto { @IsIn(['RECEIVED', 'PAID']) direction: string; @IsOptional() @IsString() invoiceId?: string; @IsOptional() @IsString() purchaseOrderId?: string; @IsNumber({ maxDecimalPlaces: 2 }) @IsPositive() amount: number; @IsOptional() @IsIn(['cash', 'bank', 'card']) method?: string; }
class PageQuery { @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number; @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number; }

const n = (d: any) => Number(d);
const jeView = (j: any) => ({ ...j, lines: j.lines?.map((l: any) => ({ ...l, debit: n(l.debit), credit: n(l.credit) })) });

@ApiTags('finance') @ApiBearerAuth() @Controller()
export class FinanceController {
  constructor(private prisma: PrismaService, private audit: AuditService, private fin: FinanceService) {}

  @Get('accounts') @RequirePermissions('finance:read')
  async accounts(@CurrentUser() u: AuthUser) {
    await this.prisma.$transaction((tx) => this.fin.ensureChart(tx, u.organizationId));
    return this.prisma.account.findMany({ where: { organizationId: u.organizationId, deletedAt: null }, orderBy: { code: 'asc' } });
  }

  @Post('accounts') @RequirePermissions('accounts:manage')
  async createAccount(@CurrentUser() u: AuthUser, @Body() dto: AccountDto) {
    try { return await this.prisma.account.create({ data: { ...dto, organizationId: u.organizationId } }); }
    catch (e: any) { if (e.code === 'P2002') throw new ConflictException('Account code already exists'); throw e; }
  }

  @Get('finance/journal') @RequirePermissions('finance:read')
  async journal(@CurrentUser() u: AuthUser, @Query() q: PageQuery) {
    const page = q.page ?? 1, pageSize = q.pageSize ?? 20;
    const where = { organizationId: u.organizationId };
    const [items, total] = await Promise.all([
      this.prisma.journalEntry.findMany({ where, include: { lines: true }, orderBy: { number: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.journalEntry.count({ where })]);
    return { items: items.map(jeView), total, page, pageSize };
  }

  @Post('finance/journal') @RequirePermissions('finance:post')
  async manual(@CurrentUser() u: AuthUser, @Body() dto: JournalDto) {
    const je = await this.prisma.$transaction((tx) => this.fin.post(tx, { organizationId: u.organizationId, memo: dto.memo, date: dto.date ? new Date(dto.date) : undefined, userId: u.userId, refType: 'manual', lines: dto.lines }));
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'journal.post', entity: 'journal_entry', entityId: je.id });
    return jeView(je);
  }

  /** Entries are never edited or deleted. To undo one, post its mirror image. Each entry can be reversed once. */
  @Post('finance/journal/:id/reverse') @RequirePermissions('finance:post')
  async reverse(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const je = await this.prisma.$transaction(async (tx) => {
      const orig = await tx.journalEntry.findFirst({ where: { id, organizationId: u.organizationId }, include: { lines: true } });
      if (!orig) throw new NotFoundException('Journal entry not found');
      if (orig.reversesId) throw new BadRequestException('Cannot reverse a reversal');
      if (await tx.journalEntry.findFirst({ where: { organizationId: u.organizationId, reversesId: id } })) throw new BadRequestException('Entry already reversed');
      return this.fin.post(tx, { organizationId: u.organizationId, memo: `Reversal of #${orig.number}`, reversesId: id, userId: u.userId, refType: 'reversal', refId: id,
        lines: orig.lines.map((l) => ({ accountId: l.accountId, debit: l.credit, credit: l.debit })) });
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'journal.reverse', entity: 'journal_entry', entityId: id });
    return jeView(je);
  }

  @Get('finance/trial-balance') @RequirePermissions('finance:read')
  async trial(@CurrentUser() u: AuthUser) { await this.prisma.$transaction((tx) => this.fin.ensureChart(tx, u.organizationId)); return this.fin.trialBalance(u.organizationId); }

  @Get('finance/income-statement') @RequirePermissions('finance:read')
  async income(@CurrentUser() u: AuthUser) {
    const tb = await this.fin.trialBalance(u.organizationId);
    const revenue = tb.accounts.filter((a) => a.type === 'REVENUE'), expenses = tb.accounts.filter((a) => a.type === 'EXPENSE');
    const totalRevenue = Math.round(revenue.reduce((s, a) => s + a.balance, 0) * 100) / 100, totalExpenses = Math.round(expenses.reduce((s, a) => s + a.balance, 0) * 100) / 100;
    return { revenue, expenses, totalRevenue, totalExpenses, netIncome: Math.round((totalRevenue - totalExpenses) * 100) / 100 };
  }

  // ---------- expenses ----------
  @Post('expenses') @RequirePermissions('expenses:manage')
  async expense(@CurrentUser() u: AuthUser, @Body() dto: ExpenseDto) {
    const acc = await this.prisma.account.findFirst({ where: { id: dto.accountId, organizationId: u.organizationId, deletedAt: null } });
    if (!acc) throw new NotFoundException('Account not found');
    if (acc.type !== 'EXPENSE') throw new BadRequestException('Account must be an expense account');
    const r = await this.prisma.$transaction(async (tx) => {
      const je = await this.fin.post(tx, { organizationId: u.organizationId, memo: `Expense: ${dto.description}`, date: dto.date ? new Date(dto.date) : undefined, userId: u.userId, refType: 'expense',
        lines: [{ accountId: acc.id, debit: dto.amount }, { code: '1000', credit: dto.amount }] });
      return tx.expense.create({ data: { organizationId: u.organizationId, accountId: acc.id, amount: dto.amount, description: dto.description, date: dto.date ? new Date(dto.date) : undefined, journalEntryId: je.id, createdById: u.userId } });
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'expense.create', entity: 'expense', entityId: r.id });
    return { ...r, amount: n(r.amount) };
  }

  @Get('expenses') @RequirePermissions('finance:read')
  async expenses(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.expense.findMany({ where: { organizationId: u.organizationId }, orderBy: { date: 'desc' }, take: 100 });
    return rows.map((r) => ({ ...r, amount: n(r.amount) }));
  }

  // ---------- payments ----------
  /**
   * RECEIVED (customer pays an invoice): Dr Cash, Cr Accounts Receivable.
   * PAID (we pay a supplier for a purchase order): Dr Accounts Payable, Cr Cash.
   * A guarded UPDATE makes sure total payments never exceed what is owed, even in parallel.
   */
  @Post('payments') @RequirePermissions('payments:manage')
  async pay(@CurrentUser() u: AuthUser, @Body() dto: PaymentDto) {
    if (dto.direction === 'RECEIVED' ? (!dto.invoiceId || dto.purchaseOrderId) : (!dto.purchaseOrderId || dto.invoiceId)) throw new BadRequestException('RECEIVED needs invoiceId, PAID needs purchaseOrderId');
    const p = await this.prisma.$transaction(async (tx) => {
      let memo: string;
      if (dto.direction === 'RECEIVED') {
        const inv = await tx.invoice.findFirst({ where: { id: dto.invoiceId, organizationId: u.organizationId } });
        if (!inv) throw new NotFoundException('Invoice not found');
        if (inv.status === 'VOID') throw new BadRequestException('Invoice is void');
        const upd = await tx.$executeRaw`UPDATE invoices SET "paidAmount" = "paidAmount" + ${dto.amount},
            status = CASE WHEN "paidAmount" + ${dto.amount} >= total - COALESCE((SELECT SUM("creditTotal") FROM returns WHERE "invoiceId" = invoices.id), 0) THEN 'PAID' ELSE 'PARTIALLY_PAID' END
          WHERE id = ${inv.id} AND "organizationId" = ${u.organizationId} AND status <> 'VOID'
            AND "paidAmount" + ${dto.amount} <= total - COALESCE((SELECT SUM("creditTotal") FROM returns WHERE "invoiceId" = invoices.id), 0)`;
        if (upd !== 1) throw new BadRequestException('Payment exceeds the amount still owed on this invoice');
        memo = `Payment received, invoice #${inv.number}`;
      } else {
        const po = await tx.purchaseOrder.findFirst({ where: { id: dto.purchaseOrderId, organizationId: u.organizationId } });
        if (!po) throw new NotFoundException('Purchase order not found');
        if (!['PARTIALLY_RECEIVED', 'RECEIVED'].includes(po.status)) throw new BadRequestException('Pay only for goods already received');
        // limited to the value actually received so far
        const upd = await tx.$executeRaw`UPDATE purchase_orders SET "paidAmount" = "paidAmount" + ${dto.amount}
          WHERE id = ${po.id} AND "organizationId" = ${u.organizationId}
            AND "paidAmount" + ${dto.amount} <= (SELECT COALESCE(SUM("receivedQuantity" * "unitCost"), 0) FROM purchase_order_items WHERE "purchaseOrderId" = purchase_orders.id)`;
        if (upd !== 1) throw new BadRequestException('Payment exceeds the value of goods received');
        memo = `Payment to supplier, PO #${po.number}`;
      }
      const je = await this.fin.post(tx, { organizationId: u.organizationId, memo, userId: u.userId, refType: 'payment',
        lines: dto.direction === 'RECEIVED' ? [{ code: '1000', debit: dto.amount }, { code: '1100', credit: dto.amount }] : [{ code: '2000', debit: dto.amount }, { code: '1000', credit: dto.amount }] });
      return tx.payment.create({ data: { organizationId: u.organizationId, direction: dto.direction, invoiceId: dto.invoiceId, purchaseOrderId: dto.purchaseOrderId, amount: dto.amount, method: dto.method ?? 'cash', journalEntryId: je.id, createdById: u.userId } });
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'payment.create', entity: 'payment', entityId: p.id });
    return { ...p, amount: n(p.amount) };
  }

  @Get('payments') @RequirePermissions('finance:read')
  async payments(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.payment.findMany({ where: { organizationId: u.organizationId }, orderBy: { createdAt: 'desc' }, take: 100 });
    return rows.map((r) => ({ ...r, amount: n(r.amount) }));
  }
}
