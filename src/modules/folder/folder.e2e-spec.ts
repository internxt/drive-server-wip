import {
  ConflictException,
  HttpStatus,
  type ArgumentsHost,
} from '@nestjs/common';
import { createMock } from '@golevelup/ts-jest';
import { UniqueConstraintError } from 'sequelize';
import { type NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';

import { SequelizeFileRepository } from '../file/file.repository';
import { newFile, newFolder } from '../../../test/fixtures';
import { type File, FileStatus } from '../file/file.domain';
import { SequelizeFolderRepository } from './folder.repository';
import { type Folder, FolderStatus } from './folder.domain';
import { CreateFolderDto } from './dto/create-folder.dto';
import {
  createTestUser,
  type TestUserContext,
} from '../../../test/helpers/user.helper';
import { createTestApp } from '../../../test/helpers/test-app.helper';
import { UniqueConstraintFilter } from '../../common/filters/unique-constraint.filter';
import { SortOrder } from '../../common/order.type';
import { type FileModel } from '../file/file.model';
import { type FolderModel } from './folder.model';

describe('Folder module', () => {
  let app: NestExpressApplication;
  let testUser: TestUserContext;
  let fileRepository: SequelizeFileRepository;
  let folderRepository: SequelizeFolderRepository;

  const DEFAULT_LIMIT = 50;
  const DEFAULT_OFFSET = 0;

  beforeAll(async () => {
    app = await createTestApp();
    fileRepository = app.get(SequelizeFileRepository);
    folderRepository = app.get(SequelizeFolderRepository);
  });

  beforeEach(async () => {
    testUser = await createTestUser(app);
  });

  afterEach(async () => {
    await testUser.cleanup();
  });

  afterAll(async () => {
    await app.close();
  });

  const makeRequest = (method: 'get' | 'post' | 'put', url: string) => {
    return request(app.getHttpServer())
      [method](url)
      .set('Authorization', `bearer ${testUser.token}`);
  };

  describe('POST /folders/ - Creates a folder', () => {
    it('When folder is created succesfully, then it should return the folder as expected', async () => {
      const folderUuid = testUser.rootFolder?.uuid;
      const folderName = 'New folder';
      const createFolderDto = new CreateFolderDto();
      createFolderDto.plainName = folderName;
      createFolderDto.parentFolderUuid = folderUuid;

      const response = await makeRequest('post', '/folders/')
        .send(createFolderDto)
        .expect(HttpStatus.CREATED);
      expect(response.body).toMatchObject({
        plainName: folderName,
        parentUuid: folderUuid,
      });
    });

    it('When users tries to create a folder inside a folder that they do not own, then it should fail', async () => {
      const anotherTestUser = await createTestUser(app);

      const folderName = 'New folder';
      const createFolderDto = new CreateFolderDto();
      createFolderDto.plainName = folderName;
      createFolderDto.parentFolderUuid = anotherTestUser.rootFolder.uuid;

      await makeRequest('post', '/folders/')
        .send(createFolderDto)
        .expect(HttpStatus.NOT_FOUND);
    });

    it('When a folder with the same name already exists in the location, then it should return a conflict', async () => {
      const createFolderDto = {
        plainName: 'Duplicated folder',
        parentFolderUuid: testUser.rootFolder.uuid,
      };
      await makeRequest('post', '/folders/')
        .send(createFolderDto)
        .expect(HttpStatus.CREATED);

      const response = await makeRequest('post', '/folders/')
        .send(createFolderDto)
        .expect(HttpStatus.CONFLICT);

      expect(response.body.message).toBe(
        'A folder with this name already exists in this location',
      );
    });

    it('When the folder with the same name is trashed, then it should be created', async () => {
      const plainName = 'Trashed folder';
      await folderRepository.createWithAttributes(
        newFolder({
          attributes: {
            plainName,
            parentId: testUser.rootFolder.id,
            parentUuid: testUser.rootFolder.uuid,
            userId: testUser.user.id,
            deleted: true,
            deletedAt: new Date(),
          },
        }),
      );

      await makeRequest('post', '/folders/')
        .send({ plainName, parentFolderUuid: testUser.rootFolder.uuid })
        .expect(HttpStatus.CREATED);
    });
  });

  describe('PUT /folders/:uuid/meta - Renames a folder', () => {
    let folderToRename: Folder;
    const siblingName = 'Sibling folder';

    beforeEach(async () => {
      await makeRequest('post', '/folders/')
        .send({
          plainName: siblingName,
          parentFolderUuid: testUser.rootFolder.uuid,
        })
        .expect(HttpStatus.CREATED);
      const response = await makeRequest('post', '/folders/')
        .send({
          plainName: 'Folder to rename',
          parentFolderUuid: testUser.rootFolder.uuid,
        })
        .expect(HttpStatus.CREATED);
      folderToRename = response.body;
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('When a folder is renamed to the name of a sibling, then it should return a conflict', async () => {
      const response = await makeRequest(
        'put',
        `/folders/${folderToRename.uuid}/meta`,
      )
        .send({ plainName: siblingName })
        .expect(HttpStatus.CONFLICT);

      expect(response.body.message).toBe(
        'A folder with this name already exists in this location',
      );
    });

    it('When the duplicate check misses the sibling, then the unique index should still return a conflict', async () => {
      jest
        .spyOn(folderRepository, 'findByParentUuid')
        .mockResolvedValueOnce([]);

      const response = await makeRequest(
        'put',
        `/folders/${folderToRename.uuid}/meta`,
      )
        .send({ plainName: siblingName })
        .expect(HttpStatus.CONFLICT);

      expect(response.body.message).toBe(
        'A folder with this name already exists in this location',
      );
    });
  });

  describe('GET /folders/content/:uuid/files - Gets files in folder by folder UUID', () => {
    let file: File;
    beforeEach(async () => {
      const fileAttributes = newFile({
        attributes: {
          folderId: testUser.rootFolder?.id,
          folderUuid: testUser.rootFolder?.uuid,
          userId: testUser.user.id,
        },
      });
      file = await fileRepository.create(fileAttributes);
    });

    afterEach(async () => {
      await fileRepository.destroyFile({ uuid: file.uuid });
    });

    it('When successful, it returns files with valid params', async () => {
      const folderUuid = testUser.rootFolder?.uuid;

      const response = await makeRequest(
        'get',
        `/folders/content/${folderUuid}/files`,
      )
        .query({ limit: DEFAULT_LIMIT, offset: DEFAULT_OFFSET })
        .expect(HttpStatus.OK);
      expect(response.body).toHaveProperty('files');
      expect(response.body.files.length).toBe(1);
      expect(response.body.files[0]).toMatchObject({
        uuid: file.uuid,
        folderId: file.folderId,
        folderUuid: file.folderUuid,
        userId: file.userId,
        size: file.size,
        type: file.type,
        name: file.plainName,
        plainName: file.plainName,
        status: FileStatus.EXISTS,
      });
    });

    it('When user does not match the folder owner, then it should return nothing', async () => {
      const anotherTestUser = await createTestUser(app);
      const folderUuid = testUser.rootFolder?.uuid;

      const response = await request(app.getHttpServer())
        .get(`/folders/content/${folderUuid}/files`)
        .query({ limit: DEFAULT_LIMIT, offset: DEFAULT_OFFSET })
        .set('Authorization', `bearer ${anotherTestUser.token}`);
      await anotherTestUser.cleanup();

      expect(response.body).toHaveProperty('files');
      expect(response.body.files.length).toBe(0);
    });

    it('When query params are invalid, it returns 400', async () => {
      const folderUuid = testUser.rootFolder?.uuid;
      await makeRequest('get', `/folders/content/${folderUuid}/files`)
        .query({ limit: 'invalid', offset: 'invalid' })
        .expect(HttpStatus.BAD_REQUEST);
    });
  });

  describe('GET /folders/content/:uuid/folders - Gets folders in folder by folder UUID', () => {
    let folder: Folder;

    beforeEach(async () => {
      const folderAttributes = newFolder({
        attributes: {
          parentId: testUser.rootFolder?.id,
          parentUuid: testUser.rootFolder?.uuid,
          userId: testUser.user.id,
        },
      });
      folder = await folderRepository.createWithAttributes(folderAttributes);
    });

    afterEach(async () => {
      await folderRepository.deleteById(folder.id);
    });

    it('When successful, it returns folders with valid params', async () => {
      const folderUuid = testUser.rootFolder?.uuid;

      const response = await makeRequest(
        'get',
        `/folders/content/${folderUuid}/folders`,
      )
        .query({ limit: DEFAULT_LIMIT, offset: DEFAULT_OFFSET })
        .expect(HttpStatus.OK);

      expect(response.body).toHaveProperty('folders');
      expect(response.body.folders.length).toBe(1);
      expect(response.body.folders[0]).toMatchObject({
        uuid: folder.uuid,
        plainName: folder.plainName,
        status: FolderStatus.EXISTS,
      });
    });

    it('When the user lists the subfolders of a folder of another user, then nothing is returned', async () => {
      const anotherTestUser = await createTestUser(app);
      const folderUuid = testUser.rootFolder?.uuid;

      const response = await request(app.getHttpServer())
        .get(`/folders/content/${folderUuid}/folders`)
        .query({ limit: DEFAULT_LIMIT, offset: DEFAULT_OFFSET })
        .set('Authorization', `bearer ${anotherTestUser.token}`);
      await anotherTestUser.cleanup();

      expect(response.status).toBe(HttpStatus.OK);
      expect(response.body.folders.length).toBe(0);
    });
  });

  describe('GET /folders/v2/content/:uuid - Cursor pagination with long names', () => {
    const PAGE_SIZE = 50;
    const FILENAME_MAX_LENGTH = 255;

    const longNames = Array.from({ length: PAGE_SIZE + 1 }, (_, index) =>
      `${index} `.padEnd(FILENAME_MAX_LENGTH, 'x'),
    );

    const getPage = (items: 'files' | 'folders', cursor?: string) =>
      makeRequest(
        'get',
        `/folders/v2/content/${testUser.rootFolder.uuid}/${items}`,
      ).query({ limit: PAGE_SIZE, cursor });

    it('When a page of files ends in a long name, then its cursor fetches the remaining files', async () => {
      const files = await Promise.all(
        longNames.map((plainName) =>
          fileRepository.create(
            newFile({
              attributes: {
                plainName,
                folderId: testUser.rootFolder.id,
                folderUuid: testUser.rootFolder.uuid,
                userId: testUser.user.id,
              },
            }),
          ),
        ),
      );

      const firstPage = await getPage('files').expect(HttpStatus.OK);
      const secondPage = await getPage(
        'files',
        firstPage.body.nextCursor,
      ).expect(HttpStatus.OK);

      const listedFiles = [...firstPage.body.files, ...secondPage.body.files];
      expect(listedFiles.map(({ uuid }) => uuid)).toEqual(
        files.map(({ uuid }) => uuid),
      );
      expect(secondPage.body.nextCursor).toBeNull();
    });

    it('When a page of folders ends in a long name, then its cursor fetches the remaining folders', async () => {
      const folders = await Promise.all(
        longNames.map((plainName) =>
          folderRepository.createWithAttributes(
            newFolder({
              attributes: {
                plainName,
                parentId: testUser.rootFolder.id,
                parentUuid: testUser.rootFolder.uuid,
                userId: testUser.user.id,
              },
            }),
          ),
        ),
      );

      const firstPage = await getPage('folders').expect(HttpStatus.OK);
      const secondPage = await getPage(
        'folders',
        firstPage.body.nextCursor,
      ).expect(HttpStatus.OK);

      const listedFolders = [
        ...firstPage.body.folders,
        ...secondPage.body.folders,
      ];
      expect(listedFolders.map(({ uuid }) => uuid)).toEqual(
        folders.map(({ uuid }) => uuid),
      );
      expect(secondPage.body.nextCursor).toBeNull();
    });
  });

  describe('v1 content by name: ad hoc page lookup matches offset pagination', () => {
    describe('Files', () => {
      let where: Partial<Record<keyof File, any>>;

      beforeEach(() => {
        where = {
          folderUuid: testUser.rootFolder.uuid,
          status: FileStatus.EXISTS,
          userId: testUser.user.id,
        };
      });

      const createFiles = (files: Array<{ plainName: string; type: string }>) =>
        Promise.all(
          files.map((attributes) =>
            fileRepository.create(
              newFile({
                attributes: {
                  ...attributes,
                  folderId: testUser.rootFolder.id,
                  folderUuid: testUser.rootFolder.uuid,
                  userId: testUser.user.id,
                },
              }),
            ),
          ),
        );

      const getBothPages = async (
        limit: number,
        offset: number,
        order: SortOrder,
      ) => {
        const sort: Array<[keyof FileModel, string]> = [['plainName', order]];
        const optimizedPage = await fileRepository[
          'findV1FolderContentPageByName'
        ](where, limit, offset, sort, []);
        const offsetPage = await fileRepository['findPageByOffset'](
          where,
          limit,
          offset,
          sort,
          [],
        );
        return {
          optimizedPage: optimizedPage.map(({ uuid }) => uuid),
          offsetPage: offsetPage.map(({ uuid }) => uuid),
        };
      };

      it.each([SortOrder.ASC, SortOrder.DESC])(
        'When a page starts between files with the same name (%s), then it matches the offset query',
        async (order) => {
          await createFiles([
            { plainName: 'a', type: 'txt' },
            { plainName: 'file 2', type: 'jpg' },
            { plainName: 'file 2', type: 'png' },
            { plainName: 'file 10', type: 'jpg' },
          ]);

          const { optimizedPage, offsetPage } = await getBothPages(2, 2, order);

          expect(optimizedPage).toEqual(offsetPage);
        },
      );

      it('When the page has files without type, then it matches the offset query', async () => {
        await createFiles([
          { plainName: 'a', type: 'txt' },
          { plainName: 'notes', type: 'md' },
          { plainName: 'notes', type: null },
          { plainName: 'z', type: 'txt' },
        ]);

        const { optimizedPage, offsetPage } = await getBothPages(
          2,
          1,
          SortOrder.ASC,
        );

        expect(optimizedPage).toEqual(offsetPage);
      });

      it('When the page has files without name, then it matches the offset query', async () => {
        await createFiles([
          { plainName: 'a', type: 'txt' },
          { plainName: 'b', type: 'txt' },
          { plainName: null, type: 'txt' },
        ]);

        const { optimizedPage, offsetPage } = await getBothPages(
          2,
          1,
          SortOrder.ASC,
        );

        expect(optimizedPage).toEqual(offsetPage);
      });

      it('When the page is past the end of the folder, then no files are returned', async () => {
        await createFiles([{ plainName: 'a', type: 'txt' }]);

        const { optimizedPage, offsetPage } = await getBothPages(
          2,
          10,
          SortOrder.ASC,
        );

        expect(optimizedPage).toEqual([]);
        expect(offsetPage).toEqual([]);
      });
    });

    describe('Folders', () => {
      let where: Partial<Record<keyof Folder, any>>;

      beforeEach(() => {
        where = {
          parentUuid: testUser.rootFolder.uuid,
          deleted: false,
          removed: false,
          userId: testUser.user.id,
        };
      });

      const createSubfolders = (plainNames: string[]) =>
        Promise.all(
          plainNames.map((plainName) =>
            folderRepository.createWithAttributes(
              newFolder({
                attributes: {
                  plainName,
                  parentId: testUser.rootFolder.id,
                  parentUuid: testUser.rootFolder.uuid,
                  userId: testUser.user.id,
                },
              }),
            ),
          ),
        );

      const getBothPages = async (
        limit: number,
        offset: number,
        order: SortOrder,
      ) => {
        const sort: Array<[keyof FolderModel, string]> = [['plainName', order]];
        const optimizedPage = await folderRepository[
          'findV1FolderContentPageByName'
        ](where, limit, offset, sort, []);
        const offsetPage = await folderRepository['findPageByOffset'](
          where,
          limit,
          offset,
          sort,
          [],
        );
        return {
          optimizedPage: optimizedPage.map(({ uuid }) => uuid),
          offsetPage: offsetPage.map(({ uuid }) => uuid),
        };
      };

      it.each([SortOrder.ASC, SortOrder.DESC])(
        'When a page has numeric names (%s), then it matches the offset query',
        async (order) => {
          await createSubfolders(['1', '2', '10', 'a']);

          const { optimizedPage, offsetPage } = await getBothPages(2, 1, order);

          expect(optimizedPage).toEqual(offsetPage);
        },
      );

      it('When the page has subfolders without name, then it matches the offset query', async () => {
        await createSubfolders(['a', 'b', null]);

        const { optimizedPage, offsetPage } = await getBothPages(
          2,
          1,
          SortOrder.ASC,
        );

        expect(optimizedPage).toEqual(offsetPage);
      });
    });
  });

  describe('POST /folders/content/:uuid/files/existence', () => {
    let file: File;

    beforeEach(async () => {
      file = await fileRepository.create(
        newFile({
          attributes: {
            folderId: testUser.rootFolder?.id,
            folderUuid: testUser.rootFolder?.uuid,
            userId: testUser.user.id,
          },
        }),
      );
    });

    afterEach(async () => {
      await fileRepository.destroyFile({ uuid: file.uuid });
    });

    it('When the user checks a file that exists in their folder, then the file is returned', async () => {
      const folderUuid = testUser.rootFolder?.uuid;
      const body = { files: [{ plainName: file.plainName, type: file.type }] };

      const response = await makeRequest(
        'post',
        `/folders/content/${folderUuid}/files/existence`,
      )
        .send(body)
        .expect(HttpStatus.CREATED);

      expect(response.body.existentFiles).toHaveLength(1);
      expect(response.body.existentFiles[0]).toMatchObject({
        uuid: file.uuid,
        plainName: file.plainName,
        status: FileStatus.EXISTS,
      });
    });

    it('When the user checks files in a folder of another user, then an error is thrown', async () => {
      const anotherTestUser = await createTestUser(app);
      const folderUuid = testUser.rootFolder?.uuid;
      const body = { files: [{ plainName: file.plainName, type: file.type }] };

      const response = await request(app.getHttpServer())
        .post(`/folders/content/${folderUuid}/files/existence`)
        .set('Authorization', `bearer ${anotherTestUser.token}`)
        .send(body);
      await anotherTestUser.cleanup();

      expect(response.status).toBe(HttpStatus.FORBIDDEN);
    });
  });

  describe('GET /folders/:id/metadata', () => {
    it('When the user requests the metadata of their own folder, then it is returned', async () => {
      const folderId = testUser.rootFolder?.id;

      const response = await makeRequest(
        'get',
        `/folders/${folderId}/metadata`,
      ).expect(HttpStatus.OK);

      expect(response.body).toMatchObject({
        id: folderId,
        uuid: testUser.rootFolder?.uuid,
        plainName: testUser.rootFolder?.plainName,
        status: FolderStatus.EXISTS,
      });
    });

    it('When the user requests the metadata of a folder of another user, then it is not found', async () => {
      const anotherTestUser = await createTestUser(app);
      const folderId = testUser.rootFolder?.id;

      const response = await request(app.getHttpServer())
        .get(`/folders/${folderId}/metadata`)
        .set('Authorization', `bearer ${anotherTestUser.token}`);
      await anotherTestUser.cleanup();

      expect(response.status).toBe(HttpStatus.NOT_FOUND);
    });
  });

  describe('GET /folders/:uuid/size', () => {
    it('When the user requests the size of their own folder, then the size is returned', async () => {
      const file = await fileRepository.create(
        newFile({
          attributes: {
            folderId: testUser.rootFolder?.id,
            folderUuid: testUser.rootFolder?.uuid,
            userId: testUser.user.id,
            size: BigInt(100),
          },
        }),
      );

      const response = await makeRequest(
        'get',
        `/folders/${testUser.rootFolder?.uuid}/size`,
      );

      expect(response.status).toBe(HttpStatus.OK);
      expect(Number(response.body.size)).toBe(Number(file.size));
    });

    it('When the user requests the size of a folder of another user, then it is not found', async () => {
      const anotherTestUser = await createTestUser(app);

      const response = await request(app.getHttpServer())
        .get(`/folders/${testUser.rootFolder?.uuid}/size`)
        .set('Authorization', `bearer ${anotherTestUser.token}`);
      await anotherTestUser.cleanup();

      expect(response.status).toBe(HttpStatus.NOT_FOUND);
    });
  });

  describe('Folder unique constraint', () => {
    it('When a folder with a duplicated name is inserted, then the violated constraint is mapped to a conflict', async () => {
      const folderAttributes = newFolder({
        attributes: {
          parentId: testUser.rootFolder?.id,
          parentUuid: testUser.rootFolder?.uuid,
          userId: testUser.user.id,
        },
      });
      await folderRepository.createWithAttributes(folderAttributes);

      const duplicatedFolder = newFolder({
        attributes: {
          name: folderAttributes.name,
          plainName: folderAttributes.plainName,
          parentId: testUser.rootFolder?.id,
          parentUuid: testUser.rootFolder?.uuid,
          userId: testUser.user.id,
        },
      });

      const error = await folderRepository
        .createWithAttributes(duplicatedFolder)
        .then(() => null)
        .catch((err) => err);

      expect(error).toBeInstanceOf(UniqueConstraintError);
      expect(() =>
        new UniqueConstraintFilter().catch(error, createMock<ArgumentsHost>()),
      ).toThrow(
        new ConflictException(
          'A folder with this name already exists in this location',
        ),
      );
    });
  });
});
