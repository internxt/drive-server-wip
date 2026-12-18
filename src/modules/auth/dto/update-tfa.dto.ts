import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional } from 'class-validator';

export class UpdateTfaDto {
  @ApiProperty({
    example: 'key_example',
    description:
      'Ignored: the code is verified against the secrets the server issued through GET /auth/tfa',
    required: false,
    deprecated: true,
  })
  @IsOptional()
  key?: string;

  @ApiProperty({
    example: 'password_example',
    description:
      'Encrypted user password. Checked when sent; it will become required',
    required: false,
  })
  @IsOptional()
  @IsNotEmpty()
  pass?: string;

  @ApiProperty({
    example: '123456',
    description: 'Code tfa',
  })
  @IsNotEmpty()
  code: string;
}
