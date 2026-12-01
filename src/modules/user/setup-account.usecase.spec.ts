import { createMock, type DeepMocked } from '@golevelup/ts-jest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { v4 } from 'uuid';
import { signWithExpiry } from '../../middlewares/passport';
import getEnv from '../../config/configuration';
import { BridgeService } from '../../externals/bridge/bridge.service';
import { MailerService } from '../../externals/mailer/mailer.service';
import { newAccountSetup, newTier, newUser } from '../../../test/fixtures';
import { AccountSetupStatus } from './account-setup.attributes';
import { SequelizeAccountSetupRepository } from './account-setup.repository';
import { SetupAccountUseCase } from './setup-account.usecase';
import { SequelizeUserRepository } from './user.repository';
import { type AccountSetup } from './account-setup.domain';
import { FeatureLimitService } from '../feature-limit/feature-limit.service';
import { PreCreatedUserNotFoundException } from './exception/pre-created-user-not-found.exception';
import { Time } from '../../lib/time';

jest.mock('../../middlewares/passport', () => ({
  __esModule: true,
  ...jest.requireActual('../../middlewares/passport'),
  signWithExpiry: jest.fn(() => 'newToken'),
}));

describe('SetupAccountUseCase', () => {
  let setupAccountUseCase: SetupAccountUseCase;
  let userRepository: DeepMocked<SequelizeUserRepository>;
  let accountSetupRepository: DeepMocked<SequelizeAccountSetupRepository>;
  let bridgeService: DeepMocked<BridgeService>;
  let mailerService: DeepMocked<MailerService>;
  let featureLimitService: DeepMocked<FeatureLimitService>;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [SetupAccountUseCase],
    })
      .useMocker(createMock)
      .compile();

    setupAccountUseCase = moduleRef.get(SetupAccountUseCase);
    userRepository = moduleRef.get(SequelizeUserRepository);
    accountSetupRepository = moduleRef.get(SequelizeAccountSetupRepository);
    bridgeService = moduleRef.get(BridgeService);
    mailerService = moduleRef.get(MailerService);
    featureLimitService = moduleRef.get(FeatureLimitService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('getOrCreate', () => {
    const networkUuid = v4();
    const email = 'buyer@internxt.com';

    beforeEach(() => {
      userRepository.findByUsername.mockResolvedValue(null);
      accountSetupRepository.findByEmail.mockResolvedValue(null);
      bridgeService.createUser.mockResolvedValue({
        userId: 'network-user',
        uuid: networkUuid,
      });
      accountSetupRepository.findOrCreate.mockResolvedValue(
        newAccountSetup({ userUuid: networkUuid, email }),
      );
    });

    it('When the email is new, then the account setup starts with the network user uuid, awaiting the payment', async () => {
      const result =
        await setupAccountUseCase.getOrCreate('Buyer@Internxt.com');

      expect(result).toEqual({
        uuid: networkUuid,
        status: AccountSetupStatus.AwaitingPayment,
      });
      expect(bridgeService.createUser).toHaveBeenCalledWith(email);
      expect(accountSetupRepository.findOrCreate).toHaveBeenCalledWith({
        userUuid: networkUuid,
        email,
        status: AccountSetupStatus.AwaitingPayment,
      });
    });

    it('When the account setup starts, then no setup email is sent', async () => {
      await setupAccountUseCase.getOrCreate(email);

      expect(mailerService.sendAccountSetupEmail).not.toHaveBeenCalled();
    });

    it('When the email belongs to a registered user, then it is rejected as a conflict without touching the network', async () => {
      userRepository.findByUsername.mockResolvedValue(
        newUser({ attributes: { email } }),
      );

      await expect(setupAccountUseCase.getOrCreate(email)).rejects.toThrow(
        ConflictException,
      );

      expect(bridgeService.createUser).not.toHaveBeenCalled();
      expect(accountSetupRepository.findOrCreate).not.toHaveBeenCalled();
    });

    it.each([
      AccountSetupStatus.AwaitingPayment,
      AccountSetupStatus.PendingSetup,
    ])(
      'When the purchase is in progress with status %s, then the same reservation is returned without touching the network',
      async (status) => {
        const accountSetup = newAccountSetup({ email, status });
        accountSetupRepository.findByEmail.mockResolvedValue(accountSetup);

        const result = await setupAccountUseCase.getOrCreate(email);

        expect(result).toEqual({ uuid: accountSetup.userUuid, status });
        expect(bridgeService.createUser).not.toHaveBeenCalled();
        expect(accountSetupRepository.findOrCreate).not.toHaveBeenCalled();
        expect(accountSetupRepository.updateByUserUuid).not.toHaveBeenCalled();
      },
    );

    it('When the user cancelled the plan and buys again, then the account setup starts again with the same uuid, awaiting the payment, without the tier left by the cancellation', async () => {
      const cancelled = newAccountSetup({
        userUuid: networkUuid,
        email,
        status: AccountSetupStatus.Cancelled,
        tierId: v4(),
      });
      accountSetupRepository.findByEmail.mockResolvedValue(cancelled);

      const result = await setupAccountUseCase.getOrCreate(email);

      expect(result).toEqual({
        uuid: networkUuid,
        status: AccountSetupStatus.AwaitingPayment,
      });
      expect(bridgeService.createUser).toHaveBeenCalledWith(email);
      expect(accountSetupRepository.findOrCreate).not.toHaveBeenCalled();
      expect(accountSetupRepository.updateByUserUuid).toHaveBeenCalledWith(
        networkUuid,
        {
          userUuid: networkUuid,
          status: AccountSetupStatus.AwaitingPayment,
          tierId: null,
        },
      );
    });

    it('When the user cancelled the plan and the network user was recreated with another uuid, then the account setup moves to the new uuid', async () => {
      const previousNetworkUuid = v4();
      const cancelled = newAccountSetup({
        userUuid: previousNetworkUuid,
        email,
        status: AccountSetupStatus.Cancelled,
      });
      accountSetupRepository.findByEmail.mockResolvedValue(cancelled);

      const result = await setupAccountUseCase.getOrCreate(email);

      expect(result).toEqual({
        uuid: networkUuid,
        status: AccountSetupStatus.AwaitingPayment,
      });
      expect(accountSetupRepository.updateByUserUuid).toHaveBeenCalledWith(
        previousNetworkUuid,
        {
          userUuid: networkUuid,
          status: AccountSetupStatus.AwaitingPayment,
          tierId: null,
        },
      );
    });

    it('When another request created the account setup of the same email at the same time, then the one already created is returned', async () => {
      const createdByTheOther = newAccountSetup({ email });
      accountSetupRepository.findOrCreate.mockResolvedValue(createdByTheOther);

      const result = await setupAccountUseCase.getOrCreate(email);

      expect(result).toEqual({
        uuid: createdByTheOther.userUuid,
        status: createdByTheOther.status,
      });
    });
  });

  describe('get', () => {
    const email = 'buyer@internxt.com';

    it.each([
      { status: AccountSetupStatus.PendingSetup },
      { status: AccountSetupStatus.AwaitingPayment },
    ])(
      'When the account setup exists and its status is $status, then its uuid and status are returned',
      async ({ status }) => {
        const accountSetup = newAccountSetup();
        accountSetup.status = status;
        accountSetupRepository.findByEmail.mockResolvedValue(accountSetup);

        const result = await setupAccountUseCase.get(email);

        expect(result).toEqual({ uuid: accountSetup.userUuid, status });
      },
    );

    it('When the email has uppercase letters, then the account setup is looked up by the lowercase email', async () => {
      accountSetupRepository.findByEmail.mockResolvedValue(newAccountSetup());

      await setupAccountUseCase.get('Buyer@Internxt.COM');

      expect(accountSetupRepository.findByEmail).toHaveBeenCalledWith(email);
    });

    it('When the email has no account setup, then it is reported as not found with the code the gateway clients recognize', async () => {
      accountSetupRepository.findByEmail.mockResolvedValue(null);

      const error = await setupAccountUseCase.get(email).catch((e) => e);

      expect(error).toBeInstanceOf(PreCreatedUserNotFoundException);
      expect(error.getStatus()).toBe(404);
      expect(error.getResponse()).toEqual({
        message: 'Pre-created user not found',
        code: 'USER_NOT_FOUND',
      });
    });

    it('When the email only belongs to a registered user, then it is reported as not found without consulting the registered users', async () => {
      userRepository.findByUsername.mockResolvedValue(
        newUser({ attributes: { email } }),
      );
      accountSetupRepository.findByEmail.mockResolvedValue(null);

      await expect(setupAccountUseCase.get(email)).rejects.toThrow(
        NotFoundException,
      );

      expect(userRepository.findByUsername).not.toHaveBeenCalled();
      expect(userRepository.findByEmail).not.toHaveBeenCalled();
    });
  });

  describe('sendAccountEmail', () => {
    const planName = 'Premium 2TB';
    const hostDriveWeb = 'https://drive.internxt.com';
    let accountSetup: AccountSetup;

    beforeEach(() => {
      process.env.HOST_DRIVE_WEB = hostDriveWeb;
      accountSetup = newAccountSetup();
      accountSetup.setupEmailSentAt = null;
      accountSetup.status = AccountSetupStatus.AwaitingPayment;
      accountSetupRepository.findByUserUuid.mockResolvedValue(accountSetup);
      accountSetupRepository.updateByUserUuidAndStatus.mockResolvedValue(true);
    });

    it('When the account setup is awaiting the payment, then the email is sent with the plan name and a single-purpose link that expires in 5 days', async () => {
      await setupAccountUseCase.sendAccountEmail(
        accountSetup.userUuid,
        planName,
      );

      expect(mailerService.sendAccountSetupEmail).toHaveBeenCalledWith(
        accountSetup.email,
        { planName, setupUrl: `${hostDriveWeb}/complete-account/newToken` },
      );
      expect(signWithExpiry).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: {
            uuid: accountSetup.userUuid,
            action: 'complete-account-setup',
          },
        }),
        getEnv().secrets.jwt,
        { expiresIn: '5d' },
      );
    });

    it('When the email is sent, then the moment it was sent is stored and matches the link token', async () => {
      await setupAccountUseCase.sendAccountEmail(
        accountSetup.userUuid,
        planName,
      );

      const [[, , { setupEmailSentAt }]] = jest.mocked(
        accountSetupRepository.updateByUserUuidAndStatus,
      ).mock.calls as unknown as [
        [string, unknown, { setupEmailSentAt: Date }],
      ];
      const [[{ iat }]] = jest.mocked(signWithExpiry).mock.calls as unknown as [
        [{ iat: number }],
      ];
      expect(
        accountSetupRepository.updateByUserUuidAndStatus,
      ).toHaveBeenCalledWith(
        accountSetup.userUuid,
        AccountSetupStatus.AwaitingPayment,
        expect.objectContaining({
          setupEmailSentAt: expect.any(Date),
          status: AccountSetupStatus.PendingSetup,
        }),
      );
      expect(iat).toBe(Math.floor(setupEmailSentAt.getTime() / 1000));
    });

    it('When the buyer pays again on the same day after a cancelled purchase, then the resends of the previous purchase do not count towards the daily limit', async () => {
      accountSetup.setupEmailSentAt = Time.now();
      accountSetup.setupEmailResendCount = 5;

      await setupAccountUseCase.sendAccountEmail(
        accountSetup.userUuid,
        planName,
      );

      expect(
        accountSetupRepository.updateByUserUuidAndStatus,
      ).toHaveBeenCalledWith(
        accountSetup.userUuid,
        AccountSetupStatus.AwaitingPayment,
        expect.objectContaining({ setupEmailResendCount: 0 }),
      );
    });

    it('When the same payment is notified twice at once and another request already took it, then the email is not sent again', async () => {
      accountSetupRepository.updateByUserUuidAndStatus.mockResolvedValue(false);

      await setupAccountUseCase.sendAccountEmail(
        accountSetup.userUuid,
        planName,
      );

      expect(mailerService.sendAccountSetupEmail).not.toHaveBeenCalled();
      expect(accountSetupRepository.updateByUserUuid).not.toHaveBeenCalled();
    });

    it('When the email cannot be sent, then it is released so a retry sends it', async () => {
      accountSetup.setupEmailSentAt = Time.now('2026-09-20T10:00:00Z');
      accountSetup.setupEmailResendCount = 2;
      mailerService.sendAccountSetupEmail.mockRejectedValueOnce(
        new Error('SendGrid is down'),
      );

      await expect(
        setupAccountUseCase.sendAccountEmail(accountSetup.userUuid, planName),
      ).rejects.toThrow('SendGrid is down');

      expect(accountSetupRepository.updateByUserUuid).toHaveBeenCalledWith(
        accountSetup.userUuid,
        {
          status: AccountSetupStatus.AwaitingPayment,
          setupEmailSentAt: Time.now('2026-09-20T10:00:00Z'),
          setupEmailResendCount: 2,
        },
      );
    });

    it('When the email cannot be sent and releasing it also fails, then the sending error is the one reported', async () => {
      const sendError = new Error('SendGrid is down');
      mailerService.sendAccountSetupEmail.mockRejectedValueOnce(sendError);
      accountSetupRepository.updateByUserUuid.mockRejectedValueOnce(
        new Error('database error'),
      );

      await expect(
        setupAccountUseCase.sendAccountEmail(accountSetup.userUuid, planName),
      ).rejects.toThrow(sendError);
    });

    it('When the plan name is unknown, then the email is still sent without it', async () => {
      await setupAccountUseCase.sendAccountEmail(accountSetup.userUuid);

      expect(mailerService.sendAccountSetupEmail).toHaveBeenCalledWith(
        accountSetup.email,
        {
          planName: undefined,
          setupUrl: `${hostDriveWeb}/complete-account/newToken`,
        },
      );
    });

    it('When the email was already sent, then it is not sent again', async () => {
      accountSetup.setupEmailSentAt = Time.now('2026-09-20T10:00:00Z');
      accountSetup.status = AccountSetupStatus.PendingSetup;

      await setupAccountUseCase.sendAccountEmail(
        accountSetup.userUuid,
        planName,
      );

      expect(mailerService.sendAccountSetupEmail).not.toHaveBeenCalled();
      expect(
        accountSetupRepository.updateByUserUuidAndStatus,
      ).not.toHaveBeenCalled();
    });

    it('When the account setup was cancelled, then no email is sent because there is no confirmed payment', async () => {
      accountSetup.status = AccountSetupStatus.Cancelled;

      await setupAccountUseCase.sendAccountEmail(
        accountSetup.userUuid,
        planName,
      );

      expect(mailerService.sendAccountSetupEmail).not.toHaveBeenCalled();
      expect(
        accountSetupRepository.updateByUserUuidAndStatus,
      ).not.toHaveBeenCalled();
    });

    it('When the uuid belongs to a registered user, then nothing is sent', async () => {
      const registeredUser = newUser();
      accountSetupRepository.findByUserUuid.mockResolvedValue(null);
      userRepository.findByUuid.mockResolvedValue(registeredUser);

      await setupAccountUseCase.sendAccountEmail(registeredUser.uuid, planName);

      expect(mailerService.sendAccountSetupEmail).not.toHaveBeenCalled();
    });

    it('When the uuid belongs to no user, then it is reported as not found', async () => {
      accountSetupRepository.findByUserUuid.mockResolvedValue(null);
      userRepository.findByUuid.mockResolvedValue(null);

      await expect(
        setupAccountUseCase.sendAccountEmail(v4(), planName),
      ).rejects.toThrow(NotFoundException);

      expect(mailerService.sendAccountSetupEmail).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    let accountSetup: AccountSetup;

    beforeEach(() => {
      accountSetup = newAccountSetup();
      accountSetupRepository.findByUserUuid.mockResolvedValue(accountSetup);
      featureLimitService.getTier.mockResolvedValue(
        newTier({ id: accountSetup.tierId }),
      );
    });

    it('When the account setup does not exist, then it is reported as not found', async () => {
      accountSetupRepository.findByUserUuid.mockResolvedValue(null);

      await expect(
        setupAccountUseCase.update(v4(), {
          newTierId: v4(),
        }),
      ).rejects.toThrow(NotFoundException);

      expect(accountSetupRepository.updateByUserUuid).not.toHaveBeenCalled();
      expect(bridgeService.setStorage).not.toHaveBeenCalled();
    });

    it('When the tier does not exist, then it is rejected as a bad request', async () => {
      featureLimitService.getTier.mockResolvedValue(null);
      const newTierId = v4();

      await expect(
        setupAccountUseCase.update(accountSetup.userUuid, { newTierId }),
      ).rejects.toThrow(BadRequestException);

      expect(featureLimitService.getTier).toHaveBeenCalledWith(newTierId);
      expect(accountSetupRepository.updateByUserUuid).not.toHaveBeenCalled();
      expect(bridgeService.setStorage).not.toHaveBeenCalled();
    });

    it('When a new tier and status are given, then both are stored', async () => {
      const newTierId = v4();
      featureLimitService.getTier.mockResolvedValue(newTier({ id: newTierId }));

      await setupAccountUseCase.update(accountSetup.userUuid, {
        newTierId,
        status: AccountSetupStatus.Cancelled,
      });

      expect(accountSetupRepository.updateByUserUuid).toHaveBeenCalledWith(
        accountSetup.userUuid,
        { tierId: newTierId, status: AccountSetupStatus.Cancelled },
      );
    });

    it('When no new tier or status are given, then nothing is stored', async () => {
      await setupAccountUseCase.update(accountSetup.userUuid, {});

      expect(accountSetupRepository.updateByUserUuid).toHaveBeenCalledWith(
        accountSetup.userUuid,
        {},
      );
    });

    it('When no new storage is given, then the storage in the network is left untouched', async () => {
      await setupAccountUseCase.update(accountSetup.userUuid, {
        newTierId: accountSetup.tierId,
      });

      expect(bridgeService.setStorage).not.toHaveBeenCalled();
    });

    it('When a new storage is given, then it is applied to the network user', async () => {
      const newStorageSpaceBytes = 3298534883328;

      await setupAccountUseCase.update(accountSetup.userUuid, {
        newTierId: accountSetup.tierId,
        newStorageSpaceBytes,
      });

      expect(bridgeService.setStorage).toHaveBeenCalledWith(
        accountSetup.email,
        newStorageSpaceBytes,
      );
    });
  });
});
