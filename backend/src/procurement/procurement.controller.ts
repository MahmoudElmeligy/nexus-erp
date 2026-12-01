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

class SupplierDto { @IsString() @Length(2, 150) name: string; @IsOptional() @IsEmail() email?: string; @IsOptional() @IsString() @Length(3, 30) phone?: string; }
class SupplierUpdateDto { @IsOptional() @IsString() @Length(2, 150) name?: string; @IsOptional() @IsEmail() email?: string; @IsOptional() @IsString() @Length(3, 30) phone?: string; }
class PoItemDto { @IsString() productId: string; @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() quantity: number; @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) unitCost: number; }
class PoDto {
  @IsString() supplierId: string; @IsOptional() @IsString() @Length(1, 300) notes?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => PoItemDto) items: PoItemDto[];
}
class ReceiptItemDto { @IsString() poItemId: string; @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() quantity: number; }
class ReceiptDto { @IsString() warehouseId: string; @IsArray() @ArrayMinSize(1) @ValidateNested({ each: true }) @Type(() => ReceiptItemDto) items: ReceiptItemDto[]; }
class ListQuery { @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number; @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number; @IsOptional() @IsString() status?: string; }
class SupplierQuery { @IsOptional() @IsString() search?: string; }

const n = (d: any) => (d === null || d === undefined ? d : Number(d));
const poView = (po: any) => ({ ...po, total: n(po.total), items: po.items?.map((i: any) => ({ ...i, quantity: n(i.quantity), receivedQuantity: n(i.receivedQuantity), unitCost: n(i.unitCost) })) });

@ApiTags('procurement') @ApiBearerAuth() @Controller()
export class ProcurementController {
  constructor(private prisma: PrismaService, private audit: AuditService, private stock: StockService, private fin: FinanceService) {}

  // ---------- suppliers ----------
  @Get('suppliers') @RequirePermissions('suppliers:read')
  suppliers(@CurrentUser() u: AuthUser, @Query() q: SupplierQuery) {
    const where: any = { organizationId: u.organizationId, deletedAt: null };
    if (q.search) where.OR = ['name', 'email', 'phone'].map((f) => ({ [f]: { contains: q.search, mode: 'insensitive' } }));
    return this.prisma.supplier.findMany({ where, orderBy: { name: 'asc' }, take: 500 });
  }

  @Post('suppliers') @RequirePermissions('suppliers:manage')
  createSupplier(@CurrentUser() u: AuthUser, @Body() dto: SupplierDto) { return this.prisma.supplier.create({ data: { ...dto, organizationId: u.organizationId } }); }

  @Patch('suppliers/:id') @RequirePermissions('suppliers:manage')
  async updateSupplier(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: SupplierUpdateDto) {
    const r = await this.prisma.supplier.updateMany({ where: { id, organizationId: u.organizationId, deletedAt: null }, data: dto });
    if (!r.count) throw new NotFoundException('Supplier not found');
    return this.prisma.supplier.findUnique({ where: { id } });
  }

  @Delete('suppliers/:id') @RequirePermissions('suppliers:manage') @HttpCode(204)
  async deleteSupplier(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const open = await this.prisma.purchaseOrder.count({ where: { supplierId: id, organizationId: u.organizationId, status: { in: ['DRAFT', 'APPROVED', 'PARTIALLY_RECEIVED'] } } });
    if (open) throw new BadRequestException('Supplier has open purchase orders');
    const r = await this.prisma.supplier.updateMany({ where: { id, organizationId: u.organizationId, deletedAt: null }, data: { deletedAt: new Date() } });
    if (!r.count) throw new NotFoundException('Supplier not found');
  }

  // ---------- purchase orders ----------
  @Get('purchase-orders') @RequirePermissions('purchasing:read')
  async list(@CurrentUser() u: AuthUser, @Query() q: ListQuery) {
    const page = q.page ?? 1, pageSize = q.pageSize ?? 20;
    const where = { organizationId: u.organizationId, ...(q.status && { status: q.status }) };
    const [items, total] = await Promise.all([
      this.prisma.purchaseOrder.findMany({ where, orderBy: { number: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.purchaseOrder.count({ where })]);
    return { items: items.map(poView), total, page, pageSize };
  }

  @Post('purchase-orders') @RequirePermissions('purchasing:manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: PoDto) {
    if (!(await this.prisma.supplier.findFirst({ where: { id: dto.supplierId, organizationId: u.organizationId, deletedAt: null } }))) throw new NotFoundException('Supplier not found');
    const ids = [...new Set(dto.items.map((i) => i.productId))];
    if (ids.length !== dto.items.length) throw new BadRequestException('Duplicate product in items');
    if ((await this.prisma.product.count({ where: { id: { in: ids }, organizationId: u.organizationId, deletedAt: null } })) !== ids.length) throw new NotFoundException('Product not found');
    const total = dto.items.reduce((s, i) => s.plus(new Prisma.Decimal(i.quantity).times(i.unitCost)), new Prisma.Decimal(0));
    const po = await this.prisma.$transaction(async (tx) => {
      // atomic per-company counter: unique, gap-free-ish numbers even under parallel requests
      const org = await tx.organization.update({ where: { id: u.organizationId }, data: { poSeq: { increment: 1 } }, select: { poSeq: true } });
      return tx.purchaseOrder.create({ data: { organizationId: u.organizationId, supplierId: dto.supplierId, number: org.poSeq, notes: dto.notes, total, createdById: u.userId,
        items: { create: dto.items.map((i) => ({ productId: i.productId, quantity: i.quantity, unitCost: i.unitCost })) } }, include: { items: true } });
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'po.create', entity: 'purchase_order', entityId: po.id });
    return poView(po);
  }

  private async ownPo(u: AuthUser, id: string) {
    const po = await this.prisma.purchaseOrder.findFirst({ where: { id, organizationId: u.organizationId }, include: { items: true } });
    if (!po) throw new NotFoundException('Purchase order not found');
    return po;
  }

  @Get('purchase-orders/:id') @RequirePermissions('purchasing:read')
  async get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return poView(await this.ownPo(u, id)); }

  /** Status changes use "UPDATE ... WHERE status = expected" so two people cannot both transition the same order. */
  private async transition(u: AuthUser, id: string, from: string[], to: string, action: string) {
    await this.ownPo(u, id);
    const r = await this.prisma.purchaseOrder.updateMany({ where: { id, organizationId: u.organizationId, status: { in: from } }, data: { status: to } });
    if (!r.count) throw new BadRequestException(`Order must be ${from.join(' or ')} to ${action}`);
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: `po.${action}`, entity: 'purchase_order', entityId: id });
    return poView(await this.ownPo(u, id));
  }

  @Post('purchase-orders/:id/approve') @RequirePermissions('purchasing:manage') @HttpCode(200)
  approve(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.transition(u, id, ['DRAFT'], 'APPROVED', 'approve'); }

  @Post('purchase-orders/:id/cancel') @RequirePermissions('purchasing:manage') @HttpCode(200)
  cancel(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.transition(u, id, ['DRAFT', 'APPROVED'], 'CANCELLED', 'cancel'); }

  // ---------- goods receipt: this is what puts stock into the warehouse ----------
  @Post('purchase-orders/:id/receive') @RequirePermissions('purchasing:receive')
  async receive(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ReceiptDto) {
    const po = await this.ownPo(u, id);
    if (!['APPROVED', 'PARTIALLY_RECEIVED'].includes(po.status)) throw new BadRequestException('Order must be approved before receiving');
    const lineIds = dto.items.map((i) => i.poItemId);
    if (new Set(lineIds).size !== lineIds.length) throw new BadRequestException('Duplicate line in receipt');
    const byId = new Map(po.items.map((i) => [i.id, i]));
    if (lineIds.some((l) => !byId.has(l))) throw new NotFoundException('Order line not found');

    const receipt = await this.prisma.$transaction(async (tx) => {
      // Lock the order row so receive/cancel on the same order are serialized.
      const locked = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM purchase_orders WHERE id = ${id} AND "organizationId" = ${u.organizationId} FOR UPDATE`;
      if (!locked.length || !['APPROVED', 'PARTIALLY_RECEIVED'].includes(locked[0].status)) throw new BadRequestException('Order must be approved before receiving');
      const gr = await tx.goodsReceipt.create({ data: { organizationId: u.organizationId, purchaseOrderId: id, warehouseId: dto.warehouseId, receivedById: u.userId } });
      for (const line of dto.items) {
        const item = byId.get(line.poItemId)!;
        // Guarded update: cannot receive more than ordered, even with parallel receipts.
        const upd = await tx.$executeRaw`UPDATE purchase_order_items SET "receivedQuantity" = "receivedQuantity" + ${line.quantity}
          WHERE id = ${item.id} AND "receivedQuantity" + ${line.quantity} <= quantity`;
        if (upd !== 1) throw new BadRequestException('Cannot receive more than the ordered quantity');
        await tx.goodsReceiptItem.create({ data: { goodsReceiptId: gr.id, poItemId: item.id, productId: item.productId, quantity: line.quantity } });
        await this.stock.applyMovement(tx, { organizationId: u.organizationId, productId: item.productId, warehouseId: dto.warehouseId, type: 'IN', delta: line.quantity,
          reason: `PO #${po.number}`, refType: 'goods_receipt', refId: gr.id, userId: u.userId });
      }
      const value = dto.items.reduce((sum, l) => sum.plus(new Prisma.Decimal(l.quantity).times(byId.get(l.poItemId)!.unitCost)), new Prisma.Decimal(0)).toDecimalPlaces(2);
      if (value.gt(0)) await this.fin.post(tx, { organizationId: u.organizationId, memo: `Goods received, PO #${po.number}`, refType: 'goods_receipt', refId: gr.id, userId: u.userId,
        lines: [{ code: '1200', debit: value }, { code: '2000', credit: value }] });
      const remaining = await tx.$queryRaw<{ c: bigint }[]>`SELECT count(*) AS c FROM purchase_order_items WHERE "purchaseOrderId" = ${id} AND "receivedQuantity" < quantity`;
      await tx.purchaseOrder.update({ where: { id }, data: { status: Number(remaining[0].c) === 0 ? 'RECEIVED' : 'PARTIALLY_RECEIVED' } });
      return gr;
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'po.receive', entity: 'goods_receipt', entityId: receipt.id });
    return { receiptId: receipt.id, order: poView(await this.ownPo(u, id)) };
  }

  @Get('goods-receipts') @RequirePermissions('purchasing:read')
  receipts(@CurrentUser() u: AuthUser) { return this.prisma.goodsReceipt.findMany({ where: { organizationId: u.organizationId }, include: { items: true }, orderBy: { createdAt: 'desc' }, take: 100 }); }
}
