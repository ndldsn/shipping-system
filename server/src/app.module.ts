import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AftersalesModule } from './aftersales/aftersales.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BaseModule } from './base/base.module.js';
import { CustomersModule } from './customers/customers.module.js';
import { DashboardModule } from './dashboard/dashboard.module.js';
import { HealthController } from './health.controller.js';
import { MaintenanceModule } from './shared/maintenance/maintenance.module.js';
import { OrdersModule } from './orders/orders.module.js';
import { PickupModule } from './pickup/pickup.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { ProductsModule } from './products/products.module.js';
import { ReportsModule } from './reports/reports.module.js';
import { ShipmentsModule } from './shipments/shipments.module.js';
import { StallsModule } from './stalls/stalls.module.js';
import { SystemModule } from './system/system.module.js';
import { UploadsModule } from './uploads/uploads.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    MaintenanceModule,
    PrismaModule,
    AuthModule,
    OrdersModule,
    ProductsModule,
    CustomersModule,
    BaseModule,
    StallsModule,
    ShipmentsModule,
    AftersalesModule,
    DashboardModule,
    ReportsModule,
    UploadsModule,
    SystemModule,
    PickupModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
