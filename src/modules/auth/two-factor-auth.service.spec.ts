import { TwoFactorAuthService } from './two-factor-auth.service';
import {
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';
import * as speakeasy from 'speakeasy';
import * as qrcode from 'qrcode';
import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import { type RedisService } from '../../externals/redis/redis.service';
import { type MailerService } from '../../externals/mailer/mailer.service';
import { type CryptoService } from '../../externals/crypto/crypto.service';
import { type UserUseCases } from '../user/user.usecase';
import { newUser } from '../../../test/fixtures';
import { v4 } from 'uuid';

jest.mock('qrcode', () => ({
  toDataURL: jest.fn(),
}));

describe('TwoFactorAuthService', () => {
  let service: TwoFactorAuthService;
  let redisService: DeepMocked<RedisService>;
  let userUseCases: DeepMocked<UserUseCases>;
  let mailerService: DeepMocked<MailerService>;
  let cryptoService: DeepMocked<CryptoService>;
  let redisClient: {
    get: jest.Mock;
    set: jest.Mock;
    del: jest.Mock;
  };
  const userUuid = v4();
  const pendingKey = `tfa:pending-secrets:${userUuid}`;

  beforeEach(async () => {
    redisClient = {
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      del: jest.fn(),
    };
    redisService = createMock<RedisService>();
    redisService.getClient.mockResolvedValue(redisClient as any);
    userUseCases = createMock<UserUseCases>();
    mailerService = createMock<MailerService>();
    cryptoService = createMock<CryptoService>();
    service = new TwoFactorAuthService(
      redisService,
      userUseCases,
      mailerService,
      cryptoService,
    );
    (qrcode.toDataURL as jest.Mock).mockReset();
  });

  it('When the service is instantiated, then it should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('issuePendingSecret', () => {
    it('When a secret is issued, then it should be added to the recent secrets with an expiry and returned with its QR code', async () => {
      (qrcode.toDataURL as jest.Mock).mockResolvedValueOnce(
        'data:image/png;base64,iVB',
      );

      const result = await service.issuePendingSecret(userUuid);

      expect(result.secret).toMatch(/^[A-Z2-7]+$/);
      expect(result.qrCode).toBe('data:image/png;base64,iVB');
      expect(qrcode.toDataURL).toHaveBeenCalledWith(
        `otpauth://totp/Internxt?secret=${result.secret}`,
      );
      expect(redisClient.set).toHaveBeenCalledWith(
        pendingKey,
        JSON.stringify([result.secret]),
        {
          expiration: {
            type: 'PX',
            value: TwoFactorAuthService.PENDING_SECRETS_TTL_MS,
          },
        },
      );
    });

    it('When the maximum of recent secrets is reached, then it should add the new one and drop the oldest', async () => {
      (qrcode.toDataURL as jest.Mock).mockResolvedValueOnce('qr');
      redisClient.get.mockResolvedValueOnce(
        JSON.stringify(['NEWEST', 'MIDDLE', 'OLDEST']),
      );

      const { secret } = await service.issuePendingSecret(userUuid);

      expect(redisClient.get).toHaveBeenCalledWith(pendingKey);
      expect(redisClient.set).toHaveBeenCalledWith(
        pendingKey,
        JSON.stringify([secret, 'NEWEST', 'MIDDLE']),
        {
          expiration: {
            type: 'PX',
            value: TwoFactorAuthService.PENDING_SECRETS_TTL_MS,
          },
        },
      );
    });

    it('When it is called twice, then it should return a different secret each time', async () => {
      (qrcode.toDataURL as jest.Mock).mockResolvedValue('qr');

      const first = await service.issuePendingSecret(userUuid);
      const second = await service.issuePendingSecret(userUuid);

      expect(first.secret).not.toBe(second.secret);
    });

    it('When an error occurs during QR code generation, then it should throw without storing the secret', async () => {
      (qrcode.toDataURL as jest.Mock).mockRejectedValueOnce(new Error());

      await expect(service.issuePendingSecret(userUuid)).rejects.toThrow(
        new InternalServerErrorException(
          'An error occurred while trying to generate two-factor authentication.',
        ),
      );
      expect(redisClient.set).not.toHaveBeenCalled();
    });

    it('When Redis is unavailable, then it should throw', async () => {
      (qrcode.toDataURL as jest.Mock).mockResolvedValueOnce('qr');
      redisService.getClient.mockRejectedValueOnce(
        new Error('Failed to establish Redis connection'),
      );

      await expect(service.issuePendingSecret(userUuid)).rejects.toThrow(
        'Failed to establish Redis connection',
      );
    });
  });

  describe('enableTwoFactorAuth', () => {
    const user = newUser({ attributes: { secret_2FA: null } });
    const userPendingKey = `tfa:pending-secrets:${user.uuid}`;

    it('When the code comes from an issued secret, then it should store that secret, notify the user and clear the issued secrets', async () => {
      const issued = speakeasy.generateSecret({ length: 10 }).base32;
      const other = speakeasy.generateSecret({ length: 10 }).base32;
      const code = speakeasy.totp({ secret: issued, encoding: 'base32' });
      redisClient.get.mockResolvedValueOnce(JSON.stringify([other, issued]));

      await service.enableTwoFactorAuth(user, code);

      expect(cryptoService.decryptText).not.toHaveBeenCalled();
      expect(redisClient.get).toHaveBeenCalledWith(userPendingKey);
      expect(userUseCases.updateByUuid).toHaveBeenCalledWith(user.uuid, {
        secret_2FA: issued,
      });
      expect(mailerService.sendTwoFactorAuthEnabledEmail).toHaveBeenCalledWith(
        user.email,
      );
      expect(redisClient.del).toHaveBeenCalledWith(userPendingKey);
    });

    it('When the password sent is wrong, then it should throw before looking at the code', async () => {
      cryptoService.decryptText.mockReturnValueOnce('wrong-hash');

      await expect(
        service.enableTwoFactorAuth(user, '123456', 'encrypted-pass'),
      ).rejects.toThrow(new BadRequestException('Invalid password'));
      expect(redisClient.get).not.toHaveBeenCalled();
      expect(userUseCases.updateByUuid).not.toHaveBeenCalled();
    });

    it('When the password sent is right, then it should enable 2FA', async () => {
      const issued = speakeasy.generateSecret({ length: 10 }).base32;
      const code = speakeasy.totp({ secret: issued, encoding: 'base32' });
      redisClient.get.mockResolvedValueOnce(JSON.stringify([issued]));
      cryptoService.decryptText.mockReturnValueOnce(user.password.toString());

      await service.enableTwoFactorAuth(user, code, 'encrypted-pass');

      expect(cryptoService.decryptText).toHaveBeenCalledWith('encrypted-pass');
      expect(userUseCases.updateByUuid).toHaveBeenCalledWith(user.uuid, {
        secret_2FA: issued,
      });
    });

    it('When the code comes from a secret the server did not issue, then it should throw and not enable 2FA', async () => {
      const issued = speakeasy.generateSecret({ length: 10 }).base32;
      const attackerSecret = speakeasy.generateSecret({ length: 10 }).base32;
      const code = speakeasy.totp({
        secret: attackerSecret,
        encoding: 'base32',
      });
      redisClient.get.mockResolvedValueOnce(JSON.stringify([issued]));

      await expect(service.enableTwoFactorAuth(user, code)).rejects.toThrow(
        new BadRequestException('Invalid 2FA code'),
      );
      expect(userUseCases.updateByUuid).not.toHaveBeenCalled();
      expect(
        mailerService.sendTwoFactorAuthEnabledEmail,
      ).not.toHaveBeenCalled();
      expect(redisClient.del).not.toHaveBeenCalled();
    });

    it('When no secret was issued, then it should throw and not enable 2FA', async () => {
      redisClient.get.mockResolvedValueOnce(null);

      await expect(service.enableTwoFactorAuth(user, '123456')).rejects.toThrow(
        new BadRequestException('Invalid 2FA code'),
      );
      expect(userUseCases.updateByUuid).not.toHaveBeenCalled();
    });

    it('When the notification email fails, then it should still enable 2FA', async () => {
      const issued = speakeasy.generateSecret({ length: 10 }).base32;
      const code = speakeasy.totp({ secret: issued, encoding: 'base32' });
      redisClient.get.mockResolvedValueOnce(JSON.stringify([issued]));
      mailerService.sendTwoFactorAuthEnabledEmail.mockRejectedValueOnce(
        new Error('sendgrid down'),
      );

      await expect(
        service.enableTwoFactorAuth(user, code),
      ).resolves.toBeUndefined();
      expect(userUseCases.updateByUuid).toHaveBeenCalledWith(user.uuid, {
        secret_2FA: issued,
      });
    });

    it('When clearing the issued secrets fails, then it should still enable 2FA and notify the user', async () => {
      const issued = speakeasy.generateSecret({ length: 10 }).base32;
      const code = speakeasy.totp({ secret: issued, encoding: 'base32' });
      redisClient.get.mockResolvedValueOnce(JSON.stringify([issued]));
      redisClient.del.mockRejectedValueOnce(new Error('redis down'));

      await expect(
        service.enableTwoFactorAuth(user, code),
      ).resolves.toBeUndefined();
      expect(mailerService.sendTwoFactorAuthEnabledEmail).toHaveBeenCalledWith(
        user.email,
      );
    });
  });

  describe('assertPasswordMatches', () => {
    const user = newUser();

    it('When the decrypted password matches the stored one, then it should not throw', () => {
      cryptoService.decryptText.mockReturnValueOnce(user.password.toString());

      expect(() =>
        service.assertPasswordMatches(user, 'encrypted-pass'),
      ).not.toThrow();
    });

    it('When the decrypted password does not match, then it should throw', () => {
      cryptoService.decryptText.mockReturnValueOnce('wrong-hash');

      expect(() =>
        service.assertPasswordMatches(user, 'encrypted-pass'),
      ).toThrow(new BadRequestException('Invalid password'));
    });
  });

  describe('disableTwoFactorAuth', () => {
    const user = newUser({ attributes: { secret_2FA: 'SECRET' } });

    it('When 2FA is disabled, then it should clear the secret and notify the user', async () => {
      await service.disableTwoFactorAuth(user);

      expect(userUseCases.updateByUuid).toHaveBeenCalledWith(user.uuid, {
        secret_2FA: null,
      });
      expect(mailerService.sendTwoFactorAuthDisabledEmail).toHaveBeenCalledWith(
        user.email,
      );
    });

    it('When the notification email fails, then it should still disable 2FA', async () => {
      mailerService.sendTwoFactorAuthDisabledEmail.mockRejectedValueOnce(
        new Error('sendgrid down'),
      );

      await expect(service.disableTwoFactorAuth(user)).resolves.toBeUndefined();
      expect(userUseCases.updateByUuid).toHaveBeenCalledWith(user.uuid, {
        secret_2FA: null,
      });
    });
  });

  describe('validateTwoFactorAuthCode', () => {
    it('When a valid code is provided, then it should return true', async () => {
      const secret = speakeasy.generateSecret({ length: 10 }).base32;
      const token = speakeasy.totp({
        secret,
        encoding: 'base32',
      });
      const result = service.validateTwoFactorAuthCode(secret, token);
      expect(result).toBe(true);
    });

    it('When an invalid code is provided, then it should throw', async () => {
      const secret = speakeasy.generateSecret({ length: 10 }).base32;
      jest.spyOn(speakeasy.totp, 'verifyDelta').mockReturnValueOnce(undefined);

      expect(() =>
        service.validateTwoFactorAuthCode(secret, 'invalidCode'),
      ).toThrow(new BadRequestException('Invalid 2FA code'));
    });
  });
});
