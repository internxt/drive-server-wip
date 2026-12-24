import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { v4 } from 'uuid';
import { SortOrder } from '../order.type';
import { decodeCursor, encodeCursor } from '../utils/cursor.util';
import {
  CursorPageTokenDto,
  CursorPaginationDto,
} from './cursor-pagination.dto';

describe('CursorPaginationDto Validation', () => {
  const PLAIN_NAME_COLUMN_LENGTH = 650;

  const createCursor = (lastValue: string) =>
    encodeCursor({ lastUuid: v4(), order: SortOrder.DESC, lastValue });

  const validateCursor = (cursor: string) =>
    validate(plainToInstance(CursorPaginationDto, { cursor }));

  it.each([
    { type: 'ASCII', character: 'a' },
    { type: 'multi-byte', character: '文' },
    { type: 'JSON escaped', character: '\u0001' },
  ])(
    'When the cursor holds the longest possible name of $type characters, then pass',
    async ({ character }) => {
      const longestName = character.repeat(PLAIN_NAME_COLUMN_LENGTH);
      const cursor = createCursor(longestName);

      const errors = await validateCursor(cursor);

      expect(errors).toHaveLength(0);
      expect(decodeCursor(CursorPageTokenDto, cursor).lastValue).toBe(
        longestName,
      );
    },
  );

  it('When the cursor is longer than any the API can generate, then fail', async () => {
    const errors = await validateCursor('a'.repeat(6000));

    expect(errors).toHaveLength(1);
    expect(errors[0].constraints).toHaveProperty('maxLength');
  });

  it('When the cursor holds a name longer than the column allows, then it is not decoded', () => {
    const cursor = createCursor('a'.repeat(PLAIN_NAME_COLUMN_LENGTH + 1));

    expect(decodeCursor(CursorPageTokenDto, cursor)).toBeNull();
  });
});
