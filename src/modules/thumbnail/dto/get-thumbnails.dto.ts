import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsUUID } from 'class-validator';
import { type FileAttributes } from '../../file/file.domain';

export const MAX_THUMBNAILS_PER_REQUEST = 50;

export class GetThumbnailsDto {
  @ApiProperty({
    description: 'Uuids of the files',
    type: [String],
    minItems: 1,
    maxItems: MAX_THUMBNAILS_PER_REQUEST,
  })
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_THUMBNAILS_PER_REQUEST)
  @IsUUID(undefined, { each: true })
  fileUuids: FileAttributes['uuid'][];
}
