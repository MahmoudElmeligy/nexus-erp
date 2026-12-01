import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module';
import { CommonModule } from './common/common.module';
import { MailModule } from './mail/mail.module';
import { AuthModule } from './auth/auth.module';
import { UsersController } from './users/users.controller';
import { RbacController } from './rbac/rbac.controller';
import { JwtAuthGuard, PermissionsGuard } from './common/guards';
import { OrganizationsController } from './organizations/organizations.controller';
import { InvitesController } from './organizations/invites.controller';
import { EmployeesController } from './hr/employees.controller';
import { InventoryController } from './inventory/inventory.controller';
import { StockService } from './inventory/stock.service';
import { ProcurementController } from './procurement/procurement.controller';
import { SalesController } from './sales/sales.controller';
import { FinanceController } from './finance/finance.controller';
import { FinanceService } from './finance/finance.service';
import { ManufacturingController } from './manufacturing/manufacturing.controller';
import { HrController } from './hr/hr.controller';
import { ReportsController } from './reports/reports.controller';
import { HealthController } from './health.controller';

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: process.env.NODE_ENV === 'test' ? 10_000 : 120 }]),
    PrismaModule, CommonModule, MailModule, AuthModule,
  ],
  controllers: [UsersController, RbacController, OrganizationsController, InvitesController, EmployeesController, InventoryController, ProcurementController, SalesController, FinanceController, ManufacturingController, HrController, ReportsController, HealthController],
  providers: [
    StockService,
    FinanceService,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
