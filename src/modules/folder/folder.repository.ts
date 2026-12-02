import { Injectable, NotFoundException } from '@nestjs/common';
import { withQueryTimeout } from '../../lib/query-timeout';
import { type TrashExpirationTarget } from '../trash/trash-expiration.utils';
import { InjectConnection, InjectModel } from '@nestjs/sequelize';
import { type Sequelize as SequelizeTypescript } from 'sequelize-typescript';
import { HEAVY_READ_POOL_CONNECTION } from '../../config/heavy-read-pool-connection';
import {
  type Includeable,
  Op,
  QueryTypes,
  Sequelize,
  type WhereOptions,
} from 'sequelize';
import { v7 } from 'uuid';

import { Folder } from './folder.domain';
import { type FolderAttributes } from './folder.attributes';
import { FolderModel } from './folder.model';
import { SharingModel } from '../sharing/models';
import { CalculateFolderSizeTimeoutException } from './exception/calculate-folder-size-timeout.exception';
import { WorkspaceItemUserModel } from '../workspaces/models/workspace-items-users.model';
import {
  WorkspaceItemType,
  type WorkspaceItemUserAttributes,
} from '../workspaces/attributes/workspace-items-users.attributes';
import { type Literal } from 'sequelize/types/utils';
import { type WorkspaceAttributes } from '../workspaces/attributes/workspace.attributes';
import { FileStatus } from '../file/file.domain';
import { UserModel } from '../user/user.model';
import { User } from '../user/user.domain';
import { type UserAttributes } from '../user/user.attributes';
import { FavoriteModel } from '../favorite/favorite.model';
import {
  FavoriteItemType,
  type FavoriteAttributes,
} from '../favorite/favorite.domain';
import { applyCollateAndTiebreakerToSort } from '../../lib/sort';
import { SortOrder } from '../../common/order.type';
import { type FolderFoldersCursorDto } from './dto/get-folder-content-folders-cursor.dto';
import { type FolderUpdatedAtIdCursorDto } from './utils/folder-cursor.util';
import {
  cursorTimestampTupleFilter,
  cursorUpdatedAtAttribute,
} from '../../common/utils/cursor-sql.util';

function mapSnakeCaseToCamelCase(data) {
  const camelCasedObject = {};
  for (const key in data) {
    if (data.hasOwnProperty(key)) {
      const camelCaseKey = key.replace(/_([a-z])/g, (match, letter) =>
        letter.toUpperCase(),
      );
      camelCasedObject[camelCaseKey] = data[key];
    }
  }
  return camelCasedObject;
}

interface FolderRepository {
  createWithAttributes(
    newFolder: Omit<FolderAttributes, 'id'>,
  ): Promise<Folder>;
  deleteByUser(user: User, folders: Folder[]): Promise<void>;
  findAll(): Promise<Array<Folder> | []>;
  findById(
    folderId: FolderAttributes['id'],
    deleted: FolderAttributes['deleted'],
  ): Promise<Folder | null>;
  findByUuid(
    folderUuid: FolderAttributes['uuid'],
    deleted: FolderAttributes['deleted'],
    opts?: { useMaster: boolean },
  ): Promise<Folder | null>;
  findByUuidAndUser(
    folderUuid: FolderAttributes['uuid'],
    userId: FolderAttributes['userId'],
  ): Promise<Folder | null>;
  findByParentUuid(
    parentUuid: Folder['parentUuid'],
    searchBy: {
      plainName: Folder['plainName'] | Folder['plainName'][];
      deleted: boolean;
      removed: boolean;
    },
  ): Promise<Folder[]>;
  findByNameAndParentUuid(
    name: FolderAttributes['name'],
    plainName: FolderAttributes['plainName'],
    parentUuid: FolderAttributes['parentUuid'],
    deleted: FolderAttributes['deleted'],
  ): Promise<Folder | null>;
  findOne(
    where: Partial<FolderAttributes>,
    opts?: { useMaster: boolean },
  ): Promise<Folder | null>;
  findAllByParentUuid(
    parentUuid: Folder['parentUuid'],
    deleted?: boolean,
  ): Promise<Array<Folder>>;
  findAllCursorInWorkspace(
    createdBy: WorkspaceItemUserAttributes['createdBy'],
    workspaceId: WorkspaceAttributes['id'],
    where: Partial<Record<keyof FolderAttributes, any>>,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']>,
  ): Promise<Array<Folder> | []>;
  findAllCursorInWorkspaceWhereUpdatedAfter(
    createdBy: WorkspaceItemUserAttributes['createdBy'],
    workspaceId: WorkspaceAttributes['id'],
    where: Partial<Folder>,
    updatedAfter: Date,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']>,
  ): Promise<Array<Folder>>;
  findAllCursorWhereUpdatedAfter(
    where: Partial<Folder>,
    updatedAfter: Date,
    limit: number,
    offset: number,
    additionalOrders: Array<[keyof FolderAttributes, string]>,
  ): Promise<Array<Folder>>;
  findAllCursorFavorites(
    userUuid: FavoriteAttributes['userId'],
    where: Partial<Record<keyof FolderAttributes, any>>,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']>,
  ): Promise<Array<Folder> | []>;
  findFoldersWithCursorWhereUpdatedAfter(params: {
    where: Partial<FolderAttributes>;
    updatedAfter: Date;
    pageSize: number;
    cursor?: FolderUpdatedAtIdCursorDto;
  }): Promise<{
    folders: Folder[];
    hasMore: boolean;
    lastRowCursorUpdatedAt: string | null;
  }>;
  findWorkspaceFoldersWithCursorWhereUpdatedAfter(params: {
    networkUserId: FolderAttributes['userId'];
    createdBy: WorkspaceItemUserAttributes['createdBy'];
    workspaceId: WorkspaceAttributes['id'];
    where: Partial<FolderAttributes>;
    updatedAfter: Date;
    pageSize: number;
    cursor?: FolderUpdatedAtIdCursorDto;
  }): Promise<{
    folders: Folder[];
    hasMore: boolean;
    lastRowCursorUpdatedAt: string | null;
  }>;
  updateByFolderId(
    folderId: FolderAttributes['id'],
    update: Partial<Folder>,
  ): Promise<Folder>;
  updateOneAndReturn(
    update: Partial<FolderAttributes>,
    where: Pick<FolderAttributes, 'userId' | 'uuid'>,
  ): Promise<Folder>;
  updateManyByFolderId(
    folderIds: FolderAttributes['id'][],
    update: Partial<Folder>,
  ): Promise<void>;
  deleteById(folderId: FolderAttributes['id']): Promise<void>;
  deleteFoldersByUuid(folderUuids: string[]): Promise<number>;
  findUserIdsWithTrashedFolders(
    afterUserId: number,
    limit: number,
  ): Promise<number[]>;
  deleteExpiredTrashFoldersByUsers(
    targets: TrashExpirationTarget[],
    limit: number,
  ): Promise<string[]>;
  clearOrphansFolders(userId: FolderAttributes['userId']): Promise<number>;
  calculateFolderSize(folderUuid: string): Promise<number>;
  calculateFolderStats(folderUuid: string): Promise<{
    fileCount: number;
    isFileCountExact: boolean;
    totalSize: number;
    isTotalSizeExact: boolean;
  }>;
  findUserFoldersByUuid(
    user: User,
    uuids: FolderAttributes['uuid'][],
  ): Promise<Folder[]>;
  getFolderAncestorsInWorkspace(
    user: User,
    folderUuid: Folder['uuid'],
  ): Promise<Folder[]>;
  getFolderByPath(
    userId: Folder['id'],
    path: string,
    rootFolderUuid: Folder['uuid'],
  ): Promise<Folder | null>;
  updateBy(
    update: Partial<FolderAttributes>,
    where: Partial<FolderAttributes>,
  ): Promise<number>;
  updateById(
    folderId: FolderAttributes['id'],
    update: Partial<Folder>,
  ): Promise<Folder | null>;
  findTrashedNotExpired(
    userId: number,
    cutoffDate: Date | null,
    limit: number,
    offset: number,
    order?: Array<[keyof FolderModel, 'ASC' | 'DESC']>,
  ): Promise<Folder[]>;
  findTrashedNotExpiredInWorkspace(
    createdBy: string,
    workspaceId: string,
    cutoffDate: Date | null,
    limit: number,
    offset: number,
    order?: Array<[keyof FolderModel, 'ASC' | 'DESC']>,
  ): Promise<Folder[]>;
  findFolderSubfoldersWithCursor(params: {
    parentUuid: Folder['parentUuid'];
    userId: User['id'];
    order: SortOrder;
    pageSize: number;
    cursor?: FolderFoldersCursorDto;
    options?: {
      withSharings?: boolean;
    };
  }): Promise<{ folders: Folder[]; hasMore: boolean }>;
}

@Injectable()
export class SequelizeFolderRepository implements FolderRepository {
  private readonly heavyReadPoolFolderModel: typeof FolderModel;

  constructor(
    @InjectModel(FolderModel)
    private readonly folderModel: typeof FolderModel,
    @InjectConnection(HEAVY_READ_POOL_CONNECTION)
    heavyReadPoolConnection: SequelizeTypescript,
  ) {
    this.heavyReadPoolFolderModel =
      heavyReadPoolConnection.getRepository(FolderModel);
  }

  private applyCollateToPlainNameSort(
    order: Array<[keyof FolderModel, string]>,
  ): Array<[keyof FolderModel, string] | Literal> {
    return applyCollateAndTiebreakerToSort(FolderModel, order);
  }

  async findByParentUuid(
    parentUuid: Folder['parentUuid'],
    searchBy: {
      plainName: Folder['plainName'] | Folder['plainName'][];
      deleted: boolean;
      removed: boolean;
    },
  ): Promise<Folder[]> {
    const where: WhereOptions<Folder> = {
      parentUuid,
      removed: searchBy.removed,
      deleted: searchBy.deleted,
    };

    const plainNames = [searchBy.plainName].flat();

    // COLLATE "custom_numeric" needed to hit folders_parentuuid_plainname_numeric_unique
    const plainNameCondition =
      plainNames.length > 0
        ? [
            Sequelize.literal(
              '"FolderModel"."plain_name" COLLATE "custom_numeric" IN (:plainNames)',
            ),
          ]
        : [];

    const folders = await this.folderModel.findAll({
      where: {
        ...where,
        ...(plainNameCondition.length && { [Op.and]: plainNameCondition }),
      },
      replacements: plainNameCondition.length ? { plainNames } : undefined,
    });

    return folders.map(this.toDomain.bind(this));
  }

  /** @deprecated Offset pagination, use cursor based pagination instead */
  async findAllCursor(
    where: Partial<Record<keyof FolderAttributes, any>>,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [],
    favoriteUserUuid?: FavoriteAttributes['userId'],
    withoutSharings = false,
  ): Promise<Array<Folder> | []> {
    const include: Includeable[] = [
      ...(withoutSharings
        ? []
        : [
            {
              separate: true,
              model: SharingModel,
              attributes: ['type', 'id'],
              required: false,
            },
          ]),
      ...this.favoriteInclude(favoriteUserUuid),
    ];

    const isV1FolderContent =
      typeof where.parentUuid === 'string' &&
      where.deleted === false &&
      where.removed === false;

    const pageOrder: Array<[keyof FolderModel, string]> =
      isV1FolderContent && order.length === 0
        ? [['plainName', SortOrder.ASC]]
        : order;
    const [[sortField] = []] = pageOrder;
    const isV1FolderContentByName =
      isV1FolderContent && pageOrder.length === 1 && sortField === 'plainName';

    if (isV1FolderContentByName && offset > 0) {
      return this.findV1FolderContentPageByName(
        where,
        limit,
        offset,
        pageOrder,
        include,
      );
    }

    return this.findPageByOffset(where, limit, offset, pageOrder, include);
  }

  private async findPageByOffset(
    where: Partial<Record<keyof FolderAttributes, any>>,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, string]>,
    include: Includeable[],
  ): Promise<Folder[]> {
    const folders = await this.folderModel.findAll({
      where,
      limit,
      offset,
      include,
      subQuery: false,
      order: this.applyCollateToPlainNameSort(order),
    });

    return folders.map(this.toDomain.bind(this));
  }

  /** @deprecated Only for v1 folder content sorted by name, remove with it */
  private async findV1FolderContentPageByName(
    where: Partial<Record<keyof FolderAttributes, any>>,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, string]>,
    include: Includeable[],
  ): Promise<Folder[]> {
    const [[, direction]] = order;
    const pageOrder = this.applyCollateToPlainNameSort(order);
    const pageKeys = await this.folderModel.findAll({
      where,
      limit,
      offset,
      attributes: ['plainName'],
      order: pageOrder.slice(0, 1),
      raw: true,
    });
    if (pageKeys.length === 0) {
      return [];
    }
    if (pageKeys.some((key) => key.plainName === null)) {
      return this.findPageByOffset(where, limit, offset, order, include);
    }

    const [{ plainName }] = pageKeys;
    const escape = (value: string) => this.folderModel.sequelize.escape(value);
    const pageStart = Sequelize.literal(
      `"FolderModel"."plain_name" COLLATE "custom_numeric" ${direction === 'DESC' ? '<=' : '>='} (${escape(plainName)} COLLATE "custom_numeric")`,
    );
    const folders = await this.folderModel.findAll({
      where: { [Op.and]: [where, pageStart] },
      limit,
      include,
      subQuery: false,
      order: pageOrder,
    });

    return folders.map(this.toDomain.bind(this));
  }

  async findFolderSubfoldersWithCursor({
    parentUuid,
    userId,
    order,
    pageSize,
    cursor,
    options,
  }: {
    parentUuid: Folder['parentUuid'];
    userId: User['id'];
    order: SortOrder;
    pageSize: number;
    cursor?: FolderFoldersCursorDto;
    options?: {
      withSharings?: boolean;
    };
  }): Promise<{ folders: Folder[]; hasMore: boolean }> {
    // COLLATE "custom_numeric" needed to hit folders_parentuuid_plainname_numeric_unique
    const sortColumn = '"FolderModel"."plain_name" COLLATE "custom_numeric"';
    const comparator = order === SortOrder.DESC ? '<' : '>';
    const orderDirection = order === SortOrder.DESC ? 'DESC' : 'ASC';

    const whereCondition: WhereOptions<FolderAttributes> = {
      parentUuid,
      userId,
      deleted: false,
      removed: false,
      ...(cursor
        ? {
            [Op.and]: [
              Sequelize.literal(
                `(${sortColumn}, "FolderModel"."uuid") ${comparator} (:cursorValue, :cursorUuid)`,
              ),
            ],
          }
        : null),
    };

    const rows = await this.folderModel.findAll({
      where: whereCondition,
      replacements: cursor
        ? {
            cursorValue: cursor.lastValue,
            cursorUuid: cursor.lastUuid,
          }
        : undefined,
      include: [
        ...(options?.withSharings
          ? [
              {
                separate: true,
                model: SharingModel,
                attributes: ['type', 'id'],
                required: false,
              },
            ]
          : []),
      ],
      subQuery: false,
      order: [
        Sequelize.literal(
          `"FolderModel"."plain_name" COLLATE "custom_numeric" ${orderDirection}`,
        ),
        ['uuid', orderDirection],
      ],
      limit: pageSize + 1,
    });

    const hasMore = rows.length > pageSize;
    const page = hasMore ? rows.slice(0, pageSize) : rows;

    return { folders: page.map(this.toDomain.bind(this)), hasMore };
  }

  async findTrashedNotExpired(
    userId: number,
    cutoffDate: Date | null,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [],
  ): Promise<Folder[]> {
    return this.trashNotExpiredQuery({
      cutoffDate,
      limit,
      offset,
      order,
      where: {
        userId,
      },
    });
  }

  async findTrashedNotExpiredInWorkspace(
    createdBy: string,
    workspaceId: string,
    cutoffDate: Date | null,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [],
  ): Promise<Folder[]> {
    return this.trashNotExpiredQuery({
      cutoffDate,
      limit,
      offset,
      order,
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
      ],
    });
  }

  async trashNotExpiredQuery({
    cutoffDate,
    limit,
    offset,
    order,
    include = [],
    where,
  }: {
    cutoffDate: Date | null;
    limit: number;
    offset: number;
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']>;
    include?: Includeable[];
    where?: WhereOptions<any>;
  }): Promise<Folder[]> {
    const appliedOrder = this.applyCollateToPlainNameSort(order);

    const folders = await this.folderModel.findAll({
      limit,
      offset,
      where: {
        deleted: true,
        removed: false,
        ...(cutoffDate && { updatedAt: { [Op.gte]: cutoffDate } }),
        ...where,
      },
      include: [
        {
          model: FolderModel,
          as: 'parent',
          attributes: ['plainName', 'removed', 'deleted', 'uuid'],
          required: false,
        },
        ...include,
      ],
      subQuery: false,
      order: appliedOrder,
    });

    return folders.map(this.toDomain.bind(this));
  }

  async findAllCursorWithParent(
    where: Partial<Record<keyof FolderAttributes, any>>,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [],
  ): Promise<Array<Folder> | []> {
    const folders = await this.folderModel.findAll({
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
      where,
      order,
    });

    return folders.map(this.toDomain.bind(this));
  }

  async findAllCursorInWorkspace(
    createdBy: WorkspaceItemUserAttributes['createdBy'],
    workspaceId: WorkspaceAttributes['id'],
    where: Partial<Record<keyof FolderAttributes, any>>,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [],
  ): Promise<Array<Folder> | []> {
    const appliedOrder = this.applyCollateToPlainNameSort(order);

    const folders = await this.folderModel.findAll({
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
      where,
      subQuery: false,
      order: appliedOrder,
    });

    return folders.map(this.toDomain.bind(this));
  }

  async findAllCursorFavorites(
    userUuid: FavoriteAttributes['userId'],
    where: Partial<Record<keyof FolderAttributes, any>>,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [],
  ): Promise<Array<Folder> | []> {
    const appliedOrder = this.applyCollateToPlainNameSort(order);

    const folders = await this.folderModel.findAll({
      include: [
        {
          model: FavoriteModel,
          where: {
            userId: userUuid,
            itemType: FavoriteItemType.Folder,
          },
          as: 'favorites',
          required: true,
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
      where: {
        ...where,
        parentUuid: {
          [Op.not]: null,
        },
      },
      subQuery: false,
      order: appliedOrder,
    });

    return folders.map(this.toDomain.bind(this));
  }

  async findAllByParentUuid(
    parentUuid: Folder['parentUuid'],
    deleted = false,
    limit?: number,
  ): Promise<Array<Folder>> {
    const folders = await this.folderModel.findAll({
      where: { parentUuid, deleted },
      limit,
    });
    return folders.map((folder) => this.toDomain(folder));
  }

  async findAll(where = {}): Promise<Array<Folder> | []> {
    const folders = await this.folderModel.findAll({ where });
    return folders.map((folder) => this.toDomain(folder));
  }

  async findByIds(user: User, ids: FolderAttributes['id'][]) {
    const folders = await this.folderModel.findAll({
      where: { id: { [Op.in]: ids }, userId: user.id },
    });
    return folders.map((folder) => this.toDomain(folder));
  }

  async findByUuids(
    uuids: FolderAttributes['uuid'][],
    userId?: UserAttributes['id'],
  ): Promise<Folder[]> {
    const userCondition = userId ? { userId } : {};

    const folders = await this.folderModel.findAll({
      where: { uuid: { [Op.in]: uuids }, ...userCondition },
    });
    return folders.map((folder) => this.toDomain(folder));
  }

  async findUserFoldersByUuid(user: User, uuids: FolderAttributes['uuid'][]) {
    const folders = await this.folderModel.findAll({
      where: {
        uuid: { [Op.in]: uuids },
        userId: user.id,
        deleted: false,
        removed: false,
      },
    });
    return folders.map((folder) => this.toDomain(folder));
  }

  async findByUuid(
    uuid: FolderAttributes['uuid'],
    deleted: FolderAttributes['deleted'] = false,
    opts?: { useMaster: boolean },
  ): Promise<Folder> {
    const folder = await this.folderModel.findOne({
      where: { uuid, deleted, removed: false },
      useMaster: opts?.useMaster,
    });
    return folder ? this.toDomain(folder) : null;
  }

  async findByUuidAndUser(
    uuid: FolderAttributes['uuid'],
    userId: FolderAttributes['userId'],
  ): Promise<Folder> {
    const folder = await this.folderModel.findOne({
      where: { uuid, userId, removed: false },
    });
    return folder ? this.toDomain(folder) : null;
  }

  async findByNameAndParentUuid(
    name: FolderAttributes['name'],
    plainName: FolderAttributes['plainName'],
    parentUuid: FolderAttributes['parentUuid'],
    deleted: FolderAttributes['deleted'],
  ): Promise<Folder> {
    const folder = await this.folderModel.findOne({
      where: {
        [Op.or]: [
          { name: { [Op.eq]: name } },
          // COLLATE "custom_numeric" needed to hit folders_parentuuid_plainname_numeric_unique
          Sequelize.literal(
            '"FolderModel"."plain_name" COLLATE "custom_numeric" = :plainName',
          ),
        ],
        parentUuid: { [Op.eq]: parentUuid },
        deleted: { [Op.eq]: deleted },
        removed: { [Op.eq]: false },
      },
      replacements: { plainName },
    });
    return folder ? this.toDomain(folder) : null;
  }

  async findAllNotDeleted(
    where: Partial<Record<keyof FolderAttributes, any>>,
    limit: number,
    offset: number,
  ): Promise<Folder[]> {
    const folders = await this.folderModel.findAll({
      limit,
      offset,
      where: {
        ...where,
        removed: {
          [Op.eq]: false,
        },
      },
    });

    return folders.map(this.toDomain.bind(this));
  }

  async findOne(
    where: Partial<FolderAttributes>,
    opts?: { useMaster: boolean },
  ): Promise<Folder | null> {
    const folder = await this.folderModel.findOne({
      where,
      useMaster: opts?.useMaster,
    });

    return folder ? this.toDomain(folder) : null;
  }

  async findById(
    folderId: FolderAttributes['id'],
    deleted: FolderAttributes['deleted'] = false,
  ): Promise<Folder | null> {
    const folder = await this.folderModel.findOne({
      where: {
        id: folderId,
        deleted,
      },
    });
    return folder ? this.toDomain(folder) : null;
  }

  async updateByFolderId(
    folderId: FolderAttributes['id'],
    update: Partial<Folder>,
  ): Promise<Folder> {
    const folder = await this.folderModel.findOne({
      where: {
        id: folderId,
      },
    });

    if (!folder) {
      throw new NotFoundException(`Folder with ID ${folderId} not found`);
    }
    folder.set(update);
    await folder.save();
    return this.toDomain(folder);
  }

  async updateById(
    folderId: FolderAttributes['id'],
    update: Partial<Folder>,
  ): Promise<Folder | null> {
    const [_, updatedFolder] = await this.folderModel.update(update, {
      where: { id: folderId },
      returning: true,
    });

    return updatedFolder.length > 0 ? this.toDomain(updatedFolder[0]) : null;
  }

  async updateManyByFolderId(
    folderIds: FolderAttributes['id'][],
    update: Partial<Folder>,
  ): Promise<void> {
    await this.folderModel.update(update, {
      where: {
        id: {
          [Op.in]: folderIds,
        },
      },
    });
  }

  async updateBy(
    update: Partial<FolderAttributes>,
    where: Partial<FolderAttributes>,
  ): Promise<number> {
    const [updatedItems] = await this.folderModel.update(update, {
      where,
    });

    return updatedItems;
  }

  async updateOneAndReturn(
    update: Partial<FolderAttributes>,
    where: Pick<FolderAttributes, 'userId' | 'uuid'>,
  ): Promise<Folder> {
    const [_, updatedFolders] = await this.folderModel.update(update, {
      where,
      returning: true,
    });

    return updatedFolders.length > 0 ? this.toDomain(updatedFolders[0]) : null;
  }

  async createWithAttributes(
    newFolder: Omit<FolderAttributes, 'id'>,
  ): Promise<Folder> {
    const folder = await this.folderModel.create(newFolder);

    return this.toDomain(folder);
  }

  async create(
    userId: UserAttributes['id'],
    name: FolderAttributes['name'],
    bucket: FolderAttributes['bucket'],
    parentId: FolderAttributes['parentId'],
    encryptVersion: FolderAttributes['encryptVersion'],
    parentUuid?: FolderAttributes['parentUuid'],
  ): Promise<Folder> {
    const folder = await this.folderModel.create({
      userId,
      name,
      bucket,
      parentId,
      encryptVersion,
      uuid: v7(),
      parentUuid,
    });

    return this.toDomain(folder);
  }

  async createFolder(
    userId: UserAttributes['id'],
    folderData: Partial<FolderAttributes>,
  ) {
    const folder = await this.folderModel.create({
      ...folderData,
      userId,
    });
    return this.toDomain(folder);
  }

  async bulkCreate(
    folders: (Partial<Omit<FolderAttributes, 'id'>> &
      Pick<
        FolderAttributes,
        'userId' | 'name' | 'bucket' | 'parentId' | 'encryptVersion'
      >)[],
  ): Promise<Folder[]> {
    const rawFolders = await this.folderModel.bulkCreate(folders);

    return rawFolders.map((f) => this.toDomain(f));
  }

  async deleteById(folderId: number): Promise<void> {
    await this.folderModel.destroy({
      where: {
        id: { [Op.eq]: folderId },
      },
    });
  }

  async getFolderAncestors(
    user: User,
    folderUuid: Folder['uuid'],
  ): Promise<Folder[]> {
    const [rawFolders] = await this.folderModel.sequelize.query(
      'SELECT * FROM get_folder_ancestors(:folder_id, :user_id)',
      {
        replacements: { folder_id: folderUuid, user_id: user.id },
      },
    );

    const camelCasedFolders = rawFolders.map(mapSnakeCaseToCamelCase);
    const folders = this.folderModel
      .bulkBuild(camelCasedFolders as any)
      .map((folder) => this.toDomain(folder));

    return folders;
  }

  async getFolderAncestorsInWorkspace(
    user: User,
    folderUuid: Folder['uuid'],
  ): Promise<Folder[]> {
    const [rawFolders] = await this.folderModel.sequelize.query(
      'SELECT * FROM get_folder_ancestors_excluding_root_children(:folder_id, :user_id)',
      {
        replacements: { folder_id: folderUuid, user_id: user.id },
      },
    );

    const camelCasedFolders = rawFolders.map(mapSnakeCaseToCamelCase);
    const folders = this.folderModel
      .bulkBuild(camelCasedFolders as any)
      .map((folder) => this.toDomain(folder));

    return folders;
  }

  async isDescendantOf(
    folderUuid: FolderAttributes['uuid'],
    ancestorUuid: FolderAttributes['uuid'],
  ): Promise<boolean> {
    const MAX_DEPTH = 50;

    const [result] = await this.folderModel.sequelize.query<{
      is_descendant: boolean;
    }>(
      `
      WITH RECURSIVE ancestors AS (
        SELECT uuid, parent_uuid, 1 AS depth
        FROM folders
        WHERE uuid = :folderUuid
        UNION ALL
        SELECT f.uuid, f.parent_uuid, ancestors.depth + 1
        FROM folders f
        INNER JOIN ancestors ON f.uuid = ancestors.parent_uuid
        WHERE ancestors.depth < :maxDepth
          AND ancestors.uuid <> :ancestorUuid
      )
      SELECT EXISTS (SELECT 1 FROM ancestors WHERE uuid = :ancestorUuid) AS is_descendant
      `,
      {
        replacements: { folderUuid, ancestorUuid, maxDepth: MAX_DEPTH },
        type: QueryTypes.SELECT,
      },
    );

    return result?.is_descendant === true;
  }

  async clearOrphansFolders(
    userId: FolderAttributes['userId'],
  ): Promise<number> {
    const clear = await this.folderModel.sequelize.query(
      'CALL clear_orphan_folders_by_user (:userId, :output)',
      {
        replacements: { userId, output: null },
      },
    );

    return (clear[0][0] as any).total_left;
  }

  /**
   * Gets the number of folders given a condition
   * @param where Condition(s) to match
   * @returns The number of folders that match the condition
   */
  async getFoldersCountWhere(where: Partial<Folder>): Promise<number> {
    const count = await this.folderModel.count({ where });
    return count;
  }

  /**
   * Returns the number of folders whose parent id does not exist
   * @param userId User whose folders could be orphan
   * @returns Number of orphan folders
   */
  async getFoldersWhoseParentUuidDoesNotExist(
    userId: FolderAttributes['userId'],
  ): Promise<number> {
    const count = await this.folderModel.count({
      where: {
        parentUuid: {
          [Op.not]: null,
          [Op.notIn]: this.folderModel.findAll({
            where: { userId },
          }),
        },
        userId,
      },
    });

    return count;
  }

  async deleteByUser(user: User, folders: Folder[]): Promise<void> {
    await this.folderModel.update(
      {
        removed: true,
        removedAt: new Date(),
        deleted: true,
        deletedAt: new Date(),
      },
      {
        where: {
          userId: user.id,
          id: {
            [Op.in]: folders.map(({ id }) => id),
          },
        },
      },
    );
  }
  async deleteByUserAndUuids(
    user: User,
    folderUuids: Folder['uuid'][],
  ): Promise<void> {
    await this.folderModel.update(
      {
        removed: true,
        removedAt: new Date(),
        deleted: true,
        deletedAt: new Date(),
      },
      {
        where: {
          userId: user.id,
          uuid: {
            [Op.in]: folderUuids,
          },
        },
      },
    );
  }

  async deleteTrashedFoldersBatch(
    userId: number,
    limit: number,
  ): Promise<number> {
    const result = await this.folderModel.sequelize.query(
      `
      UPDATE folders
      SET removed = true, removed_at = NOW(), updated_at = NOW()
      WHERE uuid IN (
        SELECT uuid
        FROM folders
        WHERE user_id = :userId
          AND deleted = true
          AND removed = false
        LIMIT :limit
      )
    `,
      {
        replacements: { userId: userId, limit },
        type: QueryTypes.UPDATE,
      },
    );
    return result[1];
  }

  async deleteFoldersByUuid(folderUuids: string[]): Promise<number> {
    const deletedDate = new Date();
    const [updatedCount] = await this.folderModel.update(
      {
        removed: true,
        removedAt: deletedDate,
        updatedAt: deletedDate,
      },
      {
        where: {
          uuid: { [Op.in]: folderUuids },
          removed: false,
        },
      },
    );

    return updatedCount;
  }

  async findUserIdsWithTrashedFolders(
    afterUserId: number,
    limit: number,
  ): Promise<number[]> {
    const results = await this.folderModel.sequelize.query<{ user_id: number }>(
      `
      WITH RECURSIVE users_with_trash AS (
        (
          SELECT fo.user_id, 1 AS n
          FROM folders fo
          WHERE fo.deleted = true AND fo.removed = false AND fo.user_id > :afterUserId
          ORDER BY fo.user_id
          LIMIT 1
        )
        UNION ALL
        SELECT next_user.user_id, t.n + 1
        FROM users_with_trash t
        CROSS JOIN LATERAL (
          SELECT fo.user_id
          FROM folders fo
          WHERE fo.deleted = true AND fo.removed = false AND fo.user_id > t.user_id
          ORDER BY fo.user_id
          LIMIT 1
        ) next_user
        WHERE t.n < :limit
      )
      SELECT user_id FROM users_with_trash ORDER BY user_id
      `,
      {
        replacements: { afterUserId, limit },
        type: QueryTypes.SELECT,
      },
    );
    return results.map((r) => r.user_id);
  }

  async deleteExpiredTrashFoldersByUsers(
    targets: TrashExpirationTarget[],
    limit: number,
  ): Promise<string[]> {
    if (targets.length === 0) {
      return [];
    }

    const [results] = await this.folderModel.sequelize.query(
      `
      WITH expired AS (
        SELECT e.uuid
        FROM unnest(ARRAY[:userIds]::int[], ARRAY[:cutoffDates]::timestamptz[]) AS t(user_id, cutoff_date)
        CROSS JOIN LATERAL (
          SELECT fo.uuid
          FROM folders fo
          WHERE fo.user_id = t.user_id
            AND fo.deleted = true
            AND fo.removed = false
            AND fo.updated_at <= t.cutoff_date
          LIMIT :limit
        ) e
        LIMIT :limit
      )
      UPDATE folders fo
      SET removed = true, removed_at = NOW(), updated_at = NOW()
      FROM expired
      WHERE fo.uuid = expired.uuid
        AND fo.deleted = true
        AND fo.removed = false
      RETURNING fo.uuid
      `,
      {
        replacements: {
          userIds: targets.map((t) => t.userId),
          cutoffDates: targets.map((t) => t.cutoffDate.toISOString()),
          limit,
        },
        type: QueryTypes.UPDATE,
      },
    );
    return (results as { uuid: string }[]).map((r) => r.uuid);
  }

  /** @deprecated Use findFoldersWithCursorWhereUpdatedAfter */
  async findAllCursorWhereUpdatedAfter(
    where: Partial<Folder>,
    updatedAfter: Date,
    limit: number,
    offset: number,
    additionalOrders: Array<[keyof FolderAttributes, string]> = [],
  ): Promise<Array<Folder>> {
    const folders = await this.heavyReadPoolFolderModel.findAll({
      where: {
        ...where,
        updatedAt: {
          [Op.gt]: updatedAfter,
        },
        parentUuid: {
          [Op.not]: null,
        },
      },
      order: additionalOrders,
      limit,
      offset,
    });

    return folders.map((folder) => this.toDomain(folder));
  }

  async findFoldersWithCursorWhereUpdatedAfter({
    where,
    updatedAfter,
    pageSize,
    cursor,
  }: {
    where: Partial<FolderAttributes>;
    updatedAfter: Date;
    pageSize: number;
    cursor?: FolderUpdatedAtIdCursorDto;
  }): Promise<{
    folders: Folder[];
    hasMore: boolean;
    lastRowCursorUpdatedAt: string | null;
  }> {
    const cursorFilter = cursor
      ? cursorTimestampTupleFilter(cursor.updatedAt, cursor.uuid)
      : null;

    const whereCondition: WhereOptions<FolderAttributes> = {
      ...where,
      parentUuid: { [Op.not]: null },
      ...(cursorFilter
        ? cursorFilter.where
        : { updatedAt: { [Op.gt]: updatedAfter } }),
    };

    const rows = await this.folderModel.findAll({
      where: whereCondition,
      attributes: { include: [cursorUpdatedAtAttribute()] },
      replacements: cursorFilter?.replacements,
      order: [
        ['updatedAt', 'ASC'],
        ['uuid', 'ASC'],
      ],
      limit: pageSize + 1,
    });

    const hasMore = rows.length > pageSize;
    const page = hasMore ? rows.slice(0, pageSize) : rows;
    const lastRow = page.at(-1);

    return {
      folders: page.map((f) => this.toDomain(f)),
      hasMore,
      lastRowCursorUpdatedAt: lastRow
        ? (lastRow.get('updatedAtCursor') as string)
        : null,
    };
  }

  async findWorkspaceFoldersWithCursorWhereUpdatedAfter({
    networkUserId,
    createdBy,
    workspaceId,
    where,
    updatedAfter,
    pageSize,
    cursor,
  }: {
    networkUserId: FolderAttributes['userId'];
    createdBy: WorkspaceItemUserAttributes['createdBy'];
    workspaceId: WorkspaceAttributes['id'];
    where: Partial<FolderAttributes>;
    updatedAfter: Date;
    pageSize: number;
    cursor?: FolderUpdatedAtIdCursorDto;
  }): Promise<{
    folders: Folder[];
    hasMore: boolean;
    lastRowCursorUpdatedAt: string | null;
  }> {
    const cursorFilter = cursor
      ? cursorTimestampTupleFilter(cursor.updatedAt, cursor.uuid)
      : null;

    const createdInWorkspaceByUser = Sequelize.literal(
      `EXISTS (
        SELECT 1 FROM workspace_items_users wiu
        WHERE wiu.item_id = "FolderModel"."uuid"
          AND wiu.item_type = :itemType
          AND wiu.workspace_id = :workspaceId
          AND wiu.created_by = :createdBy
      )`,
    );

    const whereCondition: WhereOptions<FolderAttributes> = {
      ...where,
      userId: networkUserId,
      parentUuid: { [Op.not]: null },
      [Op.and]: [
        cursorFilter
          ? cursorFilter.where
          : { updatedAt: { [Op.gt]: updatedAfter } },
        createdInWorkspaceByUser,
      ],
    };

    const rows = await this.folderModel.findAll({
      where: whereCondition,
      attributes: { include: [cursorUpdatedAtAttribute()] },
      replacements: {
        ...cursorFilter?.replacements,
        itemType: WorkspaceItemType.Folder,
        workspaceId,
        createdBy,
      },
      order: [
        ['updatedAt', 'ASC'],
        ['uuid', 'ASC'],
      ],
      limit: pageSize + 1,
    });

    const hasMore = rows.length > pageSize;
    const page = hasMore ? rows.slice(0, pageSize) : rows;
    const lastRow = page.at(-1);

    return {
      folders: page.map((f) => this.toDomain(f)),
      hasMore,
      lastRowCursorUpdatedAt: lastRow
        ? (lastRow.get('updatedAtCursor') as string)
        : null,
    };
  }

  async findAllCursorInWorkspaceWhereUpdatedAfter(
    createdBy: WorkspaceItemUserAttributes['createdBy'],
    workspaceId: WorkspaceAttributes['id'],
    where: Partial<Folder>,
    updatedAfter: Date,
    limit: number,
    offset: number,
    order: Array<[keyof FolderModel, 'ASC' | 'DESC']> = [],
  ): Promise<Array<Folder>> {
    const folders = await this.folderModel.findAll({
      where: {
        ...where,
        updatedAt: {
          [Op.gt]: updatedAfter,
        },
        parentUuid: {
          [Op.not]: null,
        },
      },
      include: [
        {
          model: WorkspaceItemUserModel,
          where: {
            createdBy,
            workspaceId,
            itemType: WorkspaceItemType.Folder,
          },
        },
      ],
      order,
      limit,
      offset,
    });

    return folders.map(this.toDomain.bind(this));
  }

  async calculateFolderSize(
    folderUuid: string,
    includeTrash = true,
  ): Promise<number> {
    try {
      const fileStatusCondition = includeTrash
        ? [FileStatus.EXISTS, FileStatus.TRASHED]
        : [FileStatus.EXISTS];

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

      const [[{ totalsize }]]: any = await FolderModel.sequelize.query(
        calculateSizeQuery,
        {
          replacements: {
            folderUuid,
            fileStatusCondition,
          },
        },
      );

      return +totalsize;
    } catch (error) {
      if (error.original?.code === '57014') {
        throw new CalculateFolderSizeTimeoutException();
      }

      throw error;
    }
  }

  async calculateFolderStats(folderUuid: string): Promise<{
    fileCount: number;
    isFileCountExact: boolean;
    totalSize: number;
    isTotalSizeExact: boolean;
  }> {
    const MAX_FILES = 1000;
    const MAX_DEPTH = 50;

    const calculateStatsQuery = `
      WITH RECURSIVE folder_recursive AS (
        SELECT
          fl1.uuid,
          fl1.parent_uuid,
          1 AS depth,
          fl1.user_id AS owner_id
        FROM folders fl1
        WHERE fl1.uuid = :folderUuid
          AND fl1.removed = FALSE
          AND fl1.deleted = FALSE

        UNION ALL

        SELECT
          fl2.uuid,
          fl2.parent_uuid,
          fr.depth + 1,
          fr.owner_id
        FROM folders fl2
        INNER JOIN folder_recursive fr ON fr.uuid = fl2.parent_uuid
        WHERE fr.depth < :maxDepth
          AND fl2.user_id = fr.owner_id
          AND fl2.removed = FALSE
          AND fl2.deleted = FALSE
      ),
      limited_files AS (
        SELECT f.uuid, f.size, fr.depth
        FROM folder_recursive fr
        INNER JOIN files f ON f.folder_uuid = fr.uuid
        WHERE f.status = :fileStatus
        LIMIT :maxFiles
      )
      SELECT
        COUNT(*) AS file_count,
        COALESCE(SUM(size), 0) AS total_size,
        MAX(depth) AS max_depth
      FROM limited_files
      `;

    const [[result]]: any = await FolderModel.sequelize.query(
      calculateStatsQuery,
      {
        replacements: {
          folderUuid,
          maxDepth: MAX_DEPTH,
          fileStatus: FileStatus.EXISTS,
          maxFiles: MAX_FILES + 1,
        },
      },
    );

    const rawFileCount = Number.parseInt(result.file_count);
    const hitFileLimit = rawFileCount > MAX_FILES;
    const hitDepthLimit = Number.parseInt(result.max_depth) >= MAX_DEPTH;
    const isExact = !hitFileLimit && !hitDepthLimit;

    return {
      fileCount: hitFileLimit ? MAX_FILES : rawFileCount,
      totalSize: Number.parseInt(result.total_size),
      isFileCountExact: isExact,
      isTotalSizeExact: isExact,
    };
  }

  async getDeletedFoldersWithNotDeletedChildren(options: {
    startDate?: Date;
    untilDate?: Date;
    limit: number;
  }): Promise<string[]> {
    const { startDate, untilDate, limit } = options;

    const whereClause: WhereOptions<FolderModel> = {
      removed: true,
    };

    if (startDate || untilDate) {
      whereClause.updatedAt = {};
      if (startDate) whereClause.updatedAt[Op.gte] = startDate;
      if (untilDate) whereClause.updatedAt[Op.lt] = untilDate;
    }

    const existsCondition = Sequelize.literal(`
      EXISTS (
      SELECT 1 
      FROM folders child 
      WHERE child.parent_uuid = "FolderModel"."uuid" 
        AND child.removed = false
      )
      `);

    const results = (await this.folderModel.findAll({
      attributes: ['uuid'],
      where: {
        ...whereClause,
        [Op.and]: existsCondition,
      },
      limit,
      raw: true,
    })) as { uuid: string }[];

    return results.map((folder) => folder.uuid);
  }

  async getDeletedFoldersWithNotDeletedFiles(options: {
    startDate?: Date;
    untilDate?: Date;
    limit: number;
  }): Promise<string[]> {
    const { startDate, untilDate, limit } = options;

    const whereClause: WhereOptions<FolderModel> = {
      removed: true,
    };

    if (startDate || untilDate) {
      whereClause.updatedAt = {};
      if (startDate) whereClause.updatedAt[Op.gte] = startDate;
      if (untilDate) whereClause.updatedAt[Op.lt] = untilDate;
    }

    const existsCondition = Sequelize.literal(`
      EXISTS 
      (
        SELECT 1
        FROM files f
        WHERE f.folder_uuid = "FolderModel"."uuid" 
          AND f.status != 'DELETED'
      )
      `);

    const results = (await this.folderModel.findAll({
      attributes: ['uuid'],
      where: {
        ...whereClause,
        [Op.and]: existsCondition,
      },
      limit,
      raw: true,
    })) as { uuid: string }[];

    return results.map((folder) => folder.uuid);
  }

  async markChildFoldersAsRemoved(
    parentUuids: string[],
  ): Promise<{ updatedCount: number }> {
    const deletedDate = new Date();
    const [updatedCount] = await this.folderModel.update(
      {
        removed: true,
        removedAt: deletedDate,
        deleted: true,
        deletedAt: deletedDate,
        updatedAt: deletedDate,
      },
      {
        where: {
          parentUuid: { [Op.in]: parentUuids },
          removed: false,
        },
      },
    );

    return { updatedCount };
  }

  async getLastDeletedFolder(userId: number): Promise<Folder | null> {
    const lastDeletedFolder = await this.folderModel.findOne({
      where: {
        userId,
        removed: true,
      },
      limit: 1,
      order: [['updated_at', 'DESC']],
    });

    return lastDeletedFolder ? this.toDomain(lastDeletedFolder) : null;
  }

  async getUuidOfFoldersWithNotDeletedChildrenByUser(
    userId: number,
    untilDate: Date,
    limit: number,
  ): Promise<{ uuid: string }[]> {
    const uuids = (await this.folderModel.sequelize.query(
      `
        SELECT uuid 
        FROM folders parent
        WHERE parent.removed = true
        AND parent.user_id=:userId
        AND parent.updated_at <= :untilDate
          AND EXISTS (
            SELECT 1
            FROM folders children
            WHERE parent.id = children.parent_id
              AND children.removed = false
          )
        LIMIT :limit;
      `,
      {
        replacements: { untilDate, userId, limit },
        type: QueryTypes.SELECT,
      },
    )) as { uuid: string }[];

    return uuids;
  }

  async getUuidOfFoldersWithNotDeletedFilesByUser(
    userId: number,
    untilDate: Date,
    limit: number,
  ): Promise<{ uuid: string }[]> {
    const uuids = (await this.folderModel.sequelize.query(
      `
        SELECT uuid 
        FROM folders parent
        WHERE parent.removed = true
        AND parent.user_id=:userId
        AND parent.updated_at <= :untilDate
          AND EXISTS(
          SELECT 1
          FROM files f
          WHERE f.folder_uuid = parent.uuid
            AND f.status != 'DELETED'
        )
        LIMIT :limit;
      `,
      {
        replacements: { untilDate, userId, limit },
        type: QueryTypes.SELECT,
      },
    )) as { uuid: string }[];

    return uuids;
  }

  async getFolderByPath(
    userId: Folder['id'],
    path: string,
    rootFolderUuid: Folder['uuid'],
  ): Promise<Folder | null> {
    return withQueryTimeout(
      this.folderModel.sequelize,
      3000,
      async (transaction) => {
        const [folder] = await this.folderModel.sequelize.query(
          'SELECT * FROM get_folder_by_path (:userId, :path, :rootFolderUuid)',
          {
            replacements: { userId, path, rootFolderUuid },
            transaction,
            model: this.folderModel,
            mapToModel: true,
          },
        );

        return folder ? this.toDomain(folder) : null;
      },
    );
  }

  private favoriteInclude(favoriteUserUuid?: FavoriteAttributes['userId']) {
    if (!favoriteUserUuid) {
      return [];
    }
    return [
      {
        separate: true,
        model: FavoriteModel,
        where: {
          userId: favoriteUserUuid,
          itemType: FavoriteItemType.Folder,
        },
        required: false,
      },
    ];
  }

  private toDomain(model: FolderModel): Folder {
    const buildUser = (userData: UserModel | null) =>
      userData ? User.build(userData) : null;

    return Folder.build({
      ...model.toJSON(),
      parent: model.parent ? Folder.build(model.parent) : null,
      user: buildUser(model.user || model.workspaceUser?.creator),
      isFavorite: model.favorites ? model.favorites.length > 0 : undefined,
    });
  }
}
