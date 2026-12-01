import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

export type MovementType = 'IN' | 'OUT' | 'ADJUST' | 'TRANSFER_IN' | 'TRANSFER_OUT';
export interface MoveInput { organizationId: string; productId: string; warehouseId: string; type: MovementType; delta: number | string | Prisma.Decimal; reason?: string; refType?: string; refId?: string; transferId?: string; userId?: string; }

/**
 * The ONLY place that changes stock. Other modules (sales, procurement, manufacturing) call applyMovement inside their own transaction.
 *
 * Concurrency control: the balance is changed by ONE atomic SQL statement
 *   UPDATE ... SET quantity = quantity + delta WHERE quantity + delta >= 0
 * Postgres locks the row for that statement, so two parallel sales of the last unit cannot both succeed:
 * the second one updates 0 rows and we reject it. A CHECK (quantity >= 0) constraint is a second safety net.
 */
@Injectable()
export class StockService {
  constructor(private prisma: PrismaService) {}

  async applyMovement(tx: Prisma.TransactionClient, m: MoveInput) {
    const delta = new Prisma.Decimal(m.delta);
    if (delta.isZero()) throw new BadRequestException('Quantity cannot be zero');
    // Product and warehouse must belong to the same organization as the caller.
    const [p, w] = await Promise.all([
      tx.product.findFirst({ where: { id: m.productId, organizationId: m.organizationId, deletedAt: null }, select: { id: true } }),
      tx.warehouse.findFirst({ where: { id: m.warehouseId, organizationId: m.organizationId, deletedAt: null }, select: { id: true } })]);
    if (!p) throw new NotFoundException('Product not found');
    if (!w) throw new NotFoundException('Warehouse not found');

    if (delta.gt(0)) {
      // Create the balance row if missing, otherwise add (single atomic upsert).
      await tx.$executeRaw`INSERT INTO stock_balances (id, "organizationId", "productId", "warehouseId", quantity, "updatedAt")
        VALUES (${randomUUID()}, ${m.organizationId}, ${m.productId}, ${m.warehouseId}, ${delta}, now())
        ON CONFLICT ("productId", "warehouseId") DO UPDATE SET quantity = stock_balances.quantity + ${delta}, "updatedAt" = now()`;
    } else {
      const n = await tx.$executeRaw`UPDATE stock_balances SET quantity = quantity + ${delta}, "updatedAt" = now()
        WHERE "productId" = ${m.productId} AND "warehouseId" = ${m.warehouseId} AND "organizationId" = ${m.organizationId} AND quantity + ${delta} >= 0`;
      if (n !== 1) throw new BadRequestException('Insufficient stock');
    }
    return tx.stockMovement.create({ data: { organizationId: m.organizationId, productId: m.productId, warehouseId: m.warehouseId, type: m.type,
      quantity: delta, reason: m.reason, refType: m.refType, refId: m.refId, transferId: m.transferId, createdById: m.userId } });
  }

  stockIn(o: Omit<MoveInput, 'type' | 'delta'> & { quantity: number }) { return this.prisma.$transaction((tx) => this.applyMovement(tx, { ...o, type: 'IN', delta: o.quantity })); }
  stockOut(o: Omit<MoveInput, 'type' | 'delta'> & { quantity: number }) { return this.prisma.$transaction((tx) => this.applyMovement(tx, { ...o, type: 'OUT', delta: -o.quantity })); }
  /** Adjustment can be positive or negative (stock count correction). A reason is required by the controller. */
  adjust(o: Omit<MoveInput, 'type' | 'delta'> & { delta: number }) { return this.prisma.$transaction((tx) => this.applyMovement(tx, { ...o, type: 'ADJUST' })); }

  /** Both legs in ONE transaction: either stock moves fully or not at all. */
  transfer(o: { organizationId: string; productId: string; fromWarehouseId: string; toWarehouseId: string; quantity: number; reason?: string; userId?: string }) {
    if (o.fromWarehouseId === o.toWarehouseId) throw new BadRequestException('Source and destination must differ');
    const transferId = randomUUID();
    return this.prisma.$transaction(async (tx) => {
      const out = await this.applyMovement(tx, { organizationId: o.organizationId, productId: o.productId, warehouseId: o.fromWarehouseId, type: 'TRANSFER_OUT', delta: -o.quantity, reason: o.reason, transferId, userId: o.userId });
      const inn = await this.applyMovement(tx, { organizationId: o.organizationId, productId: o.productId, warehouseId: o.toWarehouseId, type: 'TRANSFER_IN', delta: o.quantity, reason: o.reason, transferId, userId: o.userId });
      return { transferId, out, in: inn };
    });
  }
}
