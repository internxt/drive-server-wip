import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, IsUUID } from 'class-validator';

export class OverrideUserLimitDto {
  @ApiProperty({
    example: 'cli',
    description: 'Feature name',
  })
  @IsNotEmpty()
  @IsString()
  feature: string;

  @ApiProperty({
    example: 'true',
  })
  @IsNotEmpty()
  @IsString()
  value: string;

  @ApiProperty({
    example: '5c1a5a6a-0f3e-4c0e-9a39-3d1d5b8b1f2a',
    description:
      'Tier whose limits are given to the user. Required to enable fileVersioning',
    required: false,
  })
  @IsOptional()
  @IsUUID()
  referenceTierId?: string;
}
