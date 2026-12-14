import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { ReportsService } from './reports.service.js';

@UseGuards(JwtAuthGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('summary')
  summary(@Query('days') days?: string) {
    const d = days ? Number(days) : 30;
    return this.reports.summary(Number.isFinite(d) && d > 0 ? Math.min(d, 365) : 30);
  }
}
