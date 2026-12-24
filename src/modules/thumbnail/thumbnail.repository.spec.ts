import { Test, type TestingModule } from '@nestjs/testing';
import { getModelToken } from '@nestjs/sequelize';
import { SequelizeThumbnailRepository } from './thumbnail.repository';
import { ThumbnailModel } from './thumbnail.model';
import { createMock } from '@golevelup/ts-jest';
import { v4 } from 'uuid';
import { FileStatus } from '../file/file.domain';

describe('SequelizeThumbnailRepository', () => {
  let repository: SequelizeThumbnailRepository;
  let thumbnailModel: typeof ThumbnailModel;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [SequelizeThumbnailRepository],
    })
      .useMocker(() => createMock())
      .compile();

    repository = module.get<SequelizeThumbnailRepository>(
      SequelizeThumbnailRepository,
    );
    thumbnailModel = module.get<typeof ThumbnailModel>(
      getModelToken(ThumbnailModel),
    );
  });

  describe('findById', () => {
    it('When id exists then return the corresponding thumbnail', async () => {
      const mockThumbnail = {
        id: 1,
        fileUuid: v4(),
      };
      jest
        .spyOn(thumbnailModel, 'findByPk')
        .mockResolvedValue(mockThumbnail as any);

      const result = await repository.findById(1);

      expect(result).toEqual(
        expect.objectContaining({
          id: 1,
          fileUuid: mockThumbnail.fileUuid,
        }),
      );
      expect(thumbnailModel.findByPk).toHaveBeenCalledWith(1);
    });

    it('When id does not exist then return null', async () => {
      jest.spyOn(thumbnailModel, 'findByPk').mockResolvedValue(null);

      const result = await repository.findById(999);

      expect(result).toBeNull();
      expect(thumbnailModel.findByPk).toHaveBeenCalledWith(999);
    });
  });

  describe('findByFileUuid', () => {
    it('When fileUuid exists then return the corresponding thumbnail', async () => {
      const mockThumbnail = {
        id: 1,
        fileUuid: 'test-uuid',
      } as ThumbnailModel;
      jest.spyOn(thumbnailModel, 'findOne').mockResolvedValue(mockThumbnail);

      const result = await repository.findByFileUuid('test-uuid');

      expect(result).toEqual(
        expect.objectContaining({ id: 1, fileUuid: 'test-uuid' }),
      );
      expect(thumbnailModel.findOne).toHaveBeenCalledWith({
        where: { file_uuid: 'test-uuid' },
      });
    });

    it('When fileUuid does not exist then return null', async () => {
      jest.spyOn(thumbnailModel, 'findOne').mockResolvedValue(null);

      const result = await repository.findByFileUuid('non-existent-uuid');

      expect(result).toBeNull();
      expect(thumbnailModel.findOne).toHaveBeenCalledWith({
        where: { file_uuid: 'non-existent-uuid' },
      });
    });
  });

  describe('create', () => {
    it('When valid data is provided then create and return the thumbnail', async () => {
      const newThumbnail = { fileUuid: 'test-uuid', type: 'image' } as any;
      const mockThumbnail = { id: 1, ...newThumbnail } as ThumbnailModel;
      jest.spyOn(thumbnailModel, 'create').mockResolvedValue(mockThumbnail);

      const result = await repository.create(newThumbnail);

      expect(result).toEqual(
        expect.objectContaining({ id: 1, fileUuid: 'test-uuid' }),
      );
      expect(thumbnailModel.create).toHaveBeenCalledWith(newThumbnail);
    });
  });

  describe('update', () => {
    it('When valid data is provided then update the thumbnail', async () => {
      const updateData = { type: 'video' };
      const where = { id: 1 };
      jest.spyOn(thumbnailModel, 'update').mockResolvedValue([1]);

      await repository.update(updateData, where);

      expect(thumbnailModel.update).toHaveBeenCalledWith(updateData, {
        where,
      });
    });
  });

  describe('deleteById', () => {
    it('When id exists then delete the thumbnail', async () => {
      jest.spyOn(thumbnailModel, 'destroy').mockResolvedValue(1);

      await repository.deleteById(1);

      expect(thumbnailModel.destroy).toHaveBeenCalledWith({
        where: { id: 1 },
      });
    });
  });

  describe('deleteBy', () => {
    it('When condition matches then delete the thumbnails', async () => {
      const where = { fileUuid: 'test-uuid' };
      jest.spyOn(thumbnailModel, 'destroy').mockResolvedValue(1);

      await repository.deleteBy(where);

      expect(thumbnailModel.destroy).toHaveBeenCalledWith({ where });
    });
  });

  describe('Finding the thumbnails of the files owned by a user', () => {
    it('When several files are given, then only thumbnails of existing files of the user are searched, in one query', async () => {
      const userId = 1;
      const fileUuids = [v4(), v4()];
      jest
        .spyOn(thumbnailModel, 'findAll')
        .mockResolvedValue(fileUuids.map((fileUuid) => ({ fileUuid })) as any);

      const result = await repository.findLatestByOwnedFiles(userId, fileUuids);

      expect(result.map(({ fileUuid }) => fileUuid)).toEqual(fileUuids);
      expect(thumbnailModel.findAll).toHaveBeenCalledTimes(1);
      expect(thumbnailModel.findAll).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { fileUuid: fileUuids },
          include: [
            expect.objectContaining({
              required: true,
              where: { userId, status: FileStatus.EXISTS },
            }),
          ],
        }),
      );
    });
  });

  describe('findByFileUuids', () => {
    it('When several files are given, then their thumbnails are found in one query', async () => {
      const fileUuids = [v4(), v4()];
      jest
        .spyOn(thumbnailModel, 'findAll')
        .mockResolvedValue(fileUuids.map((fileUuid) => ({ fileUuid })) as any);

      const result = await repository.findByFileUuids(fileUuids);

      expect(result.map(({ fileUuid }) => fileUuid)).toEqual(fileUuids);
      expect(thumbnailModel.findAll).toHaveBeenCalledTimes(1);
      expect(thumbnailModel.findAll).toHaveBeenCalledWith({
        where: { fileUuid: fileUuids },
      });
    });
  });
});
