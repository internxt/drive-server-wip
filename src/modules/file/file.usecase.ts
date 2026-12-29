import { Environment } from '@internxt/inxt-js';
import { aes } from '@internxt/lib';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CryptoService } from '../../externals/crypto/crypto.service';
import { BridgeService } from '../../externals/bridge/bridge.service';
import { type User } from '../user/user.domain';
import { type UserAttributes } from '../user/user.attributes';
import {
  File,
  type FileAttributes,
  FileStatus,
  type SortableFileAttributes,
} from './file.domain';
import { SequelizeFileRepository } from './file.repository';
import { FolderUseCases } from '../folder/folder.usecase';
import { type ReplaceFileDto } from './dto/replace-file.dto';
import { type FileDto } from './dto/file.dto';
import { SharingService } from '../sharing/sharing.service';
import { SharingItemType } from '../sharing/sharing.domain';
import { v7 } from 'uuid';
import { type CreateFileDto } from './dto/create-file.dto';
import { type UpdateFileMetaDto } from './dto/update-file-meta.dto';
import { type WorkspaceAttributes } from '../workspaces/attributes/workspace.attributes';
import { type Folder } from '../folder/folder.domain';
import { getPathFileData } from '../../lib/path';
import { isStringEmpty } from '../../lib/validators';
import { type FileModel } from './file.model';
import { ThumbnailUseCases } from '../thumbnail/thumbnail.usecase';
import { UsageService } from '../usage/usage.service';
import { Time } from '../../lib/time';
import { FileSyncCursorDto } from './utils/file-cursor.util';
import { decodeCursor, encodeCursor } from '../../common/utils/cursor.util';
import {
  FolderFilesCursorDto,
  GetFolderContentFilesCursorDto,
} from '../folder/dto/get-folder-content-files-cursor.dto';
import { type MoveFileDto } from './dto/move-file.dto';
import { MailerService } from '../../externals/mailer/mailer.service';
import { FeatureLimitService } from '../feature-limit/feature-limit.service';
import {
  PLAN_FREE_INDIVIDUAL_TIER_LABEL,
  LimitLabels,
} from '../feature-limit/limits.enum';
import { SequelizeFileVersionRepository } from './file-version.repository';
import { type FileVersionDto } from './dto/responses/file-version.dto';
import { UserUseCases } from '../user/user.usecase';
import { RedisService } from '../../externals/redis/redis.service';
import { type Usage } from '../usage/usage.domain';
import { CacheManagerService } from '../cache-manager/cache-manager.service';
import {
  PaymentRequiredErrorCode,
  PaymentRequiredException,
} from '../feature-limit/exceptions/payment-required.exception';
import { EmptyFilesLimitReachedException } from './exceptions/empty-files-limit-reached.exception';
import { FileNotReplaceableException } from './exceptions/file-not-replaceable.exception';
import {
  DeleteFileVersionAction,
  GetFileVersionsAction,
  CreateFileVersionAction,
  RestoreFileVersionAction,
  UndoFileVersioningAction,
} from './actions';
import { type Workspace } from '../workspaces/domains/workspaces.domain';
import { FavoriteUseCases } from '../favorite/favorite.usecase';
import { FavoriteItemType } from '../favorite/favorite.domain';
import { SequelizeFavoriteRepository } from '../favorite/favorite.repository';

export enum VersionableFileExtension {
  PDF = 'pdf',
  DOCX = 'docx',
  XLSX = 'xlsx',
  CSV = 'csv',
}

const VERSIONABLE_FILE_EXTENSIONS = Object.values(VersionableFileExtension);

export type SortParamsFile = Array<[SortableFileAttributes, 'ASC' | 'DESC']>;

export const RECENT_FILES_DAYS = 7;

@Injectable()
export class FileUseCases {
  constructor(
    private readonly fileRepository: SequelizeFileRepository,
    private readonly fileVersionRepository: SequelizeFileVersionRepository,
    @Inject(forwardRef(() => FolderUseCases))
    private readonly folderUsecases: FolderUseCases,
    @Inject(forwardRef(() => SharingService))
    private readonly sharingUsecases: SharingService,

    private readonly network: BridgeService,
    private readonly cryptoService: CryptoService,
    private readonly thumbnailUsecases: ThumbnailUseCases,
    private readonly usageService: UsageService,
    private readonly mailerService: MailerService,
    private readonly featureLimitService: FeatureLimitService,
    @Inject(forwardRef(() => UserUseCases))
    private readonly userUsecases: UserUseCases,
    private readonly redisService: RedisService,
    private readonly cacheManagerService: CacheManagerService,
    private readonly getFileVersionsAction: GetFileVersionsAction,
    private readonly deleteFileVersionAction: DeleteFileVersionAction,
    private readonly createFileVersionAction: CreateFileVersionAction,
    private readonly restoreFileVersionAction: RestoreFileVersionAction,
    private readonly undoFileVersioningAction: UndoFileVersioningAction,
    private readonly favoriteUsecases: FavoriteUseCases,
    private readonly favoriteRepository: SequelizeFavoriteRepository,
  ) {}

  getByUuid(uuid: FileAttributes['uuid']): Promise<File> {
    return this.fileRepository.findById(uuid);
  }

  getFilesAndUserByUuid(
    uuids: FileAttributes['uuid'][],
    order?: [keyof FileAttributes, 'ASC' | 'DESC'][],
  ): Promise<File[]> {
    return this.fileRepository.getFilesWithUserByUuuid(uuids, order);
  }

  async getUserUsedStorage(user: User): Promise<number> {
    const [filesUsage, versionsUsage] = await Promise.all([
      this.getUserUsedStorageIncrementally(user),
      this.fileVersionRepository.sumExistingSizesByUser(user.uuid),
    ]);

    return (filesUsage || 0) + versionsUsage;
  }

  async getUserUsedStorageIncrementally(user: User): Promise<number> {
    const lastTemporalUsage =
      await this.usageService.getMostRecentTemporalUsage(user.uuid);
    const isUsageOutdated = lastTemporalUsage?.isOutdated();

    if (isUsageOutdated) {
      await this.usageService.deleteUserUsages(user.uuid);
    }

    const calculateFirstDelta = !lastTemporalUsage || isUsageOutdated;

    if (calculateFirstDelta) {
      const firstUsage = await this.usageService.calculateFirstTemporalUsage(
        user.uuid,
      );
      const today = Time.dateWithTimeAdded(1, 'day', firstUsage.period);
      const deltaChangeToday =
        await this.fileRepository.sumFileSizeDeltaFromDate(user.id, today);

      return firstUsage.delta + deltaChangeToday;
    }

    const aggregatedUsage = await this.usageService.calculateAggregatedUsage(
      user.uuid,
    );
    const nextDeltaStartDate = lastTemporalUsage.getNextPeriodStartDate();
    const deltaChangeSinceLastUsage =
      await this.fileRepository.sumFileSizeDeltaFromDate(
        user.id,
        nextDeltaStartDate,
      );

    //  Backfill missing daily usages until yesterday.
    // TODO: This should be done in a background job (Triggered event) instead of during user usage calculation
    const hasYesterdaysUsage = Time.isToday(nextDeltaStartDate);
    if (!hasYesterdaysUsage) {
      await this.backfillUsageUntilYesterday(user, nextDeltaStartDate).catch(
        (error) => {
          new Logger('[USAGE/BACKFILL]').error(
            {
              user: { email: user.email, uuid: user.uuid, userId: user.id },
              nextDeltaStartDate,
              error,
            },
            'There was an error backfilling user usage',
          );
        },
      );
    }

    return aggregatedUsage + deltaChangeSinceLastUsage;
  }

  async backfillUsageUntilYesterday(user: User, startDate: Date) {
    const yesterday = Time.dateWithTimeAdded(-1, 'day');
    const yesterdayEndOfDay = Time.endOfDay(yesterday);

    const gapDelta = await this.fileRepository.sumFileSizeDeltaBetweenDates(
      user.id,
      startDate,
      yesterdayEndOfDay,
    );
    await this.usageService.createDailyUsage(user.uuid, yesterday, gapDelta);
  }

  async deleteFilePermanently(
    user: User,
    where: Partial<File>,
  ): Promise<{ id: number; uuid: string }> {
    const file = await this.fileRepository.findOneBy({
      ...where,
      removed: false,
    });

    if (!file) {
      throw new NotFoundException('File not found');
    }

    if (!file.isOwnedBy(user)) {
      throw new ForbiddenException('This file is not yours');
    }

    const { id, uuid } = file;

    await Promise.all([
      this.sharingUsecases.bulkRemoveSharings(
        user,
        [uuid],
        SharingItemType.File,
      ),
      this.thumbnailUsecases.deleteThumbnailByFileUuid(user, uuid),
      this.favoriteUsecases.bulkRemoveFavorites(
        user,
        [uuid],
        FavoriteItemType.File,
      ),
    ]);

    await this.fileRepository.deleteFilesByUser(user, [file]);

    return { id, uuid };
  }

  async deleteFileByFileId(
    user: User,
    bucketId: string,
    fileId: string,
  ): Promise<void> {
    try {
      await this.network.deleteFile(user, bucketId, fileId);
    } catch (error) {
      Logger.error(
        `[FILE/ERROR] deleteFileByFileId Error deleting file with fileId ${fileId} from network: ${error.message}`,
      );
      throw new InternalServerErrorException(
        'Error deleting file from network',
      );
    }
  }

  async getFileMetadata(user: User, fileUuid: File['uuid']): Promise<File> {
    const file = await this.fileRepository.findByUuid(fileUuid, user.id);

    if (!file) {
      throw new NotFoundException('File not found');
    }

    return this.decrypFileName(file);
  }

  async getFileVersions(
    user: User,
    fileUuid: string,
  ): Promise<FileVersionDto[]> {
    return this.getFileVersionsAction.execute(user, fileUuid);
  }

  async deleteFileVersion(
    user: User,
    fileUuid: string,
    versionId: string,
  ): Promise<void> {
    return this.deleteFileVersionAction.execute(user, fileUuid, versionId);
  }

  async restoreFileVersion(
    user: User,
    fileUuid: string,
    versionId: string,
  ): Promise<File> {
    return this.restoreFileVersionAction.execute(user, fileUuid, versionId);
  }

  getByUuids(uuids: File['uuid'][]): Promise<File[]> {
    return this.fileRepository.findByUuids(uuids);
  }

  async createFile(
    user: User,
    newFileDto: CreateFileDto,
    tier?,
    workspaceOptions?: {
      workspace: Workspace;
      memberId: string;
    },
  ) {
    const [hadFilesBeforeUpload, folder] = await Promise.all([
      this.hasUploadedFiles(user),
      this.folderUsecases.getByUuid(newFileDto.folderUuid, { useMaster: true }),
    ]);

    if (!folder) {
      throw new NotFoundException('Folder not found');
    }

    const isTheFolderOwner = folder.isOwnedBy(user);

    if (!isTheFolderOwner) {
      throw new ForbiddenException('Folder is not yours');
    }

    const cryptoFileName = this.cryptoService.encryptName(
      newFileDto.plainName,
      folder.id,
    );

    const exists = await this.fileRepository.findByPlainNameAndFolderId(
      user.id,
      newFileDto.plainName,
      newFileDto.type,
      folder.uuid,
      FileStatus.EXISTS,
      { useMaster: true },
    );
    if (exists) {
      throw new ConflictException('File already exists');
    }

    const isFileEmpty = BigInt(newFileDto.size) === BigInt(0);

    if (isFileEmpty) {
      if (workspaceOptions) {
        await this.checkWorkspaceEmptyFilesLimit(
          workspaceOptions.memberId,
          workspaceOptions.workspace,
        );
      } else {
        await this.checkEmptyFilesLimit(user);
      }
    } else {
      await this.featureLimitService.enforceMaxUploadFileSize(
        user,
        BigInt(newFileDto.size),
      );
    }

    const newFileId = isFileEmpty ? null : newFileDto.fileId;

    const newFile = await this.fileRepository.create({
      uuid: v7(),
      name: cryptoFileName,
      plainName: newFileDto.plainName,
      type: newFileDto.type,
      size: newFileDto.size,
      folderId: folder.id,
      fileId: newFileId,
      bucket: newFileDto.bucket,
      encryptVersion: newFileDto.encryptVersion,
      userId: user.id,
      folderUuid: folder.uuid,
      deleted: false,
      deletedAt: null,
      removed: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      removedAt: null,
      status: FileStatus.EXISTS,
      modificationTime: newFileDto.modificationTime || new Date(),
      creationTime: newFileDto.creationTime || newFileDto.date || new Date(),
    });

    await this.cacheManagerService.expireUserUsage(user.uuid).catch((err) => {
      new Logger('[UPLOAD_FILE/USAGE_CACHE]').error(
        `Error while cleaning usage cache for user ${user.uuid}: ${err.message}`,
      );
    });

    if (!hadFilesBeforeUpload) {
      const isUserFreeTier = tier?.label === PLAN_FREE_INDIVIDUAL_TIER_LABEL;

      if (isUserFreeTier) {
        await this.mailerService
          .sendFirstUploadEmail(user.email)
          .catch((error) => {
            new Logger('[MAILER/FIRST_UPLOAD]').error(
              `Failed to send first upload email: ${error.message}`,
            );
          });
      }
    }

    return newFile;
  }

  async searchFilesInFolder(
    folder: Folder,
    searchFilter: { plainName: File['plainName']; type?: File['type'] }[],
  ): Promise<File[]> {
    return this.fileRepository.findUserFilesInFolderByName(
      folder.userId,
      folder.uuid,
      searchFilter,
    );
  }

  async checkEmptyFilesLimit(user: User) {
    const [limit, emptyFilesCount] = await Promise.all([
      this.featureLimitService.getUserLimitByLabel(
        LimitLabels.MaxZeroSizeFiles,
        user,
      ),
      this.fileRepository.getZeroSizeFilesCountByUser(user.id),
    ]);

    if (!limit || limit.value === '0') {
      throw new PaymentRequiredException(
        'You can not have empty files, upgrade your plan to get more features',
        PaymentRequiredErrorCode.EmptyFilesNotInPlan,
      );
    }

    if (limit.shouldLimitBeEnforced({ currentCount: emptyFilesCount })) {
      throw new EmptyFilesLimitReachedException();
    }
  }

  async getZeroSizeFilesInWorkspaceByMember(
    memberId: string,
    workspaceId: string,
  ) {
    return this.fileRepository.getZeroSizeFilesCountInWorkspaceByMember(
      memberId,
      workspaceId,
    );
  }

  async updateFileMetaData(
    user: User,
    fileUuid: File['uuid'],
    newFileMetadata: UpdateFileMetaDto,
  ) {
    if (
      isStringEmpty(newFileMetadata.plainName) &&
      isStringEmpty(newFileMetadata.type)
    ) {
      throw new BadRequestException('Filename cannot be empty');
    }

    const file = await this.fileRepository.findOneBy({
      uuid: fileUuid,
      status: FileStatus.EXISTS,
      userId: user.id,
    });
    if (!file) {
      throw new NotFoundException('File not found');
    }
    if (!file.isOwnedBy(user)) {
      throw new ForbiddenException('This file is not yours');
    }

    const plainName =
      newFileMetadata.plainName ??
      file.plainName ??
      this.cryptoService.decryptName(file.name, file.folderId);
    const cryptoFileName = newFileMetadata.plainName
      ? this.cryptoService.encryptName(newFileMetadata.plainName, file.folderId)
      : file.name;
    const type = newFileMetadata.type ?? file.type;

    const updatedFile = File.build({
      ...file,
      name: cryptoFileName,
      plainName,
      type,
    });

    const fileWithSameNameExists = await this.findByPlainNameAndFolderId(
      updatedFile.userId,
      updatedFile.plainName,
      updatedFile.type,
      updatedFile.folderUuid,
    );
    if (fileWithSameNameExists) {
      throw new ConflictException(
        'A file with this name already exists in this location',
      );
    }

    const modificationTime = new Date();

    await this.fileRepository.updateByUuidAndUserId(updatedFile.uuid, user.id, {
      plainName: updatedFile.plainName,
      name: updatedFile.name,
      type: updatedFile.type,
      modificationTime: modificationTime,
    });

    return {
      ...updatedFile.toJSON(),
      modificationTime,
    };
  }

  /** @deprecated Use cursor pagination */
  getAllFilesUpdatedAfter(
    userId: UserAttributes['id'],
    updatedAfter: Date,
    pagination: {
      limit: number;
      offset: number;
      sort?: SortParamsFile;
    },
  ): Promise<File[]> {
    const where: Partial<FileAttributes> = {};
    return this.getFilesUpdatedAfter(userId, where, updatedAfter, pagination);
  }

  /** @deprecated Use cursor pagination */
  getNotTrashedFilesUpdatedAfter(
    userId: UserAttributes['id'],
    updatedAfter: Date,
    pagination: { limit: number; offset: number },
  ): Promise<File[]> {
    const where: Partial<FileAttributes> = { status: FileStatus.EXISTS };
    return this.getFilesUpdatedAfter(userId, where, updatedAfter, pagination);
  }

  /** @deprecated Use cursor pagination */
  getRemovedFilesUpdatedAfter(
    userId: UserAttributes['id'],
    updatedAfter: Date,
    pagination: { limit: number; offset: number },
  ): Promise<File[]> {
    const where: Partial<FileAttributes> = { status: FileStatus.DELETED };
    return this.getFilesUpdatedAfter(userId, where, updatedAfter, pagination);
  }

  /** @deprecated Use cursor pagination */
  getTrashedFilesUpdatedAfter(
    userId: UserAttributes['id'],
    updatedAfter: Date,
    pagination: { limit: number; offset: number },
  ): Promise<File[]> {
    const where: Partial<FileAttributes> = { status: FileStatus.TRASHED };
    return this.getFilesUpdatedAfter(userId, where, updatedAfter, pagination);
  }

  /** @deprecated Use cursor pagination */
  async getFilesUpdatedAfter(
    userId: UserAttributes['id'],
    where: Partial<FileAttributes>,
    updatedAfter: Date,
    pagination: {
      limit: number;
      offset: number;
      sort?: SortParamsFile;
    },
  ): Promise<File[]> {
    const additionalOrders: SortParamsFile = pagination.sort ?? [
      ['updatedAt', 'ASC'],
    ];

    // TODO: remove when Windows no longer calls GET /files. Ad hoc for Windows full sync (epoch, existing files sorted by uuid)
    const [sortField, sortOrder] = pagination.sort?.[0] ?? [];
    const isFullSync =
      updatedAfter.getTime() <= 1 &&
      sortField === 'uuid' &&
      sortOrder === 'ASC' &&
      where.status === FileStatus.EXISTS;

    if (isFullSync) {
      const files = await this.fileRepository.findAllForFullSync({
        userId,
        limit: pagination.limit,
        offset: pagination.offset,
      });
      return files.map((file) => file.toJSON());
    }

    // TODO: remove when clients no longer call GET /files
    const isSortedByUpdatedAtAsc =
      !pagination.sort || (sortField === 'updatedAt' && sortOrder === 'ASC');
    const isOffsetSync =
      isSortedByUpdatedAtAsc &&
      pagination.offset > 0 &&
      where.status === undefined;

    if (isOffsetSync) {
      const files = await this.fileRepository.findAllForOffsetSync({
        userId,
        updatedAfter,
        limit: pagination.limit,
        offset: pagination.offset,
      });
      return files.map((file) => file.toJSON());
    }

    const files = await this.fileRepository.findAllCursorWhereUpdatedAfter(
      { ...where, userId },
      updatedAfter,
      pagination.limit,
      pagination.offset,
      additionalOrders,
    );
    return files.map((file) => file.toJSON());
  }

  async getFilesUpdatedAfterWithCursor(
    userId: UserAttributes['id'],
    status: FileStatus | undefined,
    updatedAfter: Date,
    pageSize: number,
    cursorToken: string | undefined,
  ): Promise<{ files: File[]; hasMore: boolean; nextCursor: string | null }> {
    const cursor = this.decodeFileSyncCursor(cursorToken, status);

    const filter: Partial<FileAttributes> = { userId };

    if (status) {
      filter.status = status;
    }

    const { files, hasMore, lastRowCursorUpdatedAt } =
      await this.fileRepository.findFilesWithCursorWhereUpdatedAfter({
        where: filter,
        updatedAfter,
        pageSize,
        cursor,
      });

    return {
      files: files.map((file) => file.toJSON()) as File[],
      hasMore,
      nextCursor: this.buildFileSyncNextCursor(
        files,
        hasMore,
        lastRowCursorUpdatedAt,
        status,
      ),
    };
  }

  async getWorkspaceFilesUpdatedAfterWithCursor(
    networkUserId: UserAttributes['id'],
    createdBy: UserAttributes['uuid'],
    workspaceId: WorkspaceAttributes['id'],
    status: FileStatus | undefined,
    updatedAfter: Date,
    pageSize: number,
    cursorToken: string | undefined,
  ): Promise<{ files: File[]; hasMore: boolean; nextCursor: string | null }> {
    const cursor = this.decodeFileSyncCursor(cursorToken, status);

    const { files, hasMore, lastRowCursorUpdatedAt } =
      await this.fileRepository.findWorkspaceFilesWithCursorWhereUpdatedAfter({
        networkUserId,
        createdBy,
        workspaceId,
        where: status ? { status } : {},
        updatedAfter,
        pageSize,
        cursor,
      });

    return {
      files: files.map((file) => file.toJSON()) as File[],
      hasMore,
      nextCursor: this.buildFileSyncNextCursor(
        files,
        hasMore,
        lastRowCursorUpdatedAt,
        status,
      ),
    };
  }

  private decodeFileSyncCursor(
    cursorToken: string | undefined,
    status: FileStatus | undefined,
  ): FileSyncCursorDto | undefined {
    const cursor = cursorToken
      ? decodeCursor(FileSyncCursorDto, cursorToken)
      : undefined;

    if (cursorToken && !cursor) {
      throw new BadRequestException('Invalid cursor');
    }

    if (cursor && cursor.status !== status) {
      throw new BadRequestException('Cursor does not match status filter');
    }

    return cursor;
  }

  private buildFileSyncNextCursor(
    files: File[],
    hasMore: boolean,
    lastRowCursorUpdatedAt: string | null,
    status: FileStatus | undefined,
  ): string | null {
    const lastFile = files.at(-1);

    if (!hasMore || !lastFile || !lastRowCursorUpdatedAt) {
      return null;
    }

    return encodeCursor({
      updatedAt: lastRowCursorUpdatedAt,
      uuid: lastFile.uuid,
      status,
    });
  }

  async getFolderFilesWithCursor(
    user: User,
    folderUuid: Folder['uuid'],
    query: GetFolderContentFilesCursorDto,
  ): Promise<{ files: File[]; nextCursor: string | null }> {
    const { order, limit: pageSize } = query;

    const cursor = query.cursor
      ? decodeCursor(FolderFilesCursorDto, query.cursor)
      : undefined;

    if (query.cursor && !cursor) {
      throw new BadRequestException('Invalid cursor');
    }

    if (cursor && cursor.order !== order) {
      throw new BadRequestException('Cursor does not match order filter');
    }

    const { files, hasMore } =
      await this.fileRepository.findFolderFilesWithCursor({
        folderUuid,
        userId: user.id,
        order,
        pageSize,
        cursor,
        options: {
          withThumbnails: query.withThumbnails,
          withSharings: query.withSharings,
        },
      });

    const lastFile = files.at(-1);
    const nextCursor =
      hasMore && lastFile
        ? encodeCursor({
            lastUuid: lastFile.uuid,
            order,
            lastValue: lastFile.plainName,
          })
        : null;

    let filesWithFavoriteMark = files;
    if (query.withFavorites) {
      const favoritedUuids = await this.favoriteRepository.findFavoritedItemIds(
        user.uuid,
        files.map((file) => file.uuid),
        FavoriteItemType.File,
      );

      filesWithFavoriteMark = files.map(
        (file) =>
          ({
            ...file,
            isFavorite: favoritedUuids.has(file.uuid),
          }) as File,
      );
    }

    return {
      files: filesWithFavoriteMark.map((file) =>
        file.plainName ? file : this.decrypFileName(file),
      ),
      nextCursor,
    };
  }

  async getWorkspaceFilesUpdatedAfter(
    createdBy: UserAttributes['uuid'],
    workspaceId: WorkspaceAttributes['id'],
    updatedAfter: Date,
    where: Partial<FileAttributes>,
    options: {
      limit: number;
      offset: number;
      sort?: SortParamsFile;
    },
  ): Promise<File[]> {
    const additionalOrders: Array<[keyof FileModel, string]> = options.sort ?? [
      ['updatedAt', 'ASC'],
    ];

    const files =
      await this.fileRepository.findAllCursorWhereUpdatedAfterInWorkspace(
        createdBy,
        workspaceId,
        { ...where },
        updatedAfter,
        options.limit,
        options.offset,
        additionalOrders,
      );

    return files;
  }

  async getRecentFiles(
    userId: UserAttributes['id'],
    options?: {
      limit?: number;
      offset?: number;
      withThumbnails?: boolean;
    },
  ): Promise<File[]> {
    const { limit = 20, offset = 0, withThumbnails = true } = options ?? {};
    const files = await this.fileRepository.findRecent(
      userId,
      RECENT_FILES_DAYS,
      limit,
      offset,
      { withThumbnails },
    );

    const filesModified = files.map((file) => this.addOldAttributes(file));

    return filesModified.map((file) =>
      file.plainName ? file : this.decrypFileName(file),
    );
  }

  async getFiles(
    userId: UserAttributes['id'],
    where: Partial<FileAttributes>,
    options: {
      limit: number;
      offset: number;
      sort?: SortParamsFile;
      withoutThumbnails?: boolean;
      favoriteUserUuid?: UserAttributes['uuid'];
    } = {
      limit: 20,
      offset: 0,
    },
  ): Promise<File[]> {
    let filesWithMaybePlainName;
    if (options?.withoutThumbnails)
      filesWithMaybePlainName = await this.fileRepository.findAllCursor(
        { ...where, userId },
        options.limit,
        options.offset,
        options.sort,
        options.favoriteUserUuid,
      );
    else
      filesWithMaybePlainName =
        await this.fileRepository.findAllCursorWithThumbnails(
          { ...where, userId },
          options.limit,
          options.offset,
          options.sort,
          options.favoriteUserUuid,
        );

    const filesWithThumbnailsModified = filesWithMaybePlainName.map((file) =>
      this.addOldAttributes(file),
    );

    return filesWithThumbnailsModified.map((file) =>
      file.plainName ? file : this.decrypFileName(file),
    );
  }

  async getTrashedFiles(
    userId: UserAttributes['id'],
    cutoffDate: Date | null,
    options: {
      limit: number;
      offset: number;
      sort?: SortParamsFile;
    },
  ): Promise<File[]> {
    const filesWithMaybePlainName =
      await this.fileRepository.findTrashedNotExpired(
        userId,
        cutoffDate,
        options.limit,
        options.offset,
        options.sort,
      );

    const filesModified = filesWithMaybePlainName.map((file) =>
      this.addOldAttributes(file),
    );

    return filesModified.map((file) =>
      file.plainName ? file : this.decrypFileName(file),
    );
  }

  async getTrashedFilesInWorkspace(
    createdBy: UserAttributes['uuid'],
    workspaceId: WorkspaceAttributes['id'],
    cutoffDate: Date | null,
    options: {
      limit: number;
      offset: number;
      sort?: SortParamsFile;
    },
  ): Promise<File[]> {
    const filesWithMaybePlainName =
      await this.fileRepository.findTrashedNotExpiredInWorkspace(
        createdBy,
        workspaceId,
        cutoffDate,
        options.limit,
        options.offset,
        options.sort,
      );

    const filesModified = filesWithMaybePlainName.map((file) =>
      this.addOldAttributes(file),
    );

    return filesModified.map((file) =>
      file.plainName ? file : this.decrypFileName(file),
    );
  }

  async getWorkspaceFilesSizeSumByStatuses(
    createdBy: UserAttributes['uuid'],
    workspaceId: WorkspaceAttributes['id'],
    statuses: FileStatus[],
  ) {
    return this.fileRepository.getSumSizeOfFilesInWorkspaceByStatuses(
      createdBy,
      workspaceId,
      statuses,
    );
  }

  async getFilesInWorkspace(
    createdBy: UserAttributes['uuid'],
    workspaceId: WorkspaceAttributes['id'],
    where: Partial<FileAttributes>,
    options: {
      limit: number;
      offset: number;
      sort?: SortParamsFile;
      withoutThumbnails?: boolean;
    } = {
      limit: 20,
      offset: 0,
    },
  ): Promise<File[]> {
    let filesWithMaybePlainName;
    if (options?.withoutThumbnails)
      filesWithMaybePlainName =
        await this.fileRepository.findAllCursorInWorkspace(
          createdBy,
          workspaceId,
          { ...where },
          options.limit,
          options.offset,
          options.sort,
        );
    else
      filesWithMaybePlainName =
        await this.fileRepository.findAllCursorWithThumbnailsInWorkspace(
          createdBy,
          workspaceId,
          { ...where },
          options.limit,
          options.offset,
          options.sort,
        );

    const filesWithThumbnailsModified = filesWithMaybePlainName.map((file) =>
      this.addOldAttributes(file),
    );

    return filesWithThumbnailsModified.map((file) =>
      file.plainName ? file : this.decrypFileName(file),
    );
  }

  async getFilesNotDeleted(
    userId: UserAttributes['id'],
    where: Partial<FileAttributes>,
    options: {
      limit: number;
      offset: number;
    } = {
      limit: 20,
      offset: 0,
    },
  ): Promise<File[]> {
    return this.fileRepository.findAllNotDeleted(
      {
        ...where,
        userId,
      },
      options.limit,
      options.offset,
    );
  }

  async getFavoriteFiles(
    user: User,
    pagination: {
      limit: number;
      offset: number;
      sort?: SortParamsFile;
    },
  ): Promise<FileDto[]> {
    const order: SortParamsFile = pagination.sort ?? [['updatedAt', 'ASC']];

    const files = await this.fileRepository.findAllCursorFavorites(
      user.uuid,
      { status: FileStatus.EXISTS },
      pagination.limit,
      pagination.offset,
      order,
    );

    return files.map((file) => file.toJSON());
  }

  async moveFilesToTrash(
    user: User,
    fileUuids: FileAttributes['uuid'][],
  ): Promise<void> {
    const files = await this.fileRepository.findByUuids(fileUuids, {
      userId: user.id,
    });
    const filesUuids = files.map((f) => f.uuid);

    await Promise.all([
      this.fileRepository.updateFilesStatusToTrashedByUuid(user, fileUuids),
      this.sharingUsecases.bulkRemoveSharings(
        user,
        filesUuids,
        SharingItemType.File,
      ),
      this.favoriteUsecases.bulkRemoveFavorites(
        user,
        filesUuids,
        FavoriteItemType.File,
      ),
    ]);
  }

  async getEncryptionKeyFromFile(
    file: File,
    encryptedMnemonic: string,
    code: string,
    network: Environment,
    isNewVersion: boolean,
  ): Promise<string> {
    // It is the bucket key in inxt-v3 sharings, and the mnemonic in the rest
    const sharingKey = aes.decrypt(encryptedMnemonic, code);
    const { index } = await network.getFileInfo(file.bucket, file.fileId);

    return this.getEncryptionKeyFromIndex(
      sharingKey,
      file.bucket,
      index,
      isNewVersion,
    );
  }

  async getEncryptionKeyFromIndex(
    sharingKey: string,
    bucket: File['bucket'],
    index: string,
    isNewVersion: boolean,
  ): Promise<string> {
    let encryptionKey;
    if (isNewVersion) {
      const bucketKey = Buffer.from(sharingKey, 'hex').subarray(0, 32);
      const result = Environment.utils.getFileDeterministicKey(
        bucketKey,
        Buffer.from(index, 'hex'),
      );
      encryptionKey = result.subarray(0, 32);
    } else {
      encryptionKey = await Environment.utils.generateFileKey(
        sharingKey,
        bucket,
        Buffer.from(index, 'hex'),
      );
    }
    return encryptionKey.toString('hex');
  }

  /**
   * Deletes files of a given user. The file will be deleted in this order:
   * - From the network
   * - From the database
   * @param user User whose files are going to be deleted
   * @param files Files to be deleted
   */
  async deleteByUser(user: User, files: File[]): Promise<void> {
    await Promise.all([
      this.fileRepository.deleteFilesByUser(user, files),
      this.favoriteUsecases.bulkRemoveFavorites(
        user,
        files.map((file) => file.uuid),
        FavoriteItemType.File,
      ),
    ]);
  }

  async replaceFile(
    user: User,
    fileUuid: File['fileId'],
    newFileData: ReplaceFileDto,
    workspaceOptions?: {
      workspace: Workspace;
      memberId: string;
    },
  ): Promise<FileDto> {
    const file = await this.fileRepository.findByUuid(
      fileUuid,
      user.id,
      {},
      { useMaster: true },
    );

    if (!file) {
      throw new NotFoundException(`File ${fileUuid} not found`);
    }

    if (file.status != FileStatus.EXISTS) {
      throw new FileNotReplaceableException(
        `${file.status} files can not be replaced`,
      );
    }

    const isFileEmpty = BigInt(newFileData.size) === BigInt(0);
    const wasFileEmpty = BigInt(file.size) === BigInt(0);

    if (isFileEmpty) {
      if (!wasFileEmpty && !workspaceOptions) {
        await this.checkEmptyFilesLimit(user);
      } else if (!wasFileEmpty) {
        await this.checkWorkspaceEmptyFilesLimit(
          workspaceOptions.memberId,
          workspaceOptions.workspace,
        );
      }
    } else {
      await this.featureLimitService.enforceMaxUploadFileSize(
        user,
        newFileData.size,
      );
    }

    const newFileId = isFileEmpty ? null : newFileData.fileId;

    const { fileId: oldFileId, bucket } = file;

    if (newFileId && newFileId === oldFileId) {
      throw new BadRequestException(
        'New file ID is the same as the old file ID',
      );
    }

    const { versionable } = await this.isFileVersionable(
      user.uuid,
      file.type as VersionableFileExtension,
      file.size,
    );

    // Empty files have no network content to keep as a version
    const shouldVersion = versionable && !!oldFileId;

    if (shouldVersion) {
      const { size, modificationTime } = newFileData;

      await this.createFileVersionAction.execute(
        user,
        file,
        newFileId,
        size,
        modificationTime,
      );

      return {
        ...file.toJSON(),
        fileId: newFileId,
        size,
      };
    }

    const { size, modificationTime } = newFileData;

    await this.fileRepository.updateByUuidAndUserId(fileUuid, user.id, {
      fileId: newFileId,
      size,
      ...(modificationTime ? { modificationTime } : null),
    });

    const newFile = File.build({ ...file, size, fileId: newFileId });

    await this.addFileReplacementDelta(user, file, newFile).catch((error) => {
      const errorObject = {
        name: error.name,
        message: error.message,
        stack: error.stack,
        user: { email: user.email, uuid: user.uuid, userId: user.id },
        newFileData: { size: newFile.size, fileId: newFile.fileId },
        oldFileData: { size: file.size, fileId: file.fileId },
      };
      new Logger('USAGE/REPLACEMENT').error({
        error: errorObject,
        msg: 'There was an error calculating the user usage incrementally',
      });
    });

    if (oldFileId) {
      try {
        await this.network.deleteFile(user, bucket, oldFileId);
      } catch (error) {
        new Logger('FILE/REPLACE').error(
          `Error while replacing old file ${JSON.stringify({
            user: { email: user.email, uuid: user.uuid },
            oldFileId,
          })}}, STACK: ${error.stack || 'No stack trace'}`,
        );
      }
    }

    return {
      ...file.toJSON(),
      fileId: newFileId,
      size,
    };
  }

  async checkWorkspaceEmptyFilesLimit(memberId: string, workspace: Workspace) {
    const workspaceOwner = await this.userUsecases.findByUuid(
      workspace.ownerId,
    );

    const [maxZeroSizeFilesLimit, zeroSizeFilesCount] = await Promise.all([
      this.featureLimitService.getUserLimitByLabel(
        LimitLabels.MaxZeroSizeFiles,
        workspaceOwner,
      ),
      this.fileRepository.getZeroSizeFilesCountInWorkspaceByMember(
        memberId,
        workspace.id,
      ),
    ]);

    if (
      maxZeroSizeFilesLimit.shouldLimitBeEnforced({
        currentCount: zeroSizeFilesCount,
      })
    ) {
      throw new EmptyFilesLimitReachedException(
        'You can not have more empty files in this workspace',
      );
    }
  }

  async deleteUserTrashedFilesBatch(
    user: User,
    limit: number,
  ): Promise<number> {
    return this.fileRepository.deleteUserTrashedFilesBatch(user.id, limit);
  }

  async moveFile(
    user: User,
    fileUuid: File['fileId'],
    destinationData: MoveFileDto,
  ): Promise<File> {
    const file = await this.fileRepository.findByUuid(fileUuid, user.id);
    if (!file || file.isDeleted()) {
      throw new UnprocessableEntityException(
        `File ${fileUuid} can not be moved`,
      );
    }

    const destinationFolder = await this.folderUsecases.getFolderByUuid(
      destinationData.destinationFolder,
      user,
    );

    if (!destinationFolder || destinationFolder.isRemoved()) {
      throw new UnprocessableEntityException(
        `File can not be moved to ${destinationData.destinationFolder}`,
      );
    }

    const plainName =
      destinationData.name ??
      file.plainName ??
      this.cryptoService.decryptName(file.name, file.folderId);
    const type = destinationData.type ?? file.type;

    file.setPlainName(plainName);
    file.setType(type);

    if (!file.isFilenameValid()) {
      throw new BadRequestException('Filename is not valid');
    }

    const exists = await this.fileRepository.findByPlainNameAndFolderId(
      file.userId,
      file.plainName,
      file.type,
      destinationFolder.uuid,
      FileStatus.EXISTS,
    );

    if (exists) {
      if (exists.uuid === file.uuid) {
        throw new ConflictException(
          `File ${fileUuid} was already moved to that location`,
        );
      }
      throw new ConflictException(
        'A file with the same name already exists in destination folder',
      );
    }

    const destinationEncryptedName = this.cryptoService.encryptName(
      file.plainName,
      destinationFolder.id,
    );

    const updateData: Partial<File> = {
      folderId: destinationFolder.id,
      folderUuid: destinationFolder.uuid,
      name: destinationEncryptedName,
      status: FileStatus.EXISTS,
      plainName: file.plainName,
      type: file.type,
    };

    const wasTrashed = file.status === FileStatus.TRASHED;

    await this.fileRepository.updateByUuidAndUserId(
      fileUuid,
      user.id,
      updateData,
    );

    return Object.assign(file, updateData);
  }

  decrypFileName(file: File): any {
    const decryptedName =
      file.plainName ??
      this.cryptoService.decryptName(file.name, file.folderId);

    if (decryptedName === '') {
      return File.build(file);
    }

    return File.build({
      ...file,
      name: decryptedName,
      plainName: decryptedName,
    });
  }

  addOldAttributes(file: File): any {
    const thumbnails = file.thumbnails ?? [];

    const thumbnailsWithOldAttributers = thumbnails.map((thumbnail) => ({
      ...thumbnail,
      bucket_id: thumbnail.bucketId,
      bucket_file: thumbnail.bucketFile,
    }));

    return File.build({
      ...file,
      thumbnails: thumbnailsWithOldAttributers,
    });
  }

  /**
   * Gets the number of orphan files of a given user
   * @param userId User whose files are orphan
   * @returns The number of orphan files
   */
  getOrphanFilesCount(userId: UserAttributes['id']) {
    return this.fileRepository.getFilesWhoseFolderIdDoesNotExist(userId);
  }

  getTrashFilesCount(userId: UserAttributes['id']) {
    return this.fileRepository.getFilesCountWhere({
      userId,
      status: FileStatus.TRASHED,
    });
  }

  getDriveFilesCount(userId: UserAttributes['id']) {
    return this.fileRepository.getFilesCountWhere({
      userId,
      status: FileStatus.EXISTS,
    });
  }

  async findByPlainNameAndFolderId(
    userId: FileAttributes['userId'],
    plainName: FileAttributes['plainName'],
    type: FileAttributes['type'],
    folderUuid: FileAttributes['folderUuid'],
  ): Promise<File | null> {
    return this.fileRepository.findByPlainNameAndFolderId(
      userId,
      plainName,
      type,
      folderUuid,
      FileStatus.EXISTS,
    );
  }

  async getFileMetadataByPath(
    user: UserAttributes,
    filePath: string,
  ): Promise<File | null> {
    const path = getPathFileData(filePath);

    const folder = await this.folderUsecases.getFolderMetadataByPath(
      user,
      path.folderPath,
    );
    if (!folder) {
      throw new NotFoundException('Parent folders not found');
    }

    const file = await this.findByPlainNameAndFolderId(
      user.id,
      path.fileName,
      path.fileType,
      folder.uuid,
    );
    return file;
  }

  async getFile(where: Partial<File>): Promise<File> {
    return this.fileRepository.findOneBy(where);
  }

  async hasUploadedFiles(user: User) {
    const file = await this.fileRepository.findOneBy({ userId: user.id });
    return file !== null;
  }

  async addFileReplacementDelta(
    user: User,
    oldFileData: File,
    newFileData: File,
  ): Promise<Usage | null> {
    const lockFileId =
      newFileData.fileId || oldFileData.fileId || newFileData.uuid;
    const lockKey = `file-size-change:${lockFileId}`;
    const lockAcquired = await this.redisService
      .tryAcquireLock(lockKey, 3000)
      .catch((_) => {
        new Logger('USAGE/REPLACEMENT').warn(
          {
            lockKey,
            user: { email: user.email, uuid: user.uuid, userId: user.id },
            newFileData: { size: newFileData.size, fileId: newFileData.fileId },
            oldFileData: { size: oldFileData.size, fileId: oldFileData.fileId },
          },
          'Could not acquire lock for adding file replacement delta',
        );
        return true;
      });

    if (!lockAcquired) {
      return null;
    }

    return this.usageService.addFileReplacementDelta(
      user,
      oldFileData,
      newFileData,
    );
  }

  async isFileVersionable(
    userUuid: string,
    fileType: VersionableFileExtension,
    fileSize: bigint,
  ): Promise<{
    versionable: boolean;
    limits: {
      enabled: boolean;
      maxFileSize: number;
      retentionDays: number;
      maxVersions: number;
    } | null;
  }> {
    if (!VERSIONABLE_FILE_EXTENSIONS.includes(fileType)) {
      return { versionable: false, limits: null };
    }

    const limits =
      await this.featureLimitService.getFileVersioningLimits(userUuid);

    if (!limits.enabled) {
      return { versionable: false, limits };
    }

    if (fileSize > BigInt(limits.maxFileSize)) {
      return { versionable: false, limits };
    }

    return { versionable: true, limits };
  }

  async getFileLimits(user: User): Promise<{
    versioning: {
      enabled: boolean;
      maxFileSize: number;
      retentionDays: number;
      maxVersions: number;
    };
    maxUploadFileSize: number | null;
    photosAccess: boolean;
  }> {
    const [versioning, maxUploadFileSize, photosAccessLimit] =
      await Promise.all([
        this.featureLimitService.getFileVersioningLimits(user.uuid),
        this.featureLimitService.getMaxUploadFileSize(user),
        this.featureLimitService.getUserLimitByLabel(
          LimitLabels.PhotosAccess,
          user,
        ),
      ]);
    return {
      versioning,
      maxUploadFileSize,
      photosAccess: photosAccessLimit?.isFeatureEnabled() ?? false,
    };
  }

  async undoFileVersioning(
    userUuid: string,
  ): Promise<{ deletedCount: number }> {
    return this.undoFileVersioningAction.execute(userUuid, {
      batchSize: 1000,
    });
  }

  async partialUndoFileVersioning(
    userUuid: string,
    limits: { retentionDays: number; maxVersions: number },
  ): Promise<{ deletedCount: number }> {
    return this.undoFileVersioningAction.execute(userUuid, {
      batchSize: 1000,
      limits,
    });
  }
}
