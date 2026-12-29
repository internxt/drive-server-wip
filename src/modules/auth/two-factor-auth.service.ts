import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import * as speakeasy from 'speakeasy';
import * as qrcode from 'qrcode';
import { RedisService } from '../../externals/redis/redis.service';
import { MailerService } from '../../externals/mailer/mailer.service';
import { CryptoService } from '../../externals/crypto/crypto.service';
import { type User } from '../user/user.domain';
import { UserUseCases } from '../user/user.usecase';

@Injectable()
export class TwoFactorAuthService {
  static readonly PENDING_SECRETS_TTL_MS = 10 * 60 * 1000;
  static readonly MAX_PENDING_SECRETS = 3;
  private static readonly PENDING_SECRETS_KEY_PREFIX = 'tfa:pending-secrets:';

  private readonly logger = new Logger(TwoFactorAuthService.name);

  constructor(
    private readonly redisService: RedisService,
    private readonly userUseCases: UserUseCases,
    private readonly mailerService: MailerService,
    private readonly cryptoService: CryptoService,
  ) {}

  assertPasswordMatches(user: User, encryptedPassword: string): void {
    const decryptedPassword = this.cryptoService.decryptText(encryptedPassword);

    if (user.password.toString() !== decryptedPassword) {
      throw new BadRequestException('Invalid password');
    }
  }

  // The password stays optional until web and mobile send it on enrollment
  async enableTwoFactorAuth(
    user: User,
    code: string,
    encryptedPassword?: string,
  ): Promise<void> {
    if (encryptedPassword) {
      this.assertPasswordMatches(user, encryptedPassword);
    }

    const issuedSecret = await this.findIssuedSecretForCode(user.uuid, code);

    if (!issuedSecret) {
      throw new BadRequestException('Invalid 2FA code');
    }

    await this.userUseCases.updateByUuid(user.uuid, {
      secret_2FA: issuedSecret,
    });

    try {
      await this.mailerService.sendTwoFactorAuthEnabledEmail(user.email);
    } catch (err) {
      this.logger.error(
        `Failed to send 2FA enabled email to user ${user.uuid}: ${(err as Error).message}`,
      );
    }

    try {
      await this.clearPendingSecrets(user.uuid);
    } catch (err) {
      this.logger.warn(
        `Failed to clear pending 2FA secrets for user ${user.uuid}: ${(err as Error).message}`,
      );
    }
  }

  async disableTwoFactorAuth(user: User): Promise<void> {
    await this.userUseCases.updateByUuid(user.uuid, { secret_2FA: null });

    try {
      await this.mailerService.sendTwoFactorAuthDisabledEmail(user.email);
    } catch (err) {
      this.logger.error(
        `Failed to send 2FA disabled email to user ${user.uuid}: ${(err as Error).message}`,
      );
    }
  }

  async issuePendingSecret(
    userUuid: User['uuid'],
  ): Promise<{ secret: string; qrCode: string }> {
    const secret = speakeasy.generateSecret({ length: 10 }).base32;
    const qrCode = await this.generateQrCode(secret);

    const pendingSecrets = [
      secret,
      ...(await this.getPendingSecrets(userUuid)),
    ].slice(0, TwoFactorAuthService.MAX_PENDING_SECRETS);

    const client = await this.redisService.getClient();
    await client.set(
      this.getPendingSecretsKey(userUuid),
      JSON.stringify(pendingSecrets),
      {
        expiration: {
          type: 'PX',
          value: TwoFactorAuthService.PENDING_SECRETS_TTL_MS,
        },
      },
    );

    return { secret, qrCode };
  }

  private async findIssuedSecretForCode(
    userUuid: User['uuid'],
    code: string,
  ): Promise<string | null> {
    const secrets = await this.getPendingSecrets(userUuid);

    return (
      secrets.find((secret) => this.isValidTwoFactorAuthCode(secret, code)) ??
      null
    );
  }

  private async getPendingSecrets(userUuid: User['uuid']): Promise<string[]> {
    const client = await this.redisService.getClient();
    const value = await client.get(this.getPendingSecretsKey(userUuid));

    return value ? JSON.parse(value.toString()) : [];
  }

  private async clearPendingSecrets(userUuid: User['uuid']): Promise<void> {
    const client = await this.redisService.getClient();
    await client.del(this.getPendingSecretsKey(userUuid));
  }

  validateTwoFactorAuthCode(secret: string, code: string) {
    if (!this.isValidTwoFactorAuthCode(secret, code)) {
      throw new BadRequestException('Invalid 2FA code');
    }
    return true;
  }

  private isValidTwoFactorAuthCode(secret: string, code: string): boolean {
    return Boolean(
      speakeasy.totp.verifyDelta({
        secret,
        token: code,
        encoding: 'base32',
        window: 2,
      }),
    );
  }

  private async generateQrCode(base32Secret: string): Promise<string> {
    const url = speakeasy.otpauthURL({
      secret: base32Secret,
      encoding: 'base32',
      label: 'Internxt',
    });
    try {
      return await qrcode.toDataURL(url);
    } catch {
      throw new InternalServerErrorException(
        'An error occurred while trying to generate two-factor authentication.',
      );
    }
  }

  private getPendingSecretsKey(userUuid: User['uuid']): string {
    return `${TwoFactorAuthService.PENDING_SECRETS_KEY_PREFIX}${userUuid}`;
  }
}
