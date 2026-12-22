import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { CreateStallDto } from './dto/create-stall.dto.js';
import { UpdateStallDto } from './dto/update-stall.dto.js';
import { StallsService } from './stalls.service.js';

@UseGuards(JwtAuthGuard)
@Controller('stalls')
export class StallsController {
  constructor(private readonly stalls: StallsService) {}

  @Post()
  create(@Body() dto: CreateStallDto) {
    return this.stalls.create(dto);
  }

  @Get()
  list() {
    return this.stalls.list();
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateStallDto) {
    return this.stalls.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.stalls.remove(id);
  }
}
