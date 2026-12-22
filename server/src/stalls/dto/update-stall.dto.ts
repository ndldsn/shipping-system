import { PartialType } from '@nestjs/mapped-types';
import { CreateStallDto } from './create-stall.dto.js';

export class UpdateStallDto extends PartialType(CreateStallDto) {}
