import { ApiProperty } from '@nestjs/swagger';

export class FileThumbnailDto {
  @ApiProperty()
  fileUuid: string;

  @ApiProperty()
  bucketId: string;

  @ApiProperty()
  bucketFile: string;

  @ApiProperty()
  type: string;

  @ApiProperty()
  size: number;
}

export class GetThumbnailsResponseDto {
  @ApiProperty({
    description:
      'At most one thumbnail per file. Files without an available thumbnail are left out',
    type: [FileThumbnailDto],
  })
  thumbnails: FileThumbnailDto[];
}
