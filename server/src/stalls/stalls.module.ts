import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { StallsController } from './stalls.controller.js';
import { StallsService } from './stalls.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [StallsController],
  providers: [StallsService],
  exports: [StallsService],
})
export class StallsModule {}
