import { Test, type TestingModule } from '@nestjs/testing';
import { createMock } from '@golevelup/ts-jest';
import { FolderUseCases, type SortParamsFolder } from './folder.usecase';
import { SequelizeFolderRepository } from './folder.repository';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotAcceptableException,
  NotFoundException,
  UnprocessableEntityException,
  RequestTimeoutException,
} from '@nestjs/common';
import { v4 } from 'uuid';
import { Folder, type FolderOptions } from './folder.domain';
import { type FolderAttributes } from './folder.attributes';
import { BridgeModule } from '../../externals/bridge/bridge.module';
import { CryptoModule } from '../../externals/crypto/crypto.module';
import { CryptoService } from '../../externals/crypto/crypto.service';
import { User } from '../user/user.domain';
import {
  newFile,
  newFolder,
  newUser,
  newWorkspace,
} from '../../../test/fixtures';
import { CalculateFolderSizeTimeoutException } from './exception/calculate-folder-size-timeout.exception';
import {
  FOLDER_MOVE_INTO_ITSELF,
  FolderMoveIntoItselfException,
} from './exception/folder-move-into-itself.exception';
import { SharingService } from '../sharing/sharing.service';
import { type UpdateFolderMetaDto } from './dto/update-folder-meta.dto';
import { FileStatus } from '../file/file.domain';
import { FolderStatus } from './folder.domain';
import { SequelizeFileRepository } from '../file/file.repository';
import { FavoriteUseCases } from '../favorite/favorite.usecase';
import { FavoriteItemType } from '../favorite/favorite.domain';
import { SequelizeFavoriteRepository } from '../favorite/favorite.repository';
import { type GetFolderContentFoldersCursorDto } from './dto/get-folder-content-folders-cursor.dto';
import { SortOrder } from '../../common/order.type';

const folderId = 4;
const user = newUser();

describe('FolderUseCases', () => {
  let service: FolderUseCases;
  let folderRepository: SequelizeFolderRepository;
  let cryptoService: CryptoService;
  let sharingService: SharingService;
  let fileRepository: SequelizeFileRepository;
  let favoriteUseCases: FavoriteUseCases;
  let favoriteRepository: SequelizeFavoriteRepository;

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
    uuid: v4(),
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
      imports: [BridgeModule, CryptoModule],
      providers: [FolderUseCases],
    })
      .useMocker(() => createMock())
      .compile();

    service = module.get<FolderUseCases>(FolderUseCases);
    folderRepository = module.get<SequelizeFolderRepository>(
      SequelizeFolderRepository,
    );
    cryptoService = module.get<CryptoService>(CryptoService);
    sharingService = module.get<SharingService>(SharingService);
    fileRepository = module.get<SequelizeFileRepository>(
      SequelizeFileRepository,
    );
    favoriteUseCases = module.get<FavoriteUseCases>(FavoriteUseCases);
    favoriteRepository = module.get<SequelizeFavoriteRepository>(
      SequelizeFavoriteRepository,
    );
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('move folder to trash use case', () => {
    it('calls moveFolderToTrash and return file', async () => {
      const mockFolder = newFolder();
      jest
        .spyOn(folderRepository, 'updateByFolderId')
        .mockResolvedValue(mockFolder);
      const result = await service.moveFolderToTrash(folderId);
      expect(result).toEqual(mockFolder);
    });

    it('throws an error if the folder is not found', async () => {
      jest
        .spyOn(folderRepository, 'updateByFolderId')
        .mockRejectedValue(new NotFoundException());
      expect(service.moveFolderToTrash(folderId)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('move multiple folders to trash', () => {
    const rootFolderBucket = 'bucketRoot';
    const mockFolder = newFolder();

    it('When uuid and id are passed and there is a backup and drive folder, then backups and drive folders should be updated', async () => {
      const mockBackupFolder = newFolder({
        attributes: {
          id: 1,
          parentId: null,
          parentUuid: null,
          name: 'name',
          bucket: 'bucketIdforBackup',
          userId: 1,
          encryptVersion: '03-aes',
          deleted: true,
          plainName: '',
          removed: false,
          removedAt: null,
        },
      });

      jest
        .spyOn(service, 'getFoldersByIds')
        .mockResolvedValue([mockBackupFolder]);
      jest
        .spyOn(folderRepository, 'findUserFoldersByUuid')
        .mockResolvedValue([mockFolder]);
      jest.spyOn(service, 'getFolder').mockResolvedValue({
        bucket: rootFolderBucket,
      } as Folder);
      jest.spyOn(folderRepository, 'updateManyByFolderId');

      await service.moveFoldersToTrash(
        user,
        [mockBackupFolder.id],
        [mockFolder.uuid],
      );

      expect(folderRepository.updateManyByFolderId).toHaveBeenCalledTimes(2);
      expect(folderRepository.updateManyByFolderId).toHaveBeenCalledWith(
        [mockFolder.id],
        {
          deleted: true,
          deletedAt: expect.any(Date),
        },
      );
      expect(folderRepository.updateManyByFolderId).toHaveBeenCalledWith(
        [mockBackupFolder.id],
        {
          deleted: true,
          deletedAt: expect.any(Date),
          removed: true,
          removedAt: expect.any(Date),
        },
      );
      expect(sharingService.bulkRemoveSharings).toHaveBeenCalledWith(
        user,
        [mockBackupFolder.uuid, mockFolder.uuid],
        'folder',
      );
      expect(favoriteUseCases.bulkRemoveFavorites).toHaveBeenCalledWith(
        user,
        [mockBackupFolder.uuid, mockFolder.uuid],
        FavoriteItemType.Folder,
      );
      expect(
        favoriteUseCases.removeFavoritesInsideFolders,
      ).toHaveBeenCalledWith(user, [mockBackupFolder.uuid, mockFolder.uuid]);
    });

    it('When only ids are passed, then only folders by id should be searched', async () => {
      jest.spyOn(service, 'getFoldersByIds').mockResolvedValue([mockFolder]);
      jest.spyOn(service, 'getFolder').mockResolvedValue({
        bucket: rootFolderBucket,
      } as Folder);
      jest.spyOn(folderRepository, 'findUserFoldersByUuid');
      jest.spyOn(service, 'getFoldersByIds');

      await service.moveFoldersToTrash(user, [mockFolder.id]);
      expect(folderRepository.findUserFoldersByUuid).not.toHaveBeenCalled();
      expect(service.getFoldersByIds).toHaveBeenCalledWith(user, [
        mockFolder.id,
      ]);
    });

    it('When you trash regular folders and backup folders, then only regular folders go to the trash bin', async () => {
      const rootFolderBucket = 'drive-bucket';
      const mockDriveFolder = newFolder({
        attributes: { bucket: rootFolderBucket, parentId: 1 },
      });
      const mockBackupFolder = newFolder({
        attributes: { bucket: 'backup-bucket', parentId: null },
      });

      jest
        .spyOn(service, 'getFoldersByIds')
        .mockResolvedValue([mockDriveFolder, mockBackupFolder]);
      jest
        .spyOn(service, 'getFolder')
        .mockResolvedValue({ bucket: rootFolderBucket } as Folder);
      jest.spyOn(folderRepository, 'updateManyByFolderId');

      await service.moveFoldersToTrash(user, [
        mockDriveFolder.id,
        mockBackupFolder.id,
      ]);

      expect(folderRepository.updateManyByFolderId).toHaveBeenCalledTimes(2);
      expect(folderRepository.updateManyByFolderId).toHaveBeenCalledWith(
        [mockDriveFolder.id],
        {
          deleted: true,
          deletedAt: expect.any(Date),
        },
      );
      expect(folderRepository.updateManyByFolderId).toHaveBeenCalledWith(
        [mockBackupFolder.id],
        {
          deleted: true,
          deletedAt: expect.any(Date),
          removed: true,
          removedAt: expect.any(Date),
        },
      );
    });
  });

  describe('getFavoriteFolders', () => {
    it('When called, then it returns the favorite folders of the user', async () => {
      const mockFolders = [newFolder(), newFolder()];
      jest
        .spyOn(folderRepository, 'findAllCursorFavorites')
        .mockResolvedValueOnce(mockFolders);

      const result = await service.getFavoriteFolders(user, {
        limit: 20,
        offset: 0,
      });

      expect(folderRepository.findAllCursorFavorites).toHaveBeenCalledWith(
        user.uuid,
        { deleted: false, removed: false },
        20,
        0,
        [['updatedAt', 'ASC']],
      );
      expect(result).toEqual(mockFolders);
    });

    it('When a sort option is provided, then it is forwarded to the repository', async () => {
      jest
        .spyOn(folderRepository, 'findAllCursorFavorites')
        .mockResolvedValueOnce([]);

      await service.getFavoriteFolders(user, {
        limit: 20,
        offset: 0,
        sort: [['plainName', 'DESC']],
      });

      expect(folderRepository.findAllCursorFavorites).toHaveBeenCalledWith(
        user.uuid,
        { deleted: false, removed: false },
        20,
        0,
        [['plainName', 'DESC']],
      );
    });
  });

  describe('getFolders', () => {
    it('When favoriteUserUuid is provided, then it is forwarded to findAllCursor', async () => {
      jest.spyOn(folderRepository, 'findAllCursor').mockResolvedValueOnce([]);

      await service.getFolders(
        user.id,
        { parentUuid: 'parent-uuid', deleted: false, removed: false },
        { limit: 20, offset: 0, favoriteUserUuid: user.uuid },
      );

      expect(folderRepository.findAllCursor).toHaveBeenCalledWith(
        {
          parentUuid: 'parent-uuid',
          deleted: false,
          removed: false,
          userId: user.id,
        },
        20,
        0,
        undefined,
        user.uuid,
        undefined,
      );
    });
  });

  describe('getFolderSubfoldersWithCursor', () => {
    const userForFolder = newUser();
    const folderUuid = newFolder().uuid;
    const mockFolders = [newFolder(), newFolder()];

    const buildQuery = (
      overrides: Partial<GetFolderContentFoldersCursorDto> = {},
    ): GetFolderContentFoldersCursorDto => ({
      order: SortOrder.ASC,
      limit: 100,
      ...overrides,
    });

    it('When a page size and sort direction are given, then it should use them', async () => {
      jest
        .spyOn(folderRepository, 'findFolderSubfoldersWithCursor')
        .mockResolvedValueOnce({ folders: mockFolders, hasMore: false });

      await service.getFolderSubfoldersWithCursor(
        userForFolder,
        folderUuid,
        buildQuery({ order: SortOrder.DESC, limit: 200 }),
      );

      expect(
        folderRepository.findFolderSubfoldersWithCursor,
      ).toHaveBeenCalledWith({
        parentUuid: folderUuid,
        userId: userForFolder.id,
        order: SortOrder.DESC,
        pageSize: 200,
        cursor: undefined,
        options: { withSharings: undefined },
      });
    });

    it('When sharing info is requested, then folders should be fetched with it', async () => {
      jest
        .spyOn(folderRepository, 'findFolderSubfoldersWithCursor')
        .mockResolvedValueOnce({ folders: mockFolders, hasMore: false });

      await service.getFolderSubfoldersWithCursor(
        userForFolder,
        folderUuid,
        buildQuery({ withSharings: true }),
      );

      expect(
        folderRepository.findFolderSubfoldersWithCursor,
      ).toHaveBeenCalledWith(
        expect.objectContaining({ options: { withSharings: true } }),
      );
    });

    it('When folders are searched including favorites, then the favorited ones should be marked as such', async () => {
      jest
        .spyOn(folderRepository, 'findFolderSubfoldersWithCursor')
        .mockResolvedValueOnce({ folders: mockFolders, hasMore: false });
      jest
        .spyOn(favoriteRepository, 'findFavoritedItemIds')
        .mockResolvedValueOnce(new Set([mockFolders[0].uuid]));

      const result = await service.getFolderSubfoldersWithCursor(
        userForFolder,
        folderUuid,
        buildQuery({ withFavorites: true }),
      );

      expect(favoriteRepository.findFavoritedItemIds).toHaveBeenCalledWith(
        userForFolder.uuid,
        mockFolders.map((folder) => folder.uuid),
        FavoriteItemType.Folder,
      );
      expect(result.folders[0].isFavorite).toBe(true);
      expect(result.folders[1].isFavorite).toBe(false);
    });

    it('When favorites are not requested, then it should not check which folders are favorited', async () => {
      jest
        .spyOn(folderRepository, 'findFolderSubfoldersWithCursor')
        .mockResolvedValueOnce({ folders: mockFolders, hasMore: false });
      jest.spyOn(favoriteRepository, 'findFavoritedItemIds');

      await service.getFolderSubfoldersWithCursor(
        userForFolder,
        folderUuid,
        buildQuery(),
      );

      expect(favoriteRepository.findFavoritedItemIds).not.toHaveBeenCalled();
    });

    it('When continuing from a previous page with the same sort direction, then it should fetch the next folders from there', async () => {
      const cursorData = {
        lastUuid: v4(),
        order: SortOrder.ASC,
        lastValue: 'folder-a',
      };
      const cursorToken = Buffer.from(JSON.stringify(cursorData)).toString(
        'base64',
      );

      jest
        .spyOn(folderRepository, 'findFolderSubfoldersWithCursor')
        .mockResolvedValueOnce({ folders: mockFolders, hasMore: false });

      await service.getFolderSubfoldersWithCursor(
        userForFolder,
        folderUuid,
        buildQuery({ cursor: cursorToken }),
      );

      expect(
        folderRepository.findFolderSubfoldersWithCursor,
      ).toHaveBeenCalledWith(expect.objectContaining({ cursor: cursorData }));
    });

    it('When the page token is invalid, then it should throw', async () => {
      jest.spyOn(folderRepository, 'findFolderSubfoldersWithCursor');

      await expect(
        service.getFolderSubfoldersWithCursor(
          userForFolder,
          folderUuid,
          buildQuery({ cursor: 'not-a-valid-cursor' }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(
        folderRepository.findFolderSubfoldersWithCursor,
      ).not.toHaveBeenCalled();
    });

    it('When the page token was requested with a different sort direction, then it should throw', async () => {
      const cursorData = {
        lastUuid: v4(),
        order: SortOrder.ASC,
        lastValue: 'folder-a',
      };
      const cursorToken = Buffer.from(JSON.stringify(cursorData)).toString(
        'base64',
      );

      jest.spyOn(folderRepository, 'findFolderSubfoldersWithCursor');

      await expect(
        service.getFolderSubfoldersWithCursor(
          userForFolder,
          folderUuid,
          buildQuery({ cursor: cursorToken, order: SortOrder.DESC }),
        ),
      ).rejects.toThrow(BadRequestException);
      expect(
        folderRepository.findFolderSubfoldersWithCursor,
      ).not.toHaveBeenCalled();
    });

    it('When there are more folders left, then it should return a token to fetch the next page', async () => {
      const lastFolder = mockFolders[mockFolders.length - 1];
      jest
        .spyOn(folderRepository, 'findFolderSubfoldersWithCursor')
        .mockResolvedValueOnce({ folders: mockFolders, hasMore: true });

      const result = await service.getFolderSubfoldersWithCursor(
        userForFolder,
        folderUuid,
        buildQuery(),
      );

      expect(result.nextCursor).not.toBeNull();
      const decoded = JSON.parse(
        Buffer.from(result.nextCursor, 'base64').toString('utf-8'),
      );
      expect(decoded).toEqual({
        lastUuid: lastFolder.uuid,
        order: SortOrder.ASC,
        lastValue: lastFolder.plainName,
      });
    });

    it('When there are no more folders left, then there should be no next page token', async () => {
      jest
        .spyOn(folderRepository, 'findFolderSubfoldersWithCursor')
        .mockResolvedValueOnce({ folders: mockFolders, hasMore: false });

      const result = await service.getFolderSubfoldersWithCursor(
        userForFolder,
        folderUuid,
        buildQuery(),
      );

      expect(result.nextCursor).toBeNull();
    });
  });

  describe('get folder use case', () => {
    it('calls getFolder and return folder', async () => {
      const mockFolder = newFolder({
        attributes: {
          bucket: 'bucket',
          id: 1,
          parent: null,
          userId: 1,
          deleted: true,
        },
      });
      jest
        .spyOn(folderRepository, 'findById')
        .mockResolvedValueOnce(mockFolder);
      jest
        .spyOn(cryptoService, 'decryptName')
        .mockResolvedValueOnce('a descrypt name' as never);

      const findDeletedFolders: FolderOptions['deleted'] = false;
      const result = await service.getFolder(folderId, {
        deleted: findDeletedFolders,
      });
      expect(result).toMatchObject({
        id: 1,
        bucket: 'bucket',
        userId: 1,
        encryptVersion: '03-aes',
        deleted: true,
        parent: null,
      });
      expect(folderRepository.findById).toHaveBeenNthCalledWith(
        1,
        folderId,
        findDeletedFolders,
      );
    });
  });

  describe('delete folder use case', () => {
    it('When called, then it should be able to delete folder', async () => {
      const userOwnerMock = newUser({ attributes: { id: 1 } });
      const folderId = 2713105696;
      const folder = newFolder({
        attributes: {
          id: folderId,
          parentId: 3388762609,
          name: 'name',
          bucket: 'bucket',
          userId: 1,
          encryptVersion: '03-aes',
          deleted: true,
          deletedAt: new Date(),
        },
      });

      jest
        .spyOn(folderRepository, 'deleteById')
        .mockImplementationOnce(() => Promise.resolve());

      await service.deleteFolderPermanently(folder, userOwnerMock);

      expect(folderRepository.deleteById).toHaveBeenCalledWith(folderId);
    });
  });

  describe('delete Orphaned folders', () => {
    const userId = 3135417944;
    it('should delete orphan folders until there are none', async () => {
      jest
        .spyOn(folderRepository, 'clearOrphansFolders')
        .mockResolvedValueOnce(5)
        .mockResolvedValueOnce(39)
        .mockResolvedValueOnce(4)
        .mockResolvedValueOnce(0);

      jest.spyOn(service, 'deleteOrphansFolders');

      await service.deleteOrphansFolders(userId);

      expect(service.deleteOrphansFolders).toHaveBeenCalledTimes(4);
    });

    it('should avoid recursion if not needed', async () => {
      jest
        .spyOn(folderRepository, 'clearOrphansFolders')
        .mockResolvedValueOnce(0);

      jest.spyOn(service, 'deleteOrphansFolders');

      await service.deleteOrphansFolders(userId);

      expect(service.deleteOrphansFolders).toHaveBeenCalledTimes(1);
    });
  });

  describe('removeUserOrphanFolders', () => {
    it('When called, then it should mark folders as deleted and removed', async () => {
      jest.spyOn(folderRepository, 'updateBy');
      jest.spyOn(service, 'deleteOrphansFolders');

      await service.removeUserOrphanFolders(user);

      expect(folderRepository.updateBy).toHaveBeenCalledWith(
        { removed: true, deleted: true },
        { userId: user.id, parentId: null },
      );
    });
  });

  describe('decryptFolderName()', () => {
    it('When the name is encrypted, then the decrypting works', () => {
      const folder = newFolder();
      const encriptedName = cryptoService.encryptName(
        folder.plainName,
        folder.parentId,
      );
      folder.name = encriptedName;

      const result = service.decryptFolderName(folder);

      expect(result instanceof Folder).toBeTruthy();
      expect(result.name).toStrictEqual(folder.plainName);
    });

    it('When decryption returns empty string, then it falls back to folder name', () => {
      const folder = newFolder({
        attributes: {
          name: 'not encrypted name',
          plainName: null,
        },
      });

      jest.spyOn(cryptoService, 'decryptName').mockReturnValue('');

      const result = service.decryptFolderName(folder);

      expect(result.plainName).toStrictEqual(folder.name);
    });

    it('When decryption throws, then it falls back to plainName', () => {
      const folder = newFolder({
        attributes: {
          name: 'encrypted name',
          plainName: 'my folder',
        },
      });

      jest.spyOn(cryptoService, 'decryptName').mockImplementation(() => {
        throw new Error('decryption error');
      });

      const result = service.decryptFolderName(folder);

      expect(result.plainName).toStrictEqual('my folder');
    });
  });

  describe('getFolderByIdNoDecryption()', () => {
    it('When folder exists, then it returns the folder without decrypting the name', async () => {
      const folder = newFolder({
        attributes: {
          name: 'encrypted-name',
          plainName: null,
        },
      });

      jest.spyOn(folderRepository, 'findById').mockResolvedValue(folder);
      const decryptSpy = jest.spyOn(cryptoService, 'decryptName');

      const result = await service.getFolderByIdNoDecryption(folder.id);

      expect(result).toEqual(folder);
      expect(result.name).toBe('encrypted-name');
      expect(decryptSpy).not.toHaveBeenCalled();
    });

    it('When folder does not exist, then it returns null', async () => {
      jest.spyOn(folderRepository, 'findById').mockResolvedValue(null);

      const result = await service.getFolderByIdNoDecryption(12345);

      expect(result).toBeNull();
    });
  });

  describe('get folder size', () => {
    const folder = newFolder();

    it('When the folder size is requested to be calculated, then it works', async () => {
      const mockSize = 123456789;

      jest
        .spyOn(folderRepository, 'calculateFolderSize')
        .mockResolvedValueOnce(mockSize);

      const result = await service.getFolderSizeByUuid(folder.uuid);

      expect(result).toBe(mockSize);
      expect(folderRepository.calculateFolderSize).toHaveBeenCalledTimes(1);
      expect(folderRepository.calculateFolderSize).toHaveBeenCalledWith(
        folder.uuid,
        true,
      );
    });

    it('When the folder size is required without including trashed files, then it should request the size without trash', async () => {
      const mockSize = 123456789;

      jest
        .spyOn(folderRepository, 'calculateFolderSize')
        .mockResolvedValueOnce(mockSize);

      const result = await service.getFolderSizeByUuid(folder.uuid, false);

      expect(result).toBe(mockSize);
      expect(folderRepository.calculateFolderSize).toHaveBeenCalledTimes(1);
      expect(folderRepository.calculateFolderSize).toHaveBeenCalledWith(
        folder.uuid,
        false,
      );
    });

    it('When the folder size times out, then throw an exception', async () => {
      jest
        .spyOn(folderRepository, 'calculateFolderSize')
        .mockRejectedValueOnce(new CalculateFolderSizeTimeoutException());

      await expect(service.getFolderSizeByUuid(folder.uuid)).rejects.toThrow(
        CalculateFolderSizeTimeoutException,
      );
    });
  });

  describe('isSameOrDirectChildOf', () => {
    const parent = newFolder();

    it('When the folder is the parent itself, then it should return true without looking it up', async () => {
      const result = await service.isSameOrDirectChildOf(
        parent.uuid,
        parent.uuid,
      );

      expect(result).toBe(true);
      expect(folderRepository.findByUuid).not.toHaveBeenCalled();
    });

    it('When the folder is a direct child of the parent, then it should return true', async () => {
      const child = newFolder({ attributes: { parentUuid: parent.uuid } });
      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValue(child);

      const result = await service.isSameOrDirectChildOf(
        child.uuid,
        parent.uuid,
      );

      expect(result).toBe(true);
      expect(folderRepository.findByUuid).toHaveBeenCalledWith(child.uuid);
    });

    it('When the folder is deeper than a direct child, then it should return false', async () => {
      const child = newFolder({ attributes: { parentUuid: parent.uuid } });
      const grandchild = newFolder({ attributes: { parentUuid: child.uuid } });
      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValue(grandchild);

      const result = await service.isSameOrDirectChildOf(
        grandchild.uuid,
        parent.uuid,
      );

      expect(result).toBe(false);
    });

    it('When the folder does not exist, then it should return false', async () => {
      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValue(null);

      const result = await service.isSameOrDirectChildOf(v4(), parent.uuid);

      expect(result).toBe(false);
    });
  });

  describe('move folder', () => {
    const folder = newFolder({ attributes: { userId: userMocked.id } });
    const destinationFolder = newFolder({
      attributes: { userId: userMocked.id },
    });

    beforeEach(() => {
      jest.spyOn(folderRepository, 'isDescendantOf').mockResolvedValue(false);
    });

    it('When folder is moved into itself, then it is rejected', async () => {
      const parentFolder = newFolder({ attributes: { userId: userMocked.id } });
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(parentFolder);
      jest.spyOn(service, 'getFolderByUuid').mockResolvedValueOnce(folder);

      const move = service.moveFolder(userMocked, folder.uuid, {
        destinationFolder: folder.uuid,
      });

      await expect(move).rejects.toMatchObject({
        response: { errorCode: FOLDER_MOVE_INTO_ITSELF },
      });
      expect(folderRepository.isDescendantOf).not.toHaveBeenCalled();
      expect(folderRepository.updateByFolderId).not.toHaveBeenCalled();
    });

    it('When folder is moved into one of its direct subfolders, then it is rejected', async () => {
      const parentFolder = newFolder({ attributes: { userId: userMocked.id } });
      const subfolder = newFolder({
        attributes: { userId: userMocked.id, parentUuid: folder.uuid },
      });
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(parentFolder);
      jest.spyOn(service, 'getFolderByUuid').mockResolvedValueOnce(subfolder);

      const move = service.moveFolder(userMocked, folder.uuid, {
        destinationFolder: subfolder.uuid,
      });

      await expect(move).rejects.toThrow(FolderMoveIntoItselfException);
      expect(folderRepository.isDescendantOf).not.toHaveBeenCalled();
      expect(folderRepository.updateByFolderId).not.toHaveBeenCalled();
    });

    it('When folder is moved into one of its nested subfolders, then it is rejected', async () => {
      const parentFolder = newFolder({ attributes: { userId: userMocked.id } });
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(parentFolder);
      jest
        .spyOn(service, 'getFolderByUuid')
        .mockResolvedValueOnce(destinationFolder);
      jest
        .spyOn(folderRepository, 'isDescendantOf')
        .mockResolvedValueOnce(true);

      const move = service.moveFolder(userMocked, folder.uuid, {
        destinationFolder: destinationFolder.uuid,
      });

      await expect(move).rejects.toThrow(FolderMoveIntoItselfException);
      expect(folderRepository.isDescendantOf).toHaveBeenCalledWith(
        destinationFolder.uuid,
        folder.uuid,
      );
      expect(folderRepository.updateByFolderId).not.toHaveBeenCalled();
    });

    it('When folder is moved, then the folder is returned with its updated properties', async () => {
      const expectedFolder = newFolder({
        attributes: {
          ...folder,
          name: 'newencrypted-' + folder.name,
          parentUuid: destinationFolder.uuid,
          parentId: destinationFolder.parentId,
        },
      });
      const mockParentFolder = newFolder({
        attributes: { userId: userMocked.id, removed: false },
      });

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(mockParentFolder);
      jest
        .spyOn(service, 'getFolderByUuid')
        .mockResolvedValueOnce(destinationFolder);

      jest
        .spyOn(cryptoService, 'decryptName')
        .mockReturnValueOnce(folder.plainName);

      jest
        .spyOn(cryptoService, 'encryptName')
        .mockReturnValueOnce(expectedFolder.name);

      jest
        .spyOn(folderRepository, 'findByNameAndParentUuid')
        .mockResolvedValueOnce(null);

      jest
        .spyOn(folderRepository, 'updateByFolderId')
        .mockResolvedValueOnce(expectedFolder);

      const result = await service.moveFolder(userMocked, folder.uuid, {
        destinationFolder: destinationFolder.uuid,
      });

      expect(result).toEqual(expectedFolder);
      expect(folderRepository.updateByFolderId).toHaveBeenCalledTimes(1);
      expect(folderRepository.updateByFolderId).toHaveBeenCalledWith(
        folder.id,
        {
          parentId: destinationFolder.id,
          parentUuid: destinationFolder.uuid,
          name: expectedFolder.name,
          plainName: expectedFolder.plainName,
          deleted: false,
          deletedAt: null,
        },
      );
    });

    it('When folder is moved but it is removed, then an error is thrown', async () => {
      const mockFolder = newFolder({
        attributes: { userId: userMocked.id, removed: true },
      });

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(mockFolder);

      await expect(
        service.moveFolder(userMocked, folder.uuid, {
          destinationFolder: destinationFolder.uuid,
        }),
      ).rejects.toThrow(`Folder ${folder.uuid} can not be moved`);
    });

    it('When moved folder is not owned by user, then an error is thrown', async () => {
      const notOwnerUser = newUser();
      const mockFolder = newFolder({
        attributes: { userId: userMocked.id, removed: true },
      });

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(mockFolder);

      await expect(
        service.moveFolder(notOwnerUser, folder.uuid, {
          destinationFolder: destinationFolder.uuid,
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('When folder is moved but its parent folder is removed, then an error is thrown', async () => {
      const mockParentFolder = newFolder({
        attributes: { userId: userMocked.id, removed: true },
      });

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(mockParentFolder);

      await expect(
        service.moveFolder(userMocked, folder.uuid, {
          destinationFolder: destinationFolder.uuid,
        }),
      ).rejects.toThrow(`Folder ${folder.uuid} can not be moved`);
    });

    it('When folder is moved but the destination folder is removed, then an error is thrown', async () => {
      const mockParentFolder = newFolder({
        attributes: { userId: userMocked.id, removed: false },
      });
      const mockDestinationFolder = newFolder({
        attributes: { userId: userMocked.id, removed: true },
      });

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(mockParentFolder);
      jest
        .spyOn(service, 'getFolderByUuid')
        .mockResolvedValueOnce(mockDestinationFolder);

      await expect(
        service.moveFolder(userMocked, folder.uuid, {
          destinationFolder: destinationFolder.uuid,
        }),
      ).rejects.toThrow(`Folder can not be moved to ${destinationFolder.uuid}`);
    });

    it('When root folder is moved, then an error is thrown', async () => {
      const mockFolder = newFolder({
        attributes: {
          userId: userMocked.id,
          isRootFolder: () => true,
          isRoot: () => true,
        },
      });

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(mockFolder);

      await expect(
        service.moveFolder(userMocked, folder.uuid, {
          destinationFolder: destinationFolder.uuid,
        }),
      ).rejects.toThrow('The root folder can not be moved');
    });

    it('When folder is moved from/to a non-existent folder, then it should throw a not found error', async () => {
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(null);
      await expect(
        service.moveFolder(userMocked, folder.uuid, {
          destinationFolder: destinationFolder.uuid,
        }),
      ).rejects.toThrow(NotFoundException);

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(null);
      jest
        .spyOn(service, 'getFolderByUuid')
        .mockRejectedValueOnce(new NotFoundException());
      await expect(
        service.moveFolder(userMocked, folder.uuid, {
          destinationFolder: destinationFolder.uuid,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('When folder is moved to a folder that has been already moved to, then it should throw a conflict error', async () => {
      const mockParentFolder = newFolder({
        attributes: { userId: userMocked.id },
      });

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(mockParentFolder);
      jest
        .spyOn(service, 'getFolderByUuid')
        .mockResolvedValueOnce(destinationFolder);
      jest
        .spyOn(cryptoService, 'decryptName')
        .mockReturnValueOnce(folder.plainName);
      jest.spyOn(cryptoService, 'encryptName').mockReturnValueOnce(folder.name);
      jest
        .spyOn(folderRepository, 'findByNameAndParentUuid')
        .mockResolvedValueOnce(folder);

      await expect(
        service.moveFolder(userMocked, folder.uuid, {
          destinationFolder: destinationFolder.uuid,
        }),
      ).rejects.toThrow(
        `Folder ${folder.uuid} was already moved to that location`,
      );
    });

    it('When folder is moved to a folder that has already a folder with the same name, then it should throw a conflict error', async () => {
      const mockParentFolder = newFolder({
        attributes: { userId: userMocked.id },
      });

      const conflictFolder = newFolder({
        attributes: {
          ...folder,
          uuid: v4(),
        },
      });
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(mockParentFolder);

      jest
        .spyOn(service, 'getFolderByUuid')
        .mockResolvedValueOnce(destinationFolder);
      jest
        .spyOn(cryptoService, 'decryptName')
        .mockReturnValueOnce(folder.plainName);
      jest.spyOn(cryptoService, 'encryptName').mockReturnValueOnce(folder.name);
      jest
        .spyOn(folderRepository, 'findByNameAndParentUuid')
        .mockResolvedValueOnce(conflictFolder);

      await expect(
        service.moveFolder(userMocked, folder.uuid, {
          destinationFolder: destinationFolder.uuid,
        }),
      ).rejects.toThrow(
        'A folder with the same name already exists in destination folder',
      );
    });

    it('When folder is moved with a new name, then the folder is updated using the new name and returned', async () => {
      const newName = 'New Folder Name';
      const expectedFolder = newFolder({
        attributes: {
          ...folder,
          name: 'newencrypted-' + newName,
          plainName: newName,
          parentUuid: destinationFolder.uuid,
          parentId: destinationFolder.id,
        },
      });
      const mockParentFolder = newFolder({
        attributes: { userId: userMocked.id, removed: false },
      });

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(mockParentFolder);
      jest
        .spyOn(service, 'getFolderByUuid')
        .mockResolvedValueOnce(destinationFolder);

      jest
        .spyOn(cryptoService, 'encryptName')
        .mockReturnValueOnce(expectedFolder.name);

      jest
        .spyOn(folderRepository, 'findByNameAndParentUuid')
        .mockResolvedValueOnce(null);

      jest
        .spyOn(folderRepository, 'updateByFolderId')
        .mockResolvedValueOnce(expectedFolder);

      const result = await service.moveFolder(userMocked, folder.uuid, {
        destinationFolder: destinationFolder.uuid,
        name: newName,
      });

      expect(result).toEqual(expectedFolder);
      expect(folderRepository.updateByFolderId).toHaveBeenCalledTimes(1);
      expect(folderRepository.updateByFolderId).toHaveBeenCalledWith(
        folder.id,
        {
          parentId: destinationFolder.id,
          parentUuid: destinationFolder.uuid,
          name: expectedFolder.name,
          plainName: newName,
          deleted: false,
          deletedAt: null,
        },
      );
    });
  });

  describe('renameFolder', () => {
    it('When the new folder name is invalid, then it should throw', async () => {
      const folder = newFolder();
      const emptyName = '';

      await expect(service.renameFolder(folder, emptyName)).rejects.toThrow(
        BadRequestException,
      );

      const invalidName = 'Invalid/Name';
      await expect(service.renameFolder(folder, invalidName)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('When a folder already exists with the new name, then it should throw', async () => {
      const folder = newFolder();
      const existingFolder = newFolder({
        attributes: { parentId: folder.parentId, plainName: 'New Name' },
      });

      jest
        .spyOn(folderRepository, 'findByNameAndParentUuid')
        .mockResolvedValue(existingFolder);

      await expect(service.renameFolder(folder, 'New Name')).rejects.toThrow(
        ConflictException,
      );
    });

    it('When the folder is renamed successfully, then it should return the updated folder', async () => {
      const folder = newFolder();
      const encryptedFolderName = 'encrypted-folder-name';
      const newFolderName = 'New Name';
      const updatedFolder = newFolder({
        attributes: {
          name: encryptedFolderName,
          plainName: newFolderName,
        },
      });

      jest
        .spyOn(cryptoService, 'encryptName')
        .mockReturnValueOnce(encryptedFolderName);
      jest
        .spyOn(folderRepository, 'findByNameAndParentUuid')
        .mockResolvedValue(null);
      jest
        .spyOn(folderRepository, 'updateByFolderId')
        .mockResolvedValueOnce(updatedFolder);

      const result = await service.renameFolder(folder, newFolderName);

      expect(result).toEqual(updatedFolder);
    });
  });

  describe('createFolder', () => {
    const folderName = 'New Folder';

    it('When the parent folder does not exist or it was not created by user, then it should throw', async () => {
      const parentFolder = newFolder();
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(null);

      await expect(
        service.createFolder(userMocked, {
          plainName: folderName,
          parentFolderUuid: parentFolder.uuid,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('When the folder name is invalid, then it should throw', async () => {
      const parentFolder = newFolder({ attributes: { userId: userMocked.id } });
      const notValidName = '';

      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(parentFolder);

      await expect(
        service.createFolder(userMocked, {
          plainName: notValidName,
          parentFolderUuid: parentFolder.uuid,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createFolder(userMocked, {
          plainName: 'Invalid/Name',
          parentFolderUuid: parentFolder.uuid,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('When the folder name already exists in the same location, then it should throw', async () => {
      const parentFolder = newFolder({ attributes: { userId: userMocked.id } });
      const existingFolder = newFolder({
        attributes: { parentId: parentFolder.id, plainName: folderName },
      });

      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(parentFolder);
      jest
        .spyOn(folderRepository, 'findByParentUuid')
        .mockResolvedValueOnce([existingFolder]);

      await expect(
        service.createFolder(userMocked, {
          plainName: folderName,
          parentFolderUuid: parentFolder.uuid,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('When new folder is valid, then it should create and return the new folder successfully', async () => {
      const parentFolder = newFolder({ attributes: { userId: userMocked.id } });
      const encryptedFolderName = 'encrypted-folder-name';
      const newFolderCreated = newFolder({
        attributes: {
          userId: userMocked.id,
          parentId: parentFolder.id,
          parentUuid: parentFolder.uuid,
          name: encryptedFolderName,
          plainName: folderName,
          creationTime: new Date('2024-09-08T12:00:00Z'),
          modificationTime: new Date('2024-09-12T12:00:00Z'),
        },
      });

      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(parentFolder);
      jest
        .spyOn(folderRepository, 'findByParentUuid')
        .mockResolvedValueOnce([]);

      jest
        .spyOn(cryptoService, 'encryptName')
        .mockReturnValueOnce(encryptedFolderName);

      jest
        .spyOn(folderRepository, 'createWithAttributes')
        .mockResolvedValueOnce(newFolderCreated);

      const result = await service.createFolder(userMocked, {
        plainName: folderName,
        parentFolderUuid: parentFolder.uuid,
        creationTime: new Date('2024-09-08T12:00:00Z'),
        modificationTime: new Date('2024-09-12T12:00:00Z'),
      });

      expect(folderRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({ uuid: parentFolder.uuid }),
        { useMaster: true },
      );
      expect(folderRepository.findByParentUuid).toHaveBeenCalledWith(
        parentFolder.uuid,
        { plainName: folderName, deleted: false, removed: false },
      );
      expect(result).toEqual(newFolderCreated);
    });
  });

  describe('createBulkFolders', () => {
    it('When the parent folder does not exist, then it should throw', async () => {
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(null);

      await expect(
        service.createBulkFolders(userMocked, {
          parentFolderUuid: v4(),
          folders: [{ plainName: 'Folder A' }],
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('When any folder name is invalid, then it should throw', async () => {
      const parentFolder = newFolder({ attributes: { userId: userMocked.id } });
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(parentFolder);

      await expect(
        service.createBulkFolders(userMocked, {
          parentFolderUuid: parentFolder.uuid,
          folders: [{ plainName: 'Valid Name' }, { plainName: 'Invalid/Name' }],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('When there are duplicate names in the request, then it should throw', async () => {
      const parentFolder = newFolder({ attributes: { userId: userMocked.id } });
      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(parentFolder);

      await expect(
        service.createBulkFolders(userMocked, {
          parentFolderUuid: parentFolder.uuid,
          folders: [{ plainName: 'Folder A' }, { plainName: 'Folder A' }],
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('When folders with the same names already exist in the parent, then it should throw conflict with existentFolders', async () => {
      const parentFolder = newFolder({ attributes: { userId: userMocked.id } });
      const existingFolderA = newFolder({
        attributes: { parentId: parentFolder.id, plainName: 'Folder A' },
      });
      const existingFolderB = newFolder({
        attributes: { parentId: parentFolder.id, plainName: 'Folder B' },
      });

      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(parentFolder);
      jest
        .spyOn(folderRepository, 'findByParentUuid')
        .mockResolvedValueOnce([existingFolderA, existingFolderB]);

      try {
        await service.createBulkFolders(userMocked, {
          parentFolderUuid: parentFolder.uuid,
          folders: [{ plainName: 'Folder A' }, { plainName: 'Folder B' }],
        });
        fail('Expected ConflictException to be thrown');
      } catch (error) {
        expect(error).toBeInstanceOf(ConflictException);
        const response = (error as ConflictException).getResponse();
        expect(response).toMatchObject({
          message: 'Folders already exist',
          existentFolders: ['Folder A', 'Folder B'],
        });
      }
    });

    it('When all folders are valid, then it should create and return them', async () => {
      const parentFolder = newFolder({ attributes: { userId: userMocked.id } });
      const createdFolders = [
        newFolder({
          attributes: {
            userId: userMocked.id,
            parentId: parentFolder.id,
            plainName: 'Folder A',
          },
        }),
        newFolder({
          attributes: {
            userId: userMocked.id,
            parentId: parentFolder.id,
            plainName: 'Folder B',
          },
        }),
      ];

      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValueOnce(parentFolder);
      jest
        .spyOn(folderRepository, 'findByParentUuid')
        .mockResolvedValueOnce([]);
      jest
        .spyOn(cryptoService, 'encryptName')
        .mockReturnValue('encrypted-name');
      jest
        .spyOn(folderRepository, 'bulkCreate')
        .mockResolvedValueOnce(createdFolders);

      const result = await service.createBulkFolders(userMocked, {
        parentFolderUuid: parentFolder.uuid,
        folders: [{ plainName: 'Folder A' }, { plainName: 'Folder B' }],
      });

      expect(folderRepository.findOne).toHaveBeenCalledWith(
        { uuid: parentFolder.uuid, userId: userMocked.id, removed: false },
        { useMaster: true },
      );
      expect(result).toEqual(createdFolders);
      expect(folderRepository.bulkCreate).toHaveBeenCalledTimes(1);
    });
  });

  describe('searchFoldersInFolder', () => {
    const user = newUser();
    const folderUuid = v4();
    const plainNames = ['Documents', 'Photos'];

    it('When the parent folder is not valid, then it should throw', async () => {
      jest.spyOn(folderRepository, 'findOne').mockResolvedValue(null);

      await expect(
        service.searchFoldersInFolder(user, folderUuid, { plainNames }),
      ).rejects.toThrow(BadRequestException);
    });

    it('When folders match the specified plainNames, then it should return the folders', async () => {
      const mockParentFolder = newFolder({
        attributes: { uuid: folderUuid, userId: user.id, plainName: 'Root' },
      });

      const mockFolders = [
        newFolder({ attributes: { plainName: 'Documents', userId: user.id } }),
        newFolder({ attributes: { plainName: 'Photos', userId: user.id } }),
      ];

      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValue(mockParentFolder);
      jest
        .spyOn(folderRepository, 'findByParentUuid')
        .mockResolvedValue(mockFolders);

      const result = await service.searchFoldersInFolder(user, folderUuid, {
        plainNames,
      });

      expect(result).toEqual(mockFolders);
      expect(folderRepository.findByParentUuid).toHaveBeenCalledWith(
        mockParentFolder.uuid,
        {
          plainName: plainNames,
          removed: false,
          deleted: false,
        },
      );
    });

    it('When no folders match the specified plainNames, then it should return an empty array', async () => {
      const mockParentFolder = newFolder({
        attributes: { uuid: folderUuid, userId: user.id, plainName: 'Root' },
      });

      jest
        .spyOn(folderRepository, 'findOne')
        .mockResolvedValue(mockParentFolder);
      jest.spyOn(folderRepository, 'findByParentUuid').mockResolvedValue([]);

      const result = await service.searchFoldersInFolder(user, folderUuid, {
        plainNames,
      });

      expect(result).toEqual([]);
      expect(folderRepository.findByParentUuid).toHaveBeenCalledWith(
        mockParentFolder.uuid,
        {
          plainName: plainNames,
          removed: false,
          deleted: false,
        },
      );
    });
  });

  describe('getFoldersInWorkspace', () => {
    const createdBy = userMocked.uuid;
    const workspace = newWorkspace();
    const parentFolderUuid = 'parent-folder-uuid';
    const decryptedFolder = newFolder({
      attributes: { plainName: 'decrypted-name' },
    });
    const encryptedFolder = newFolder({
      attributes: { plainName: null },
    });

    const findOptions = { limit: 20, offset: 0 };

    it('When folders are found with plainName, then they should be returned as-is', async () => {
      jest
        .spyOn(folderRepository, 'findAllCursorInWorkspace')
        .mockResolvedValueOnce([decryptedFolder]);

      const result = await service.getFoldersInWorkspace(
        createdBy,
        workspace.id,
        { parentUuid: parentFolderUuid },
        findOptions,
      );

      expect(result).toEqual([decryptedFolder]);
    });

    it('When folders are found without plainName, then decryptFolderName should be called', async () => {
      jest
        .spyOn(folderRepository, 'findAllCursorInWorkspace')
        .mockResolvedValueOnce([encryptedFolder]);
      const decryptFolderNameSpy = jest
        .spyOn(service, 'decryptFolderName')
        .mockReturnValueOnce(decryptedFolder);

      const result = await service.getFoldersInWorkspace(
        createdBy,
        workspace.id,
        { parentUuid: parentFolderUuid },
        findOptions,
      );

      expect(result).toEqual([decryptedFolder]);
      expect(decryptFolderNameSpy).toHaveBeenCalledWith(encryptedFolder);
    });

    it('When sort options are provided, then they should be used', async () => {
      const sortOptions = [['name', 'ASC']];

      jest
        .spyOn(folderRepository, 'findAllCursorInWorkspace')
        .mockResolvedValueOnce([decryptedFolder]);

      const result = await service.getFoldersInWorkspace(
        createdBy,
        workspace.id,
        { parentUuid: parentFolderUuid },
        { ...findOptions, sort: sortOptions as any },
      );

      expect(result).toEqual([decryptedFolder]);
      expect(folderRepository.findAllCursorInWorkspace).toHaveBeenCalledWith(
        createdBy,
        workspace.id,
        { parentUuid: parentFolderUuid },
        findOptions.limit,
        findOptions.offset,
        sortOptions,
      );
    });
  });

  describe('getTrashedFolders', () => {
    const createdBy = newUser().id;

    it('When called with null cutoffDate, then it should get all trashed folders without date filter', async () => {
      const trashedFolder = newFolder({
        attributes: { plainName: 'my-folder', deleted: true },
      });

      jest
        .spyOn(folderRepository, 'findTrashedNotExpired')
        .mockResolvedValue([trashedFolder]);

      const result = await service.getTrashedFolders(createdBy, null, {
        limit: 20,
        offset: 0,
      });

      expect(folderRepository.findTrashedNotExpired).toHaveBeenCalledWith(
        createdBy,
        null,
        20,
        0,
        undefined,
      );
      expect(result).toHaveLength(1);
    });

    it('When called with a cutoffDate, then it should pass it to the repository', async () => {
      const cutoffDate = new Date('2026-03-04');
      const trashedFolder = newFolder({
        attributes: { plainName: 'my-folder', deleted: true },
      });

      jest
        .spyOn(folderRepository, 'findTrashedNotExpired')
        .mockResolvedValue([trashedFolder]);

      await service.getTrashedFolders(createdBy, cutoffDate, {
        limit: 10,
        offset: 5,
      });

      expect(folderRepository.findTrashedNotExpired).toHaveBeenCalledWith(
        createdBy,
        cutoffDate,
        10,
        5,
        undefined,
      );
    });

    it('When folders have no plainName, then it should decrypt them', async () => {
      const encryptedFolder = newFolder({
        attributes: { plainName: null },
      });

      jest
        .spyOn(folderRepository, 'findTrashedNotExpired')
        .mockResolvedValue([encryptedFolder]);

      const decryptSpy = jest
        .spyOn(service, 'decryptFolderName')
        .mockReturnValue({ ...encryptedFolder, plainName: 'decrypted' } as any);

      await service.getTrashedFolders(createdBy, null, {
        limit: 20,
        offset: 0,
      });

      expect(decryptSpy).toHaveBeenCalledWith(encryptedFolder);
    });

    it('When folders already have plainName, then it should not decrypt them', async () => {
      const decryptedFolder = newFolder({
        attributes: { plainName: 'my-folder' },
      });

      jest
        .spyOn(folderRepository, 'findTrashedNotExpired')
        .mockResolvedValue([decryptedFolder]);

      const decryptSpy = jest.spyOn(service, 'decryptFolderName');

      await service.getTrashedFolders(createdBy, null, {
        limit: 20,
        offset: 0,
      });

      expect(decryptSpy).not.toHaveBeenCalled();
    });
  });

  describe('getTrashedFoldersInWorkspace', () => {
    const createdBy = userMocked.uuid;
    const workspace = newWorkspace();

    it('When called with null cutoffDate, then it should get all trashed folders without date filter', async () => {
      const trashedFolder = newFolder({
        attributes: { plainName: 'my-folder', deleted: true },
      });
      jest
        .spyOn(folderRepository, 'findTrashedNotExpiredInWorkspace')
        .mockResolvedValue([trashedFolder]);

      const result = await service.getTrashedFoldersInWorkspace(
        createdBy,
        workspace.id,
        null,
        { limit: 20, offset: 0 },
      );

      expect(
        folderRepository.findTrashedNotExpiredInWorkspace,
      ).toHaveBeenCalledWith(createdBy, workspace.id, null, 20, 0, undefined);
      expect(result).toHaveLength(1);
    });

    it('When called with a cutoffDate, then it should pass it to the repository', async () => {
      const cutoffDate = new Date('2026-03-04');
      const trashedFolder = newFolder({
        attributes: { plainName: 'my-folder', deleted: true },
      });
      jest
        .spyOn(folderRepository, 'findTrashedNotExpiredInWorkspace')
        .mockResolvedValue([trashedFolder]);

      await service.getTrashedFoldersInWorkspace(
        createdBy,
        workspace.id,
        cutoffDate,
        { limit: 10, offset: 5 },
      );

      expect(
        folderRepository.findTrashedNotExpiredInWorkspace,
      ).toHaveBeenCalledWith(
        createdBy,
        workspace.id,
        cutoffDate,
        10,
        5,
        undefined,
      );
    });

    it('When folders have no plainName, then it should decrypt them', async () => {
      const encryptedFolder = newFolder({ attributes: { plainName: null } });
      jest
        .spyOn(folderRepository, 'findTrashedNotExpiredInWorkspace')
        .mockResolvedValue([encryptedFolder]);
      const decryptSpy = jest
        .spyOn(service, 'decryptFolderName')
        .mockReturnValue({ ...encryptedFolder, plainName: 'decrypted' } as any);

      await service.getTrashedFoldersInWorkspace(
        createdBy,
        workspace.id,
        null,
        { limit: 20, offset: 0 },
      );

      expect(decryptSpy).toHaveBeenCalledWith(encryptedFolder);
    });

    it('When folders already have plainName, then it should not decrypt them', async () => {
      const decryptedFolder = newFolder({
        attributes: { plainName: 'my-folder' },
      });
      jest
        .spyOn(folderRepository, 'findTrashedNotExpiredInWorkspace')
        .mockResolvedValue([decryptedFolder]);
      const decryptSpy = jest.spyOn(service, 'decryptFolderName');

      await service.getTrashedFoldersInWorkspace(
        createdBy,
        workspace.id,
        null,
        { limit: 20, offset: 0 },
      );

      expect(decryptSpy).not.toHaveBeenCalled();
    });
  });

  describe('updateFolderMetaData', () => {
    const newFolderMetadata: UpdateFolderMetaDto = {
      plainName: 'new-folder-name',
    };

    it('When the folder is not owned by the user, then it should throw', async () => {
      const mockFolder = newFolder();
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(mockFolder);

      await expect(
        service.updateFolderMetaData(
          userMocked,
          mockFolder.uuid,
          newFolderMetadata,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('When the folder is removed, then it should throw', async () => {
      const mockFolder = newFolder({ attributes: { removed: true } });
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(mockFolder);

      await expect(
        service.updateFolderMetaData(
          userMocked,
          mockFolder.uuid,
          newFolderMetadata,
        ),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('When the folder is not found, then it should throw', async () => {
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(null);

      await expect(
        service.updateFolderMetaData(userMocked, v4(), newFolderMetadata),
      ).rejects.toThrow(NotFoundException);
    });

    it('When a folder with the same name already exists in the same location, then it should throw', async () => {
      const mockFolder = newFolder({ owner: userMocked });
      const folderWithSameName = newFolder({
        owner: userMocked,
        attributes: { name: mockFolder.name, plainName: mockFolder.plainName },
      });

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(mockFolder);
      jest
        .spyOn(folderRepository, 'findByParentUuid')
        .mockResolvedValueOnce([folderWithSameName]);

      await expect(
        service.updateFolderMetaData(
          userMocked,
          mockFolder.uuid,
          newFolderMetadata,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('When the folder metadata is updated successfully, then it should update and return the updated folder', async () => {
      const encryptedName = 'encrypted-new-folder-name';
      const mockFolder = newFolder({ owner: userMocked });
      const updatedFolder = newFolder({
        attributes: {
          name: encryptedName,
          plainName: newFolderMetadata.plainName,
          modificationTime: new Date(),
        },
      });

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(mockFolder);
      jest.spyOn(mockFolder, 'isOwnedBy').mockReturnValueOnce(true);
      jest
        .spyOn(folderRepository, 'findByParentUuid')
        .mockResolvedValueOnce([]);
      jest.spyOn(cryptoService, 'encryptName').mockReturnValue(encryptedName);
      jest
        .spyOn(folderRepository, 'updateByFolderId')
        .mockResolvedValue(updatedFolder);

      const result = await service.updateFolderMetaData(
        userMocked,
        mockFolder.uuid,
        newFolderMetadata,
      );

      expect(folderRepository.findByParentUuid).toHaveBeenCalledWith(
        mockFolder.parentUuid,
        {
          plainName: newFolderMetadata.plainName,
          deleted: false,
          removed: false,
        },
      );
      expect(folderRepository.updateByFolderId).toHaveBeenCalledWith(
        mockFolder.id,
        expect.objectContaining({
          plainName: newFolderMetadata.plainName,
          name: encryptedName,
        }),
      );

      expect(result).toEqual(updatedFolder);
    });
  });

  describe('getFolderTree', () => {
    const user = newUser();
    const rootFolder = newFolder({ attributes: { userId: user.id } });
    const fileInRootFolder = newFile({
      attributes: { folderId: rootFolder.id, userId: user.id },
    });

    it('When retrieving the folder tree, then it should return the folder tree structure', async () => {
      const childrenFolder = newFolder({
        attributes: { userId: user.id, parentId: rootFolder.id },
      });

      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(rootFolder);
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce([fileInRootFolder]);
      jest
        .spyOn(folderRepository, 'findAllByParentUuid')
        .mockResolvedValueOnce([childrenFolder]);
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce([]);

      // Second iteration mocks for children folder
      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(childrenFolder);
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce([]);
      jest
        .spyOn(folderRepository, 'findAllByParentUuid')
        .mockResolvedValueOnce([]);

      const result = await service.getFolderTree(user, rootFolder.uuid);

      expect(result).toEqual({
        ...rootFolder,
        files: [fileInRootFolder],
        children: [{ ...childrenFolder, files: [], children: [] }],
      });
    });

    it('When the root folder does not belong to the user, then it should throw an error', async () => {
      const anotherUser = newUser();
      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(rootFolder);

      await expect(
        service.getFolderTree(anotherUser, rootFolder.uuid),
      ).rejects.toThrow(ForbiddenException);
    });

    it('When a folder has no children, then it should return the folder tree without children', async () => {
      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(rootFolder);
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce([fileInRootFolder]);
      jest
        .spyOn(folderRepository, 'findAllByParentUuid')
        .mockResolvedValueOnce([]);

      const result = await service.getFolderTree(user, rootFolder.uuid);

      expect(result).toEqual({
        ...rootFolder,
        files: [fileInRootFolder],
        children: [],
      });
    });

    it('When a folder tree is requested including removed folders and files, then should look for trashed files', async () => {
      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(rootFolder);
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce([fileInRootFolder]);
      jest
        .spyOn(folderRepository, 'findAllByParentUuid')
        .mockResolvedValueOnce([]);

      await service.getFolderTree(user, rootFolder.uuid, true);

      expect(fileRepository.getFilesByFolderUuid).toHaveBeenCalledWith(
        rootFolder.uuid,
        FileStatus.TRASHED,
        10001,
      );
    });

    it('When the tree exceeds the items limit, then it should stop and throw', async () => {
      const childrenFolder = newFolder({
        attributes: { userId: user.id, parentId: rootFolder.id },
      });
      const tooManyFiles = Array.from(
        { length: 10001 },
        () => fileInRootFolder,
      );
      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(rootFolder);
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce(tooManyFiles);
      jest
        .spyOn(folderRepository, 'findAllByParentUuid')
        .mockResolvedValueOnce([childrenFolder]);

      const treeRetrieval = service.getFolderTree(user, rootFolder.uuid);

      await expect(treeRetrieval).rejects.toThrow(UnprocessableEntityException);
      await expect(treeRetrieval).rejects.toMatchObject({
        response: { errorCode: 'FOLDER_TREE_TOO_LARGE' },
      });
      expect(folderRepository.findByUuid).toHaveBeenCalledTimes(1);
    });

    it('When retrieving the tree takes too long, then it should stop and throw a timeout', async () => {
      const startedAt = Date.now();
      const childrenFolder = newFolder({
        attributes: { userId: user.id, parentId: rootFolder.id },
      });
      const dateNowSpy = jest
        .spyOn(Date, 'now')
        .mockReturnValueOnce(startedAt)
        .mockReturnValueOnce(startedAt)
        .mockReturnValueOnce(startedAt + 60001);
      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(rootFolder);
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce([]);
      jest
        .spyOn(folderRepository, 'findAllByParentUuid')
        .mockResolvedValueOnce([childrenFolder]);

      const treeRetrieval = service.getFolderTree(user, rootFolder.uuid);

      await expect(treeRetrieval).rejects.toThrow(RequestTimeoutException);
      await expect(treeRetrieval).rejects.toMatchObject({
        response: { errorCode: 'FOLDER_TREE_TIMEOUT' },
      });
      expect(folderRepository.findByUuid).toHaveBeenCalledTimes(1);
      dateNowSpy.mockRestore();
    });

    it('When the tree is exactly at the items limit, then it should return it', async () => {
      const filesAtLimit = Array.from(
        { length: 10000 },
        () => fileInRootFolder,
      );
      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(rootFolder);
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce(filesAtLimit);
      jest
        .spyOn(folderRepository, 'findAllByParentUuid')
        .mockResolvedValueOnce([]);

      const result = await service.getFolderTree(user, rootFolder.uuid);

      expect(result.files).toHaveLength(10000);
    });

    it('When previous folders used part of the limit, then it should only fetch the remaining items', async () => {
      const childrenFolder = newFolder({
        attributes: { userId: user.id, parentId: rootFolder.id },
      });
      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(rootFolder)
        .mockResolvedValueOnce(childrenFolder);
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce([fileInRootFolder])
        .mockResolvedValueOnce([]);
      jest
        .spyOn(folderRepository, 'findAllByParentUuid')
        .mockResolvedValueOnce([childrenFolder])
        .mockResolvedValueOnce([]);

      await service.getFolderTree(user, rootFolder.uuid);

      expect(fileRepository.getFilesByFolderUuid).toHaveBeenLastCalledWith(
        childrenFolder.uuid,
        FileStatus.EXISTS,
        9999,
      );
    });

    it('When the root folder is not found, then it should throw', async () => {
      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValueOnce(null);

      await expect(
        service.getFolderTree(user, rootFolder.uuid),
      ).rejects.toThrow(NotFoundException);
    });

    it('When folder has children folders, then it should return the folder with children', async () => {
      const childrenFolder = newFolder({
        attributes: { userId: user.id, parentId: rootFolder.id },
      });
      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(rootFolder);
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce([fileInRootFolder]);
      jest
        .spyOn(folderRepository, 'findAllByParentUuid')
        .mockResolvedValueOnce([childrenFolder]);

      // Second iteration mocks for children folder
      jest
        .spyOn(folderRepository, 'findByUuid')
        .mockResolvedValueOnce(childrenFolder); // Children folder is fetch again from queue
      jest
        .spyOn(fileRepository, 'getFilesByFolderUuid')
        .mockResolvedValueOnce([]);
      jest
        .spyOn(folderRepository, 'findAllByParentUuid')
        .mockResolvedValueOnce([]);

      const result = await service.getFolderTree(user, rootFolder.uuid);

      expect(result).toEqual({
        ...rootFolder,
        files: [fileInRootFolder],
        children: [
          {
            ...childrenFolder,
            files: [],
            children: [],
          },
        ],
      });
    });
  });

  describe('getFolderAncestorsInWorkspace', () => {
    it('Should return the ancestors of a folder in a workspace', async () => {
      const user = newUser();
      const folder = newFolder({ attributes: { userId: user.id } });
      const ancestors = [newFolder({ owner: user })];

      jest
        .spyOn(folderRepository, 'getFolderAncestorsInWorkspace')
        .mockResolvedValueOnce(ancestors);

      const result = await service.getFolderAncestorsInWorkspace(
        user,
        folder.uuid,
      );

      expect(result).toEqual(ancestors);
    });
  });

  describe('get folder by path', () => {
    it('When get folder metadata by path is requested with a valid path, then the folder is returned', async () => {
      const expectedFolder = newFolder();
      const rootFolder = newFolder();
      const folderPath = '/folder1/folder2';
      jest.spyOn(service, 'getFolderByUserId').mockResolvedValue(rootFolder);
      jest
        .spyOn(folderRepository, 'getFolderByPath')
        .mockResolvedValue(expectedFolder);

      const result = await service.getFolderMetadataByPath(
        userMocked,
        folderPath,
      );
      expect(result).toEqual(expectedFolder);
    });

    it('When get folder metadata by path is requested with a valid path that not exists, then it should return null', async () => {
      const rootFolder = newFolder();
      const folderPath = '/folder1/folder2';
      jest.spyOn(service, 'getFolderByUserId').mockResolvedValue(rootFolder);
      jest.spyOn(folderRepository, 'getFolderByPath').mockResolvedValue(null);

      const result = await service.getFolderMetadataByPath(
        userMocked,
        folderPath,
      );
      expect(result).toBeNull();
    });

    it('When get folder metadata by path is requested with a valid path but the root folder doesnt exists, then it should throw a not found error', async () => {
      const folderPath = '/folder1/folder2';
      jest.spyOn(service, 'getFolderByUserId').mockResolvedValue(null);

      expect(
        service.getFolderMetadataByPath(userMocked, folderPath),
      ).rejects.toThrow(NotFoundException);
    });

    it('When get folder metadata by path times out, then it should throw RequestTimeoutException', async () => {
      const folderPath = '/folder1/folder2';
      jest.spyOn(service, 'getFolderByUserId').mockResolvedValue(newFolder());
      jest
        .spyOn(folderRepository, 'getFolderByPath')
        .mockRejectedValue(new Error('Query timed out'));

      await expect(
        service.getFolderMetadataByPath(userMocked, folderPath),
      ).rejects.toThrow(RequestTimeoutException);
    });

    it('When get folder metadata by path throws generic error, then it should rethrow it', async () => {
      const folderPath = '/folder1/folder2';
      const error = new Error('Generic error');
      jest.spyOn(service, 'getFolderByUserId').mockResolvedValue(newFolder());
      jest.spyOn(folderRepository, 'getFolderByPath').mockRejectedValue(error);

      await expect(
        service.getFolderMetadataByPath(userMocked, folderPath),
      ).rejects.toThrow(error);
    });
  });

  describe('getWorkspacesFoldersUpdatedAfter', () => {
    const createdBy = v4();
    const workspaceId = v4();
    const updatedAfter = new Date('2023-01-01T00:00:00Z');
    const whereClause = { deleted: false, removed: false };
    const options = {
      limit: 10,
      offset: 0,
      sort: [['updatedAt', 'ASC']] as SortParamsFolder,
    };

    it('When folders are found, then it should return those folders', async () => {
      const folders = [newFolder(), newFolder()];
      jest
        .spyOn(folderRepository, 'findAllCursorInWorkspaceWhereUpdatedAfter')
        .mockResolvedValueOnce(folders);

      const result = await service.getWorkspacesFoldersUpdatedAfter(
        createdBy,
        workspaceId,
        whereClause,
        updatedAfter,
        options,
      );

      expect(result).toEqual(folders);
      expect(
        folderRepository.findAllCursorInWorkspaceWhereUpdatedAfter,
      ).toHaveBeenCalledWith(
        createdBy,
        workspaceId,
        whereClause,
        updatedAfter,
        options.limit,
        options.offset,
        options.sort,
      );
    });

    it('When no sort options are provided, it should default to updatedAt ASC', async () => {
      jest.spyOn(folderRepository, 'findAllCursorInWorkspaceWhereUpdatedAfter');

      await service.getWorkspacesFoldersUpdatedAfter(
        createdBy,
        workspaceId,
        whereClause,
        updatedAfter,
        { limit: 5, offset: 0 },
      );

      expect(
        folderRepository.findAllCursorInWorkspaceWhereUpdatedAfter,
      ).toHaveBeenCalledWith(
        createdBy,
        workspaceId,
        whereClause,
        updatedAfter,
        5,
        0,
        [['updatedAt', 'ASC']],
      );
    });

    it('When no folders are found, it should return an empty array', async () => {
      jest
        .spyOn(folderRepository, 'findAllCursorInWorkspaceWhereUpdatedAfter')
        .mockResolvedValueOnce([]);

      const result = await service.getWorkspacesFoldersUpdatedAfter(
        createdBy,
        workspaceId,
        whereClause,
        updatedAfter,
        options,
      );

      expect(result).toEqual([]);
    });

    it('When the where clause is empty, it should call the repository with empty filters', async () => {
      jest.spyOn(folderRepository, 'findAllCursorInWorkspaceWhereUpdatedAfter');

      await service.getWorkspacesFoldersUpdatedAfter(
        createdBy,
        workspaceId,
        {},
        updatedAfter,
        options,
      );

      expect(
        folderRepository.findAllCursorInWorkspaceWhereUpdatedAfter,
      ).toHaveBeenCalledWith(
        createdBy,
        workspaceId,
        {},
        updatedAfter,
        options.limit,
        options.offset,
        options.sort,
      );
    });
  });

  describe('getFolderByUuidAndUser', () => {
    const mockUser = newUser();
    const mockFolder = newFolder({
      attributes: {
        userId: mockUser.id,
        user: mockUser,
      },
      owner: mockUser,
    });

    it('When the folder exists, then it is returned', async () => {
      jest
        .spyOn(folderRepository, 'findByUuidAndUser')
        .mockResolvedValueOnce(mockFolder);

      const result = await service.getFolderByUuidAndUser(
        mockFolder.uuid,
        mockUser,
      );

      expect(result).toBe(mockFolder);
    });

    it('When the folder is not found, then an error is thrown', async () => {
      jest.spyOn(folderRepository, 'findByUuidAndUser').mockResolvedValue(null);

      await expect(
        service.getFolderByUuidAndUser(mockFolder.uuid, mockUser),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('getUserRootFolder', () => {
    const mockUser = newUser();
    const mockFolder = newFolder({
      attributes: {
        userId: mockUser.id,
        user: mockUser,
      },
      owner: mockUser,
    });
    mockUser.rootFolderId = mockFolder.id;

    it('When root folder exists, then it is returned', async () => {
      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(mockFolder);

      const result = await service.getUserRootFolder(mockUser);

      expect(result).toBe(mockFolder);
    });
  });

  describe('deleteByUser', () => {
    it('When folders are deleted, then their favorites rows are cleaned up', async () => {
      const userMocked = newUser();
      const folders = [newFolder(), newFolder()];
      jest.spyOn(folderRepository, 'deleteByUser').mockResolvedValue(undefined);
      jest
        .spyOn(favoriteUseCases, 'bulkRemoveFavorites')
        .mockResolvedValue(undefined);

      await service.deleteByUser(userMocked, folders);

      expect(folderRepository.deleteByUser).toHaveBeenCalledWith(
        userMocked,
        folders,
      );
      expect(favoriteUseCases.bulkRemoveFavorites).toHaveBeenCalledWith(
        userMocked,
        folders.map((folder) => folder.uuid),
        FavoriteItemType.Folder,
      );
    });
  });

  describe('deleteNotRootFolderByUser ', () => {
    const userMocked = newUser();
    userMocked.rootFolderId = 1;
    const folderMocked: Folder[] = [
      { id: 2, parentId: 1, uuid: v4() } as Folder,
      { id: 3, parentId: null, uuid: v4() } as Folder,
    ];

    it('When folders are deleted successfully, then it should call deleteByUser ', async () => {
      jest.spyOn(folderRepository, 'deleteByUser').mockResolvedValue(undefined);

      await service.deleteNotRootFolderByUser(userMocked, [folderMocked[0]]);

      expect(folderRepository.deleteByUser).toHaveBeenCalledWith(userMocked, [
        folderMocked[0],
      ]);
    });

    it('When folders are deleted, then their favorites rows are cleaned up', async () => {
      jest.spyOn(folderRepository, 'deleteByUser').mockResolvedValue(undefined);
      jest
        .spyOn(favoriteUseCases, 'bulkRemoveFavorites')
        .mockResolvedValue(undefined);

      await service.deleteNotRootFolderByUser(userMocked, [folderMocked[0]]);

      expect(favoriteUseCases.bulkRemoveFavorites).toHaveBeenCalledWith(
        userMocked,
        [folderMocked[0].uuid],
        FavoriteItemType.Folder,
      );
    });

    it('When trying to delete the root folder, then it should throw an error', async () => {
      const rootFolder = {
        id: userMocked.rootFolderId,
        parentId: null,
      } as Folder;

      await expect(
        service.deleteNotRootFolderByUser(userMocked, [rootFolder]),
      ).rejects.toThrow(NotAcceptableException);
    });

    it('When an error occurs during deletion, then it should throw an error', async () => {
      jest
        .spyOn(folderRepository, 'deleteByUser')
        .mockRejectedValue(new Error('Deletion failed'));

      await expect(
        service.deleteNotRootFolderByUser(userMocked, [folderMocked[0]]),
      ).rejects.toThrow('Deletion failed');
    });
  });

  describe('updateByFolderIdAndForceUpdatedAt', () => {
    const folder = newFolder();
    const folderData = {
      plainName: 'Updated Folder Name',
    };
    const mockedCurrentDate = new Date('2024-10-02T12:00:00Z');

    beforeEach(() => {
      jest.useFakeTimers();
      jest.setSystemTime(mockedCurrentDate);
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('When folderData includes updatedAt, then it should use the provided value', async () => {
      const customDate = new Date('2024-10-01T12:00:00Z');
      const folderDataWithDate = {
        ...folderData,
        updatedAt: customDate,
      };
      const updatedFolder = newFolder({
        attributes: {
          ...folderDataWithDate,
        },
      });

      jest
        .spyOn(folderRepository, 'updateById')
        .mockResolvedValueOnce(updatedFolder);

      await service.updateByFolderIdAndForceUpdatedAt(
        folder,
        folderDataWithDate,
      );

      expect(folderRepository.updateById).toHaveBeenCalledWith(
        folder.id,
        expect.objectContaining({
          plainName: folderData.plainName,
          updatedAt: customDate,
        }),
      );
    });

    it('When folderData does not include updatedAt, then it should add the current date', async () => {
      const updatedFolder = newFolder({
        attributes: {
          ...folderData,
        },
      });

      jest
        .spyOn(folderRepository, 'updateById')
        .mockResolvedValueOnce(updatedFolder);

      await service.updateByFolderIdAndForceUpdatedAt(folder, folderData);

      expect(folderRepository.updateById).toHaveBeenCalledWith(
        folder.id,
        expect.objectContaining({
          plainName: folderData.plainName,
          updatedAt: mockedCurrentDate,
        }),
      );
    });
  });

  describe('getByUuid', () => {
    const folderUuid = v4();

    it('When folder exists, then it should decrypt and return the folder', async () => {
      const folder = newFolder({
        attributes: { uuid: folderUuid, plainName: null },
      });
      const decryptedName = 'Decrypted Name';

      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValueOnce(folder);
      jest
        .spyOn(cryptoService, 'decryptName')
        .mockReturnValueOnce(decryptedName);

      const result = await service.getByUuid(folderUuid);

      expect(folderRepository.findByUuid).toHaveBeenCalledWith(
        folderUuid,
        false,
        undefined,
      );
      expect(cryptoService.decryptName).toHaveBeenCalledWith(
        folder.name,
        folder.parentId,
      );
      expect(result.plainName).toBe(decryptedName);
    });

    it('When the folder has a plain name, then the plain name is returned', async () => {
      const folder = newFolder({
        attributes: { uuid: folderUuid, plainName: 'plain name' },
      });

      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValueOnce(folder);
      const decryptSpy = jest.spyOn(cryptoService, 'decryptName');

      const result = await service.getByUuid(folderUuid);

      expect(folderRepository.findByUuid).toHaveBeenCalledWith(
        folderUuid,
        false,
        undefined,
      );
      expect(decryptSpy).not.toHaveBeenCalled();
      expect(result.plainName).toBe('plain name');
    });

    it('When reading from master is requested, then it should forward the option to the repository', async () => {
      const folder = newFolder({
        attributes: { uuid: folderUuid, plainName: 'plain name' },
      });

      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValueOnce(folder);

      await service.getByUuid(folderUuid, { useMaster: true });

      expect(folderRepository.findByUuid).toHaveBeenCalledWith(
        folderUuid,
        false,
        { useMaster: true },
      );
    });

    it('When folder does not exist, then it should throw NotFoundException', async () => {
      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValueOnce(null);

      await expect(service.getByUuid(folderUuid)).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getFolderByUuid', () => {
    const user = newUser();
    const folderUuid = v4();

    it('When folder exists and belongs to user, then it should return the folder', async () => {
      const folder = newFolder({
        attributes: { userId: user.id, uuid: folderUuid },
      });

      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValueOnce(folder);

      const result = await service.getFolderByUuid(folderUuid, user);

      expect(result).toEqual(folder);
    });

    it('When folder does not exist, then it should throw NotFoundException', async () => {
      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValueOnce(null);

      await expect(service.getFolderByUuid(folderUuid, user)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('When folder does not belong to user, then it should throw ForbiddenException', async () => {
      const folder = newFolder({
        attributes: { userId: 999, uuid: folderUuid },
      });

      jest.spyOn(folderRepository, 'findByUuid').mockResolvedValueOnce(folder);

      await expect(service.getFolderByUuid(folderUuid, user)).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('getFolderByUserId', () => {
    it('When finding folder by user id, then it should return the folder', async () => {
      const folderId = 1;
      const userId = 2;
      const folder = newFolder();

      jest.spyOn(folderRepository, 'findOne').mockResolvedValueOnce(folder);

      const result = await service.getFolderByUserId(folderId, userId);

      expect(folderRepository.findOne).toHaveBeenCalledWith({
        userId,
        id: folderId,
      });
      expect(result).toEqual(folder);
    });
  });

  describe('getFoldersByUserId', () => {
    it('When getting folders by user id with where clause, then it should return matching folders', async () => {
      const userId = 1;
      const whereClause = { deleted: false };
      const folders = [newFolder(), newFolder()];

      jest.spyOn(folderRepository, 'findAll').mockResolvedValueOnce(folders);

      const result = await service.getFoldersByUserId(userId, whereClause);

      expect(folderRepository.findAll).toHaveBeenCalledWith({
        userId,
        ...whereClause,
      });
      expect(result).toEqual(folders);
    });
  });

  describe('get folder stats', () => {
    it('When folder belongs to user, then return folder stats', async () => {
      const folderUuid = v4();
      const mockFolder = newFolder({ attributes: { uuid: folderUuid } });
      const mockStats = {
        fileCount: 500,
        isFileCountExact: true,
        totalSize: 5000000,
        isTotalSizeExact: true,
      };

      jest
        .spyOn(service, 'getFolderByUuidAndUser')
        .mockResolvedValueOnce(mockFolder);
      jest
        .spyOn(folderRepository, 'calculateFolderStats')
        .mockResolvedValueOnce(mockStats);

      const result = await service.getFolderStats(userMocked, folderUuid);

      expect(service.getFolderByUuidAndUser).toHaveBeenCalledWith(
        folderUuid,
        userMocked,
      );
      expect(folderRepository.calculateFolderStats).toHaveBeenCalledWith(
        folderUuid,
      );
      expect(result).toEqual(mockStats);
    });

    it('When folder does not exist, then it should not be found', async () => {
      const folderUuid = v4();

      jest.spyOn(service, 'getFolderByUuidAndUser').mockResolvedValueOnce(null);

      await expect(
        service.getFolderStats(userMocked, folderUuid),
      ).rejects.toThrow(NotFoundException);
    });

    it('When folder does not belong to user, then it should not be found', async () => {
      const folderUuid = v4();

      jest.spyOn(service, 'getFolderByUuidAndUser').mockResolvedValueOnce(null);

      await expect(
        service.getFolderStats(userMocked, folderUuid),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('getFoldersUpdatedAfter', () => {
    const userId = 1;
    const updatedAfter = new Date('2024-01-01T00:00:00Z');
    const limit = 50;
    const offset = 0;

    it('When getting folders updated after a date with default sort, then it should use default sort order', async () => {
      const whereClause = { deleted: false, removed: false };
      const folders = [newFolder(), newFolder()];

      jest
        .spyOn(folderRepository, 'findAllCursorWhereUpdatedAfter')
        .mockResolvedValueOnce(folders);

      const result = await service.getFoldersUpdatedAfter(
        userId,
        whereClause,
        updatedAfter,
        { limit, offset },
      );

      expect(
        folderRepository.findAllCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith(
        { ...whereClause, userId },
        updatedAfter,
        limit,
        offset,
        [['updatedAt', 'ASC']],
      );
      expect(result).toEqual(folders);
    });

    it('When getting folders updated after a date with custom sort, then it should use custom sort order', async () => {
      const whereClause = { deleted: false };
      const folders = [newFolder(), newFolder()];
      const customSort: Array<[keyof FolderAttributes, 'ASC' | 'DESC']> = [
        ['plainName', 'DESC'],
        ['updatedAt', 'ASC'],
      ];

      jest
        .spyOn(folderRepository, 'findAllCursorWhereUpdatedAfter')
        .mockResolvedValueOnce(folders);

      const result = await service.getFoldersUpdatedAfter(
        userId,
        whereClause,
        updatedAfter,
        { limit, offset, sort: customSort },
      );

      expect(
        folderRepository.findAllCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith(
        { ...whereClause, userId },
        updatedAfter,
        limit,
        offset,
        customSort,
      );
      expect(result).toEqual(folders);
    });

    it('When getting folders with empty where clause, then it should only include userId', async () => {
      const folders = [newFolder()];

      jest
        .spyOn(folderRepository, 'findAllCursorWhereUpdatedAfter')
        .mockResolvedValueOnce(folders);

      const result = await service.getFoldersUpdatedAfter(
        userId,
        {},
        updatedAfter,
        { limit, offset },
      );

      expect(
        folderRepository.findAllCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith({ userId }, updatedAfter, limit, offset, [
        ['updatedAt', 'ASC'],
      ]);
      expect(result).toEqual(folders);
    });

    it('When getting folders with multiple where conditions, then it should merge all conditions with userId', async () => {
      const whereClause = {
        deleted: false,
        removed: false,
        parentId: 123,
      };
      const folders = [newFolder()];

      jest
        .spyOn(folderRepository, 'findAllCursorWhereUpdatedAfter')
        .mockResolvedValueOnce(folders);

      const result = await service.getFoldersUpdatedAfter(
        userId,
        whereClause,
        updatedAfter,
        { limit, offset },
      );

      expect(
        folderRepository.findAllCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith(
        { ...whereClause, userId },
        updatedAfter,
        limit,
        offset,
        [['updatedAt', 'ASC']],
      );
      expect(result).toEqual(folders);
    });

    it('When getting folders with different pagination options, then it should pass correct limit and offset', async () => {
      const whereClause = { deleted: false };
      const folders = [newFolder()];
      const customLimit = 100;
      const customOffset = 50;

      jest
        .spyOn(folderRepository, 'findAllCursorWhereUpdatedAfter')
        .mockResolvedValueOnce(folders);

      const result = await service.getFoldersUpdatedAfter(
        userId,
        whereClause,
        updatedAfter,
        { limit: customLimit, offset: customOffset },
      );

      expect(
        folderRepository.findAllCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith(
        { ...whereClause, userId },
        updatedAfter,
        customLimit,
        customOffset,
        [['updatedAt', 'ASC']],
      );
      expect(result).toEqual(folders);
    });

    it('When getting folders with uuid sort, then it should pass uuid sort to repository', async () => {
      const whereClause = { deleted: false };
      const folders = [newFolder()];
      const uuidSort: Array<[keyof FolderAttributes, 'ASC' | 'DESC']> = [
        ['uuid', 'ASC'],
      ];

      jest
        .spyOn(folderRepository, 'findAllCursorWhereUpdatedAfter')
        .mockResolvedValueOnce(folders);

      const result = await service.getFoldersUpdatedAfter(
        userId,
        whereClause,
        updatedAfter,
        { limit, offset, sort: uuidSort },
      );

      expect(
        folderRepository.findAllCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith(
        { ...whereClause, userId },
        updatedAfter,
        limit,
        offset,
        uuidSort,
      );
      expect(result).toEqual(folders);
    });
  });

  describe('getFoldersUpdatedAfterWithCursor', () => {
    const userIdForSync = 1;
    const updatedAfter = new Date();
    const mockFolders = [newFolder(), newFolder()];

    it('When status is provided, then it should filter the repository query by its deleted/removed mapping', async () => {
      jest
        .spyOn(folderRepository, 'findFoldersWithCursorWhereUpdatedAfter')
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: false,
          lastRowCursorUpdatedAt: null,
        });

      await service.getFoldersUpdatedAfterWithCursor(
        userIdForSync,
        FolderStatus.EXISTS,
        updatedAfter,
        1000,
        undefined,
      );

      expect(
        folderRepository.findFoldersWithCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith({
        where: { userId: userIdForSync, deleted: false, removed: false },
        updatedAfter,
        pageSize: 1000,
        cursor: undefined,
      });
    });

    it('When status is not provided, then it should not filter the repository query by status', async () => {
      jest
        .spyOn(folderRepository, 'findFoldersWithCursorWhereUpdatedAfter')
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: false,
          lastRowCursorUpdatedAt: null,
        });

      await service.getFoldersUpdatedAfterWithCursor(
        userIdForSync,
        undefined,
        updatedAfter,
        1000,
        undefined,
      );

      expect(
        folderRepository.findFoldersWithCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith({
        where: { userId: userIdForSync },
        updatedAfter,
        pageSize: 1000,
        cursor: undefined,
      });
    });

    it('When a valid cursorToken is provided, then it should decode it and pass it to the repository', async () => {
      const cursorData = {
        updatedAt: updatedAfter.toISOString(),
        uuid: v4(),
      };
      const cursorToken = Buffer.from(JSON.stringify(cursorData)).toString(
        'base64',
      );

      jest
        .spyOn(folderRepository, 'findFoldersWithCursorWhereUpdatedAfter')
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: false,
          lastRowCursorUpdatedAt: null,
        });

      await service.getFoldersUpdatedAfterWithCursor(
        userIdForSync,
        undefined,
        updatedAfter,
        1000,
        cursorToken,
      );

      expect(
        folderRepository.findFoldersWithCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith(expect.objectContaining({ cursor: cursorData }));
    });

    it('When the cursor status does not match the requested status, then it should throw', async () => {
      const cursorData = {
        updatedAt: updatedAfter.toISOString(),
        uuid: v4(),
        status: FolderStatus.EXISTS,
      };
      const cursorToken = Buffer.from(JSON.stringify(cursorData)).toString(
        'base64',
      );

      jest.spyOn(folderRepository, 'findFoldersWithCursorWhereUpdatedAfter');

      await expect(
        service.getFoldersUpdatedAfterWithCursor(
          userIdForSync,
          FolderStatus.TRASHED,
          updatedAfter,
          1000,
          cursorToken,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(
        folderRepository.findFoldersWithCursorWhereUpdatedAfter,
      ).not.toHaveBeenCalled();
    });

    it('When an invalid cursorToken is provided, then it should throw', async () => {
      jest.spyOn(folderRepository, 'findFoldersWithCursorWhereUpdatedAfter');

      await expect(
        service.getFoldersUpdatedAfterWithCursor(
          userIdForSync,
          undefined,
          updatedAfter,
          1000,
          'not-a-valid-cursor',
        ),
      ).rejects.toThrow(BadRequestException);
      expect(
        folderRepository.findFoldersWithCursorWhereUpdatedAfter,
      ).not.toHaveBeenCalled();
    });

    it('When hasMore is true, then it should return the nextCursor with microsecond precision', async () => {
      const lastFolder = mockFolders[mockFolders.length - 1];
      const microsecondPreciseUpdatedAt = '2026-01-01T10:00:00.123456Z';
      jest
        .spyOn(folderRepository, 'findFoldersWithCursorWhereUpdatedAfter')
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: true,
          lastRowCursorUpdatedAt: microsecondPreciseUpdatedAt,
        });

      const result = await service.getFoldersUpdatedAfterWithCursor(
        userIdForSync,
        undefined,
        updatedAfter,
        1000,
        undefined,
      );

      expect(result.nextCursor).not.toBeNull();
      const decoded = JSON.parse(
        Buffer.from(result.nextCursor, 'base64').toString('utf-8'),
      );
      expect(decoded).toEqual({
        updatedAt: microsecondPreciseUpdatedAt,
        uuid: lastFolder.uuid,
      });
    });

    it('When hasMore is true but lastRowCursorUpdatedAt is null, then nextCursor should be null', async () => {
      jest
        .spyOn(folderRepository, 'findFoldersWithCursorWhereUpdatedAfter')
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: true,
          lastRowCursorUpdatedAt: null,
        });

      const result = await service.getFoldersUpdatedAfterWithCursor(
        userIdForSync,
        undefined,
        updatedAfter,
        1000,
        undefined,
      );

      expect(result.nextCursor).toBeNull();
    });

    it('When hasMore is false, then nextCursor should be null', async () => {
      jest
        .spyOn(folderRepository, 'findFoldersWithCursorWhereUpdatedAfter')
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: false,
          lastRowCursorUpdatedAt: null,
        });

      const result = await service.getFoldersUpdatedAfterWithCursor(
        userIdForSync,
        undefined,
        updatedAfter,
        1000,
        undefined,
      );

      expect(result.nextCursor).toBeNull();
    });

    it('When hasMore is true but there are no folders, then nextCursor should be null', async () => {
      jest
        .spyOn(folderRepository, 'findFoldersWithCursorWhereUpdatedAfter')
        .mockResolvedValueOnce({
          folders: [],
          hasMore: true,
          lastRowCursorUpdatedAt: null,
        });

      const result = await service.getFoldersUpdatedAfterWithCursor(
        userIdForSync,
        undefined,
        updatedAfter,
        1000,
        undefined,
      );

      expect(result.nextCursor).toBeNull();
    });

    it('When folders are returned, then it should return them as-is', async () => {
      jest
        .spyOn(folderRepository, 'findFoldersWithCursorWhereUpdatedAfter')
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: false,
          lastRowCursorUpdatedAt: null,
        });

      const result = await service.getFoldersUpdatedAfterWithCursor(
        userIdForSync,
        undefined,
        updatedAfter,
        1000,
        undefined,
      );

      expect(result.folders).toEqual(mockFolders);
    });
  });

  describe('getWorkspaceFoldersUpdatedAfterWithCursor', () => {
    const networkUserId = 1;
    const createdBy = v4();
    const workspaceId = v4();
    const updatedAfter = new Date();
    const mockFolders = [newFolder(), newFolder()];

    it('When status is provided, then it should query the repository with workspace params and the status mapping', async () => {
      jest
        .spyOn(
          folderRepository,
          'findWorkspaceFoldersWithCursorWhereUpdatedAfter',
        )
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: false,
          lastRowCursorUpdatedAt: null,
        });

      await service.getWorkspaceFoldersUpdatedAfterWithCursor(
        networkUserId,
        createdBy,
        workspaceId,
        FolderStatus.TRASHED,
        updatedAfter,
        1000,
        undefined,
      );

      expect(
        folderRepository.findWorkspaceFoldersWithCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith({
        networkUserId,
        createdBy,
        workspaceId,
        where: { deleted: true, removed: false },
        updatedAfter,
        pageSize: 1000,
        cursor: undefined,
      });
    });

    it('When status is not provided, then it should not filter by status', async () => {
      jest
        .spyOn(
          folderRepository,
          'findWorkspaceFoldersWithCursorWhereUpdatedAfter',
        )
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: false,
          lastRowCursorUpdatedAt: null,
        });

      await service.getWorkspaceFoldersUpdatedAfterWithCursor(
        networkUserId,
        createdBy,
        workspaceId,
        undefined,
        updatedAfter,
        1000,
        undefined,
      );

      expect(
        folderRepository.findWorkspaceFoldersWithCursorWhereUpdatedAfter,
      ).toHaveBeenCalledWith(expect.objectContaining({ where: {} }));
    });

    it('When an invalid cursorToken is provided, then it should throw', async () => {
      jest.spyOn(
        folderRepository,
        'findWorkspaceFoldersWithCursorWhereUpdatedAfter',
      );

      await expect(
        service.getWorkspaceFoldersUpdatedAfterWithCursor(
          networkUserId,
          createdBy,
          workspaceId,
          undefined,
          updatedAfter,
          1000,
          'not-a-valid-cursor',
        ),
      ).rejects.toThrow(BadRequestException);
      expect(
        folderRepository.findWorkspaceFoldersWithCursorWhereUpdatedAfter,
      ).not.toHaveBeenCalled();
    });

    it('When the cursor status does not match the requested status, then it should throw', async () => {
      const cursorToken = Buffer.from(
        JSON.stringify({
          updatedAt: updatedAfter.toISOString(),
          uuid: v4(),
          status: FolderStatus.EXISTS,
        }),
      ).toString('base64');
      jest.spyOn(
        folderRepository,
        'findWorkspaceFoldersWithCursorWhereUpdatedAfter',
      );

      await expect(
        service.getWorkspaceFoldersUpdatedAfterWithCursor(
          networkUserId,
          createdBy,
          workspaceId,
          FolderStatus.TRASHED,
          updatedAfter,
          1000,
          cursorToken,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(
        folderRepository.findWorkspaceFoldersWithCursorWhereUpdatedAfter,
      ).not.toHaveBeenCalled();
    });

    it('When hasMore is true, then it should return the nextCursor pointing to the last folder', async () => {
      const lastFolder = mockFolders.at(-1);
      const cursorUpdatedAt = '2026-01-01T10:00:00.123456Z';
      jest
        .spyOn(
          folderRepository,
          'findWorkspaceFoldersWithCursorWhereUpdatedAfter',
        )
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: true,
          lastRowCursorUpdatedAt: cursorUpdatedAt,
        });

      const result = await service.getWorkspaceFoldersUpdatedAfterWithCursor(
        networkUserId,
        createdBy,
        workspaceId,
        FolderStatus.EXISTS,
        updatedAfter,
        1000,
        undefined,
      );

      const decoded = JSON.parse(
        Buffer.from(result.nextCursor, 'base64').toString('utf-8'),
      );
      expect(decoded).toEqual({
        updatedAt: cursorUpdatedAt,
        uuid: lastFolder.uuid,
        status: FolderStatus.EXISTS,
      });
      expect(result.folders).toEqual(mockFolders);
    });

    it('When hasMore is false, then nextCursor should be null', async () => {
      jest
        .spyOn(
          folderRepository,
          'findWorkspaceFoldersWithCursorWhereUpdatedAfter',
        )
        .mockResolvedValueOnce({
          folders: mockFolders,
          hasMore: false,
          lastRowCursorUpdatedAt: '2026-01-01T10:00:00.123456Z',
        });

      const result = await service.getWorkspaceFoldersUpdatedAfterWithCursor(
        networkUserId,
        createdBy,
        workspaceId,
        undefined,
        updatedAfter,
        1000,
        undefined,
      );

      expect(result.nextCursor).toBeNull();
    });
  });
});
