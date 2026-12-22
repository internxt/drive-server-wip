import { ApiProperty } from '@nestjs/swagger';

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

export class PublicDownloadLinksResponseDto {
  @ApiProperty({
    description: 'Unavailable files are left out',
    type: [PublicDownloadLinkDto],
  })
  links: PublicDownloadLinkDto[];
}
