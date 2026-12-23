import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { type FileAttributes } from '../../file/file.domain';

export const MAX_DOWNLOAD_LINKS_PER_REQUEST = 50;

export enum PublicDownloadType {
  File = 'file',
  Thumbnail = 'thumbnail',
}

export class GetPublicDownloadLinksDto {
  @ApiProperty({
    description: 'Whether to download the files or their thumbnails',
    enum: PublicDownloadType,
  })
  @IsEnum(PublicDownloadType)
  type: PublicDownloadType;

  @ApiProperty({
    description: 'Uuids of the files, all of them from the same folder',
    type: [String],
    minItems: 1,
    maxItems: MAX_DOWNLOAD_LINKS_PER_REQUEST,
  })
  @Transform(({ value }) =>
    Array.isArray(value)
      ? value.map((uuid) =>
          typeof uuid === 'string' ? uuid.toLowerCase() : uuid,
        )
      : value,
  )
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOWNLOAD_LINKS_PER_REQUEST)
  @IsUUID(undefined, { each: true })
  fileUuids: FileAttributes['uuid'][];

  @ApiProperty({
    description:
      'Token returned when listing the folder. Required for shared folders',
    required: false,
  })
  @IsOptional()
  @IsString()
  token?: string;
}
