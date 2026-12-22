import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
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
  @IsArray()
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
