import { ApiProperty } from '@nestjs/swagger';

export enum PublicDownloadErrorCode {
  FileNotAvailable = 'FILE_NOT_AVAILABLE',
  FileTemporarilyUnavailable = 'FILE_TEMPORARILY_UNAVAILABLE',
}

export class PublicDownloadLinkDto {
  @ApiProperty()
  fileUuid: string;

  @ApiProperty({
    description: 'Ordered urls of the content. Empty for empty files',
    type: [String],
  })
  urls: string[];

  @ApiProperty({ nullable: true, type: String })
  index: string | null;

  @ApiProperty({
    description: 'HMAC-SHA512 to check the integrity of the content, if known',
    nullable: true,
    type: String,
  })
  hmac: string | null;

  @ApiProperty({ nullable: true, type: String })
  encryptionKey: string | null;
}

export class FailedPublicDownloadDto {
  @ApiProperty()
  fileUuid: string;

  @ApiProperty({
    description:
      'Only FILE_TEMPORARILY_UNAVAILABLE can be retried, a limited number of times. When requesting thumbnails, FILE_NOT_AVAILABLE refers to the thumbnail: the file may still be downloadable',
    enum: PublicDownloadErrorCode,
  })
  errorCode: PublicDownloadErrorCode;
}

export class PublicDownloadLinksResponseDto {
  @ApiProperty({
    description: 'Links of the files that can be downloaded',
    type: [PublicDownloadLinkDto],
  })
  links: PublicDownloadLinkDto[];

  @ApiProperty({
    description: 'Requested files without a link, and the reason',
    type: [FailedPublicDownloadDto],
  })
  failed: FailedPublicDownloadDto[];
}
