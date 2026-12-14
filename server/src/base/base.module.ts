import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { BaseController } from './base.controller.js';

@Module({
  imports: [PrismaModule],
  controllers: [BaseController],
})
export class BaseModule {}
