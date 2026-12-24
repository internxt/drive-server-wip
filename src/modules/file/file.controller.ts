import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseFilters,
  UseGuards,
  UseInterceptors,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPaymentRequiredResponse,
  ApiTags,
} from '@nestjs/swagger';
import { User as UserDecorator } from '../auth/decorators/user.decorator';
import { UserTier } from '../auth/decorators/user-tier.decorator';
import { User } from '../user/user.domain';
import { FileUseCases } from './file.usecase';
import { BadRequestParamOutOfRangeException } from '../../lib/http/errors';
import { isNumber } from '../../lib/validators';
import API_LIMITS from '../../lib/http/limits';
import { type File } from './file.domain';
import { ReplaceFileDto } from './dto/replace-file.dto';
import { MoveFileDto } from './dto/move-file.dto';
import { UpdateFileMetaDto } from './dto/update-file-meta.dto';
import { ValidateUUIDPipe } from '../../common/pipes/validate-uuid.pipe';
import { WorkspacesInBehalfValidationFile } from '../workspaces/guards/workspaces-resources-in-behalf.decorator';
import { CreateFileDto } from './dto/create-file.dto';
import { GetFilesDto } from './dto/get-files.dto';
import { GetFilesSyncDto } from './dto/get-files-sync.dto';
import { SYNC_MAX_LIMIT } from '../../common/dto/get-sync.dto';
import { GetFilesSyncResponseDto } from './dto/responses/get-files-sync.dto';
import { RequiredSharingPermissions } from '../sharing/guards/sharing-permissions.decorator';
import { SharingActionName } from '../sharing/sharing.domain';
import { SharingPermissionsGuard } from '../sharing/guards/sharing-permissions.guard';
import { GetDataFromRequest } from '../../common/extract-data-from-request';
import { StorageNotificationService } from '../../externals/notifications/storage.notifications.service';
import { Client } from '../../common/decorators/client.decorator';
import { Requester } from '../auth/decorators/requester.decorator';
import { FileDto } from './dto/responses/file.dto';
import { GetFileLimitsDto } from './dto/get-file-limits.dto';
import { FileVersionDto } from './dto/responses/file-version.dto';
import { UploadGuard } from './guards/upload.guard';
import { ThumbnailDto } from '../thumbnail/dto/thumbnail.dto';
import { CreateThumbnailDto } from '../thumbnail/dto/create-thumbnail.dto';
import { GetThumbnailsDto } from '../thumbnail/dto/get-thumbnails.dto';
import { GetThumbnailsResponseDto } from '../thumbnail/dto/responses/get-thumbnails.dto';
import { ThumbnailUseCases } from '../thumbnail/thumbnail.usecase';
import { RequestLoggerInterceptor } from '../../middlewares/requests-logger.interceptor';
import { Workspace as WorkspaceDecorator } from '../auth/decorators/workspace.decorator';
import { Workspace } from '../workspaces/domains/workspaces.domain';
import { UniqueConstraintFilter } from '../../common/filters/unique-constraint.filter';
import { PaymentRequiredResponseDto } from '../feature-limit/exceptions/payment-required-response.dto';

@ApiTags('File')
@Controller('files')
export class FileController {
  constructor(
    private readonly fileUseCases: FileUseCases,
    private readonly storageNotificationService: StorageNotificationService,
    private readonly thumbnailUseCases: ThumbnailUseCases,
  ) {}

  @Post('/')
  @ApiOperation({
    summary: 'Create File',
  })
  @ApiOkResponse({ type: FileDto })
  @ApiBearerAuth()
  @ApiPaymentRequiredResponse({
    type: PaymentRequiredResponseDto,
    description: 'File size exceeds the maximum allowed by your plan',
  })
  @GetDataFromRequest([
    {
      sourceKey: 'body',
      fieldName: 'folderUuid',
      newFieldName: 'itemId',
    },
    {
      fieldName: 'itemType',
      value: 'folder',
    },
  ])
  @RequiredSharingPermissions(SharingActionName.UploadFile)
  @UseGuards(SharingPermissionsGuard, UploadGuard)
  @UseInterceptors(RequestLoggerInterceptor)
  @UseFilters(UniqueConstraintFilter)
  async createFile(
    @UserDecorator() user: User,
    @Body() createFileDto: CreateFileDto,
    @Client() clientId: string,
    @UserTier() tier,
  ): Promise<FileDto> {
    const file = await this.fileUseCases.createFile(user, createFileDto, tier);

    this.storageNotificationService.fileCreated({
      payload: file,
      user: user,
      clientId,
    });

    return file;
  }

  @Get('/count')
  async getFileCount(
    @UserDecorator() user: User,
    @Query('status') status?: 'orphan' | 'trashed',
  ) {
    let count: number;

    if (status) {
      if (status === 'orphan') {
        count = await this.fileUseCases.getOrphanFilesCount(user.id);
      } else if (status === 'trashed') {
        count = await this.fileUseCases.getTrashFilesCount(user.id);
      } else {
        throw new BadRequestException();
      }
    } else {
      count = await this.fileUseCases.getDriveFilesCount(user.id);
    }

    return { count };
  }

  @Get('/limits')
  @ApiOperation({
    summary: 'Get file limits based on user tier',
  })
  @ApiOkResponse({ type: GetFileLimitsDto })
  @ApiBearerAuth()
  async getLimits(@UserDecorator() user: User): Promise<GetFileLimitsDto> {
    return this.fileUseCases.getFileLimits(user);
  }

  @Get('/:uuid/meta')
  @ApiOkResponse({ type: FileDto })
  @GetDataFromRequest([
    {
      sourceKey: 'params',
      fieldName: 'uuid',
      newFieldName: 'itemId',
    },
    {
      fieldName: 'itemType',
      value: 'file',
    },
  ])
  @WorkspacesInBehalfValidationFile()
  async getFileMetadata(
    @UserDecorator() user: User,
    @Param('uuid', ValidateUUIDPipe) fileUuid: string,
  ): Promise<FileDto> {
    try {
      const file = await this.fileUseCases.getFileMetadata(user, fileUuid);

      return file;
    } catch (error) {
      if (error instanceof NotFoundException) {
        throw error;
      }

      const { email, uuid } = user;
      const err = error as Error;

      new Logger().error(
        `[FILE/METADATA] ERROR: ${err.message}, CONTEXT ${JSON.stringify({
          user: { email, uuid },
        })} STACK: ${err.stack || 'NO STACK'}`,
      );
    }
  }

  @Get('/:uuid/versions')
  @ApiOperation({
    summary: 'Get file versions',
  })
  @ApiOkResponse({ isArray: true, type: FileVersionDto })
  @ApiBearerAuth()
  @GetDataFromRequest([
    {
      sourceKey: 'params',
      fieldName: 'uuid',
      newFieldName: 'itemId',
    },
    {
      fieldName: 'itemType',
      value: 'file',
    },
  ])
  @WorkspacesInBehalfValidationFile()
  async getFileVersions(
    @UserDecorator() user: User,
    @Param('uuid', ValidateUUIDPipe) fileUuid: string,
  ): Promise<FileVersionDto[]> {
    return this.fileUseCases.getFileVersions(user, fileUuid);
  }

  @Delete('/:uuid/versions/:versionId')
  @ApiOperation({
    summary: 'Delete a file version',
  })
  @HttpCode(204)
  @ApiBearerAuth()
  @GetDataFromRequest([
    {
      sourceKey: 'params',
      fieldName: 'uuid',
      newFieldName: 'itemId',
    },
    {
      fieldName: 'itemType',
      value: 'file',
    },
  ])
  @WorkspacesInBehalfValidationFile()
  async deleteFileVersion(
    @UserDecorator() user: User,
    @Param('uuid', ValidateUUIDPipe) fileUuid: string,
    @Param('versionId', ValidateUUIDPipe) versionId: string,
  ): Promise<void> {
    await this.fileUseCases.deleteFileVersion(user, fileUuid, versionId);
  }

  @Post('/:uuid/versions/:versionId/restore')
  @ApiOperation({
    summary: 'Restore a file version',
  })
  @ApiOkResponse({ type: FileDto })
  @ApiBearerAuth()
  @GetDataFromRequest([
    {
      sourceKey: 'params',
      fieldName: 'uuid',
      newFieldName: 'itemId',
    },
    {
      fieldName: 'itemType',
      value: 'file',
    },
  ])
  @WorkspacesInBehalfValidationFile()
  async restoreFileVersion(
    @UserDecorator() user: User,
    @Param('uuid', ValidateUUIDPipe) fileUuid: string,
    @Param('versionId', ValidateUUIDPipe) versionId: string,
  ): Promise<FileDto> {
    return this.fileUseCases.restoreFileVersion(user, fileUuid, versionId);
  }

  @Put('/:uuid')
  @GetDataFromRequest([
    {
      sourceKey: 'params',
      fieldName: 'uuid',
      newFieldName: 'itemId',
    },
    {
      fieldName: 'itemType',
      value: 'file',
    },
  ])
  @ApiOkResponse({ type: FileDto })
  @ApiPaymentRequiredResponse({
    type: PaymentRequiredResponseDto,
    description: 'File size exceeds the maximum allowed by your plan',
  })
  @WorkspacesInBehalfValidationFile()
  async replaceFile(
    @UserDecorator() user: User,
    @Param('uuid') fileUuid: string,
    @Body() fileData: ReplaceFileDto,
    @Client() clientId: string,
    @Requester() requester: User,
    @WorkspaceDecorator() workspace?: Workspace,
  ): Promise<FileDto> {
    try {
      const file = await this.fileUseCases.replaceFile(
        user,
        fileUuid,
        fileData,
        workspace
          ? {
              workspace,
              memberId: requester.uuid,
            }
          : null,
      );

      this.storageNotificationService.fileUpdated({
        payload: file,
        user: requester,
        clientId,
      });

      return file;
    } catch (error) {
      const err = error as Error;
      const { email, uuid } = user;
      Logger.error(
        `[FILE/REPLACE] Error while replacing file. CONTEXT:${JSON.stringify({
          user: { email, uuid },
        })}}, STACK: ${err.stack || 'No stack trace'}`,
      );

      throw error;
    }
  }

  @Put('/:uuid/meta')
  @ApiOperation({
    summary: 'Update File data',
  })
  @ApiOkResponse({ type: FileDto })
  @ApiBearerAuth()
  @ApiParam({
    name: 'uuid',
    type: String,
    required: true,
    description: 'file uuid',
  })
  @GetDataFromRequest([
    {
      sourceKey: 'params',
      fieldName: 'uuid',
      newFieldName: 'itemId',
    },
    {
      fieldName: 'itemType',
      value: 'file',
    },
  ])
  @RequiredSharingPermissions(SharingActionName.RenameItems)
  @WorkspacesInBehalfValidationFile()
  @UsePipes(
    new ValidationPipe({
      whitelist: true,
    }),
  )
  async updateFileMetadata(
    @UserDecorator() user: User,
    @Param('uuid', ValidateUUIDPipe)
    fileUuid: File['uuid'],
    @Body() updateFileMetaDto: UpdateFileMetaDto,
    @Client() clientId: string,
    @Requester() requester: User,
  ): Promise<FileDto> {
    if (!updateFileMetaDto || Object.keys(updateFileMetaDto).length === 0) {
      throw new BadRequestException('Missing update file metadata');
    }
    const result = await this.fileUseCases.updateFileMetaData(
      user,
      fileUuid,
      updateFileMetaDto,
    );

    this.storageNotificationService.fileUpdated({
      payload: result,
      user: requester,
      clientId,
    });

    return result;
  }

  @Get('/')
  @ApiOperation({
    deprecated: true,
    description: 'Deprecated in favor of GET /files/sync',
  })
  @ApiOkResponse({ isArray: true, type: FileDto })
  async getFiles(
    @UserDecorator() user: User,
    @Query() queryParams: GetFilesDto,
  ): Promise<FileDto[]> {
    const { limit, offset, status, sort, order, updatedAt } = queryParams;

    const fns: Record<string, (...args) => Promise<File[]>> = {
      ALL: this.fileUseCases.getAllFilesUpdatedAfter,
      EXISTS: this.fileUseCases.getNotTrashedFilesUpdatedAfter,
      TRASHED: this.fileUseCases.getTrashedFilesUpdatedAfter,
      DELETED: this.fileUseCases.getRemovedFilesUpdatedAfter,
    };

    const files: File[] = await fns[status].bind(this.fileUseCases)(
      user.id,
      new Date(updatedAt || 1),
      { limit, offset, sort: sort && order && [[sort, order]] },
    );

    return files.map((f) => {
      delete f.deleted;
      delete f.deletedAt;
      delete f.removed;
      delete f.removedAt;

      if (!f.plainName) {
        f.plainName = this.fileUseCases.decrypFileName(f).plainName;
      }

      return f;
    });
  }

  @Get('/sync')
  @ApiOperation({
    summary: 'Get delta of files since a date',
  })
  @ApiOkResponse({ type: GetFilesSyncResponseDto })
  async getFilesSync(
    @UserDecorator() user: User,
    @Query() queryParams: GetFilesSyncDto,
  ): Promise<GetFilesSyncResponseDto> {
    const { status, updatedAt, cursor, limit } = queryParams;

    const { files, nextCursor } =
      await this.fileUseCases.getFilesUpdatedAfterWithCursor(
        user.id,
        status,
        new Date(updatedAt || 1),
        Math.min(limit ?? SYNC_MAX_LIMIT, SYNC_MAX_LIMIT),
        cursor,
      );

    const cleaned = files.map((f) => {
      delete f.deleted;
      delete f.deletedAt;
      delete f.removed;
      delete f.removedAt;

      if (!f.plainName) {
        f.plainName = this.fileUseCases.decrypFileName(f).plainName;
      }

      return f;
    });

    return { files: cleaned, nextCursor };
  }

  @Patch('/:uuid')
  @GetDataFromRequest([
    {
      sourceKey: 'params',
      fieldName: 'uuid',
      newFieldName: 'itemId',
    },
    {
      fieldName: 'itemType',
      value: 'file',
    },
  ])
  @ApiOkResponse({ type: FileDto })
  @WorkspacesInBehalfValidationFile()
  async moveFile(
    @UserDecorator() user: User,
    @Param('uuid', ValidateUUIDPipe) fileUuid: string,
    @Body() moveFileData: MoveFileDto,
    @Client() clientId: string,
    @Requester() requester: User,
  ): Promise<FileDto> {
    const file = await this.fileUseCases.moveFile(user, fileUuid, moveFileData);

    this.storageNotificationService.fileUpdated({
      payload: file,
      user: requester,
      clientId,
    });

    return file;
  }

  @Get('/recents')
  async getRecentFiles(
    @UserDecorator() user: User,
    @Query('limit') limit?: number,
  ) {
    if (!limit || !isNumber(limit)) {
      limit = API_LIMITS.FILES.GET.LIMIT.UPPER_BOUND;
    }

    if (
      limit < API_LIMITS.FILES.GET.LIMIT.LOWER_BOUND ||
      limit > API_LIMITS.FILES.GET.LIMIT.UPPER_BOUND
    ) {
      throw new BadRequestParamOutOfRangeException(
        'limit',
        API_LIMITS.FILES.GET.LIMIT.LOWER_BOUND,
        API_LIMITS.FILES.GET.LIMIT.UPPER_BOUND,
      );
    }

    const files = this.fileUseCases.getRecentFiles(user.id, {
      limit,
      offset: 0,
    });

    return files;
  }

  @Get('/meta')
  @ApiOkResponse({ type: FileDto })
  async getFileMetaByPath(
    @UserDecorator() user: User,
    @Query('path') filePath: string,
  ): Promise<FileDto> {
    if (
      typeof filePath !== 'string' ||
      filePath.length === 0 ||
      !filePath.includes('/')
    ) {
      throw new BadRequestException('Invalid path provided');
    }

    if (filePath.length > 1024) {
      throw new BadRequestException('Path is too deep');
    }

    const file = await this.fileUseCases.getFileMetadataByPath(user, filePath);
    if (!file) {
      throw new NotFoundException('File not found');
    }
    return file;
  }

  @Post('/thumbnail')
  @ApiOperation({
    summary: 'Create Thumbnail',
  })
  @ApiOkResponse({ type: ThumbnailDto })
  @ApiBearerAuth()
  @RequiredSharingPermissions(SharingActionName.UploadFile)
  @GetDataFromRequest([
    {
      sourceKey: 'body',
      fieldName: 'fileUuid',
      newFieldName: 'itemId',
    },
    {
      fieldName: 'itemType',
      value: 'file',
    },
  ])
  @WorkspacesInBehalfValidationFile()
  @UseGuards(SharingPermissionsGuard)
  async createThumbnail(
    @UserDecorator() user: User,
    @Body() body: CreateThumbnailDto,
  ): Promise<ThumbnailDto> {
    return this.thumbnailUseCases.createThumbnail(user, body);
  }

  @Post('/thumbnails/batch-get')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Get the thumbnails of several files',
    description:
      'Only returns thumbnails of existing files owned by the user. The order is not guaranteed.',
  })
  @ApiOkResponse({ type: GetThumbnailsResponseDto })
  @ApiBearerAuth()
  async getThumbnails(
    @UserDecorator() user: User,
    @Body() { fileUuids }: GetThumbnailsDto,
  ): Promise<GetThumbnailsResponseDto> {
    const thumbnails = await this.thumbnailUseCases.getThumbnailsByFileUuids(
      user,
      fileUuids,
    );

    return { thumbnails };
  }

  @Delete('/:uuid')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Delete file from storage and database',
  })
  async deleteFileByUuid(
    @UserDecorator() user: User,
    @Param('uuid', ValidateUUIDPipe) uuid: string,
    @Client() clientId: string,
  ) {
    const { id } = await this.fileUseCases.deleteFilePermanently(user, {
      uuid,
    });

    this.storageNotificationService.fileDeleted({
      payload: { id, uuid },
      user,
      clientId,
    });

    return { deleted: true };
  }

  @Delete('/:bucketId/:fileId')
  @ApiBearerAuth()
  @ApiOperation({
    deprecated: true,
    summary: 'Delete file from storage by fileId',
    description:
      'Deprecated, use network directly: DELETE /buckets/:bucketId/files/:fileId. Only deletes from network, never from Drive.',
  })
  async deleteFileByFileId(
    @UserDecorator() user: User,
    @Param('bucketId') bucketId: string,
    @Param('fileId') fileId: string,
  ) {
    await this.fileUseCases.deleteFileByFileId(user, bucketId, fileId);
  }
}
