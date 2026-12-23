import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { v4 } from 'uuid';
import { GetPublicDownloadLinksDto } from './get-public-download-links.dto';

describe('Public download links request', () => {
  const isValid = async (fileUuids: string[], type = 'file') => {
    const dto = plainToInstance(GetPublicDownloadLinksDto, { type, fileUuids });
    return (await validate(dto)).length === 0;
  };
  const uuids = (length: number) => Array.from({ length }, () => v4());

  it('When between 1 and 50 files are requested, then it is accepted', async () => {
    expect(await isValid(uuids(1))).toBe(true);
    expect(await isValid(uuids(50), 'thumbnail')).toBe(true);
  });

  it('When the files or the type are not valid, then it is rejected', async () => {
    expect(await isValid([])).toBe(false);
    expect(await isValid(uuids(51))).toBe(false);
    expect(await isValid(['not-a-uuid'])).toBe(false);
    expect(await isValid(uuids(1), 'folder')).toBe(false);
  });

  it('When uuids are sent in uppercase, then they are accepted in lowercase', async () => {
    const uuid = v4();

    const dto = plainToInstance(GetPublicDownloadLinksDto, {
      type: 'file',
      fileUuids: [uuid.toUpperCase()],
    });

    expect(await validate(dto)).toHaveLength(0);
    expect(dto.fileUuids).toEqual([uuid]);
  });

  it('When the files are not a list of texts, then it is rejected', async () => {
    const dto = plainToInstance(GetPublicDownloadLinksDto, {
      type: 'file',
      fileUuids: [1, null],
    });

    expect(await validate(dto)).not.toHaveLength(0);
  });
});
