import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEmail, IsInt, IsNumber, IsOptional, IsPositive, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { StockService } from '../inventory/stock.service';
import { FinanceService } from '../finance/finance.service';

class CustomerDto { @IsString() @Length(2, 150) name: string; @IsOptional() @IsEmail() email?: string; @IsOptional() @IsString() @Length(3, 30) phone?: string; }
class CustomerUpdateDto { @IsOptional() @IsString() @Length(2, 150) name?: string; @IsOptional() @IsEmail() email?: string; @IsOptional() @IsString() @Length(3, 30) phone?: string; }
class SoItemDto { @IsString() productId: string; @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() quantity: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) unitPrice?: number; }
class SoDto { @IsString() customerId: string; @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => SoItemDto) items: SoItemDto[]; }
class ConfirmDto { @IsString() warehouseId: string; }
class ReturnItemDto { @IsString() soItemId: string; @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() quantity: number; }
class ReturnDto { @IsString() warehouseId: string; @IsOptional() @IsString() @Length(1, 200) reason?: string; @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ReturnItemDto) items: ReturnItemDto[]; }
class ListQuery { @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number; @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number; @IsOptional() @IsString() status?: string; }
class CustomerQuery { @IsOptional() @IsString() search?: string; }

const n = (d: any) => (d === null || d === undefined ? d : Number(d));
const soView = (o: any) => ({ ...o, total: n(o.total), items: o.items?.map((i: any) => ({ ...i, quantity: n(i.quantity), unitPrice: n(i.unitPrice), returnedQuantity: n(i.returnedQuantity) })), invoice: o.invoice ? { ...o.invoice, total: n(o.invoice.total), paidAmount: n(o.invoice.paidAmount) } : o.invoice });

@ApiTags('sales') @ApiBearerAuth() @Controller()
export class SalesController {
  constructor(private prisma: PrismaService, private audit: AuditService, private stock: StockService, private fin: FinanceService) {}

  // ---------- customers ----------
  @Get('customers') @RequirePermissions('customers:read')
  customers(@CurrentUser() u: AuthUser, @Query() q: CustomerQuery) {
    const where: any = { organizationId: u.organizationId, deletedAt: null };
    if (q.search) where.OR = ['name', 'email', 'phone'].map((f) => ({ [f]: { contains: q.search, mode: 'insensitive' } }));
    return this.prisma.customer.findMany({ where, orderBy: { name: 'asc' }, take: 500 });
  }

  @Post('customers') @RequirePermissions('customers:manage')
  createCustomer(@CurrentUser() u: AuthUser, @Body() dto: CustomerDto) { return this.prisma.customer.create({ data: { ...dto, organizationId: u.organizationId } }); }

  @Patch('customers/:id') @RequirePermissions('customers:manage')
  async updateCustomer(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: CustomerUpdateDto) {
    const r = await this.prisma.customer.updateMany({ where: { id, organizationId: u.organizationId, deletedAt: null }, data: dto });
    if (!r.count) throw new NotFoundException('Customer not found');
    return this.prisma.customer.findUnique({ where: { id } });
  }

  @Delete('customers/:id') @RequirePermissions('customers:manage') @HttpCode(204)
  async deleteCustomer(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const open = await this.prisma.salesOrder.count({ where: { customerId: id, organizationId: u.organizationId, status: 'DRAFT' } });
    if (open) throw new BadRequestException('Customer has draft orders');
    const r = await this.prisma.customer.updateMany({ where: { id, organizationId: u.organizationId, deletedAt: null }, data: { deletedAt: new Date() } });
    if (!r.count) throw new NotFoundException('Customer not found');
  }

  // ---------- sales orders ----------
  @Get('sales-orders') @RequirePermissions('sales:read')
  async list(@CurrentUser() u: AuthUser, @Query() q: ListQuery) {
    const page = q.page ?? 1, pageSize = q.pageSize ?? 20;
    const where = { organizationId: u.organizationId, ...(q.status && { status: q.status }) };
    const [items, total] = await Promise.all([
      this.prisma.salesOrder.findMany({ where, orderBy: { number: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.salesOrder.count({ where })]);
    return { items: items.map(soView), total, page, pageSize };
  }

  @Post('sales-orders') @RequirePermissions('sales:manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: SoDto) {
    if (!(await this.prisma.customer.findFirst({ where: { id: dto.customerId, organizationId: u.organizationId, deletedAt: null } }))) throw new NotFoundException('Customer not found');
    const ids = [...new Set(dto.items.map((i) => i.productId))];
    if (ids.length !== dto.items.length) throw new BadRequestException('Duplicate product in items');
    const products = await this.prisma.product.findMany({ where: { id: { in: ids }, organizationId: u.organizationId, deletedAt: null } });
    if (products.length !== ids.length) throw new NotFoundException('Product not found');
    const price = new Map(products.map((p) => [p.id, p.salePrice]));
    const lines = dto.items.map((i) => ({ productId: i.productId, quantity: i.quantity, unitPrice: i.unitPrice ?? price.get(i.productId)! }));
    const total = lines.reduce((s, l) => s.plus(new Prisma.Decimal(l.quantity).times(l.unitPrice)), new Prisma.Decimal(0));
    const order = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({ where: { id: u.organizationId }, data: { soSeq: { increment: 1 } }, select: { soSeq: true } });
      return tx.salesOrder.create({ data: { organizationId: u.organizationId, customerId: dto.customerId, number: org.soSeq, total, createdById: u.userId, items: { create: lines } }, include: { items: true } });
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'so.create', entity: 'sales_order', entityId: order.id });
    return soView(order);
  }

  private async own(u: AuthUser, id: string) {
    const o = await this.prisma.salesOrder.findFirst({ where: { id, organizationId: u.organizationId }, include: { items: true, invoice: true } });
    if (!o) throw new NotFoundException('Sales order not found');
    return o;
  }

  @Get('sales-orders/:id') @RequirePermissions('sales:read')
  async get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return soView(await this.own(u, id)); }

  /**
   * Confirm = deduct stock for EVERY line + issue the invoice, in ONE transaction.
   * If any line lacks stock the whole confirm rolls back. Stock deduction uses the same
   * atomic guarded update as the inventory module, so parallel confirms cannot oversell.
   */
  @Post('sales-orders/:id/confirm') @RequirePermissions('sales:confirm') @HttpCode(200)
  async confirm(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ConfirmDto) {
    const order = await this.own(u, id);
    if (order.status !== 'DRAFT') throw new BadRequestException('Only draft orders can be confirmed');
    await this.prisma.$transaction(async (tx) => {
      // status claim: only ONE concurrent confirm wins for this order
      const claim = await tx.salesOrder.updateMany({ where: { id, organizationId: u.organizationId, status: 'DRAFT' }, data: { status: 'CONFIRMED', warehouseId: dto.warehouseId } });
      if (claim.count !== 1) throw new BadRequestException('Only draft orders can be confirmed');
      // sorted by product id so concurrent orders lock rows in the same order (avoids deadlocks)
      for (const it of [...order.items].sort((a, b) => a.productId.localeCompare(b.productId))) {
        await this.stock.applyMovement(tx, { organizationId: u.organizationId, productId: it.productId, warehouseId: dto.warehouseId, type: 'OUT', delta: new Prisma.Decimal(it.quantity).neg(),
          reason: `Sales order #${order.number}`, refType: 'sales_order', refId: id, userId: u.userId });
      }
      const org = await tx.organization.update({ where: { id: u.organizationId }, data: { invoiceSeq: { increment: 1 } }, select: { invoiceSeq: true } });
      const invoice = await tx.invoice.create({ data: { organizationId: u.organizationId, salesOrderId: id, number: org.invoiceSeq, total: order.total } });
      // Accounting: revenue and receivable, then cost of goods sold against inventory.
      await this.fin.post(tx, { organizationId: u.organizationId, memo: `Invoice #${invoice.number}`, refType: 'invoice', refId: invoice.id, userId: u.userId,
        lines: [{ code: '1100', debit: order.total }, { code: '4000', credit: order.total }] });
      const cost = await this.costOf(tx, order.items.map((i) => ({ productId: i.productId, quantity: i.quantity })));
      if (cost.gt(0)) await this.fin.post(tx, { organizationId: u.organizationId, memo: `COGS, invoice #${invoice.number}`, refType: 'invoice_cogs', refId: invoice.id, userId: u.userId,
        lines: [{ code: '5000', debit: cost }, { code: '1200', credit: cost }] });
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'so.confirm', entity: 'sales_order', entityId: id });
    return soView(await this.own(u, id));
  }

  private async costOf(tx: Prisma.TransactionClient, lines: { productId: string; quantity: Prisma.Decimal.Value }[]) {
    const products = await tx.product.findMany({ where: { id: { in: lines.map((l) => l.productId) } }, select: { id: true, costPrice: true } });
    const cost = new Map(products.map((p) => [p.id, p.costPrice]));
    return lines.reduce((s, l) => s.plus(new Prisma.Decimal(l.quantity).times(cost.get(l.productId) ?? 0)), new Prisma.Decimal(0)).toDecimalPlaces(2);
  }

  /** Draft: just cancel. Confirmed: only if invoice unpaid and nothing returned; stock goes back and the invoice is voided. */
  @Post('sales-orders/:id/cancel') @RequirePermissions('sales:manage') @HttpCode(200)
  async cancel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const order = await this.own(u, id);
    if (order.status === 'DRAFT') {
      const r = await this.prisma.salesOrder.updateMany({ where: { id, organizationId: u.organizationId, status: 'DRAFT' }, data: { status: 'CANCELLED' } });
      if (!r.count) throw new BadRequestException('Order can no longer be cancelled');
    } else if (order.status === 'CONFIRMED') {
      await this.prisma.$transaction(async (tx) => {
        const inv = await tx.invoice.updateMany({ where: { salesOrderId: id, organizationId: u.organizationId, status: 'UNPAID' }, data: { status: 'VOID' } });
        if (inv.count !== 1) throw new BadRequestException('Only orders with an unpaid invoice can be cancelled');
        const claim = await tx.salesOrder.updateMany({ where: { id, status: 'CONFIRMED' }, data: { status: 'CANCELLED' } });
        if (claim.count !== 1) throw new BadRequestException('Order can no longer be cancelled');
        const credits = await tx.salesReturn.aggregate({ where: { invoiceId: order.invoice!.id }, _sum: { creditTotal: true } });
        const net = new Prisma.Decimal(order.total).minus(credits._sum.creditTotal ?? 0);
        if (net.gt(0)) await this.fin.post(tx, { organizationId: u.organizationId, memo: `Void invoice #${order.invoice!.number}`, refType: 'invoice_void', refId: order.invoice!.id, userId: u.userId,
          lines: [{ code: '4000', debit: net }, { code: '1100', credit: net }] });
        const remaining = await this.costOf(tx, order.items.map((i) => ({ productId: i.productId, quantity: new Prisma.Decimal(i.quantity).minus(i.returnedQuantity) })));
        if (remaining.gt(0)) await this.fin.post(tx, { organizationId: u.organizationId, memo: `Reverse COGS, invoice #${order.invoice!.number}`, refType: 'invoice_void_cogs', refId: order.invoice!.id, userId: u.userId,
          lines: [{ code: '1200', debit: remaining }, { code: '5000', credit: remaining }] });
        for (const it of order.items) {
          const back = new Prisma.Decimal(it.quantity).minus(it.returnedQuantity);
          if (back.gt(0)) await this.stock.applyMovement(tx, { organizationId: u.organizationId, productId: it.productId, warehouseId: order.warehouseId!, type: 'IN', delta: back,
            reason: `Cancelled sales order #${order.number}`, refType: 'sales_order_cancel', refId: id, userId: u.userId });
        }
      });
    } else throw new BadRequestException(`Cannot cancel an order that is ${order.status}`);
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'so.cancel', entity: 'sales_order', entityId: id });
    return soView(await this.own(u, id));
  }

  // ---------- invoices & returns ----------
  @Get('invoices') @RequirePermissions('sales:read')
  async invoices(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.invoice.findMany({ where: { organizationId: u.organizationId }, orderBy: { number: 'desc' }, take: 100 });
    return rows.map((i) => ({ ...i, total: n(i.total), paidAmount: n(i.paidAmount) }));
  }

  @Post('invoices/:id/returns') @RequirePermissions('sales:return')
  async createReturn(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ReturnDto) {
    const inv = await this.prisma.invoice.findFirst({ where: { id, organizationId: u.organizationId }, include: { salesOrder: { include: { items: true } } } });
    if (!inv) throw new NotFoundException('Invoice not found');
    if (inv.status === 'VOID') throw new BadRequestException('Invoice is void');
    const lines = new Map(inv.salesOrder.items.map((i) => [i.id, i]));
    const ids = dto.items.map((i) => i.soItemId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Duplicate line in return');
    if (ids.some((x) => !lines.has(x))) throw new NotFoundException('Order line not found');
    const credit = dto.items.reduce((s, i) => s.plus(new Prisma.Decimal(i.quantity).times(lines.get(i.soItemId)!.unitPrice)), new Prisma.Decimal(0));
    const ret = await this.prisma.$transaction(async (tx) => {
      const r = await tx.salesReturn.create({ data: { organizationId: u.organizationId, invoiceId: id, warehouseId: dto.warehouseId, creditTotal: credit, reason: dto.reason, createdById: u.userId } });
      for (const line of dto.items) {
        const it = lines.get(line.soItemId)!;
        // cannot return more than was sold (guarded atomic update, safe in parallel)
        const upd = await tx.$executeRaw`UPDATE sales_order_items SET "returnedQuantity" = "returnedQuantity" + ${line.quantity} WHERE id = ${it.id} AND "returnedQuantity" + ${line.quantity} <= quantity`;
        if (upd !== 1) throw new BadRequestException('Cannot return more than was sold');
        await tx.salesReturnItem.create({ data: { returnId: r.id, soItemId: it.id, quantity: line.quantity } });
        await this.stock.applyMovement(tx, { organizationId: u.organizationId, productId: it.productId, warehouseId: dto.warehouseId, type: 'IN', delta: line.quantity,
          reason: `Return, invoice #${inv.number}`, refType: 'sales_return', refId: r.id, userId: u.userId });
      }
      if (credit.gt(0)) await this.fin.post(tx, { organizationId: u.organizationId, memo: `Return, invoice #${inv.number}`, refType: 'sales_return', refId: r.id, userId: u.userId,
        lines: [{ code: '4000', debit: credit }, { code: '1100', credit }] });
      const back = await this.costOf(tx, dto.items.map((i) => ({ productId: lines.get(i.soItemId)!.productId, quantity: i.quantity })));
      if (back.gt(0)) await this.fin.post(tx, { organizationId: u.organizationId, memo: `Return COGS, invoice #${inv.number}`, refType: 'sales_return_cogs', refId: r.id, userId: u.userId,
        lines: [{ code: '1200', debit: back }, { code: '5000', credit: back }] });
      return r;
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'return.create', entity: 'return', entityId: ret.id });
    return { id: ret.id, creditTotal: Number(ret.creditTotal) };
  }
}
