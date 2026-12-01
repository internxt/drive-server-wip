import { createMock } from '@golevelup/ts-jest';
import { HttpStatus } from '@nestjs/common';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { getModelToken } from '@nestjs/sequelize';
import request from 'supertest';

import { createTestApp } from '../../../test/helpers/test-app.helper';
import {
  generateValidRegistrationData,
  type RegisterUserDto,
} from '../../../test/helpers/register.helper';
import { UserModel } from './user.model';
import { FolderModel } from '../folder/folder.model';
import { FileModel } from '../file/file.model';
import { KeyServerModel } from '../keyserver/key-server.model';
import { CryptoService } from '../../externals/crypto/crypto.service';
import { TierModel } from '../feature-limit/models/tier.model';
import { SequelizeFeatureLimitsRepository } from '../feature-limit/feature-limit.repository';
import { Op } from 'sequelize';
import { createTestUser } from '../../../test/helpers/user.helper';
import {
  gatewayClient,
  trustGatewayKeys,
} from '../../../test/helpers/gateway.helper';
import { CaptchaService } from '../../externals/captcha/captcha.service';
import { MailerService } from '../../externals/mailer/mailer.service';
import { AccountSetupModel } from './account-setup.model';

describe('User Registration E2E', () => {
  let app: NestExpressApplication;
  let userModel: typeof UserModel;
  let folderModel: typeof FolderModel;
  let fileModel: typeof FileModel;
  let keyServerModel: typeof KeyServerModel;
  let tierModel: typeof TierModel;
  let featureLimitsRepository: SequelizeFeatureLimitsRepository;
  let cryptoService: CryptoService;
  let createdUserIds: number[] = [];
  let reservedEmails: string[] = [];
  const mailer = createMock<MailerService>();
  const captcha = createMock<CaptchaService>({
    verifyCaptcha: jest.fn().mockResolvedValue(true),
  });

  const encryptRegistrationData = (data: RegisterUserDto): RegisterUserDto => {
    return {
      ...data,
      password: cryptoService.encryptText(data.password),
      salt: cryptoService.encryptText(data.salt),
    };
  };

  beforeAll(async () => {
    trustGatewayKeys();
    app = await createTestApp({
      overrides: [
        [MailerService, mailer],
        [CaptchaService, captcha],
      ],
    });
    userModel = app.get(getModelToken(UserModel));
    folderModel = app.get(getModelToken(FolderModel));
    fileModel = app.get(getModelToken(FileModel));
    keyServerModel = app.get(getModelToken(KeyServerModel));
    tierModel = app.get(getModelToken(TierModel));
    featureLimitsRepository = app.get(SequelizeFeatureLimitsRepository);
    cryptoService = app.get(CryptoService);
  });

  afterEach(async () => {
    const accountsOfReservedEmails = await userModel.findAll({
      where: { email: reservedEmails },
    });
    createdUserIds.push(...accountsOfReservedEmails.map(({ id }) => id));
    await app
      .get(getModelToken(AccountSetupModel))
      .destroy({ where: { email: reservedEmails } });
    reservedEmails = [];

    for (const userId of createdUserIds) {
      await userModel.update({ rootFolderId: null }, { where: { id: userId } });
      await keyServerModel.destroy({ where: { userId } });
      await fileModel.destroy({ where: { userId } });
      await folderModel.destroy({ where: { userId } });
      await userModel.destroy({ where: { id: userId } });
    }
    createdUserIds = [];
  });

  afterAll(async () => {
    await app.close();
  });

  const registerUser = (data: RegisterUserDto) => {
    return request(app.getHttpServer()).post('/users').send(data);
  };

  describe('POST /users - User Registration', () => {
    describe('Users can register successfully with valid data', () => {
      it('When valid registration data is provided, then user is created successfully', async () => {
        const registrationData = await generateValidRegistrationData();
        const encryptedData = encryptRegistrationData(registrationData);

        const response = await registerUser(encryptedData).expect(
          HttpStatus.CREATED,
        );

        expect(response.body).toHaveProperty('user');
        expect(response.body).toHaveProperty('token');
        expect(response.body).toHaveProperty('uuid');
        expect(response.body.user.email).toBe(registrationData.email);
        expect(response.body.user.name).toBe(registrationData.name);
        expect(response.body.user.lastname).toBe(registrationData.lastname);

        const createdUser = await userModel.findOne({
          where: { email: registrationData.email },
        });
        expect(createdUser).not.toBeNull();
        createdUserIds.push(createdUser.id);
      });

      it('When registration is successful, then tokens are returned', async () => {
        const registrationData = await generateValidRegistrationData();
        const encryptedData = encryptRegistrationData(registrationData);

        const response = await registerUser(encryptedData).expect(
          HttpStatus.CREATED,
        );

        expect(response.body.token).toBeDefined();
        expect(response.body.newToken).toBeDefined();
        expect(typeof response.body.token).toBe('string');
        expect(typeof response.body.newToken).toBe('string');

        const createdUser = await userModel.findOne({
          where: { email: registrationData.email },
        });
        createdUserIds.push(createdUser.id);
      });
    });

    describe('The system properly rejects invalid registration attempts', () => {
      it('When email is missing, then registration fails with 400', async () => {
        const registrationData = await generateValidRegistrationData();
        delete (registrationData as any).email;

        await registerUser(registrationData).expect(HttpStatus.BAD_REQUEST);
      });

      it('When name is missing, then registration fails with 400', async () => {
        const registrationData = await generateValidRegistrationData();
        delete (registrationData as any).name;

        await registerUser(registrationData).expect(HttpStatus.BAD_REQUEST);
      });

      it('When password is missing, then registration fails with 400', async () => {
        const registrationData = await generateValidRegistrationData();
        delete (registrationData as any).password;

        await registerUser(registrationData).expect(HttpStatus.BAD_REQUEST);
      });

      it('When mnemonic is missing, then registration fails with 400', async () => {
        const registrationData = await generateValidRegistrationData();
        delete (registrationData as any).mnemonic;

        await registerUser(registrationData).expect(HttpStatus.BAD_REQUEST);
      });

      it('When email is invalid format, then registration fails with 400', async () => {
        const registrationData = await generateValidRegistrationData({
          email: 'invalid-email',
        });

        await registerUser(registrationData).expect(HttpStatus.BAD_REQUEST);
      });

      it('When email is already registered, then registration fails with 409', async () => {
        const registrationData = await generateValidRegistrationData();
        const encryptedData = encryptRegistrationData(registrationData);

        await registerUser(encryptedData).expect(HttpStatus.CREATED);

        const createdUser = await userModel.findOne({
          where: { email: registrationData.email },
        });
        createdUserIds.push(createdUser.id);

        const duplicateData = await generateValidRegistrationData({
          email: registrationData.email,
        });
        const encryptedDuplicate = encryptRegistrationData(duplicateData);

        await registerUser(encryptedDuplicate).expect(HttpStatus.CONFLICT);
      });

      it('When name exceeds 100 characters, then registration fails with 400', async () => {
        const registrationData = await generateValidRegistrationData({
          name: 'a'.repeat(101),
        });

        await registerUser(registrationData).expect(HttpStatus.BAD_REQUEST);
      });

      it('When lastname exceeds 100 characters, then registration fails with 400', async () => {
        const registrationData = await generateValidRegistrationData({
          lastname: 'a'.repeat(101),
        });

        await registerUser(registrationData).expect(HttpStatus.BAD_REQUEST);
      });
    });

    describe('All user resources are created correctly after registration', () => {
      it('When registration data includes fields not allowed at signup, then they are ignored', async () => {
        const freeTier = await featureLimitsRepository.getFreeTier();
        const paidTier = await tierModel.findOne({
          where: { id: { [Op.ne]: freeTier.id } },
        });
        const registrationData = await generateValidRegistrationData();
        const encryptedData = {
          ...encryptRegistrationData(registrationData),
          tierId: paidTier.id,
          emailVerified: true,
        };

        await registerUser(encryptedData).expect(HttpStatus.CREATED);

        const createdUser = await userModel.findOne({
          where: { email: registrationData.email },
        });
        createdUserIds.push(createdUser.id);
        expect(createdUser.tierId).toBe(freeTier.id);
        expect(createdUser.emailVerified).toBe(false);
      });

      it('When registration is successful, then root folder is created', async () => {
        const registrationData = await generateValidRegistrationData();
        const encryptedData = encryptRegistrationData(registrationData);

        const response = await registerUser(encryptedData).expect(
          HttpStatus.CREATED,
        );

        expect(response.body.user.root_folder_id).toBeDefined();

        const createdUser = await userModel.findOne({
          where: { email: registrationData.email },
        });
        createdUserIds.push(createdUser.id);

        const rootFolder = await folderModel.findOne({
          where: { userId: createdUser.id, parentId: null },
        });
        expect(rootFolder).not.toBeNull();
        // Note: plainName is not set by the registration endpoint, only name (encrypted)
        expect(rootFolder.name).toBeDefined();
      });

      it('When registration includes ECC keys, then keys are stored', async () => {
        const registrationData = await generateValidRegistrationData();
        const encryptedData = encryptRegistrationData(registrationData);

        const response = await registerUser(encryptedData).expect(
          HttpStatus.CREATED,
        );

        expect(response.body.user.keys).toBeDefined();
        expect(response.body.user.keys.ecc).toBeDefined();
        expect(response.body.user.keys.ecc.publicKey).toBeDefined();
        expect(response.body.user.keys.ecc.privateKey).toBeDefined();

        const createdUser = await userModel.findOne({
          where: { email: registrationData.email },
        });
        createdUserIds.push(createdUser.id);

        const storedKeys = await keyServerModel.findOne({
          where: { userId: createdUser.id },
        });
        expect(storedKeys).not.toBeNull();
        expect(storedKeys.publicKey).toBeDefined();
        expect(storedKeys.privateKey).toBeDefined();
      });

      it('When registration is successful, then user UUID is generated', async () => {
        const registrationData = await generateValidRegistrationData();
        const encryptedData = encryptRegistrationData(registrationData);

        const response = await registerUser(encryptedData).expect(
          HttpStatus.CREATED,
        );

        expect(response.body.uuid).toBeDefined();
        expect(response.body.uuid).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        );

        const createdUser = await userModel.findOne({
          where: { email: registrationData.email },
        });
        createdUserIds.push(createdUser.id);
        expect(createdUser.uuid).toBe(response.body.uuid);
      });

      it('When registration is successful, then user and root folder are linked correctly', async () => {
        const registrationData = await generateValidRegistrationData();
        const encryptedData = encryptRegistrationData(registrationData);

        await registerUser(encryptedData).expect(HttpStatus.CREATED);

        const createdUser = await userModel.findOne({
          where: { email: registrationData.email },
        });
        createdUserIds.push(createdUser.id);

        const rootFolder = await folderModel.findOne({
          where: { id: createdUser.rootFolderId },
        });

        expect(rootFolder).not.toBeNull();
        expect(rootFolder.userId).toBe(createdUser.id);
        expect(createdUser.rootFolderId).toBe(rootFolder.id);
      });

      it('When registration is successful, then referral code is generated', async () => {
        const registrationData = await generateValidRegistrationData();
        const encryptedData = encryptRegistrationData(registrationData);

        await registerUser(encryptedData).expect(HttpStatus.CREATED);

        const createdUser = await userModel.findOne({
          where: { email: registrationData.email },
        });
        createdUserIds.push(createdUser.id);

        expect(createdUser.referralCode).toBeDefined();
        expect(createdUser.referralCode).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
        );
      });
    });
  });

  describe('PATCH /users/profile - Profile update', () => {
    it('When the update includes fields not allowed, then only the name and lastname change', async () => {
      const freeTier = await featureLimitsRepository.getFreeTier();
      const paidTier = await tierModel.findOne({
        where: { id: { [Op.ne]: freeTier.id } },
      });
      const testUser = await createTestUser(app, {
        attributes: { tierId: freeTier.id, emailVerified: false },
      });
      const originalEmail = testUser.user.email;

      await request(app.getHttpServer())
        .patch('/users/profile')
        .set('Authorization', `Bearer ${testUser.token}`)
        .send({
          name: 'New name',
          lastname: 'New lastname',
          email: 'another-email@test.com',
          tierId: paidTier.id,
          emailVerified: true,
        })
        .expect(HttpStatus.OK);

      const updatedUser = await userModel.findOne({
        where: { uuid: testUser.user.uuid },
      });
      await testUser.cleanup();
      expect(updatedUser.name).toBe('New name');
      expect(updatedUser.lastname).toBe('New lastname');
      expect(updatedUser.email).toBe(originalEmail);
      expect(updatedUser.tierId).toBe(freeTier.id);
      expect(updatedUser.emailVerified).toBe(false);
    });
  });

  describe('POST /users/pre-created-users/complete-setup', () => {
    it('When the user follows the setup email link, then the account is created with the reserved uuid and the assigned plan', async () => {
      const { email, ...registrationData } = encryptRegistrationData(
        await generateValidRegistrationData(),
      );
      reservedEmails.push(email);
      const paidTier = await tierModel.findOne({
        where: {
          id: { [Op.ne]: (await featureLimitsRepository.getFreeTier()).id },
        },
      });
      const gateway = gatewayClient(app);
      const {
        body: { uuid },
      } = await gateway.reserveAccount(email).expect(HttpStatus.OK);
      await gateway.assignPlan(uuid, paidTier.id).expect(HttpStatus.OK);
      await gateway.sendSetupEmail(uuid).expect(HttpStatus.NO_CONTENT);

      const response = await request(app.getHttpServer())
        .post('/users/pre-created-users/complete-setup')
        .set('x-internxt-captcha', 'captcha-token')
        .send({ ...registrationData, token: lastSetupLinkSentTo(email) });

      const account = await userModel.findOne({ where: { uuid } });
      expect(response.status).toBe(HttpStatus.CREATED);
      expect(account.email).toBe(email);
      expect(account.tierId).toBe(paidTier.id);
      expect(account.emailVerified).toBe(true);
    });
  });

  describe('POST /gateway/users/:uuid/setup-email', () => {
    it('When the buyer signed up before paying, then no setup email is sent after the payment', async () => {
      const registrationData = encryptRegistrationData(
        await generateValidRegistrationData(),
      );
      reservedEmails.push(registrationData.email);
      const gateway = gatewayClient(app);
      const {
        body: { uuid },
      } = await gateway
        .reserveAccount(registrationData.email)
        .expect(HttpStatus.OK);
      await registerUser(registrationData).expect(HttpStatus.CREATED);

      const response = await gateway.sendSetupEmail(uuid);

      expect(response.status).toBe(HttpStatus.NO_CONTENT);
      expect(mailer.sendAccountSetupEmail).not.toHaveBeenCalledWith(
        registrationData.email,
        expect.anything(),
      );
    });
  });

  function lastSetupLinkSentTo(email: string): string {
    const [, { setupUrl }] = mailer.sendAccountSetupEmail.mock.calls.findLast(
      ([recipient]) => recipient === email,
    );

    return setupUrl.split('/complete-account/')[1];
  }
});
