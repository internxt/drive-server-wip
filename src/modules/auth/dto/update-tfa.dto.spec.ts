import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { UpdateTfaDto } from './update-tfa.dto';

describe('UpdateTfaDto Validation', () => {
  it('When password and code are provided, then validation should pass', async () => {
    const dto = plainToInstance(UpdateTfaDto, {
      pass: 'encrypted_password',
      code: '123456',
    });

    const errors = await validate(dto);
    expect(errors.length).toBe(0);
  });

  it('When the deprecated key is also provided, then validation should pass', async () => {
    const dto = plainToInstance(UpdateTfaDto, {
      key: 'client_key',
      pass: 'encrypted_password',
      code: '123456',
    });

    const errors = await validate(dto);
    expect(errors.length).toBe(0);
  });

  it('When password is missing, then validation should fail', async () => {
    const dto = plainToInstance(UpdateTfaDto, {
      key: 'client_key',
      code: '123456',
    });

    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toEqual(['pass']);
  });

  it('When password is an empty string, then validation should fail', async () => {
    const dto = plainToInstance(UpdateTfaDto, { pass: '', code: '123456' });

    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toEqual(['pass']);
  });

  it('When code is missing, then validation should fail', async () => {
    const dto = plainToInstance(UpdateTfaDto, { pass: 'encrypted_password' });

    const errors = await validate(dto);
    expect(errors.map((error) => error.property)).toEqual(['code']);
  });
});
