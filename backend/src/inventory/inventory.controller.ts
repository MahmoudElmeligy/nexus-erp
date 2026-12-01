import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsNumber, IsOptional, IsPositive, IsString, Length, Max, Min } from 'class-validator';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, RequirePermissions } from '../common/decorators';
import { StockService } from './stock.service';

class CategoryDto { @IsString() @Length(2, 100) name: string; }
class ProductDto {
  @IsString() @Length(1, 50) sku: string; @IsString() @Length(2, 150) name: string;
  @IsOptional() @IsString() categoryId?: string; @IsOptional() @IsString() @Length(1, 20) unit?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) costPrice?: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) salePrice?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) reorderLevel?: number;
}
class ProductUpdateDto {
  @IsOptional() @IsString() @Length(2, 150) name?: string; @IsOptional() @IsString() categoryId?: string; @IsOptional() @IsString() @Length(1, 20) unit?: string;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) costPrice?: number; @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) salePrice?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) reorderLevel?: number;
}
class WarehouseDto { @IsString() @Length(2, 100) name: string; @IsOptional() @IsString() branchId?: string; }
class MoveDto { @IsString() productId: string; @IsString() warehouseId: string; @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() quantity: number; @IsOptional() @IsString() @Length(1, 200) reason?: string; }
class AdjustDto { @IsString() productId: string; @IsString() warehouseId: string; @IsNumber({ maxDecimalPlaces: 3 }) delta: number; @IsString() @Length(3, 200) reason: string; }
class TransferDto { @IsString() productId: string; @IsString() fromWarehouseId: string; @IsString() toWarehouseId: string; @IsNumber({ maxDecimalPlaces: 3 }) @IsPositive() quantity: number; @IsOptional() @IsString() @Length(1, 200) reason?: string; }
class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number; @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
  @IsOptional() @IsString() search?: string; @IsOptional() @IsString() productId?: string; @IsOptional() @IsString() warehouseId?: string;
}

const num = (d: Prisma.Decimal | null) => (d === null ? null : Number(d));

@ApiTags('inventory') @ApiBearerAuth() @Controller()
export class InventoryController {
  constructor(private prisma: PrismaService, private audit: AuditService, private stock: StockService) {}

  // ---------- categories ----------
  @Get('categories') @RequirePermissions('products:read')
  categories(@CurrentUser() u: AuthUser) { return this.prisma.category.findMany({ where: { organizationId: u.organizationId, deletedAt: null }, orderBy: { name: 'asc' } }); }

  @Post('categories') @RequirePermissions('products:manage')
  async createCategory(@CurrentUser() u: AuthUser, @Body() dto: CategoryDto) {
    try { return await this.prisma.category.create({ data: { name: dto.name, organizationId: u.organizationId } }); }
    catch (e: any) { if (e.code === 'P2002') throw new ConflictException('Category name already exists'); throw e; }
  }

  @Delete('categories/:id') @RequirePermissions('products:manage') @HttpCode(204)
  async deleteCategory(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const r = await this.prisma.category.updateMany({ where: { id, organizationId: u.organizationId, deletedAt: null }, data: { deletedAt: new Date() } });
    if (!r.count) throw new NotFoundException('Category not found');
  }

  // ---------- products ----------
  private async checkCategory(u: AuthUser, id?: string) {
    if (id && !(await this.prisma.category.findFirst({ where: { id, organizationId: u.organizationId, deletedAt: null } }))) throw new NotFoundException('Category not found');
  }
  private pv(p: any) { return { ...p, costPrice: num(p.costPrice), salePrice: num(p.salePrice), reorderLevel: num(p.reorderLevel) }; }

  @Get('products') @RequirePermissions('products:read')
  async products(@CurrentUser() u: AuthUser, @Query() q: PageQuery) {
    const page = q.page ?? 1, pageSize = q.pageSize ?? 20;
    const where: Prisma.ProductWhereInput = { organizationId: u.organizationId, deletedAt: null,
      ...(q.search && { OR: [{ name: { contains: q.search, mode: 'insensitive' } }, { sku: { contains: q.search, mode: 'insensitive' } }] }) };
    const [items, total] = await Promise.all([
      this.prisma.product.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.product.count({ where })]);
    return { items: items.map((p) => this.pv(p)), total, page, pageSize };
  }

  @Post('products') @RequirePermissions('products:manage')
  async createProduct(@CurrentUser() u: AuthUser, @Body() dto: ProductDto) {
    await this.checkCategory(u, dto.categoryId);
    try {
      const p = await this.prisma.product.create({ data: { ...dto, organizationId: u.organizationId } });
      await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'product.create', entity: 'product', entityId: p.id });
      return this.pv(p);
    } catch (e: any) { if (e.code === 'P2002') throw new ConflictException('SKU already exists'); throw e; }
  }

  private async ownProduct(u: AuthUser, id: string) {
    const p = await this.prisma.product.findFirst({ where: { id, organizationId: u.organizationId, deletedAt: null } });
    if (!p) throw new NotFoundException('Product not found');
    return p;
  }

  @Get('products/:id') @RequirePermissions('products:read')
  async product(@CurrentUser() u: AuthUser, @Param('id') id: string) { return this.pv(await this.ownProduct(u, id)); }

  @Patch('products/:id') @RequirePermissions('products:manage')
  async updateProduct(@CurrentUser() u: AuthUser, @Param('id') id: string, @Body() dto: ProductUpdateDto) {
    await this.ownProduct(u, id); await this.checkCategory(u, dto.categoryId);
    const p = await this.prisma.product.update({ where: { id }, data: dto });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'product.update', entity: 'product', entityId: id, metadata: dto });
    return this.pv(p);
  }

  @Delete('products/:id') @RequirePermissions('products:manage') @HttpCode(204)
  async deleteProduct(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    await this.ownProduct(u, id);
    const onHand = await this.prisma.stockBalance.aggregate({ where: { productId: id }, _sum: { quantity: true } });
    if (onHand._sum.quantity && !onHand._sum.quantity.isZero()) throw new BadRequestException('Cannot delete a product that still has stock');
    await this.prisma.product.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log({ organizationId: u.organizationId, userId: u.userId, action: 'product.delete', entity: 'product', entityId: id });
  }

  // ---------- warehouses ----------
  @Get('warehouses') @RequirePermissions('warehouses:read')
  warehouses(@CurrentUser() u: AuthUser) { return this.prisma.warehouse.findMany({ where: { organizationId: u.organizationId, deletedAt: null }, orderBy: { name: 'asc' } }); }

  @Post('warehouses') @RequirePermissions('warehouses:manage')
  async createWarehouse(@CurrentUser() u: AuthUser, @Body() dto: WarehouseDto) {
    if (dto.branchId && !(await this.prisma.branch.findFirst({ where: { id: dto.branchId, organizationId: u.organizationId, deletedAt: null } }))) throw new NotFoundException('Branch not found');
    try { return await this.prisma.warehouse.create({ data: { ...dto, organizationId: u.organizationId } }); }
    catch (e: any) { if (e.code === 'P2002') throw new ConflictException('Warehouse name already exists'); throw e; }
  }

  @Delete('warehouses/:id') @RequirePermissions('warehouses:manage') @HttpCode(204)
  async deleteWarehouse(@CurrentUser() u: AuthUser, @Param('id') id: string) {
    const w = await this.prisma.warehouse.findFirst({ where: { id, organizationId: u.organizationId, deletedAt: null } });
    if (!w) throw new NotFoundException('Warehouse not found');
    const onHand = await this.prisma.stockBalance.aggregate({ where: { warehouseId: id }, _sum: { quantity: true } });
    if (onHand._sum.quantity && !onHand._sum.quantity.isZero()) throw new BadRequestException('Cannot delete a warehouse that still has stock');
    await this.prisma.warehouse.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  // ---------- stock ----------
  @Get('stock') @RequirePermissions('stock:read')
  async balances(@CurrentUser() u: AuthUser, @Query() q: PageQuery) {
    const rows = await this.prisma.stockBalance.findMany({ where: { organizationId: u.organizationId, ...(q.productId && { productId: q.productId }), ...(q.warehouseId && { warehouseId: q.warehouseId }) },
      include: { product: { select: { sku: true, name: true, reorderLevel: true } }, warehouse: { select: { name: true } } }, orderBy: { updatedAt: 'desc' }, take: 500 });
    return rows.map((r) => ({ productId: r.productId, warehouseId: r.warehouseId, sku: r.product.sku, product: r.product.name, warehouse: r.warehouse.name,
      quantity: num(r.quantity), lowStock: r.quantity.lte(r.product.reorderLevel) }));
  }

  @Get('stock/movements') @RequirePermissions('stock:read')
  async movements(@CurrentUser() u: AuthUser, @Query() q: PageQuery) {
    const page = q.page ?? 1, pageSize = q.pageSize ?? 20;
    const where: Prisma.StockMovementWhereInput = { organizationId: u.organizationId, ...(q.productId && { productId: q.productId }), ...(q.warehouseId && { warehouseId: q.warehouseId }) };
    const [items, total] = await Promise.all([
      this.prisma.stockMovement.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.stockMovement.count({ where })]);
    return { items: items.map((m) => ({ ...m, quantity: num(m.quantity) })), total, page, pageSize };
  }

  @Post('stock/in') @RequirePermissions('stock:adjust')
  async stockIn(@CurrentUser() u: AuthUser, @Body() dto: MoveDto) { return this.out(await this.stock.stockIn({ ...dto, organizationId: u.organizationId, userId: u.userId })); }

  @Post('stock/out') @RequirePermissions('stock:adjust')
  async stockOut(@CurrentUser() u: AuthUser, @Body() dto: MoveDto) { return this.out(await this.stock.stockOut({ ...dto, organizationId: u.organizationId, userId: u.userId })); }

  @Post('stock/adjust') @RequirePermissions('stock:adjust')
  async adjust(@CurrentUser() u: AuthUser, @Body() dto: AdjustDto) {
    if (dto.delta === 0) throw new BadRequestException('Delta cannot be zero');
    return this.out(await this.stock.adjust({ ...dto, organizationId: u.organizationId, userId: u.userId }));
  }

  @Post('stock/transfer') @RequirePermissions('stock:adjust')
  async transfer(@CurrentUser() u: AuthUser, @Body() dto: TransferDto) {
    const r = await this.stock.transfer({ ...dto, organizationId: u.organizationId, userId: u.userId });
    return { transferId: r.transferId };
  }

  private out(m: { id: string; quantity: Prisma.Decimal; type: string }) { return { id: m.id, type: m.type, quantity: Number(m.quantity) }; }
}
