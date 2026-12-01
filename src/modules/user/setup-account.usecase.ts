import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountSetupStatus,
  type AccountSetupAttributes,
} from './account-setup.attributes';
import { BridgeService } from '../../externals/bridge/bridge.service';
import { MailerService } from '../../externals/mailer/mailer.service';
import { SequelizeAccountSetupRepository } from './account-setup.repository';
import { SequelizeUserRepository } from './user.repository';
import { FeatureLimitService } from '../feature-limit/feature-limit.service';
import { PreCreateUserForCheckoutResponseDto } from '../gateway/dto/pre-create-user-for-checkout.dto';
import { type AccountSetup } from './account-setup.domain';
import { PreCreatedUserNotFoundException } from './exception/pre-created-user-not-found.exception';
import { buildAccountSetupUrl } from './account-setup-link';
import { Time } from '../../lib/time';

@Injectable()
export class SetupAccountUseCase {
  private readonly logger = new Logger(SetupAccountUseCase.name);

  constructor(
    private readonly userRepository: SequelizeUserRepository,
    private readonly accountSetupRepository: SequelizeAccountSetupRepository,
    private readonly mailerService: MailerService,
    private readonly networkService: BridgeService,
    private readonly featureLimitService: FeatureLimitService,
  ) {}

  async getOrCreate(
    rawEmail: AccountSetupAttributes['email'],
  ): Promise<PreCreateUserForCheckoutResponseDto> {
    const email = rawEmail.toLowerCase();

    const registeredUser = await this.userRepository.findByUsername(email);
    if (registeredUser) {
      throw new ConflictException('User already registered');
    }

    const accountSetup = await this.accountSetupRepository.findByEmail(email);

    if (accountSetup?.isInProgress()) {
      return { uuid: accountSetup.userUuid, status: accountSetup.status };
    }

    const { uuid } = await this.networkService.createUser(email);

    if (accountSetup) {
      await this.accountSetupRepository.updateByUserUuid(
        accountSetup.userUuid,
        {
          userUuid: uuid,
          status: AccountSetupStatus.AwaitingPayment,
          tierId: null,
        },
      );

      return { uuid, status: AccountSetupStatus.AwaitingPayment };
    }

    const newAccountSetup = await this.accountSetupRepository.findOrCreate({
      userUuid: uuid,
      email,
      status: AccountSetupStatus.AwaitingPayment,
    });

    return { uuid: newAccountSetup.userUuid, status: newAccountSetup.status };
  }

  async get(
    rawEmail: AccountSetupAttributes['email'],
  ): Promise<PreCreateUserForCheckoutResponseDto> {
    const accountSetup = await this.accountSetupRepository.findByEmail(
      rawEmail.toLowerCase(),
    );

    if (!accountSetup) {
      throw new PreCreatedUserNotFoundException();
    }

    return { uuid: accountSetup.userUuid, status: accountSetup.status };
  }

  async sendAccountEmail(
    uuid: AccountSetupAttributes['userUuid'],
    planName?: string,
  ): Promise<void> {
    const accountSetup = await this.accountSetupRepository.findByUserUuid(uuid);

    if (!accountSetup) {
      const registeredUser = await this.userRepository.findByUuid(uuid);
      if (!registeredUser) {
        throw new NotFoundException('User not found');
      }
      return;
    }

    if (!accountSetup.isAwaitingPayment()) {
      return;
    }

    await this.sendAccountSetupEmail(accountSetup, planName);
  }

  async update(
    uuid: string,
    {
      newStorageSpaceBytes,
      newTierId,
      status,
    }: {
      newStorageSpaceBytes?: number;
      newTierId?: string;
      status?: AccountSetupStatus;
    },
  ) {
    const updateData: Partial<
      Pick<AccountSetupAttributes, 'tierId' | 'status'>
    > = {};
    const accountSetup = await this.accountSetupRepository.findByUserUuid(uuid);
    if (!accountSetup) {
      throw new PreCreatedUserNotFoundException();
    }

    if (newTierId !== undefined) {
      const tier = await this.featureLimitService.getTier(newTierId);

      if (!tier) {
        throw new BadRequestException(`Tier with ID ${newTierId} not found`);
      }

      updateData.tierId = newTierId;
    }

    if (status !== undefined) {
      updateData.status = status;
    }

    await this.accountSetupRepository.updateByUserUuid(uuid, updateData);

    if (!newStorageSpaceBytes) {
      return;
    }

    await this.networkService.setStorage(
      accountSetup.email,
      newStorageSpaceBytes,
    );
  }

  private async sendAccountSetupEmail(
    accountSetup: AccountSetup,
    planName?: string,
  ): Promise<void> {
    const { userUuid: uuid, email } = accountSetup;
    const sentAt = Time.now();

    const isClaimed =
      await this.accountSetupRepository.updateByUserUuidAndStatus(
        uuid,
        AccountSetupStatus.AwaitingPayment,
        {
          status: AccountSetupStatus.PendingSetup,
          setupEmailSentAt: sentAt,
          setupEmailResendCount: 0,
        },
      );

    if (!isClaimed) {
      return;
    }

    const { setupUrl } = buildAccountSetupUrl(uuid, sentAt);

    try {
      await this.mailerService.sendAccountSetupEmail(email, {
        planName,
        setupUrl,
      });
    } catch (error) {
      await this.rollbackSetupEmailSent(accountSetup);

      throw error;
    }
  }

  private async rollbackSetupEmailSent(
    accountSetup: AccountSetup,
  ): Promise<void> {
    try {
      await this.accountSetupRepository.updateByUserUuid(
        accountSetup.userUuid,
        {
          status: AccountSetupStatus.AwaitingPayment,
          setupEmailSentAt: accountSetup.setupEmailSentAt,
          setupEmailResendCount: accountSetup.setupEmailResendCount,
        },
      );
    } catch (releaseError) {
      this.logger.error(
        { userUuid: accountSetup.userUuid, err: releaseError },
        '[ACCOUNT_SETUP/SEND_EMAIL] Could not roll back the setup email',
      );
    }
  }
}
