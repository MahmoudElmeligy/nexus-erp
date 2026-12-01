import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export const DEFAULT_ACCOUNTS: { code: string; name: string; type: string }[] = [
  { code: '1000', name: 'Cash', type: 'ASSET' },
  { code: '1100', name: 'Accounts Receivable', type: 'ASSET' },
  { code: '1200', name: 'Inventory', type: 'ASSET' },
  { code: '2000', name: 'Accounts Payable', type: 'LIABILITY' },
  { code: '2100', name: 'Salaries Payable', type: 'LIABILITY' },
  { code: '3000', name: 'Owner Equity', type: 'EQUITY' },
  { code: '4000', name: 'Sales Revenue', type: 'REVENUE' },
  { code: '5000', name: 'Cost of Goods Sold', type: 'EXPENSE' },
  { code: '5100', name: 'General Expenses', type: 'EXPENSE' },
  { code: '5200', name: 'Salaries Expense', type: 'EXPENSE' },
];
export const ACCOUNT_TYPES = ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'];

export interface PostLine { code?: string; accountId?: string; debit?: Prisma.Decimal.Value; credit?: Prisma.Decimal.Value; }

/**
 * Double-entry bookkeeping. Every posting must balance (total debit = total credit).
 * Checked here AND by a database trigger, so unbalanced entries cannot exist even if code is wrong.
 * Other modules (sales, procurement) call post() inside their own transaction, so
 * business event + stock + accounting either all happen or none.
 */
@Injectable()
export class FinanceService {
  constructor(private prisma: PrismaService) {}

  /** Idempotent and parallel-safe (ON CONFLICT DO NOTHING). Returns code -> account id. */
  async ensureChart(tx: Prisma.TransactionClient, organizationId: string) {
    const have = await tx.account.count({ where: { organizationId, code: { in: DEFAULT_ACCOUNTS.map((a) => a.code) } } });
    if (have < DEFAULT_ACCOUNTS.length) await tx.account.createMany({ data: DEFAULT_ACCOUNTS.map((a) => ({ ...a, organizationId, isSystem: true })), skipDuplicates: true });
    const rows = await tx.account.findMany({ where: { organizationId, deletedAt: null }, select: { id: true, code: true } });
    return new Map(rows.map((r) => [r.code, r.id]));
  }

  async post(tx: Prisma.TransactionClient, e: { organizationId: string; memo: string; lines: PostLine[]; date?: Date; refType?: string; refId?: string; reversesId?: string; userId?: string }) {
    const chart = await this.ensureChart(tx, e.organizationId);
    const lines = e.lines.map((l) => {
      const accountId = l.accountId ?? chart.get(l.code ?? '');
      if (!accountId) throw new BadRequestException(`Unknown account ${l.code ?? l.accountId}`);
      return { accountId, debit: new Prisma.Decimal(l.debit ?? 0), credit: new Prisma.Decimal(l.credit ?? 0) };
    }).filter((l) => !(l.debit.isZero() && l.credit.isZero()));
    if (lines.length < 2) throw new BadRequestException('A journal entry needs at least two non-zero lines');
    for (const l of lines) {
      if (l.debit.isNeg() || l.credit.isNeg()) throw new BadRequestException('Amounts cannot be negative');
      if (!l.debit.isZero() && !l.credit.isZero()) throw new BadRequestException('A line cannot have both debit and credit');
    }
    const debit = lines.reduce((s, l) => s.plus(l.debit), new Prisma.Decimal(0));
    const credit = lines.reduce((s, l) => s.plus(l.credit), new Prisma.Decimal(0));
    if (!debit.eq(credit)) throw new BadRequestException(`Entry is not balanced: debit ${debit} vs credit ${credit}`);
    // accounts must belong to this company
    const ids = [...new Set(lines.map((l) => l.accountId))];
    if ((await tx.account.count({ where: { id: { in: ids }, organizationId: e.organizationId, deletedAt: null } })) !== ids.length) throw new BadRequestException('Unknown account');
    const org = await tx.organization.update({ where: { id: e.organizationId }, data: { jeSeq: { increment: 1 } }, select: { jeSeq: true } });
    return tx.journalEntry.create({ data: { organizationId: e.organizationId, number: org.jeSeq, date: e.date ?? new Date(), memo: e.memo, refType: e.refType, refId: e.refId, reversesId: e.reversesId, createdById: e.userId,
      lines: { create: lines } }, include: { lines: true } });
  }

  /** Balance per account. Normal side: ASSET/EXPENSE = debit - credit, others = credit - debit. */
  async trialBalance(organizationId: string) {
    const rows = await this.prisma.$queryRaw<{ id: string; code: string; name: string; type: string; debit: Prisma.Decimal; credit: Prisma.Decimal }[]>`
      SELECT a.id, a.code, a.name, a.type, COALESCE(SUM(l.debit),0) AS debit, COALESCE(SUM(l.credit),0) AS credit
      FROM accounts a LEFT JOIN journal_entry_lines l ON l."accountId" = a.id
      WHERE a."organizationId" = ${organizationId} AND a."deletedAt" IS NULL GROUP BY a.id ORDER BY a.code`;
    const accounts = rows.map((r) => {
      const d = Number(r.debit), c = Number(r.credit);
      return { id: r.id, code: r.code, name: r.name, type: r.type, debit: d, credit: c, balance: ['ASSET', 'EXPENSE'].includes(r.type) ? round(d - c) : round(c - d) };
    });
    const totalDebit = round(accounts.reduce((s, a) => s + a.debit, 0)), totalCredit = round(accounts.reduce((s, a) => s + a.credit, 0));
    return { accounts, totalDebit, totalCredit, balanced: totalDebit === totalCredit };
  }
}
const round = (x: number) => Math.round(x * 100) / 100;
