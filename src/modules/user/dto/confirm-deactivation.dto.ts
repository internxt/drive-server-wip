import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, Matches } from 'class-validator';

export class ConfirmAccountDeactivationDto {
  @ApiProperty({
    example: 'token',
    description: 'Token sent to user email',
  })
  @IsNotEmpty()
  @IsString()
  @Matches(/^[a-f0-9]{512}$/, { message: 'Invalid token' })
  token: string;
}
