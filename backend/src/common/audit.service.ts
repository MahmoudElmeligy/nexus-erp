import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuditService {
  constructor(private prisma: PrismaService) {}
  log(e: { organizationId?: string | null; userId?: string | null; action: string; entity?: string; entityId?: string; metadata?: object; ip?: string }) {
    return this.prisma.auditLog.create({ data: { ...e, metadata: e.metadata as any } });
  }
}
