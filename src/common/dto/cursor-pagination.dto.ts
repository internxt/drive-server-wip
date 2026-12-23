import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { SortOrder } from '../order.type';
import { encodeCursor } from '../utils/cursor.util';

const PLAIN_NAME_MAX_LENGTH = 650;

const CURSOR_MAX_LENGTH = encodeCursor<CursorPageTokenDto>({
  lastUuid: '00000000-0000-0000-0000-000000000000',
  order: SortOrder.DESC,
  lastValue: '\u0001'.repeat(PLAIN_NAME_MAX_LENGTH),
}).length;

export class CursorPaginationDto {
  @ApiProperty({
    description: 'Sort direction',
    enum: SortOrder,
    default: SortOrder.ASC,
    required: false,
  })
  @IsOptional()
  @IsEnum(SortOrder)
  order: SortOrder = SortOrder.ASC;

  @ApiProperty({
    description: 'Cursor from a previous response to fetch the next page',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(CURSOR_MAX_LENGTH)
  cursor?: string;

  @ApiProperty({
    description: 'Page size',
    default: 100,
    required: false,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(50)
  @Max(1000)
  limit: number = 100;
}

export class CursorPageTokenDto {
  @IsUUID()
  lastUuid: string;

  @IsEnum(SortOrder)
  order: SortOrder;

  @IsString()
  @MaxLength(PLAIN_NAME_MAX_LENGTH)
  lastValue: string;
}
