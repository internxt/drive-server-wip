import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { v4 } from 'uuid';
import {
  FolderFilesCursorDto,
  GetFolderContentFilesCursorDto,
} from '../../modules/folder/dto/get-folder-content-files-cursor.dto';
import {
  FolderFoldersCursorDto,
  GetFolderContentFoldersCursorDto,
} from '../../modules/folder/dto/get-folder-content-folders-cursor.dto';
import { SortOrder } from '../order.type';
import { decodeCursor, encodeCursor } from '../utils/cursor.util';

const COLUMN_LENGTH = 650;

const createCursor = (lastValue: string) => ({
  lastUuid: v4(),
  order: SortOrder.DESC,
  lastValue,
});

describe.each([
  {
    queryDto: GetFolderContentFilesCursorDto,
    tokenDto: FolderFilesCursorDto,
  },
  {
    queryDto: GetFolderContentFoldersCursorDto,
    tokenDto: FolderFoldersCursorDto,
  },
])('Cursor pagination - $queryDto.name', ({ queryDto, tokenDto }) => {
  const validateQuery = (cursor: string) =>
    validate(plainToInstance(queryDto, { cursor }));

  it.each([
    { name: 'a 128-character name', lastValue: 'a'.repeat(128) },
    { name: 'a max-length ASCII name', lastValue: 'a'.repeat(COLUMN_LENGTH) },
    {
      name: 'a max-length name of 4-byte characters',
      lastValue: '😀'.repeat(COLUMN_LENGTH),
    },
    {
      name: 'a max-length name of escaped control characters',
      lastValue: '\u0001'.repeat(COLUMN_LENGTH),
    },
  ])(
    'When the cursor was generated from $name, then it is accepted and decoded',
    async ({ lastValue }) => {
      const cursor = createCursor(lastValue);
      const token = encodeCursor(cursor);

      expect(await validateQuery(token)).toHaveLength(0);
      expect(decodeCursor(tokenDto, token)).toEqual(cursor);
    },
  );

  it('When the cursor is longer than any cursor the API can generate, then it is rejected', async () => {
    const token = encodeCursor(
      createCursor('\u0001'.repeat(COLUMN_LENGTH + 1)),
    );

    const errors = await validateQuery(token);

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('cursor');
    expect(errors[0].constraints).toHaveProperty('maxLength');
  });

  it('When the decoded value is longer than the name column, then the cursor is invalid', () => {
    const token = encodeCursor(createCursor('a'.repeat(COLUMN_LENGTH + 1)));

    expect(decodeCursor(tokenDto, token)).toBeNull();
  });
});
