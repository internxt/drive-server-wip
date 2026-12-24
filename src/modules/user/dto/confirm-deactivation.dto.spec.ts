import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { randomBytes } from 'node:crypto';
import { ConfirmAccountDeactivationDto } from './confirm-deactivation.dto';

describe('Account deactivation confirmation', () => {
  const validToken = randomBytes(256).toString('hex');

  it('When the token is the one sent by email, then it is accepted', async () => {
    const dto = plainToInstance(ConfirmAccountDeactivationDto, {
      token: validToken,
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });

  it.each([
    ['has invalid characters', `${validToken.slice(1)}/`],
    ['is too long', `${validToken}a`],
    ['is in uppercase', 'A'.repeat(512)],
    ['is too short', validToken.slice(1)],
    ['ends with a line break', `${validToken}\n`],
    ['is empty', ''],
    ['is not a text', { $ne: null }],
  ])('When the token %s, then it is rejected', async (_case, token) => {
    const dto = plainToInstance(ConfirmAccountDeactivationDto, { token });

    const errors = await validate(dto);

    expect(errors).toHaveLength(1);
    expect(errors[0].property).toBe('token');
  });
});
