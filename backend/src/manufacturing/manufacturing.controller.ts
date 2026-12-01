import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, IsNumber, IsOptional, IsPositive, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { StockService } from '../inventory/stock.service';

class CompDto { @IsString() productId: string; @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() quantity: number; }
class BomDto { @IsString() productId: string; @IsString() @Length(2, 100) name: string; @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() outputQuantity?: number;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => CompDto) components: CompDto[]; }
class OrderDto { @IsString() bomId: string; @IsString() warehouseId: string; @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() batches: number; }
class ListQuery { @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number; @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number; @IsOptional() @IsString() status?: string; }

const n = (d: any) => Number(d);
const orderView = (o: any) => ({ ...o, batches: n(o.batches), materials: o.materials?.map((m: any) => ({ ...m, quantity: n(m.quantity) })), outputs: o.outputs?.map((m: any) => ({ ...m, quantity: n(m.quantity) })) });

@ApiTags('manufacturing') @ApiBearerAuth() @Controller()
export class ManufacturingController {
  constructor(private prisma: PrismaService, private audit: AuditService, private stock: StockService) {}

  @Get('boms') @RequirePermissions('manufacturing:read')
  async boms(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.billOfMaterial.findMany({ where: { organizationId: u.organizationId, deletedAt: null }, include: { components: true }, orderBy: { createdAt: 'desc' } });
    return rows.map((b) => ({ ...b, outputQuantity: n(b.outputQuantity), components: b.components.map((c) => ({ ...c, quantity: n(c.quantity) })) }));
  }

  @Post('boms') @RequirePermissions('manufacturing:manage')
  async createBom(@CurrentUser() u: AuthUser, @Body() dto: BomDto) {
    const ids = [dto.productId, ...dto.components.map((c) => c.productId)];
    if (new Set(dto.components.map((c) => c.productId)).size !== dto.components.length) throw new BadRequestException('Duplicate component');
    if (dto.components.some((c) => c.productId === dto.productId)) throw new BadRequestException('A product cannot be a component of itself');
    const uniq = [...new Set(ids)];
    if ((await this.prisma.product.count({ where: { id: { in: uniq }, organizationId: u.organizationId, deletedAt: null } })) !== uniq.length) throw new NotFoundException('Product not found');
    const b = await this.prisma.billOfMaterial.create({ data: { organizationId: u.organizationId, productId: dto.productId, name: dto.name, outputQuantity: dto.outputQuantity ?? 1,
      components: { create: dto.components.map((c) => ({ productId: c.productId, quantity: c.quantity })) } }, include: { components: true } });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'bom.create', entity: 'bom', entityId: b.id });
    return { ...b, outputQuantity: n(b.outputQuantity), components: b.components.map((c) => ({ ...c, quantity: n(c.quantity) })) };
  }

  @Get('production-orders') @RequirePermissions('manufacturing:read')
  async list(@CurrentUser() u: AuthUser, @Query() q: ListQuery) {
    const page = q.page ?? 1, pageSize = q.pageSize ?? 20;
    const where = { organizationId: u.organizationId, ...(q.status && { status: q.status }) };
    const [items, total] = await Promise.all([
      this.prisma.productionOrder.findMany({ where, include: { materials: true, outputs: true }, orderBy: { number: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.productionOrder.count({ where })]);
    return { items: items.map(orderView), total, page, pageSize };
  }

  @Post('production-orders') @RequirePermissions('manufacturing:manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: OrderDto) {
    if (!(await this.prisma.billOfMaterial.findFirst({ where: { id: dto.bomId, organizationId: u.organizationId, deletedAt: null } }))) throw new NotFoundException('Bill of materials not found');
    if (!(await this.prisma.warehouse.findFirst({ where: { id: dto.warehouseId, organizationId: u.organizationId, deletedAt: null } }))) throw new NotFoundException('Warehouse not found');
    const o = await this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({ where: { id: u.organizationId }, data: { prodSeq: { increment: 1 } }, select: { prodSeq: true } });
      return tx.productionOrder.create({ data: { organizationId: u.organizationId, bomId: dto.bomId, warehouseId: dto.warehouseId, batches: dto.batches, number: org.prodSeq, createdById: u.userId }, include: { materials: true, outputs: true } });
    });
    return orderView(o);
  }

  private async own(u: AuthUser, id: string) {
    const o = await this.prisma.productionOrder.findFirst({ where: { id, organizationId: u.organizationId }, include: { materials: true, outputs: true, bom: { include: { components: true } } } });
    if (!o) throw new NotFoundException('Production order not found');
    return o;
  }

  @Get('production-orders/:id') @RequirePermissions('manufacturing:read')
  async get(@CurrentUser() u: AuthUser, @Param('id') id: string) { return orderView(await this.own(u, id)); }

  /** Start: consume ALL raw materials (all-or-nothing). Short on any material = nothing is consumed. */
  @Post('production-orders/:id/start') @RequirePermissions('manufacturing:produce') @HttpCode(200)
  async start(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const o = await this.own(u, id);
    await this.prisma.$transaction(async (tx) => {
      const claim = await tx.productionOrder.updateMany({ where: { id, organizationId: u.organizationId, status: 'PLANNED' }, data: { status: 'IN_PROGRESS' } });
      if (claim.count !== 1) throw new BadRequestException('Only planned orders can be started');
      for (const c of [...o.bom.components].sort((a, b) => a.productId.localeCompare(b.productId))) {
        const qty = new Prisma.Decimal(c.quantity).times(o.batches);
        await this.stock.applyMovement(tx, { organizationId: u.organizationId, productId: c.productId, warehouseId: o.warehouseId, type: 'OUT', delta: qty.neg(), reason: `Production #${o.number} materials`, refType: 'production_start', refId: id, userId: u.userId });
        await tx.productionMaterial.create({ data: { productionOrderId: id, productId: c.productId, quantity: qty } });
      }
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'production.start', entity: 'production_order', entityId: id });
    return orderView(await this.own(u, id));
  }

  @Post('production-orders/:id/complete') @RequirePermissions('manufacturing:produce') @HttpCode(200)
  async complete(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const o = await this.own(u, id);
    await this.prisma.$transaction(async (tx) => {
      const claim = await tx.productionOrder.updateMany({ where: { id, organizationId: u.organizationId, status: 'IN_PROGRESS' }, data: { status: 'COMPLETED' } });
      if (claim.count !== 1) throw new BadRequestException('Only orders in progress can be completed');
      const qty = new Prisma.Decimal(o.bom.outputQuantity).times(o.batches);
      await this.stock.applyMovement(tx, { organizationId: u.organizationId, productId: o.bom.productId, warehouseId: o.warehouseId, type: 'IN', delta: qty, reason: `Production #${o.number} output`, refType: 'production_complete', refId: id, userId: u.userId });
      await tx.productionOutput.create({ data: { productionOrderId: id, productId: o.bom.productId, quantity: qty } });
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'production.complete', entity: 'production_order', entityId: id });
    return orderView(await this.own(u, id));
  }

  /** Cancel: planned = nothing to undo. In progress = materials go back to stock. */
  @Post('production-orders/:id/cancel') @RequirePermissions('manufacturing:produce') @HttpCode(200)
  async cancel(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const o = await this.own(u, id);
    await this.prisma.$transaction(async (tx) => {
      const claim = await tx.productionOrder.updateMany({ where: { id, organizationId: u.organizationId, status: { in: ['PLANNED', 'IN_PROGRESS'] } }, data: { status: 'CANCELLED' } });
      if (claim.count !== 1) throw new BadRequestException('Only planned or in-progress orders can be cancelled');
      if (o.status === 'IN_PROGRESS') for (const m of o.materials) {
        await this.stock.applyMovement(tx, { organizationId: u.organizationId, productId: m.productId, warehouseId: o.warehouseId, type: 'IN', delta: m.quantity, reason: `Production #${o.number} cancelled`, refType: 'production_cancel', refId: id, userId: u.userId });
      }
    });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'production.cancel', entity: 'production_order', entityId: id });
    return orderView(await this.own(u, id));
  }
}
