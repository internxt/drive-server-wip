import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { v4 } from 'uuid';
import { GetThumbnailsDto } from './get-thumbnails.dto';

describe('Requesting the thumbnails of several files', () => {
  const validateFileUuids = (fileUuids: unknown) =>
    validate(plainToInstance(GetThumbnailsDto, { fileUuids }));

  const createUuids = (length: number) => Array.from({ length }, () => v4());

  it.each([1, 50])(
    'When %i files are requested, then the request is valid',
    async (count) => {
      const fileUuids = createUuids(count);

      const errors = await validateFileUuids(fileUuids);

      expect(errors).toHaveLength(0);
    },
  );

  it.each([0, 51])(
    'When %i files are requested, then the request is rejected',
    async (count) => {
      const fileUuids = createUuids(count);

      const errors = await validateFileUuids(fileUuids);

      expect(errors).toHaveLength(1);
    },
  );

  it.each([
    ['one of the uuids is not valid', [v4(), 'not-a-uuid']],
    ['the uuids are not a list', v4()],
    ['the uuids are missing', undefined],
  ])('When %s, then the request is rejected', async (_case, fileUuids) => {
    const errors = await validateFileUuids(fileUuids);

    expect(errors).toHaveLength(1);
  });
});
