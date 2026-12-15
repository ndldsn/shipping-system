import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PickupController } from './pickup.controller.js';
import { PickupService } from './pickup.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [PickupController],
  providers: [PickupService],
})
export class PickupModule {}
