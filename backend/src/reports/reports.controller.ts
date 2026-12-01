import { BadRequestException, Controller, Get, Header, Param, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsOptional } from 'class-validator';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { FinanceService } from '../finance/finance.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';

class RangeQuery { @IsOptional() @IsDateString() from?: string; @IsOptional() @IsDateString() to?: string; }
const n = (d: any) => Number(d ?? 0);
const r2 = (x: number) => Math.round(x * 100) / 100;

/** CSV that Excel opens correctly: UTF-8 BOM, quotes escaped, and a leading ' on cells starting with = + - @ (CSV injection guard). */
function csv(rows: (string | number | null)[][]): string {
  const cell = (v: string | number | null) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s) && typeof v === 'string') s = "'" + s;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/**
 * Read-only reports. Every query is filtered by the organization from the token.
 * Export is CSV (opens in Excel). It is not a real .xlsx or PDF file.
 */
@ApiTags('reports') @ApiBearerAuth() @Controller('reports')
export class ReportsController {
  constructor(private prisma: PrismaService, private fin: FinanceService) {}

  @Get('dashboard') @RequirePermissions('reports:read')
  async dashboard(@CurrentUser() u: AuthUser) {
    const org = u.organizationId;
    const [inv, paid, ret, bal, employees, customers, openPo] = await Promise.all([
      this.prisma.invoice.aggregate({ where: { organizationId: org, status: { not: 'VOID' } }, _sum: { total: true }, _count: true }),
      this.prisma.invoice.aggregate({ where: { organizationId: org, status: { not: 'VOID' } }, _sum: { paidAmount: true } }),
      this.prisma.salesReturn.aggregate({ where: { organizationId: org }, _sum: { creditTotal: true } }),
      this.prisma.stockBalance.findMany({ where: { organizationId: org }, include: { product: { select: { costPrice: true, reorderLevel: true, deletedAt: true } } } }),
      this.prisma.employee.count({ where: { organizationId: org, deletedAt: null } }),
      this.prisma.customer.count({ where: { organizationId: org, deletedAt: null } }),
      this.prisma.purchaseOrder.count({ where: { organizationId: org, status: { in: ['APPROVED', 'PARTIALLY_RECEIVED'] } } }),
    ]);
    const stockValue = bal.reduce((s, b) => s + n(b.quantity) * n(b.product.costPrice), 0);
    const lowStock = bal.filter((b) => !b.product.deletedAt && b.quantity.lte(b.product.reorderLevel)).length;
    const is = await this.fin.trialBalance(org);
    const rev = is.accounts.filter((a) => a.type === 'REVENUE').reduce((s, a) => s + a.balance, 0);
    const exp = is.accounts.filter((a) => a.type === 'EXPENSE').reduce((s, a) => s + a.balance, 0);
    return {
      sales: { invoices: inv._count, invoiced: r2(n(inv._sum.total)), collected: r2(n(paid._sum.paidAmount)), outstanding: r2(n(inv._sum.total) - n(paid._sum.paidAmount)), returnsCredit: r2(n(ret._sum.creditTotal)) },
      inventory: { stockValueAtCost: r2(stockValue), lowStockLines: lowStock },
      finance: { revenue: r2(rev), expenses: r2(exp), netIncome: r2(rev - exp) },
      counts: { employees, customers, openPurchaseOrders: openPo },
    };
  }

  /** Invoiced total per day (UTC), voided invoices excluded. Default range: last 30 days. */
  @Get('sales-by-day') @RequirePermissions('reports:read')
  async salesByDay(@CurrentUser() u: AuthUser, @Query() q: RangeQuery) {
    const to = q.to ? new Date(q.to) : new Date(), from = q.from ? new Date(q.from) : new Date(to.getTime() - 30 * 86400000);
    if (from > to) throw new BadRequestException('from must be before to');
    const rows = await this.prisma.invoice.findMany({ where: { organizationId: u.organizationId, status: { not: 'VOID' }, issuedAt: { gte: from, lte: to } }, select: { issuedAt: true, total: true } });
    const by = new Map<string, { total: number; invoices: number }>();
    for (const r of rows) { const k = r.issuedAt.toISOString().slice(0, 10); const e = by.get(k) ?? { total: 0, invoices: 0 }; e.total += n(r.total); e.invoices++; by.set(k, e); }
    return [...by.entries()].sort().map(([day, e]) => ({ day, invoices: e.invoices, total: r2(e.total) }));
  }

  @Get('low-stock') @RequirePermissions('reports:read')
  async lowStock(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.stockBalance.findMany({ where: { organizationId: u.organizationId }, include: { product: true, warehouse: { select: { name: true } } } });
    return rows.filter((b) => !b.product.deletedAt && b.quantity.lte(b.product.reorderLevel))
      .map((b) => ({ sku: b.product.sku, name: b.product.name, warehouse: b.warehouse.name, quantity: n(b.quantity), reorderLevel: n(b.product.reorderLevel) }));
  }

  /** Top products by units sold, from confirmed (not cancelled) orders. */
  @Get('top-products') @RequirePermissions('reports:read')
  async topProducts(@CurrentUser() u: AuthUser) {
    const items = await this.prisma.salesOrderItem.findMany({ where: { salesOrder: { organizationId: u.organizationId, status: 'CONFIRMED' } }, include: { product: { select: { sku: true, name: true } } } });
    const by = new Map<string, { sku: string; name: string; units: number; revenue: number }>();
    for (const i of items) { const e = by.get(i.productId) ?? { sku: i.product.sku, name: i.product.name, units: 0, revenue: 0 }; e.units += n(i.quantity); e.revenue += n(i.quantity) * n(i.unitPrice); by.set(i.productId, e); }
    return [...by.values()].map((e) => ({ ...e, revenue: r2(e.revenue) })).sort((a, b) => b.units - a.units).slice(0, 10);
  }

  @Get('export/:kind') @RequirePermissions('reports:read') @Header('Content-Type', 'text/csv; charset=utf-8')
  async export(@CurrentUser() u: AuthUser, @Param('kind') kind: string, @Res({ passthrough: true }) res: Response) {
    const org = u.organizationId; let rows: (string | number | null)[][];
    if (kind === 'invoices') {
      const d = await this.prisma.invoice.findMany({ where: { organizationId: org }, include: { salesOrder: { include: { customer: { select: { name: true } } } } }, orderBy: { number: 'asc' }, take: 5000 });
      rows = [['Invoice', 'Customer', 'Status', 'Total', 'Paid', 'Issued'], ...d.map((i) => [i.number, i.salesOrder.customer.name, i.status, n(i.total), n(i.paidAmount), i.issuedAt.toISOString().slice(0, 10)])];
    } else if (kind === 'stock') {
      const d = await this.prisma.stockBalance.findMany({ where: { organizationId: org }, include: { product: true, warehouse: { select: { name: true } } }, take: 5000 });
      rows = [['SKU', 'Product', 'Warehouse', 'Quantity', 'Cost', 'Value'], ...d.map((b) => [b.product.sku, b.product.name, b.warehouse.name, n(b.quantity), n(b.product.costPrice), r2(n(b.quantity) * n(b.product.costPrice))])];
    } else if (kind === 'payroll') {
      const d = await this.prisma.payroll.findMany({ where: { organizationId: org }, include: { employee: { select: { fullName: true } } }, orderBy: [{ period: 'desc' }], take: 5000 });
      rows = [['Period', 'Employee', 'Base', 'Deductions', 'Net', 'Status'], ...d.map((p) => [p.period, p.employee.fullName, n(p.baseSalary), n(p.deductions), n(p.net), p.status])];
    } else throw new BadRequestException('kind must be invoices, stock or payroll');
    res.setHeader('Content-Disposition', `attachment; filename="${kind}.csv"`);
    return csv(rows);
  }
}
