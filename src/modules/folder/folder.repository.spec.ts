import { createMock } from '@golevelup/ts-jest';
import { CalculateFolderSizeTimeoutException } from './exception/calculate-folder-size-timeout.exception';
import { SequelizeFolderRepository } from './folder.repository';
import { FolderModel } from './folder.model';
import { Folder } from './folder.domain';
import { type FolderAttributes } from './folder.attributes';
import { newFolder, newUser } from '../../../test/fixtures';
import { FileStatus } from '../file/file.domain';
import { Op, QueryTypes, Sequelize } from 'sequelize';
import { WorkspaceItemUserModel } from '../workspaces/models/workspace-items-users.model';
import { WorkspaceItemType } from '../workspaces/attributes/workspace-items-users.attributes';
import { UserModel } from '../user/user.model';
import { SharingModel } from '../sharing/models';
import { v4 } from 'uuid';
import { randomInt } from 'crypto';
import { Time } from '../../lib/time';
import { SortOrder } from '../../common/order.type';

jest.mock('../../lib/query-timeout', () => ({
  withQueryTimeout: jest.fn((_sequelize, _timeout, cb) => cb({})),
}));

jest.mock('./folder.model', () => ({
  FolderModel: {
    sequelize: {
      query: jest.fn(() => Promise.resolve([[{ totalsize: 100 }]])),
    },
  },
}));

describe('SequelizeFolderRepository', () => {
  const TIMEOUT_ERROR_CODE = '57014';

  let repository: SequelizeFolderRepository;
  let folderModel: typeof FolderModel;
  let heavyReadPoolFolderModel: typeof FolderModel;
  let folder: Folder;

  beforeEach(async () => {
    folderModel = createMock<typeof FolderModel>();

    heavyReadPoolFolderModel = createMock<typeof FolderModel>();

    repository = new SequelizeFolderRepository(folderModel, {
      getRepository: () => heavyReadPoolFolderModel,
    } as any);

    folder = newFolder();
  });

  describe('calculate folder size', () => {
    it('When calculate folder size is requested, then it works', async () => {
      const calculateSizeQuery = `
      WITH RECURSIVE folder_recursive AS (
        SELECT
          fl1.uuid,
          fl1.parent_uuid,
          1 AS row_num,
          fl1.user_id as owner_id
        FROM folders fl1
        WHERE fl1.uuid = :folderUuid
          AND fl1.removed = FALSE
          AND fl1.deleted = FALSE

        UNION ALL

        SELECT
          fl2.uuid,
          fl2.parent_uuid,
          fr.row_num + 1,
          fr.owner_id
        FROM folders fl2
        INNER JOIN folder_recursive fr ON fr.uuid = fl2.parent_uuid
        WHERE fr.row_num < 100000
          AND fl2.user_id = fr.owner_id
          AND fl2.removed = FALSE
          AND fl2.deleted = FALSE
      )
      SELECT COALESCE(SUM(f.size), 0) AS totalsize
      FROM folder_recursive fr
      LEFT JOIN files f
        ON f.folder_uuid = fr.uuid
        AND f.status IN (:fileStatusCondition);
      `;

      jest
        .spyOn(FolderModel.sequelize, 'query')
        .mockResolvedValue([[{ totalsize: 100 }]] as any);

      const size = await repository.calculateFolderSize(folder.uuid);

      expect(size).toBeGreaterThanOrEqual(0);
      expect(FolderModel.sequelize.query).toHaveBeenCalledWith(
        calculateSizeQuery,
        {
          replacements: {
            folderUuid: folder.uuid,
            fileStatusCondition: [FileStatus.EXISTS, FileStatus.TRASHED],
          },
        },
      );
    });

    it('When calculate folder size is requested without trashed files, then it should only request existent files', async () => {
      const folderModelSpy = jest.spyOn(FolderModel.sequelize, 'query');

      await repository.calculateFolderSize(folder.uuid, false);

      expect(folderModelSpy).toHaveBeenCalledWith(expect.any(String), {
        replacements: {
          folderUuid: folder.uuid,
          fileStatusCondition: [FileStatus.EXISTS],
        },
      });
    });

    it('When the folder size calculation times out, then throw an exception', async () => {
      jest.spyOn(FolderModel.sequelize, 'query').mockRejectedValue({
        original: {
          code: TIMEOUT_ERROR_CODE,
        },
      });

      await expect(repository.calculateFolderSize(folder.uuid)).rejects.toThrow(
        CalculateFolderSizeTimeoutException,
      );
    });
  });

  describe('findByParentUuid', () => {
    const parentUuid = v4();
    const plainNames = ['Document', 'Image'];

    it('When folders are searched with names, then it should filter by the collated plain_name', async () => {
      await repository.findByParentUuid(parentUuid, {
        plainName: plainNames,
        deleted: false,
        removed: false,
      });

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: {
          parentUuid,
          deleted: false,
          removed: false,
          [Op.and]: [
            Sequelize.literal(
              '"FolderModel"."plain_name" COLLATE "custom_numeric" IN (:plainNames)',
            ),
          ],
        },
        replacements: { plainNames },
      });
    });

    it('When a single name is provided, then it should filter by the collated plain_name', async () => {
      const plainName = 'Document';

      await repository.findByParentUuid(parentUuid, {
        plainName,
        deleted: false,
        removed: false,
      });

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: {
          parentUuid,
          deleted: false,
          removed: false,
          [Op.and]: [
            Sequelize.literal(
              '"FolderModel"."plain_name" COLLATE "custom_numeric" IN (:plainNames)',
            ),
          ],
        },
        replacements: { plainNames: [plainName] },
      });
    });

    it('When called without specific criteria, then it should handle the call without a plain_name condition', async () => {
      await repository.findByParentUuid(parentUuid, {
        plainName: [],
        deleted: false,
        removed: false,
      });

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: {
          parentUuid,
          deleted: false,
          removed: false,
        },
        replacements: undefined,
      });
    });
  });

  describe('findAllCursorInWorkspaceWhereUpdatedAfter', () => {
    const createdBy = 'user-uuid';
    const workspaceId = 'workspace-id';
    const updatedAfter = new Date('2023-01-01T00:00:00Z');
    const whereClause = { deleted: false, removed: false };
    const limit = 10;
    const offset = 0;
    const order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [
      ['updatedAt', 'ASC'],
    ];

    it('When no order is provided, it should default to nothing', async () => {
      jest.spyOn(folderModel, 'findAll');

      await repository.findAllCursorInWorkspaceWhereUpdatedAfter(
        createdBy,
        workspaceId,
        whereClause,
        updatedAfter,
        limit,
        offset,
      );

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: {
          ...whereClause,
          updatedAt: { [Op.gt]: updatedAfter },
          parentUuid: { [Op.not]: null },
        },
        include: [
          {
            model: WorkspaceItemUserModel,
            where: {
              createdBy,
              workspaceId,
              itemType: 'folder',
            },
          },
        ],
        order: [],
        limit,
        offset,
      });
    });

    it('When no folders are found, it should return nothing', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      const result = await repository.findAllCursorInWorkspaceWhereUpdatedAfter(
        createdBy,
        workspaceId,
        whereClause,
        updatedAfter,
        limit,
        offset,
        order,
      );

      expect(result).toEqual([]);
    });
  });

  describe('findByUuidAndUser', () => {
    it('When folders are searched by uuid and user, then it should be handle as expected', async () => {
      const randomFolderUUID = v4();
      const randomUserId = randomInt(100000);
      const folder = newFolder();
      jest.spyOn(folderModel, 'findOne').mockReturnValueOnce(folder as any);

      await repository.findByUuidAndUser(randomFolderUUID, randomUserId);

      expect(folderModel.findOne).toHaveBeenCalledWith({
        where: {
          uuid: randomFolderUUID,
          userId: randomUserId,
          removed: false,
        },
      });
    });

    it('When folders are searched by uuid and user but they dont exist, then it should return null', async () => {
      const randomFolderUUID = v4();
      const randomUserId = randomInt(100000);
      jest.spyOn(folderModel, 'findOne').mockResolvedValueOnce(null);

      const result = await repository.findByUuidAndUser(
        randomFolderUUID,
        randomUserId,
      );

      expect(folderModel.findOne).toHaveBeenCalledWith({
        where: {
          uuid: randomFolderUUID,
          userId: randomUserId,
          removed: false,
        },
      });
      expect(result).toBeNull();
    });
  });

  describe('findByNameAndParentUuid', () => {
    it('When searching by name and parent, then it should only look for non removed folders', async () => {
      const parentUuid = v4();
      jest.spyOn(folderModel, 'findOne').mockResolvedValueOnce(null);

      const result = await repository.findByNameAndParentUuid(
        'encrypted-name',
        'plain-name',
        parentUuid,
        false,
      );

      expect(folderModel.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            parentUuid: { [Op.eq]: parentUuid },
            deleted: { [Op.eq]: false },
            removed: { [Op.eq]: false },
          }),
          replacements: { plainName: 'plain-name' },
        }),
      );
      expect(result).toBeNull();
    });
  });

  describe('updateBy', () => {
    it('When folders are updated, it should update by the fields provided', async () => {
      const userId = 134455;
      jest.spyOn(folderModel, 'update').mockResolvedValueOnce([1]);

      await repository.updateBy({ removed: true }, { userId });

      expect(folderModel.update).toHaveBeenCalledWith(
        { removed: true },
        { where: { userId } },
      );
    });
  });

  describe('findAllCursorInWorkspace', () => {
    const createdBy = 'user-uuid';
    const workspaceId = 'workspace-id';
    const whereClause = { deleted: false, removed: false };
    const limit = 10;
    const offset = 0;
    const order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [
      ['updatedAt', 'ASC'],
    ];

    it('When folders are found in workspace, then they should be returned', async () => {
      const folder1 = newFolder();
      const folder2 = newFolder();
      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce([folder1, folder2] as any);

      const result = await repository.findAllCursorInWorkspace(
        createdBy,
        workspaceId,
        whereClause,
        limit,
        offset,
        order,
      );

      expect(result).toHaveLength(2);
      expect(result[0]).toBeInstanceOf(Folder);
      expect(result[1]).toBeInstanceOf(Folder);
      expect(folderModel.findAll).toHaveBeenCalledWith({
        include: [
          {
            model: WorkspaceItemUserModel,
            where: {
              createdBy,
              workspaceId,
              itemType: WorkspaceItemType.Folder,
            },
            as: 'workspaceUser',
            include: [
              {
                model: UserModel,
                as: 'creator',
                attributes: ['uuid', 'email', 'name', 'lastname', 'userId'],
              },
            ],
          },
          {
            separate: true,
            model: SharingModel,
            attributes: ['type', 'id'],
            required: false,
          },
        ],
        limit,
        offset,
        where: whereClause,
        subQuery: false,
        order: [...order, ['uuid', 'ASC']],
      });
    });

    it('When no folders are found in workspace, then empty array should be returned', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      const result = await repository.findAllCursorInWorkspace(
        createdBy,
        workspaceId,
        whereClause,
        limit,
        offset,
        order,
      );

      expect(result).toEqual([]);
    });
  });

  describe('findAllCursorFavorites', () => {
    const userUuid = 'user-uuid';
    const whereClause = { deleted: false, removed: false };
    const limit = 10;
    const offset = 0;
    const order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [
      ['updatedAt', 'ASC'],
    ];

    it('When favorite folders are found, then they should be returned', async () => {
      const folder1 = newFolder();
      const folder2 = newFolder();
      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce([folder1, folder2] as any);

      const result = await repository.findAllCursorFavorites(
        userUuid,
        whereClause,
        limit,
        offset,
        order,
      );

      expect(result).toHaveLength(2);
      expect(result[0]).toBeInstanceOf(Folder);
      expect(result[1]).toBeInstanceOf(Folder);
      expect(folderModel.findAll).toHaveBeenCalledWith({
        include: [
          expect.objectContaining({
            where: {
              userId: userUuid,
              itemType: 'folder',
            },
            as: 'favorites',
            required: true,
          }),
          {
            separate: true,
            model: SharingModel,
            attributes: ['type', 'id'],
            required: false,
          },
        ],
        limit,
        offset,
        where: {
          ...whereClause,
          parentUuid: { [Op.not]: null },
        },
        subQuery: false,
        order: [...order, ['uuid', 'ASC']],
      });
    });

    it('When no favorite folders are found, then empty array should be returned', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      const result = await repository.findAllCursorFavorites(
        userUuid,
        whereClause,
        limit,
        offset,
        order,
      );

      expect(result).toEqual([]);
    });
  });

  describe('findTrashedNotExpired', () => {
    const userId = 1;
    const limit = 10;
    const offset = 0;

    it('When no expiration date is set, then it should return all trashed folders regardless of when they were trashed', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findTrashedNotExpired(userId, null, limit, offset);

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId, deleted: true, removed: false },
        }),
      );
    });

    it('When an expiration date is set, then it should only return trashed folders that have not yet expired', async () => {
      const cutoffDate = new Date('2026-03-04');
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findTrashedNotExpired(userId, cutoffDate, limit, offset);

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId,
            deleted: true,
            removed: false,
            updatedAt: { [Op.gte]: cutoffDate },
          },
        }),
      );
    });

    it('When retrieving trashed folders, then it should also load the name of the parent folder each folder belongs to', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findTrashedNotExpired(userId, null, limit, offset);

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.arrayContaining([
            expect.objectContaining({
              as: 'parent',
              attributes: ['plainName', 'removed', 'deleted', 'uuid'],
              required: false,
            }),
          ]),
        }),
      );
    });
  });

  describe('findTrashedNotExpiredInWorkspace', () => {
    const createdBy = v4();
    const workspaceId = v4();
    const limit = 10;
    const offset = 0;

    it('When no expiration date is set, then it should return all trashed workspace folders regardless of when they were trashed', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findTrashedNotExpiredInWorkspace(
        createdBy,
        workspaceId,
        null,
        limit,
        offset,
      );

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { deleted: true, removed: false },
        }),
      );
    });

    it('When an expiration date is set, then it should only return workspace trashed folders that have not yet expired', async () => {
      const cutoffDate = new Date('2026-03-04');
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findTrashedNotExpiredInWorkspace(
        createdBy,
        workspaceId,
        cutoffDate,
        limit,
        offset,
      );

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            deleted: true,
            removed: false,
            updatedAt: { [Op.gte]: cutoffDate },
          },
        }),
      );
    });

    it('When retrieving workspace trashed folders, then it should also load the name of the parent folder each folder belongs to', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findTrashedNotExpiredInWorkspace(
        createdBy,
        workspaceId,
        null,
        limit,
        offset,
      );

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.arrayContaining([
            expect.objectContaining({
              as: 'parent',
              attributes: ['plainName', 'removed', 'deleted', 'uuid'],
              required: false,
            }),
          ]),
        }),
      );
    });
  });

  describe('createWithAttributes', () => {
    it('When creating a folder with attributes, then it should return the created folder', async () => {
      const folderAttributes = {
        uuid: v4(),
        userId: 1,
        name: 'encrypted-name',
        plainName: 'Test Folder',
        bucket: 'bucket-id',
        parentId: null,
        parentUuid: null,
        encryptVersion: '03-aes' as const,
        deleted: false,
        removed: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        deletedAt: null,
        removedAt: null,
        creationTime: new Date(),
        modificationTime: new Date(),
      };

      jest.spyOn(folderModel, 'create').mockResolvedValueOnce({
        toJSON: jest.fn().mockReturnValue(folderAttributes),
      } as any);

      const result = await repository.createWithAttributes(folderAttributes);

      expect(folderModel.create).toHaveBeenCalledWith(folderAttributes);
      expect(result).toBeInstanceOf(Folder);
    });
  });

  describe('findByUuid', () => {
    const folderUuid = v4();

    it('When folder is found by uuid, then it should return the folder', async () => {
      const folder = newFolder({ attributes: { uuid: folderUuid } });
      jest.spyOn(folderModel, 'findOne').mockResolvedValueOnce(folder as any);

      const result = await repository.findByUuid(folderUuid);

      expect(folderModel.findOne).toHaveBeenCalledWith({
        where: { uuid: folderUuid, deleted: false, removed: false },
      });
      expect(result).toBeInstanceOf(Folder);
      expect(result.uuid).toBe(folderUuid);
    });

    it('When folder is not found by uuid, then it should return null', async () => {
      jest.spyOn(folderModel, 'findOne').mockResolvedValueOnce(null);

      const result = await repository.findByUuid(folderUuid);

      expect(result).toBeNull();
    });

    it('When searching for deleted folder, then it should include deleted condition', async () => {
      const deletedFolder = newFolder({
        attributes: { uuid: folderUuid, deleted: true },
      });
      jest
        .spyOn(folderModel, 'findOne')
        .mockResolvedValueOnce(deletedFolder as any);

      const result = await repository.findByUuid(folderUuid, true);

      expect(folderModel.findOne).toHaveBeenCalledWith({
        where: { uuid: folderUuid, deleted: true, removed: false },
      });
      expect(result).toBeInstanceOf(Folder);
      expect(result.uuid).toBe(folderUuid);
    });

    it('When reading from master is requested, then it should query the primary', async () => {
      jest.spyOn(folderModel, 'findOne').mockResolvedValueOnce(null);

      await repository.findByUuid(folderUuid, false, { useMaster: true });

      expect(folderModel.findOne).toHaveBeenCalledWith({
        where: { uuid: folderUuid, deleted: false, removed: false },
        useMaster: true,
      });
    });
  });

  describe('findOne', () => {
    it('When folder is found with where conditions, then it should return the folder', async () => {
      const whereConditions = { userId: 1, parentId: null };
      const folder = newFolder({ attributes: whereConditions });
      jest.spyOn(folderModel, 'findOne').mockResolvedValueOnce(folder as any);

      const result = await repository.findOne(whereConditions);

      expect(folderModel.findOne).toHaveBeenCalledWith({
        where: whereConditions,
      });
      expect(result).toBeInstanceOf(Folder);
      expect(result.userId).toBe(1);
    });

    it('When no folder is found with where conditions, then it should return null', async () => {
      const whereConditions = { userId: 999, plainName: 'NonExistent' };
      jest.spyOn(folderModel, 'findOne').mockResolvedValueOnce(null);

      const result = await repository.findOne(whereConditions);

      expect(result).toBeNull();
    });

    it('When reading from master is requested, then it should query the primary', async () => {
      const whereConditions = { uuid: v4(), userId: 1 };
      jest.spyOn(folderModel, 'findOne').mockResolvedValueOnce(null);

      await repository.findOne(whereConditions, { useMaster: true });

      expect(folderModel.findOne).toHaveBeenCalledWith({
        where: whereConditions,
        useMaster: true,
      });
    });
  });

  describe('deleteById', () => {
    it('When deleting a folder by id, then it should call destroy', async () => {
      const folderId = 123;
      jest.spyOn(folderModel, 'destroy').mockResolvedValueOnce(1);

      await repository.deleteById(folderId);

      expect(folderModel.destroy).toHaveBeenCalledWith({
        where: { id: { [Op.eq]: folderId } },
      });
    });
  });

  describe('clearOrphansFolders', () => {
    it('When clearing orphan folders, then it should return the number of deleted folders', async () => {
      const userId = 1;
      const mockResult = [[{ total_left: 5 }]];
      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce(mockResult as any);

      const result = await repository.clearOrphansFolders(userId);

      expect(folderModel.sequelize.query).toHaveBeenCalledWith(
        'CALL clear_orphan_folders_by_user (:userId, :output)',
        {
          replacements: { userId, output: null },
        },
      );
      expect(result).toBe(5);
    });
  });

  describe('findAllByParentUuid', () => {
    const parentUuid = v4();

    it('When folders are found by parent uuid, then they should be returned', async () => {
      const folder1 = newFolder({ attributes: { parentUuid } });
      const folder2 = newFolder({ attributes: { parentUuid } });
      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce([folder1, folder2] as any);

      const result = await repository.findAllByParentUuid(parentUuid);

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: { parentUuid, deleted: false },
      });
      expect(result).toHaveLength(2);
      expect(result[0]).toBeInstanceOf(Folder);
      expect(result[1]).toBeInstanceOf(Folder);
    });

    it('When searching for deleted folders by parent uuid, then deleted condition should be applied', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findAllByParentUuid(parentUuid, true);

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: { parentUuid, deleted: true },
      });
    });
  });

  describe('updateManyByFolderId', () => {
    it('When updating multiple folders by ids, then it should call update with correct conditions', async () => {
      const folderIds = [1, 2, 3];
      const updateData = { deleted: true, deletedAt: new Date() };
      jest.spyOn(folderModel, 'update').mockResolvedValueOnce([3] as any);

      await repository.updateManyByFolderId(folderIds, updateData);

      expect(folderModel.update).toHaveBeenCalledWith(updateData, {
        where: { id: { [Op.in]: folderIds } },
      });
    });
  });

  describe('findUserFoldersByUuid', () => {
    it('When finding user folders by uuids, then it should return matching folders', async () => {
      const user = newUser();
      const folderUuids = [v4(), v4()];
      const folders = [
        newFolder({ attributes: { uuid: folderUuids[0], userId: user.id } }),
        newFolder({ attributes: { uuid: folderUuids[1], userId: user.id } }),
      ];
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce(folders as any);

      const result = await repository.findUserFoldersByUuid(user, folderUuids);

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: {
          uuid: { [Op.in]: folderUuids },
          userId: user.id,
          deleted: false,
          removed: false,
        },
      });
      expect(result).toHaveLength(2);
      expect(result[0]).toBeInstanceOf(Folder);
      expect(result[1]).toBeInstanceOf(Folder);
    });

    it('When no folders are found for user and uuids, then empty array should be returned', async () => {
      const user = newUser();
      const folderUuids = [v4()];
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      const result = await repository.findUserFoldersByUuid(user, folderUuids);

      expect(result).toEqual([]);
    });
  });

  describe('findAllCursor sort tiebreaker', () => {
    const whereClause = { deleted: false, removed: false };
    const limit = 10;
    const offset = 0;

    it('When sorting by a non-unique field, then a uuid tiebreaker is appended to keep pagination stable', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findAllCursor(whereClause, limit, offset, [
        ['updatedAt', 'ASC'],
      ]);

      const { order } = (folderModel.findAll as jest.Mock).mock.calls[0][0];
      expect(order).toEqual([
        ['updatedAt', 'ASC'],
        ['uuid', 'ASC'],
      ]);
    });

    it('When sorting by plainName, then the collated sort is followed by the uuid tiebreaker', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findAllCursor(whereClause, limit, offset, [
        ['plainName', 'DESC'],
      ]);

      const { order } = (folderModel.findAll as jest.Mock).mock.calls[0][0];
      expect(order).toHaveLength(2);
      expect(order[0].val).toContain('COLLATE "custom_numeric" DESC');
      expect(order[1]).toEqual(['uuid', 'ASC']);
    });

    it('When the sort already includes a unique field, then no tiebreaker is appended', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findAllCursor(whereClause, limit, offset, [
        ['uuid', 'DESC'],
      ]);

      const { order } = (folderModel.findAll as jest.Mock).mock.calls[0][0];
      expect(order).toEqual([['uuid', 'DESC']]);
    });
  });

  describe('findAllCursor sharings include', () => {
    const whereClause = { deleted: false, removed: false };

    it('When sharings are not skipped, then the sharings include is added', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findAllCursor(whereClause, 10, 0);

      const { include } = (folderModel.findAll as jest.Mock).mock.calls[0][0];
      expect(include).toEqual([
        expect.objectContaining({ model: SharingModel }),
      ]);
    });

    it('When sharings are skipped, then no sharings include is added', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findAllCursor(whereClause, 10, 0, [], undefined, true);

      const { include } = (folderModel.findAll as jest.Mock).mock.calls[0][0];
      expect(include).toEqual([]);
    });
  });

  describe('findFolderSubfoldersWithCursor', () => {
    const parentUuid = newFolder().uuid;
    const userId = newUser().id;

    it('When called without a cursor sorted by plainName ASC, then it filters by parent/user/status and orders with collation', async () => {
      const subfolder = newFolder();

      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce([subfolder] as any);

      const result = await repository.findFolderSubfoldersWithCursor({
        parentUuid,
        userId,
        order: SortOrder.ASC,
        pageSize: 1000,
      });

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            parentUuid,
            userId,
            deleted: false,
            removed: false,
          },
          replacements: undefined,
          include: [],
          subQuery: false,
          order: [
            Sequelize.literal(
              '"FolderModel"."plain_name" COLLATE "custom_numeric" ASC',
            ),
            ['uuid', 'ASC'],
          ],
          limit: 1001,
        }),
      );
      expect(result).toEqual({ folders: expect.any(Array), hasMore: false });
    });

    it('When sharings are not requested, then it does not include them', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findFolderSubfoldersWithCursor({
        parentUuid,
        userId,
        order: SortOrder.ASC,
        pageSize: 1000,
      });

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ include: [] }),
      );
    });

    it('When sharings are requested, then it includes them', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findFolderSubfoldersWithCursor({
        parentUuid,
        userId,
        order: SortOrder.ASC,
        pageSize: 1000,
        options: { withSharings: true },
      });

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          include: [
            expect.objectContaining({
              model: SharingModel,
              attributes: ['type', 'id'],
            }),
          ],
        }),
      );
    });

    it('When there is one more row than the page size, then hasMore is true and the extra row is dropped', async () => {
      const subfolders = [newFolder(), newFolder()];

      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce(subfolders as any);

      const result = await repository.findFolderSubfoldersWithCursor({
        parentUuid,
        userId,
        order: SortOrder.ASC,
        pageSize: 1,
      });

      expect(result.hasMore).toBe(true);
      expect(result.folders).toHaveLength(1);
    });

    it('When a plainName cursor is provided, then it filters by the collated tuple comparator', async () => {
      const cursorUuid = v4();

      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findFolderSubfoldersWithCursor({
        parentUuid,
        userId,
        order: SortOrder.ASC,
        pageSize: 1000,
        cursor: {
          lastUuid: cursorUuid,
          order: SortOrder.ASC,
          lastValue: 'folder-b',
        },
      });

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            parentUuid,
            userId,
            deleted: false,
            removed: false,
            [Op.and]: [
              Sequelize.literal(
                '("FolderModel"."plain_name" COLLATE "custom_numeric", "FolderModel"."uuid") > (:cursorValue, :cursorUuid)',
              ),
            ],
          },
          replacements: { cursorValue: 'folder-b', cursorUuid },
          order: [
            Sequelize.literal(
              '"FolderModel"."plain_name" COLLATE "custom_numeric" ASC',
            ),
            ['uuid', 'ASC'],
          ],
          limit: 1001,
        }),
      );
    });
  });

  describe('findAllCursor', () => {
    const whereClause = { deleted: false, removed: false };
    const limit = 10;
    const offset = 0;
    const order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [['name', 'ASC']];

    it('When finding folders with cursor pagination, then it should return folders', async () => {
      const folders = [newFolder(), newFolder()];
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce(folders as any);

      const result = await repository.findAllCursor(
        whereClause,
        limit,
        offset,
        order,
      );

      expect(folderModel.findAll).toHaveBeenCalledWith({
        limit,
        offset,
        where: whereClause,
        subQuery: false,
        order: [...order, ['uuid', 'ASC']],
        include: [
          {
            separate: true,
            model: SharingModel,
            attributes: ['type', 'id'],
            required: false,
          },
        ],
      });
      expect(result).toHaveLength(2);
      expect(result[0]).toBeInstanceOf(Folder);
    });

    it('When a favoriteUserUuid is provided, then a LEFT JOIN to favorites for that user is added', async () => {
      const mockFolder = newFolder();
      const model = {
        ...mockFolder,
        favorites: [{ id: v4() }],
        toJSON: () => ({ ...mockFolder }),
      } as any;
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([model]);
      const favoriteUserUuid = v4();

      const result = await repository.findAllCursor(
        whereClause,
        limit,
        offset,
        order,
        favoriteUserUuid,
      );

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          include: expect.arrayContaining([
            expect.objectContaining({
              where: { userId: favoriteUserUuid, itemType: 'folder' },
              required: false,
              separate: true,
            }),
          ]),
        }),
      );
      expect(result[0].isFavorite).toBe(true);
    });

    it('When no favoriteUserUuid is provided, then isFavorite is undefined', async () => {
      const mockFolder = newFolder();
      const model = {
        ...mockFolder,
        toJSON: () => ({ ...mockFolder }),
      } as any;
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([model]);

      const result = await repository.findAllCursor(
        whereClause,
        limit,
        offset,
        order,
      );

      expect(result[0].isFavorite).toBeUndefined();
    });
  });

  describe('findAllCursorWithParent', () => {
    const whereClause = { deleted: false };
    const limit = 10;
    const offset = 0;
    const order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [['name', 'ASC']];

    it('When finding folders with parent information, then it should include parent data', async () => {
      const folders = [newFolder(), newFolder()];
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce(folders as any);

      const result = await repository.findAllCursorWithParent(
        whereClause,
        limit,
        offset,
        order,
      );

      expect(folderModel.findAll).toHaveBeenCalledWith({
        include: [
          {
            model: FolderModel,
            as: 'parent',
            attributes: ['id', 'uuid'],
            where: {
              deleted: false,
              removed: false,
            },
          },
        ],
        limit,
        offset,
        where: whereClause,
        order,
      });
      expect(result).toHaveLength(2);
    });
  });

  describe('findByIds', () => {
    it('When finding folders by ids for a user, then it should return matching folders', async () => {
      const user = newUser();
      const folderIds = [1, 2, 3];
      const folders = [
        newFolder({ attributes: { id: 1, userId: user.id } }),
        newFolder({ attributes: { id: 2, userId: user.id } }),
      ];
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce(folders as any);

      const result = await repository.findByIds(user, folderIds);

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: { id: { [Op.in]: folderIds }, userId: user.id },
      });
      expect(result).toHaveLength(2);
    });
  });

  describe('findByUuids', () => {
    it('When finding folders by uuids, then it should return matching folders', async () => {
      const folderUuids = [v4(), v4()];
      const folders = [
        newFolder({ attributes: { uuid: folderUuids[0] } }),
        newFolder({ attributes: { uuid: folderUuids[1] } }),
      ];
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce(folders as any);

      const result = await repository.findByUuids(folderUuids);

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: { uuid: { [Op.in]: folderUuids } },
      });
      expect(result).toHaveLength(2);
    });
  });

  describe('findAllNotDeleted', () => {
    it('When finding non-deleted folders, then it should add removed condition', async () => {
      const whereClause = { userId: 1 };
      const limit = 10;
      const offset = 0;
      const folders = [newFolder()];
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce(folders as any);

      const result = await repository.findAllNotDeleted(
        whereClause,
        limit,
        offset,
      );

      expect(folderModel.findAll).toHaveBeenCalledWith({
        limit,
        offset,
        where: {
          ...whereClause,
          removed: { [Op.eq]: false },
        },
      });
      expect(result).toHaveLength(1);
    });
  });

  describe('create', () => {
    it('When creating a folder with basic parameters, then it should return the created folder', async () => {
      const userId = 1;
      const name = 'encrypted-name';
      const bucket = 'bucket-id';
      const parentId = 2;
      const encryptVersion = '03-aes' as const;
      const parentUuid = v4();

      const createdFolder = newFolder({
        attributes: {
          userId,
          name,
          bucket,
          parentId,
          encryptVersion,
          parentUuid,
        },
      });
      jest
        .spyOn(folderModel, 'create')
        .mockResolvedValueOnce(createdFolder as any);

      const result = await repository.create(
        userId,
        name,
        bucket,
        parentId,
        encryptVersion,
        parentUuid,
      );

      expect(folderModel.create).toHaveBeenCalledWith({
        userId,
        name,
        bucket,
        parentId,
        encryptVersion,
        uuid: expect.any(String),
        parentUuid,
      });
      expect(result).toBeInstanceOf(Folder);
    });
  });

  describe('createFolder', () => {
    it('When creating a folder with partial data, then it should merge with userId', async () => {
      const userId = 1;
      const folderData = { name: 'test-folder', plainName: 'Test Folder' };
      const createdFolder = newFolder({
        attributes: { ...folderData, userId },
      });
      jest
        .spyOn(folderModel, 'create')
        .mockResolvedValueOnce(createdFolder as any);

      const result = await repository.createFolder(userId, folderData);

      expect(folderModel.create).toHaveBeenCalledWith({
        ...folderData,
        userId,
      });
      expect(result).toBeInstanceOf(Folder);
    });
  });

  describe('bulkCreate', () => {
    it('When bulk creating folders, then it should return array of created folders', async () => {
      const foldersData = [
        {
          userId: 1,
          name: 'folder1',
          bucket: 'bucket1',
          parentId: 1,
          encryptVersion: '03-aes' as const,
          parentUuid: v4(),
        },
        {
          userId: 1,
          name: 'folder2',
          bucket: 'bucket2',
          parentId: 1,
          encryptVersion: '03-aes' as const,
          parentUuid: v4(),
        },
      ];
      const createdFolders = foldersData.map((data) =>
        newFolder({ attributes: data }),
      );
      jest
        .spyOn(folderModel, 'bulkCreate')
        .mockResolvedValueOnce(createdFolders as any);

      const result = await repository.bulkCreate(foldersData);

      expect(folderModel.bulkCreate).toHaveBeenCalledWith(foldersData);
      expect(result).toHaveLength(2);
      expect(result[0]).toBeInstanceOf(Folder);
    });
  });

  describe('getFolderAncestors', () => {
    it('When getting folder ancestors, then it should call database function', async () => {
      const user = newUser();
      const folderUuid = v4();
      const mockAncestors = [{ id: 1, parent_id: null, plain_name: 'root' }];
      const builtFolders = [newFolder()];

      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce([mockAncestors] as any);
      jest
        .spyOn(folderModel, 'bulkBuild')
        .mockReturnValueOnce(builtFolders as any);

      const result = await repository.getFolderAncestors(user, folderUuid);

      expect(folderModel.sequelize.query).toHaveBeenCalledWith(
        'SELECT * FROM get_folder_ancestors(:folder_id, :user_id)',
        {
          replacements: { folder_id: folderUuid, user_id: user.id },
        },
      );
      expect(result).toHaveLength(1);
    });
  });

  describe('getFolderByPath', () => {
    it('When the path resolves to a folder, then it should return it as a domain folder', async () => {
      const user = newUser();
      const rootFolderUuid = v4();
      const path = '/folder1';
      const folderInstance = { toJSON: () => ({ ...folder }) };

      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce([folderInstance] as any);

      const result = await repository.getFolderByPath(
        user.id,
        path,
        rootFolderUuid,
      );

      expect(folderModel.sequelize.query).toHaveBeenCalledWith(
        'SELECT * FROM get_folder_by_path (:userId, :path, :rootFolderUuid)',
        expect.objectContaining({
          replacements: { userId: user.id, path, rootFolderUuid },
          model: folderModel,
          mapToModel: true,
        }),
      );
      expect(result).toBeInstanceOf(Folder);
      expect(result.uuid).toBe(folder.uuid);
      expect(result.plainName).toBe(folder.plainName);
    });

    it('When the path does not resolve to a folder, then it should return null', async () => {
      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce([] as any);

      const result = await repository.getFolderByPath(1, '/missing', v4());

      expect(result).toBeNull();
    });
  });

  describe('getFoldersCountWhere', () => {
    it('When counting folders with conditions, then it should return count', async () => {
      const whereConditions = { userId: 1, deleted: false };
      const mockCount = 5;
      jest.spyOn(folderModel, 'count').mockResolvedValueOnce(mockCount);

      const result = await repository.getFoldersCountWhere(whereConditions);

      expect(folderModel.count).toHaveBeenCalledWith({
        where: whereConditions,
      });
      expect(result).toBe(mockCount);
    });
  });

  describe('getFoldersWhoseParentUuidDoesNotExist', () => {
    it('When counting orphan folders, then it should return count of folders with non-existent parent', async () => {
      const userId = 1;
      const mockCount = 3;

      jest.spyOn(folderModel, 'count').mockResolvedValueOnce(mockCount);

      const result =
        await repository.getFoldersWhoseParentUuidDoesNotExist(userId);

      expect(folderModel.count).toHaveBeenCalledWith({
        where: {
          parentUuid: {
            [Op.not]: null,
            [Op.notIn]: expect.anything(),
          },
          userId,
        },
      });
      expect(result).toBe(mockCount);
    });
  });

  describe('deleteByUserAndUuids', () => {
    it('When deleting folders by user and uuids, then it should mark them as removed and deleted', async () => {
      const user = newUser();
      const folderUuids = [v4(), v4()];
      jest.spyOn(folderModel, 'update').mockResolvedValueOnce([2] as any);

      await repository.deleteByUserAndUuids(user, folderUuids);

      expect(folderModel.update).toHaveBeenCalledWith(
        {
          removed: true,
          removedAt: expect.any(Date),
          deleted: true,
          deletedAt: expect.any(Date),
        },
        {
          where: {
            userId: user.id,
            uuid: { [Op.in]: folderUuids },
          },
        },
      );
    });
  });

  describe('findAllCursorWhereUpdatedAfter', () => {
    const whereClause = { deleted: false };
    const updatedAfter = new Date('2023-01-01');
    const limit = 10;
    const offset = 0;
    const order: Array<[keyof FolderAttributes, string]> = [
      ['updatedAt', 'ASC'],
    ];

    it('When finding folders updated after a date, then it should apply date filter through the heavy read pool connection', async () => {
      const folders = [newFolder()];
      jest
        .spyOn(heavyReadPoolFolderModel, 'findAll')
        .mockResolvedValueOnce(folders as any);

      const result = await repository.findAllCursorWhereUpdatedAfter(
        whereClause,
        updatedAfter,
        limit,
        offset,
        order,
      );

      expect(heavyReadPoolFolderModel.findAll).toHaveBeenCalledWith({
        where: {
          ...whereClause,
          updatedAt: { [Op.gt]: updatedAfter },
          parentUuid: { [Op.not]: null },
        },
        order,
        limit,
        offset,
      });
      expect(folderModel.findAll).not.toHaveBeenCalled();
      expect(result).toHaveLength(1);
    });
  });

  describe('getDeletedFoldersWithNotDeletedChildren', () => {
    const startDate = new Date('2023-01-01T00:00:00Z');
    const untilDate = new Date('2023-12-31T23:59:59Z');
    const limit = 100;

    it('When deleted folders with active children are requested without date filters, then it should not filter by date', async () => {
      await repository.getDeletedFoldersWithNotDeletedChildren({
        limit,
      });

      expect(folderModel.findAll).toHaveBeenCalledWith({
        attributes: ['uuid'],
        where: {
          removed: true,
          [Op.and]: expect.any(Object),
        },
        limit,
        raw: true,
      });
    });

    it('When deleted folders with active children are requested with dates, then it should apply date filters', async () => {
      await repository.getDeletedFoldersWithNotDeletedChildren({
        startDate,
        untilDate,
        limit,
      });

      expect(folderModel.findAll).toHaveBeenCalledWith({
        attributes: ['uuid'],
        where: {
          removed: true,
          updatedAt: {
            [Op.gte]: startDate,
            [Op.lt]: untilDate,
          },
          [Op.and]: expect.any(Object),
        },
        limit,
        raw: true,
      });
    });

    it('When no deleted folders with active children are found, then it should return empty array', async () => {
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      const result = await repository.getDeletedFoldersWithNotDeletedChildren({
        limit,
      });

      expect(result).toEqual([]);
    });
  });

  describe('getDeletedFoldersWithNotDeletedFiles', () => {
    const startDate = new Date('2023-01-01T00:00:00Z');
    const untilDate = new Date('2023-12-31T23:59:59Z');
    const limit = 100;

    it('When deleted folders with active files are requested without date filters, then it should return folder uuids', async () => {
      await repository.getDeletedFoldersWithNotDeletedFiles({
        limit,
      });

      expect(folderModel.findAll).toHaveBeenCalledWith({
        attributes: ['uuid'],
        where: {
          removed: true,
          [Op.and]: expect.any(Object),
        },
        limit,
        raw: true,
      });
    });

    it('When deleted folders with active files are requested with dates, then it should apply date filters', async () => {
      await repository.getDeletedFoldersWithNotDeletedFiles({
        startDate,
        untilDate,
        limit,
      });

      expect(folderModel.findAll).toHaveBeenCalledWith({
        attributes: ['uuid'],
        where: {
          removed: true,
          updatedAt: {
            [Op.gte]: startDate,
            [Op.lt]: untilDate,
          },
          [Op.and]: expect.any(Object),
        },
        limit,
        raw: true,
      });
    });
  });

  describe('markChildFoldersAsRemoved', () => {
    it('When child folders are marked as removed, then it should update folders with parent uuids', async () => {
      const parentUuids = [v4(), v4()];

      jest.useFakeTimers();
      const mockDate = new Date('2023-01-01T10:00:00Z');
      jest.setSystemTime(mockDate);

      await repository.markChildFoldersAsRemoved(parentUuids);

      expect(folderModel.update).toHaveBeenCalledWith(
        {
          removed: true,
          removedAt: mockDate,
          deleted: true,
          deletedAt: mockDate,
          updatedAt: mockDate,
        },
        {
          where: {
            parentUuid: { [Op.in]: parentUuids },
            removed: false,
          },
        },
      );

      jest.useRealTimers();
    });
  });

  describe('deleteTrashedFoldersBatch', () => {
    it('When deleting trashed folders in batch, then it should use correct SQL replacements', async () => {
      const userId = 12345;
      const limit = 100;
      const mockQueryResult: [unknown[], unknown] = [['test'], 5];

      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce(mockQueryResult);

      const result = await repository.deleteTrashedFoldersBatch(userId, limit);

      expect(folderModel.sequelize.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE folders'),
        {
          replacements: { userId: userId, limit },
          type: QueryTypes.UPDATE,
        },
      );
      expect(result).toBe(5);
    });

    it('When deleting trashed folders with different parameters, then replacements should match input', async () => {
      const userId = 99999;
      const limit = 50;
      const mockQueryResult: [unknown[], unknown] = [[], 3];

      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce(mockQueryResult);

      await repository.deleteTrashedFoldersBatch(userId, limit);

      expect(folderModel.sequelize.query).toHaveBeenCalledWith(
        expect.any(String),
        {
          replacements: { userId: userId, limit },
          type: QueryTypes.UPDATE,
        },
      );
    });
  });

  describe('calculateFolderStats', () => {
    it('When folder is empty, then it should return zero for both count and size', async () => {
      const mockResult = {
        file_count: '0',
        total_size: '0',
        max_depth: null,
      };

      jest
        .spyOn(FolderModel.sequelize, 'query')
        .mockResolvedValueOnce([[mockResult]] as any);

      const result = await repository.calculateFolderStats(folder.uuid);

      expect(result.fileCount).toBe(0);
      expect(result.totalSize).toBe(0);
      expect(result.isFileCountExact).toBe(true);
      expect(result.isTotalSizeExact).toBe(true);
    });

    it('When folder has normal amount of files, then it should return exact count and size', async () => {
      const mockResult = {
        file_count: '500',
        total_size: '5000000',
        max_depth: '5',
      };

      jest
        .spyOn(FolderModel.sequelize, 'query')
        .mockResolvedValueOnce([[mockResult]] as any);

      const result = await repository.calculateFolderStats(folder.uuid);

      expect(result.fileCount).toBe(500);
      expect(result.totalSize).toBe(5000000);
      expect(result.isFileCountExact).toBe(true);
      expect(result.isTotalSizeExact).toBe(true);
    });

    it('When folder reaches maximum file count, then it should return exact count at boundary', async () => {
      const mockResult = {
        file_count: '1000',
        total_size: '10000000',
        max_depth: '5',
      };

      jest
        .spyOn(FolderModel.sequelize, 'query')
        .mockResolvedValueOnce([[mockResult]] as any);

      const result = await repository.calculateFolderStats(folder.uuid);

      expect(result.fileCount).toBe(1000);
      expect(result.isFileCountExact).toBe(true);
    });

    it('When folder exceeds maximum file count, then it should cap count and mark as approximate', async () => {
      const mockResult = {
        file_count: '1001',
        total_size: '15000000',
        max_depth: '5',
      };

      jest
        .spyOn(FolderModel.sequelize, 'query')
        .mockResolvedValueOnce([[mockResult]] as any);

      const result = await repository.calculateFolderStats(folder.uuid);

      expect(result.fileCount).toBe(1000);
      expect(result.isFileCountExact).toBe(false);
    });

    it('When folder exceeds maximum total items, then it should mark size as approximate', async () => {
      const mockResult = {
        file_count: '1001',
        total_size: '50000000',
        max_depth: '5',
      };

      jest
        .spyOn(FolderModel.sequelize, 'query')
        .mockResolvedValueOnce([[mockResult]] as any);

      const result = await repository.calculateFolderStats(folder.uuid);

      expect(result.isTotalSizeExact).toBe(false);
      expect(result.isFileCountExact).toBe(false);
    });

    it('When folder has deep hierarchy, then it should include files from all nested levels', async () => {
      const mockResult = {
        file_count: '973',
        total_size: '27634171904',
        max_depth: '10',
      };

      jest
        .spyOn(FolderModel.sequelize, 'query')
        .mockResolvedValueOnce([[mockResult]] as any);

      const result = await repository.calculateFolderStats(folder.uuid);

      expect(result.fileCount).toBe(973);
      expect(result.totalSize).toBe(27634171904);
      expect(result.isFileCountExact).toBe(true);
      expect(result.isTotalSizeExact).toBe(true);
    });

    it('When folder stats are requested, then only existent files are counted', async () => {
      const mockResult = {
        file_count: '100',
        total_size: '1000000',
        max_depth: '5',
      };

      jest
        .spyOn(FolderModel.sequelize, 'query')
        .mockResolvedValueOnce([[mockResult]] as any);

      await repository.calculateFolderStats(folder.uuid);

      expect(FolderModel.sequelize.query).toHaveBeenCalledWith(
        expect.any(String),
        {
          replacements: {
            folderUuid: folder.uuid,
            maxDepth: 50,
            fileStatus: FileStatus.EXISTS,
            maxFiles: 1001,
          },
        },
      );
    });
  });

  describe('deleteFoldersByUuid', () => {
    it('When folder UUIDs are provided, then it should mark them as removed', async () => {
      const folderUuids = [v4(), v4(), v4()];
      const updatedCount = 3;

      jest.spyOn(folderModel, 'update').mockResolvedValueOnce([updatedCount]);

      const result = await repository.deleteFoldersByUuid(folderUuids);

      expect(folderModel.update).toHaveBeenCalledWith(
        expect.objectContaining({
          removed: true,
        }),
        expect.objectContaining({
          where: {
            uuid: { [Op.in]: folderUuids },
            removed: false,
          },
        }),
      );
      expect(result).toBe(updatedCount);
    });

    it('When single folder UUID is provided, then it should process it', async () => {
      const folderUuid = v4();
      const updatedCount = 1;

      jest.spyOn(folderModel, 'update').mockResolvedValueOnce([updatedCount]);

      const result = await repository.deleteFoldersByUuid([folderUuid]);

      expect(folderModel.update).toHaveBeenCalledWith(
        expect.objectContaining({
          removed: true,
        }),
        expect.objectContaining({
          where: {
            uuid: { [Op.in]: [folderUuid] },
            removed: false,
          },
        }),
      );
      expect(result).toBe(1);
    });

    it('When no folders match the UUIDs, then it should return zero', async () => {
      const folderUuids = [v4(), v4()];
      const updatedCount = 0;

      jest.spyOn(folderModel, 'update').mockResolvedValueOnce([updatedCount]);

      const result = await repository.deleteFoldersByUuid(folderUuids);

      expect(result).toBe(0);
    });

    it('When folders already removed, then it should not update them', async () => {
      const folderUuids = [v4(), v4()];

      jest.spyOn(folderModel, 'update').mockResolvedValueOnce([0]);

      const result = await repository.deleteFoldersByUuid(folderUuids);

      expect(folderModel.update).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          where: expect.objectContaining({
            removed: false,
          }),
        }),
      );
      expect(result).toBe(0);
    });
  });

  describe('isDescendantOf', () => {
    const folderUuid = v4();
    const ancestorUuid = v4();

    it('When the folder is inside the other folder, then it returns true', async () => {
      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce([{ is_descendant: true }] as any);

      const result = await repository.isDescendantOf(folderUuid, ancestorUuid);

      expect(result).toBe(true);
    });

    it('When the folder is not inside the other folder, then it returns false', async () => {
      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce([{ is_descendant: false }] as any);

      const result = await repository.isDescendantOf(folderUuid, ancestorUuid);

      expect(result).toBe(false);
    });

    it('When checking, then the walk is limited to 50 levels', async () => {
      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce([{ is_descendant: false }] as any);

      await repository.isDescendantOf(folderUuid, ancestorUuid);

      expect(folderModel.sequelize.query).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          replacements: { folderUuid, ancestorUuid, maxDepth: 50 },
        }),
      );
    });
  });

  describe('findUserIdsWithTrashedFolders', () => {
    it('When users with trashed folders exist, then it should return their ids', async () => {
      const userIds = [1, 5, 9];
      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce(userIds.map((user_id) => ({ user_id })) as any);

      const result = await repository.findUserIdsWithTrashedFolders(0, 500);

      expect(result).toEqual(userIds);
    });

    it('When called, then it should pass the cursor and limit as replacements', async () => {
      const afterUserId = 42;
      const limit = 500;
      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce([] as any);

      await repository.findUserIdsWithTrashedFolders(afterUserId, limit);

      expect(folderModel.sequelize.query).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          replacements: { afterUserId, limit },
        }),
      );
    });
  });

  describe('deleteExpiredTrashFoldersByUsers', () => {
    it('When expired trash folders exist, then it should return their uuids', async () => {
      const uuids = [v4(), v4(), v4()];
      const targets = [
        { userId: 1, cutoffDate: new Date('2026-10-01T00:00:00Z') },
      ];
      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce([uuids.map((uuid) => ({ uuid })), {}] as any);

      const result = await repository.deleteExpiredTrashFoldersByUsers(
        targets,
        1000,
      );

      expect(result).toEqual(uuids);
    });

    it('When there are no targets, then it should not query the database', async () => {
      const querySpy = jest.spyOn(folderModel.sequelize, 'query');

      const result = await repository.deleteExpiredTrashFoldersByUsers(
        [],
        1000,
      );

      expect(result).toEqual([]);
      expect(querySpy).not.toHaveBeenCalled();
    });

    it('When called, then it should pass user ids, cutoff dates and limit as replacements', async () => {
      const targets = [
        { userId: 1, cutoffDate: new Date('2026-10-01T00:00:00Z') },
        { userId: 2, cutoffDate: new Date('2026-09-15T00:00:00Z') },
      ];
      const limit = 1000;
      jest
        .spyOn(folderModel.sequelize, 'query')
        .mockResolvedValueOnce([[], {}] as any);

      await repository.deleteExpiredTrashFoldersByUsers(targets, limit);

      expect(folderModel.sequelize.query).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          replacements: {
            userIds: [1, 2],
            cutoffDates: [
              '2026-10-01T00:00:00.000Z',
              '2026-09-15T00:00:00.000Z',
            ],
            limit,
          },
        }),
      );
    });
  });

  describe('findFoldersWithCursorWhereUpdatedAfter', () => {
    const user = newUser();
    // helper to mock lastRowCursorUpdatedAt
    const withCursorTimestamp = (
      folder: ReturnType<typeof newFolder>,
      value: string,
    ) => Object.assign(folder, { get: jest.fn().mockReturnValue(value) });

    it('When called without a cursor, then it should filter by updatedAfter and mark hasMore false when rows fit the page', async () => {
      const where = { userId: user.id };
      const updatedAfter = new Date();
      const folder = newFolder();
      const cursorTimestamp = '2026-01-01T10:00:00.123456Z';

      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce([
          withCursorTimestamp(folder, cursorTimestamp),
        ] as any);

      const result = await repository.findFoldersWithCursorWhereUpdatedAfter({
        where,
        updatedAfter,
        pageSize: 1000,
      });

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: {
          ...where,
          parentUuid: { [Op.not]: null },
          updatedAt: { [Op.gt]: updatedAfter },
        },
        attributes: { include: [expect.any(Array)] },
        replacements: undefined,
        order: [
          ['updatedAt', 'ASC'],
          ['uuid', 'ASC'],
        ],
        limit: 1001,
      });
      expect(result).toEqual({
        folders: expect.any(Array),
        hasMore: false,
        lastRowCursorUpdatedAt: cursorTimestamp,
      });
      expect(result.folders).toHaveLength(1);
    });

    it('When there is one more row than the page size, then hasMore is true and the extra row is dropped', async () => {
      const where = { userId: user.id };
      const updatedAfter = new Date();
      const folders = [newFolder(), newFolder()].map((folder) =>
        withCursorTimestamp(folder, '2026-01-01T10:00:00.123456Z'),
      );

      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce(folders as any);

      const result = await repository.findFoldersWithCursorWhereUpdatedAfter({
        where,
        updatedAfter,
        pageSize: 1,
      });

      expect(result.hasMore).toBe(true);
      expect(result.folders).toHaveLength(1);
    });

    it('When a cursor is provided, then it filters by the cursor tuple and ignores updatedAfter', async () => {
      const where = { userId: user.id };
      const updatedAfter = new Date();
      const cursorUpdatedAt = '2024-01-01T00:00:00.123456Z';
      const cursorId = v4();

      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findFoldersWithCursorWhereUpdatedAfter({
        where,
        updatedAfter,
        pageSize: 1000,
        cursor: {
          updatedAt: cursorUpdatedAt,
          uuid: cursorId,
        },
      });

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: {
          ...where,
          parentUuid: { [Op.not]: null },
          [Op.and]: [
            Sequelize.literal(
              '("updated_at", "uuid") > (:cursorTimestamp::timestamptz, :cursorTieBreaker)',
            ),
          ],
        },
        attributes: { include: [expect.any(Array)] },
        replacements: {
          cursorTimestamp: cursorUpdatedAt,
          cursorTieBreaker: cursorId,
        },
        order: [
          ['updatedAt', 'ASC'],
          ['uuid', 'ASC'],
        ],
        limit: 1001,
      });
    });
  });

  describe('findWorkspaceFoldersWithCursorWhereUpdatedAfter', () => {
    const networkUserId = 99;
    const createdBy = v4();
    const workspaceId = v4();
    const withCursorTimestamp = (
      folder: ReturnType<typeof newFolder>,
      value: string,
    ) => Object.assign(folder, { get: jest.fn().mockReturnValue(value) });

    it('When called without a cursor, then it filters by network user, non-root, updatedAfter and workspace item existence', async () => {
      const updatedAfter = new Date();
      const cursorTimestamp = '2026-01-01T10:00:00.123456Z';
      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce([
          withCursorTimestamp(newFolder(), cursorTimestamp),
        ] as any);

      const result =
        await repository.findWorkspaceFoldersWithCursorWhereUpdatedAfter({
          networkUserId,
          createdBy,
          workspaceId,
          where: { deleted: false, removed: false },
          updatedAfter,
          pageSize: 1000,
        });

      expect(folderModel.findAll).toHaveBeenCalledWith({
        where: {
          deleted: false,
          removed: false,
          userId: networkUserId,
          parentUuid: { [Op.not]: null },
          [Op.and]: [
            { updatedAt: { [Op.gt]: updatedAfter } },
            expect.objectContaining({
              val: expect.stringContaining('EXISTS'),
            }),
          ],
        },
        attributes: { include: [expect.any(Array)] },
        replacements: {
          itemType: WorkspaceItemType.Folder,
          workspaceId,
          createdBy,
        },
        order: [
          ['updatedAt', 'ASC'],
          ['uuid', 'ASC'],
        ],
        limit: 1001,
      });
      expect(result).toEqual({
        folders: expect.any(Array),
        hasMore: false,
        lastRowCursorUpdatedAt: cursorTimestamp,
      });
      expect(result.folders).toHaveLength(1);
    });

    it('When a cursor is provided, then it filters by the cursor tuple and merges its replacements', async () => {
      const cursorUpdatedAt = '2024-01-01T00:00:00.123456Z';
      const cursorId = v4();
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findWorkspaceFoldersWithCursorWhereUpdatedAfter({
        networkUserId,
        createdBy,
        workspaceId,
        where: {},
        updatedAfter: new Date(),
        pageSize: 1000,
        cursor: { updatedAt: cursorUpdatedAt, uuid: cursorId },
      });

      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            userId: networkUserId,
            parentUuid: { [Op.not]: null },
            [Op.and]: [
              {
                [Op.and]: [
                  Sequelize.literal(
                    '("updated_at", "uuid") > (:cursorTimestamp::timestamptz, :cursorTieBreaker)',
                  ),
                ],
              },
              expect.objectContaining({
                val: expect.stringContaining('EXISTS'),
              }),
            ],
          },
          replacements: {
            cursorTimestamp: cursorUpdatedAt,
            cursorTieBreaker: cursorId,
            itemType: WorkspaceItemType.Folder,
            workspaceId,
            createdBy,
          },
        }),
      );
    });

    it('When there is one more row than the page size, then hasMore is true and the extra row is dropped', async () => {
      const folders = [newFolder(), newFolder()].map((folder) =>
        withCursorTimestamp(folder, '2026-01-01T10:00:00.123456Z'),
      );
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce(folders as any);

      const result =
        await repository.findWorkspaceFoldersWithCursorWhereUpdatedAfter({
          networkUserId,
          createdBy,
          workspaceId,
          where: {},
          updatedAfter: new Date(),
          pageSize: 1,
        });

      expect(result.hasMore).toBe(true);
      expect(result.folders).toHaveLength(1);
    });
  });

  describe('Folder content sorted by name', () => {
    const where = {
      parentUuid: v4(),
      userId: 1,
      deleted: false,
      removed: false,
    };
    const pageQuery = () => (folderModel.findAll as jest.Mock).mock.calls[1][0];

    beforeEach(() => {
      folderModel.sequelize.escape = jest.fn((value) => `'${value}'`);
    });

    it('When the user lists a folder page by name in descending order, then only the subfolders of that page are fetched', async () => {
      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce([{ plainName: 'b' }, { plainName: 'a' }] as any)
        .mockResolvedValueOnce([]);

      await repository.findAllCursor(where, 2, 100, [
        ['plainName', SortOrder.DESC],
      ]);

      expect(pageQuery()).toEqual(expect.objectContaining({ limit: 2 }));
      expect(pageQuery()).not.toHaveProperty('offset');
      expect(pageQuery().where[Op.and][1].val).toMatch(
        /<= \('b' COLLATE "custom_numeric"\)$/,
      );
    });

    it('When the user lists a folder page without sort, then subfolders are sorted by name ascending', async () => {
      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce([{ plainName: 'a' }] as any)
        .mockResolvedValueOnce([]);

      await repository.findAllCursor(where, 2, 100);

      expect(pageQuery().order[0].val).toContain(
        'COLLATE "custom_numeric" ASC',
      );
      expect(pageQuery().where[Op.and][1].val).toMatch(
        />= \('a' COLLATE "custom_numeric"\)$/,
      );
    });

    it('When the user lists a folder page by name, then the page follows the name index order', async () => {
      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce([{ plainName: 'a' }] as any)
        .mockResolvedValueOnce([]);

      await repository.findAllCursor(where, 2, 100, [
        ['plainName', SortOrder.ASC],
      ]);

      expect(pageQuery().order).toEqual([
        expect.anything(),
        ['uuid', SortOrder.ASC],
      ]);
    });

    it('When the user lists a folder page by name, then the page keys are read only from the name index', async () => {
      jest
        .spyOn(folderModel, 'findAll')
        .mockResolvedValueOnce([{ plainName: 'a' }] as any)
        .mockResolvedValueOnce([]);

      await repository.findAllCursor(where, 2, 100, [
        ['plainName', SortOrder.ASC],
      ]);

      const keysQuery = (folderModel.findAll as jest.Mock).mock.calls[0][0];
      expect(keysQuery.order).toHaveLength(1);
    });

    it('When the listing includes deleted subfolders, then the regular offset query is used', async () => {
      const deletedWhere = { ...where, deleted: true };
      jest.spyOn(folderModel, 'findAll').mockResolvedValueOnce([]);

      await repository.findAllCursor(deletedWhere, 2, 100, [
        ['plainName', SortOrder.ASC],
      ]);

      expect(folderModel.findAll).toHaveBeenCalledTimes(1);
      expect(folderModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({ where: deletedWhere, limit: 2, offset: 100 }),
      );
    });
  });
});
