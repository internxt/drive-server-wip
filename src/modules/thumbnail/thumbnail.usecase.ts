import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { BridgeService } from '../../externals/bridge/bridge.service';
import { type User } from '../user/user.domain';
import { SequelizeThumbnailRepository } from './thumbnail.repository';
import { type CreateThumbnailDto } from './dto/create-thumbnail.dto';
import { type FileThumbnailDto } from './dto/responses/get-thumbnails.dto';
import { type ThumbnailAttributes } from './thumbnail.attributes';
import { type Thumbnail } from './thumbnail.domain';
import { SequelizeFileRepository } from '../file/file.repository';

@Injectable()
export class ThumbnailUseCases {
  constructor(
    private readonly thumbnailRepository: SequelizeThumbnailRepository,
    private readonly network: BridgeService,
    private readonly fileRepository: SequelizeFileRepository,
  ) {}
  async createThumbnail(user: User, thumbnail: CreateThumbnailDto) {
    const file = await this.fileRepository.findOneBy(
      { uuid: thumbnail.fileUuid },
      { useMaster: true },
    );
    if (!file) {
      throw new NotFoundException('File not found');
    }
    if (file.userId !== user.id) {
      throw new ForbiddenException(
        'You do not have permission to modify this file',
      );
    }
    const existingThumbnail = await this.thumbnailRepository.findByFileUuid(
      file.uuid,
    );
    if (existingThumbnail) {
      try {
        await this.network.deleteFile(
          user,
          thumbnail.bucketId,
          existingThumbnail.bucketFile,
        );
      } catch (error) {
        Logger.error(
          `[THUMBNAIL/CREATE] Error deleting existent thumbnail. Error: ${error.message}`,
        );
      }
      await this.thumbnailRepository.update(thumbnail, {
        id: existingThumbnail.id,
        fileUuid: existingThumbnail.fileUuid,
      });
      return this.thumbnailRepository.findByFileUuid(file.uuid);
    }

    const newThumbnailObject = {
      ...thumbnail,
      fileUuid: file.uuid,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    return this.thumbnailRepository.create(newThumbnailObject);
  }

  async deleteThumbnailByFileUuid(user: User, fileUuid: string) {
    const thumbnail = await this.thumbnailRepository.findByFileUuid(fileUuid);
    if (!thumbnail) {
      return;
    }
    await this.network.deleteFile(
      user,
      thumbnail.bucket_id,
      thumbnail.bucket_file,
    );
    await this.thumbnailRepository.deleteBy({ fileUuid });
  }

  async getThumbnailsByFileUuids(
    user: User,
    fileUuids: Thumbnail['fileUuid'][],
  ): Promise<FileThumbnailDto[]> {
    const thumbnails = await this.thumbnailRepository.findLatestByOwnedFiles(
      user.id,
      [...new Set(fileUuids)],
    );

    return thumbnails.map(({ fileUuid, bucketId, bucketFile, type, size }) => ({
      fileUuid,
      bucketId,
      bucketFile,
      type,
      size: Number(size),
    }));
  }

  async findAll(where: Partial<ThumbnailAttributes>): Promise<Thumbnail[]> {
    return this.thumbnailRepository.findAll(where);
  }

  async deleteBy(where: Partial<ThumbnailAttributes>): Promise<void> {
    return this.thumbnailRepository.deleteBy(where);
  }
}
