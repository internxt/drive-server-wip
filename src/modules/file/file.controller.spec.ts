import { createMock } from '@golevelup/ts-jest';
import { Test, type TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  InternalServerErrorException,
  type Logger,
  NotFoundException,
  RequestTimeoutException,
} from '@nestjs/common';
import { v4 } from 'uuid';
import {
  newFile,
  newFolder,
  newUser,
  newVersioningLimits,
} from '../../../test/fixtures';
import { FileUseCases } from './file.usecase';
import { User } from '../user/user.domain';
import { type File, FileStatus } from './file.domain';
import { FileController } from './file.controller';
import API_LIMITS from '../../lib/http/limits';
import { type UpdateFileMetaDto } from './dto/update-file-meta.dto';
import { ThumbnailUseCases } from '../thumbnail/thumbnail.usecase';
import { type ThumbnailDto } from '../thumbnail/dto/thumbnail.dto';
import { type CreateThumbnailDto } from '../thumbnail/dto/create-thumbnail.dto';
import { ThumbnailModule } from '../thumbnail/thumbnail.module';
import { BridgeModule } from './../../externals/bridge/bridge.module';
import { ClientEnum } from '../../common/enums/platform.enum';
import { type CreateFileDto } from './dto/create-file.dto';
import { type ReplaceFileDto } from './dto/replace-file.dto';
import { StorageNotificationService } from '../../externals/notifications/storage.notifications.service';
import { type GetFilesDto } from './dto/get-files.dto';
import { SortOrder } from '../../common/order.type';

describe('FileController', () => {
  let fileController: FileController;
  let fileUseCases: FileUseCases;
  let thumbnailUseCases: ThumbnailUseCases;
  let storageNotificationService: StorageNotificationService;

  let file: File;
  const clientId = ClientEnum.Web;

  const requester = newUser();

  const userMocked = User.build({
    id: 1,
    userId: 'userId',
    name: 'User Owner',
    lastname: 'Lastname',
    email: 'fake@internxt.com',
    username: 'fake',
    bridgeUser: null,
    rootFolderId: 1,
    errorLoginCount: 0,
    isEmailActivitySended: 1,
    referralCode: null,
    referrer: null,
    syncDate: new Date(),
    uuid: 'uuid',
    lastResend: new Date(),
    credit: null,
    welcomePack: true,
    registerCompleted: true,
    backupsBucket: 'bucket',
    sharedWorkspace: true,
    avatar: 'avatar',
    password: '',
    mnemonic: '',
    hKey: undefined,
    secret_2FA: '',
    lastPasswordChangedAt: new Date(),
    emailVerified: false,
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [BridgeModule, ThumbnailModule],
      controllers: [FileController],
      providers: [FileUseCases, StorageNotificationService],
    })
      .useMocker(() => createMock())
      .setLogger(createMock<Logger>())
      .compile();

    fileController = module.get<FileController>(FileController);
    fileUseCases = module.get<FileUseCases>(FileUseCases);
    thumbnailUseCases = module.get<ThumbnailUseCases>(ThumbnailUseCases);
    storageNotificationService = module.get<StorageNotificationService>(
      StorageNotificationService,
    );
    file = newFile();
  });

  describe('move file', () => {
    it('When move file is requested with valid params, then the file is returned with its updated properties', async () => {
      const destinationFolder = newFolder();
      const expectedFile = newFile({
        attributes: {
          ...file,
          name: 'newencrypted-' + file.name,
          folderId: destinationFolder.id,
          folderUuid: destinationFolder.uuid,
          status: FileStatus.EXISTS,
          plainName: 'newName',
          type: 'newType',
        },
      });

      jest.spyOn(fileUseCases, 'moveFile').mockResolvedValue(expectedFile);

      const result = await fileController.moveFile(
        userMocked,
        file.uuid,
        {
          destinationFolder: destinationFolder.uuid,
          name: 'newName',
          type: 'newType',
        },
        clientId,
        requester,
      );
      expect(result).toEqual(expectedFile);
    });
  });

  describe('getRecentFiles', () => {
    it('When getRecentFiles is requested with valid params, then it should return the recent files', async () => {
      const limit = 10;
      const files = [
        newFile({ owner: userMocked }),
        newFile({ owner: userMocked }),
      ];
      jest.spyOn(fileUseCases, 'getRecentFiles').mockResolvedValue(files);

      const result = await fileController.getRecentFiles(userMocked, limit);
      expect(result).toEqual(files);
      expect(fileUseCases.getRecentFiles).toHaveBeenCalledWith(userMocked.id, {
        limit,
        offset: 0,
      });
    });

    it('When getRecentFiles is requested with no limit, then it should use upper bound limit', () => {
      const files = [
        newFile({ owner: userMocked }),
        newFile({ owner: userMocked }),
      ];

      jest.spyOn(fileUseCases, 'getRecentFiles').mockResolvedValue(files);

      fileController.getRecentFiles(userMocked);

      expect(fileUseCases.getRecentFiles).toHaveBeenCalledWith(userMocked.id, {
        limit: API_LIMITS.FILES.GET.LIMIT.UPPER_BOUND,
        offset: 0,
      });
    });
  });

  describe('get file by path', () => {
    it('When get file metadata by path is requested with a valid path, then the file is returned', async () => {
      const expectedFile = newFile();
      const filePath = '/test/file.png';
      jest
        .spyOn(fileUseCases, 'getFileMetadataByPath')
        .mockResolvedValue(expectedFile);

      const result = await fileController.getFileMetaByPath(
        userMocked,
        filePath,
      );
      expect(result).toEqual(expectedFile);
    });

    it('When get folder metadata by path is requested with a valid path that not exists, then it should throw a not found error', async () => {
      const filePath = '/test/file.png';
      jest.spyOn(fileUseCases, 'getFileMetadataByPath').mockResolvedValue(null);

      await expect(
        fileController.getFileMetaByPath(userMocked, filePath),
      ).rejects.toThrow(NotFoundException);
    });

    it('When get file metadata by path is requested with an invalid path, then it should throw an error', async () => {
      await expect(
        fileController.getFileMetaByPath(userMocked, 'invalidpath'),
      ).rejects.toThrow(BadRequestException);

      await expect(
        fileController.getFileMetaByPath(userMocked, ''),
      ).rejects.toThrow(BadRequestException);
    });

    it('When get file metadata by path is requested with a path length > 1024, then it should throw an error', async () => {
      const longPath = '/' + 'a'.repeat(1025);

      await expect(
        fileController.getFileMetaByPath(userMocked, longPath),
      ).rejects.toThrow('Path is too deep');
    });

    it('When the folder path lookup times out, then it should throw a request timeout error', async () => {
      const filePath = '/test/file.png';
      jest
        .spyOn(fileUseCases, 'getFileMetadataByPath')
        .mockRejectedValue(
          new RequestTimeoutException('Folder metadata search timed out'),
        );

      await expect(
        fileController.getFileMetaByPath(userMocked, filePath),
      ).rejects.toThrow(RequestTimeoutException);
    });

    it('When an unexpected error occurs, then it should throw the error', async () => {
      const filePath = '/test/file.png';
      const error = new Error('Unexpected database error');
      jest
        .spyOn(fileUseCases, 'getFileMetadataByPath')
        .mockRejectedValue(error);

      await expect(
        fileController.getFileMetaByPath(userMocked, filePath),
      ).rejects.toThrow(error);
    });
  });

  describe('update File MetaData by uuid', () => {
    it('When updateFileMetadata is missing properties, then it should fail', async () => {
      await expect(
        fileController.updateFileMetadata(
          userMocked,
          newFile().uuid,
          null,
          clientId,
          requester,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        fileController.updateFileMetadata(
          userMocked,
          newFile().uuid,
          undefined,
          clientId,
          requester,
        ),
      ).rejects.toThrow(BadRequestException);

      await expect(
        fileController.updateFileMetadata(
          userMocked,
          newFile().uuid,
          {},
          clientId,
          requester,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('When updateFileMetadata is requested with valid properties, then it should update the file', async () => {
      const mockFile = newFile();
      const newMetadataInfo: UpdateFileMetaDto = {
        plainName: 'test',
        type: 'png',
      };

      const expectedFile = {
        ...mockFile,
        ...newMetadataInfo,
      };

      jest
        .spyOn(fileUseCases, 'updateFileMetaData')
        .mockResolvedValue(expectedFile);

      const result = await fileController.updateFileMetadata(
        userMocked,
        mockFile.uuid,
        newMetadataInfo,
        clientId,
        requester,
      );
      expect(result).toEqual(expectedFile);
    });
  });

  describe('Getting the thumbnails of several files', () => {
    it('When the user requests several files, then the thumbnails found are returned', async () => {
      const fileUuids = [v4(), v4()];
      const thumbnails = [
        {
          fileUuid: fileUuids[0],
          bucketId: 'bucketId',
          bucketFile: 'bucketFile',
          type: 'png',
          size: 100,
        },
      ];
      jest
        .spyOn(thumbnailUseCases, 'getThumbnailsByFileUuids')
        .mockResolvedValue(thumbnails);

      const result = await fileController.getThumbnails(userMocked, {
        fileUuids,
      });

      expect(result).toEqual({ thumbnails });
      expect(thumbnailUseCases.getThumbnailsByFileUuids).toHaveBeenCalledWith(
        userMocked,
        fileUuids,
      );
    });
  });

  describe('createThumbnail', () => {
    const createThumbnailDto: CreateThumbnailDto = {
      fileUuid: v4(),
      maxWidth: 300,
      maxHeight: 300,
      type: 'png',
      size: 19658,
      bucketId: '32fb049a85f433f5079cd72e',
      bucketFile: '67d02d2c52b2da002bf29f8a',
      encryptVersion: '03-aes',
    };
    const thumbnailDto: ThumbnailDto = {
      id: 1,
      fileId: 0,
      ...createThumbnailDto,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    it('When a valid CreateThumbnailDto is provided, then it should return a ThumbnailDto', async () => {
      jest
        .spyOn(thumbnailUseCases, 'createThumbnail')
        .mockResolvedValue(thumbnailDto);
      const result = await fileController.createThumbnail(
        userMocked,
        createThumbnailDto,
      );
      expect(result).toEqual(thumbnailDto);
      expect(thumbnailUseCases.createThumbnail).toHaveBeenCalledWith(
        userMocked,
        createThumbnailDto,
      );
    });

    it('When an error occurs during thumbnail creation, then it should throw', async () => {
      jest
        .spyOn(thumbnailUseCases, 'createThumbnail')
        .mockRejectedValue(new InternalServerErrorException());
      await expect(
        fileController.createThumbnail(userMocked, createThumbnailDto),
      ).rejects.toThrow(InternalServerErrorException);
    });
  });

  describe('deleteFileByUuid', () => {
    const uuid = v4();
    const clientId = ClientEnum.Web;
    it('When a valid uuid is provided, then it should return a success response', async () => {
      jest
        .spyOn(fileUseCases, 'deleteFilePermanently')
        .mockResolvedValue({ id: 1234, uuid: file.uuid });
      const result = await fileController.deleteFileByUuid(
        userMocked,
        uuid,
        clientId,
      );
      expect(result).toEqual({ deleted: true });
      expect(fileUseCases.deleteFilePermanently).toHaveBeenCalledWith(
        userMocked,
        { uuid },
      );
    });

    it('When an error occurs during deletion, then it should throw', async () => {
      jest
        .spyOn(fileUseCases, 'deleteFilePermanently')
        .mockRejectedValue(new NotFoundException());
      await expect(
        fileController.deleteFileByUuid(userMocked, uuid, clientId),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('deleteFileByFileId', () => {
    const bucketId = 'test-bucket';
    const fileId = 'test-file-id';

    it('When called, then it should delete the file without sending notification', async () => {
      jest
        .spyOn(fileUseCases, 'deleteFileByFileId')
        .mockResolvedValue(undefined);
      const storageNotificationSpy = jest.spyOn(
        fileController['storageNotificationService'],
        'fileDeleted',
      );

      await fileController.deleteFileByFileId(userMocked, bucketId, fileId);

      expect(fileUseCases.deleteFileByFileId).toHaveBeenCalledWith(
        userMocked,
        bucketId,
        fileId,
      );
      expect(storageNotificationSpy).not.toHaveBeenCalled();
    });

    it('When fileUseCase throws an error, then it should be propagated', async () => {
      jest
        .spyOn(fileUseCases, 'deleteFileByFileId')
        .mockRejectedValue(
          new InternalServerErrorException('Error deleting file from network'),
        );

      await expect(
        fileController.deleteFileByFileId(userMocked, bucketId, fileId),
      ).rejects.toThrow('Error deleting file from network');
    });
  });

  describe('createFile', () => {
    const createFileDto: CreateFileDto = {
      bucket: 'test-bucket',
      fileId: 'file-id',
      encryptVersion: 'v1',
      folderUuid: 'folder-uuid',
      size: BigInt(100),
      plainName: 'test-file.txt',
      type: 'text/plain',
      modificationTime: new Date(),
      date: new Date(),
    };

    it('When createFile is called with valid dto, then it should create file and send notification', async () => {
      const createdFile = newFile({
        attributes: {
          ...createFileDto,
          id: 1,
          userId: userMocked.id,
          uuid: v4(),
          status: FileStatus.EXISTS,
        },
      });

      jest.spyOn(fileUseCases, 'createFile').mockResolvedValue(createdFile);
      jest
        .spyOn(storageNotificationService, 'fileCreated')
        .mockImplementation();

      const result = await fileController.createFile(
        userMocked,
        createFileDto,
        clientId,
        undefined,
      );

      expect(result).toEqual(createdFile);
      expect(fileUseCases.createFile).toHaveBeenCalledWith(
        userMocked,
        createFileDto,
        undefined,
      );
      expect(storageNotificationService.fileCreated).toHaveBeenCalledWith({
        payload: createdFile,
        user: userMocked,
        clientId,
      });
    });

    it('When createFile throws an error, then it should propagate the error', async () => {
      jest
        .spyOn(fileUseCases, 'createFile')
        .mockRejectedValue(new BadRequestException('Invalid folder'));

      await expect(
        fileController.createFile(
          userMocked,
          createFileDto,
          clientId,
          undefined,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getFileCount', () => {
    it('When getFileCount is called without status, then it should return drive files count', async () => {
      const count = 42;
      jest.spyOn(fileUseCases, 'getDriveFilesCount').mockResolvedValue(count);

      const result = await fileController.getFileCount(userMocked);

      expect(result).toEqual({ count });
      expect(fileUseCases.getDriveFilesCount).toHaveBeenCalledWith(
        userMocked.id,
      );
    });

    it('When getFileCount is called with orphan status, then it should return orphan files count', async () => {
      const count = 15;
      jest.spyOn(fileUseCases, 'getOrphanFilesCount').mockResolvedValue(count);

      const result = await fileController.getFileCount(userMocked, 'orphan');

      expect(result).toEqual({ count });
      expect(fileUseCases.getOrphanFilesCount).toHaveBeenCalledWith(
        userMocked.id,
      );
    });

    it('When getFileCount is called with trashed status, then it should return trashed files count', async () => {
      const count = 7;
      jest.spyOn(fileUseCases, 'getTrashFilesCount').mockResolvedValue(count);

      const result = await fileController.getFileCount(userMocked, 'trashed');

      expect(result).toEqual({ count });
      expect(fileUseCases.getTrashFilesCount).toHaveBeenCalledWith(
        userMocked.id,
      );
    });

    it('When getFileCount is called with invalid status, then it should throw BadRequestException', async () => {
      await expect(
        fileController.getFileCount(userMocked, 'invalid' as any),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getFileMetadata', () => {
    const validUuid = v4();

    it('When getFileMetadata is called with valid uuid, then it should return file metadata', async () => {
      const mockFile = newFile({ attributes: { uuid: validUuid } });
      jest.spyOn(fileUseCases, 'getFileMetadata').mockResolvedValue(mockFile);

      const result = await fileController.getFileMetadata(
        userMocked,
        validUuid,
      );

      expect(result).toEqual(mockFile);
      expect(fileUseCases.getFileMetadata).toHaveBeenCalledWith(
        userMocked,
        validUuid,
      );
    });

    it('When getFileMetadata throws NotFoundException, then it should propagate the error', async () => {
      jest
        .spyOn(fileUseCases, 'getFileMetadata')
        .mockRejectedValue(new NotFoundException('File not found'));

      await expect(
        fileController.getFileMetadata(userMocked, validUuid),
      ).rejects.toThrow(NotFoundException);
    });

    it('When getFileMetadata throws unexpected error, then it should log and not throw', async () => {
      const unexpectedError = new Error('Unexpected error');
      jest
        .spyOn(fileUseCases, 'getFileMetadata')
        .mockRejectedValue(unexpectedError);

      const result = await fileController.getFileMetadata(
        userMocked,
        validUuid,
      );

      expect(result).toBeUndefined();
    });
  });

  describe('replaceFile', () => {
    const validUuid = v4();
    const replaceFileDto: ReplaceFileDto = {
      fileId: 'new-file-id',
      size: BigInt(200),
    };
    it('When replaceFile is called with valid data, then it should replace file and send notification', async () => {
      const replacedFile = newFile({
        attributes: {
          uuid: validUuid,
          size: BigInt(100),
          fileId: 'test-file-id',
        },
      });
      jest.spyOn(fileUseCases, 'replaceFile').mockResolvedValue(replacedFile);
      jest
        .spyOn(storageNotificationService, 'fileUpdated')
        .mockImplementation();

      const result = await fileController.replaceFile(
        userMocked,
        validUuid,
        replaceFileDto,
        clientId,
        requester,
      );

      expect(result).toEqual(replacedFile);
      expect(fileUseCases.replaceFile).toHaveBeenCalledWith(
        userMocked,
        validUuid,
        replaceFileDto,
        null,
      );
      expect(storageNotificationService.fileUpdated).toHaveBeenCalledWith({
        payload: replacedFile,
        user: requester,
        clientId,
      });
    });

    it('When replaceFile throws an error, then it should log and re-throw the error', async () => {
      const error = new Error('Replace failed');
      jest.spyOn(fileUseCases, 'replaceFile').mockRejectedValue(error);

      await expect(
        fileController.replaceFile(
          userMocked,
          validUuid,
          replaceFileDto,
          clientId,
          requester,
        ),
      ).rejects.toThrow(error);
    });
  });

  describe('getFiles', () => {
    const validLimit = 50;
    const validOffset = 0;

    it('When getFiles is called with valid parameters, then it should return files', async () => {
      const mockFiles = [
        newFile({ attributes: { size: BigInt(100), fileId: 'file-1' } }),
        newFile({ attributes: { size: BigInt(200), fileId: 'file-2' } }),
      ];
      jest
        .spyOn(fileUseCases, 'getNotTrashedFilesUpdatedAfter')
        .mockResolvedValue(mockFiles);

      const queryParams: GetFilesDto = {
        limit: validLimit,
        offset: validOffset,
        status: FileStatus.EXISTS,
        sort: 'plainName',
        order: SortOrder.ASC,
        updatedAt: '2023-01-01T00:00:00.000Z',
      };

      const result = await fileController.getFiles(userMocked, queryParams);

      expect(result).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            size: BigInt(100),
            fileId: 'file-1',
          }),
          expect.objectContaining({
            size: BigInt(200),
            fileId: 'file-2',
          }),
        ]),
      );
      expect(fileUseCases.getNotTrashedFilesUpdatedAfter).toHaveBeenCalledWith(
        userMocked.id,
        expect.any(Date),
        expect.objectContaining({
          limit: validLimit,
          offset: validOffset,
          sort: [['plainName', 'ASC']],
        }),
      );
    });

    it('When getFiles is called with ALL status, then it should handle all statuses', async () => {
      const mockFiles = [
        newFile({ attributes: { size: BigInt(100), fileId: 'file-1' } }),
        newFile({ attributes: { size: BigInt(200), fileId: 'file-2' } }),
      ];
      jest
        .spyOn(fileUseCases, 'getAllFilesUpdatedAfter')
        .mockResolvedValue(mockFiles);

      const queryParams: GetFilesDto = {
        limit: validLimit,
        offset: validOffset,
        status: 'ALL',
      };

      await fileController.getFiles(userMocked, queryParams);

      expect(fileUseCases.getAllFilesUpdatedAfter).toHaveBeenCalledWith(
        userMocked.id,
        expect.any(Date),
        expect.objectContaining({
          limit: validLimit,
          offset: validOffset,
        }),
      );
    });

    it('When getFiles is called with TRASHED status, then it should filter trashed files', async () => {
      const mockFiles = [
        newFile({
          attributes: {
            status: FileStatus.TRASHED,
            size: BigInt(100),
            fileId: 'trashed-file',
          },
        }),
      ];
      jest
        .spyOn(fileUseCases, 'getTrashedFilesUpdatedAfter')
        .mockResolvedValue(mockFiles);

      const queryParams: GetFilesDto = {
        limit: validLimit,
        offset: validOffset,
        status: FileStatus.TRASHED,
      };

      await fileController.getFiles(userMocked, queryParams);

      expect(fileUseCases.getTrashedFilesUpdatedAfter).toHaveBeenCalledWith(
        userMocked.id,
        expect.any(Date),
        expect.objectContaining({
          limit: validLimit,
          offset: validOffset,
        }),
      );
    });
  });

  describe('getLimits', () => {
    it('When getLimits is called, then it should return file limits for the user', async () => {
      const versioningLimits = newVersioningLimits();
      const limits = {
        versioning: versioningLimits,
        maxUploadFileSize: 1073741824,
        photosAccess: true,
      };
      jest.spyOn(fileUseCases, 'getFileLimits').mockResolvedValue(limits);

      const result = await fileController.getLimits(userMocked);

      expect(result).toEqual(limits);
      expect(fileUseCases.getFileLimits).toHaveBeenCalledWith(userMocked);
    });

    it('When user has free tier, then it should return disabled versioning limits and null maxUploadFileSize', async () => {
      const freeLimits = newVersioningLimits({
        enabled: false,
        maxFileSize: 0,
        retentionDays: 0,
        maxVersions: 0,
      });
      const limits = {
        versioning: freeLimits,
        maxUploadFileSize: null,
        photosAccess: false,
      };
      jest.spyOn(fileUseCases, 'getFileLimits').mockResolvedValue(limits);

      const result = await fileController.getLimits(userMocked);

      expect(result).toEqual(limits);
      expect(result.versioning.enabled).toBe(false);
      expect(result.maxUploadFileSize).toBeNull();
    });

    it('When getFileLimits throws an error, then it should propagate the error', async () => {
      const error = new NotFoundException('User not found');
      jest.spyOn(fileUseCases, 'getFileLimits').mockRejectedValue(error);

      await expect(fileController.getLimits(userMocked)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getFilesSync', () => {
    const buildQuery = (overrides = {}) => ({
      status: FileStatus.EXISTS,
      updatedAt: new Date('2024-01-01T00:00:00.000Z').toISOString(),
      cursor: undefined,
      limit: undefined,
      ...overrides,
    });

    it('When called, then it should call the usecase with parsed params', async () => {
      const query = buildQuery();
      jest
        .spyOn(fileUseCases, 'getFilesUpdatedAfterWithCursor')
        .mockResolvedValueOnce({
          files: [],
          hasMore: false,
          nextCursor: null,
        });

      await fileController.getFilesSync(userMocked, query as any);

      expect(fileUseCases.getFilesUpdatedAfterWithCursor).toHaveBeenCalledWith(
        userMocked.id,
        query.status,
        new Date(query.updatedAt),
        250,
        undefined,
      );
    });

    it('When updatedAt is not provided, then it should default to the epoch', async () => {
      const query = buildQuery({ updatedAt: undefined, cursor: 'abc' });
      jest
        .spyOn(fileUseCases, 'getFilesUpdatedAfterWithCursor')
        .mockResolvedValueOnce({
          files: [],
          hasMore: false,
          nextCursor: null,
        });

      await fileController.getFilesSync(userMocked, query as any);

      expect(fileUseCases.getFilesUpdatedAfterWithCursor).toHaveBeenCalledWith(
        userMocked.id,
        query.status,
        new Date(1),
        250,
        'abc',
      );
    });

    it('When limit is greater than 250, then it should cap it to 250', async () => {
      const query = buildQuery({ limit: 1000 });
      jest
        .spyOn(fileUseCases, 'getFilesUpdatedAfterWithCursor')
        .mockResolvedValueOnce({
          files: [],
          hasMore: false,
          nextCursor: null,
        });

      await fileController.getFilesSync(userMocked, query as any);

      expect(fileUseCases.getFilesUpdatedAfterWithCursor).toHaveBeenCalledWith(
        userMocked.id,
        query.status,
        expect.any(Date),
        250,
        undefined,
      );
    });

    it('When a limit is provided, then it should forward it instead of the default', async () => {
      const query = buildQuery({ limit: 50 });
      jest
        .spyOn(fileUseCases, 'getFilesUpdatedAfterWithCursor')
        .mockResolvedValueOnce({
          files: [],
          hasMore: false,
          nextCursor: null,
        });

      await fileController.getFilesSync(userMocked, query as any);

      expect(fileUseCases.getFilesUpdatedAfterWithCursor).toHaveBeenCalledWith(
        userMocked.id,
        query.status,
        expect.any(Date),
        50,
        undefined,
      );
    });

    it('When files are returned, then it should strip deleted/removed fields', async () => {
      const rawFile = {
        ...newFile(),
        plainName: 'already-set',
        deleted: true,
        deletedAt: new Date(),
        removed: true,
        removedAt: new Date(),
      };
      jest
        .spyOn(fileUseCases, 'getFilesUpdatedAfterWithCursor')
        .mockResolvedValueOnce({
          files: [rawFile as any],
          hasMore: false,
          nextCursor: null,
        });

      const result = await fileController.getFilesSync(
        userMocked,
        buildQuery() as any,
      );

      expect(result.files[0]).not.toHaveProperty('deleted');
      expect(result.files[0]).not.toHaveProperty('deletedAt');
      expect(result.files[0]).not.toHaveProperty('removed');
      expect(result.files[0]).not.toHaveProperty('removedAt');
    });

    it('When a file has no plainName, then it should decrypt it via decrypFileName', async () => {
      const rawFile = { ...newFile(), plainName: undefined };
      jest
        .spyOn(fileUseCases, 'getFilesUpdatedAfterWithCursor')
        .mockResolvedValueOnce({
          files: [rawFile as any],
          hasMore: false,
          nextCursor: null,
        });
      jest
        .spyOn(fileUseCases, 'decrypFileName')
        .mockReturnValue({ plainName: 'decrypted-name' } as any);

      const result = await fileController.getFilesSync(
        userMocked,
        buildQuery() as any,
      );

      expect(fileUseCases.decrypFileName).toHaveBeenCalledWith(rawFile);
      expect(result.files[0].plainName).toBe('decrypted-name');
    });

    it('When a file already has a plainName, then it should not call decrypFileName', async () => {
      const rawFile = { ...newFile(), plainName: 'already-set' };
      jest
        .spyOn(fileUseCases, 'getFilesUpdatedAfterWithCursor')
        .mockResolvedValueOnce({
          files: [rawFile as any],
          hasMore: false,
          nextCursor: null,
        });
      jest.spyOn(fileUseCases, 'decrypFileName');

      const result = await fileController.getFilesSync(
        userMocked,
        buildQuery() as any,
      );

      expect(fileUseCases.decrypFileName).not.toHaveBeenCalled();
      expect(result.files[0].plainName).toBe('already-set');
    });

    it('When the usecase returns a nextCursor, then it should be returned as-is', async () => {
      jest
        .spyOn(fileUseCases, 'getFilesUpdatedAfterWithCursor')
        .mockResolvedValueOnce({
          files: [],
          hasMore: true,
          nextCursor: 'encoded-cursor-token',
        });

      const result = await fileController.getFilesSync(
        userMocked,
        buildQuery() as any,
      );

      expect(result.nextCursor).toBe('encoded-cursor-token');
    });
  });
});
