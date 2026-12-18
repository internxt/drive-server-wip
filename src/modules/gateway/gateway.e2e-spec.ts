import { createMock } from '@golevelup/ts-jest';
import { HttpStatus } from '@nestjs/common';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { getModelToken } from '@nestjs/sequelize';
import request from 'supertest';
import { v4 } from 'uuid';
import { createTestApp } from '../../../test/helpers/test-app.helper';
import {
  createTestUser,
  type TestUserContext,
} from '../../../test/helpers/user.helper';
import { generateValidRegistrationData } from '../../../test/helpers/register.helper';
import {
  TWO_TERABYTES,
  gatewayClient,
  trustGatewayKeys,
} from '../../../test/helpers/gateway.helper';
import { PreCreatedUserStatus } from '../user/pre-created-users.attributes';
import { BridgeService } from '../../externals/bridge/bridge.service';
import { MailerService } from '../../externals/mailer/mailer.service';
import { PreCreatedUserModel } from '../user/pre-created-users.model';
import { TierModel } from '../feature-limit/models/tier.model';
import { LimitLabels } from '../feature-limit/limits.enum';
import { SequelizeFeatureLimitsRepository } from '../feature-limit/feature-limit.repository';

describe('Gateway', () => {
  let app: NestExpressApplication;
  let preCreatedUserModel: typeof PreCreatedUserModel;
  let setStorage: jest.SpyInstance;
  const mailer = createMock<MailerService>();
  let tierId: string;
  let emails: string[] = [];
  let registeredUsers: TestUserContext[] = [];

  beforeAll(async () => {
    trustGatewayKeys();
    app = await createTestApp({ overrides: [[MailerService, mailer]] });
    preCreatedUserModel = app.get(getModelToken(PreCreatedUserModel));
    setStorage = jest.spyOn(app.get(BridgeService), 'setStorage');

    const tier = await app
      .get<typeof TierModel>(getModelToken(TierModel))
      .findOne();
    tierId = tier.id;
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(async () => {
    await preCreatedUserModel.destroy({ where: { username: emails } });
    emails = [];
    await Promise.all(
      registeredUsers.map((registered) => registered.cleanup()),
    );
    registeredUsers = [];
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /gateway/users/pre-create', () => {
    it('When an account is reserved for a new email, then the reservation is created', async () => {
      const email = await newEmail();

      const response = await gateway().reserveAccount(email);

      expect(response.status).toBe(HttpStatus.OK);
      expect(response.body).toEqual({
        uuid: expect.any(String),
        status: PreCreatedUserStatus.AwaitingPayment,
      });
    });

    it('When the same email is reserved again, then the same reservation is returned', async () => {
      const email = await newEmail();
      const uuid = await existingReservationFor(email);

      const response = await gateway().reserveAccount(email);

      expect(response.status).toBe(HttpStatus.OK);
      expect(response.body).toEqual({
        uuid,
        status: PreCreatedUserStatus.AwaitingPayment,
      });
    });

    it('When the email already has an account, then a conflict error is thrown', async () => {
      const registered = await createTestUser(app);
      registeredUsers.push(registered);

      const response = await gateway().reserveAccount(registered.user.email);

      expect(response.status).toBe(HttpStatus.CONFLICT);
    });

    it('When the reservation was cancelled, then the email is reserved again with the same uuid', async () => {
      const email = await newEmail();
      const uuid = await existingReservationFor(email);
      await gateway().cancelReservation(uuid).expect(HttpStatus.OK);

      const response = await gateway().reserveAccount(email);

      expect(response.status).toBe(HttpStatus.OK);
      expect(response.body).toEqual({
        uuid,
        status: PreCreatedUserStatus.AwaitingPayment,
      });
    });
  });

  describe('GET /gateway/users/pre-create', () => {
    it('When the email is reserved, then the reservation is returned with its status', async () => {
      const email = await newEmail();
      const uuid = await existingReservationFor(email);

      const response = await gateway().getReservation(email);

      expect(response.status).toBe(HttpStatus.OK);
      expect(response.body).toEqual({
        uuid,
        status: PreCreatedUserStatus.AwaitingPayment,
      });
    });

    it('When the email has no reservation, then a not found error is thrown', async () => {
      const email = await newEmail();

      const response = await gateway().getReservation(email);

      expect(response.status).toBe(HttpStatus.NOT_FOUND);
      expect(response.body).toMatchObject({
        message: 'Pre-created user not found',
        code: 'USER_NOT_FOUND',
      });
    });
  });

  describe('PATCH /gateway/users/:uuid', () => {
    it('When a plan is assigned to the reservation, then it gets the tier and the storage', async () => {
      const email = await newEmail();
      const uuid = await existingReservationFor(email);

      const response = await gateway().assignPlan(uuid, tierId);

      expect(response.status).toBe(HttpStatus.OK);
      expect((await findReservation(uuid)).tierId).toBe(tierId);
      expect(setStorage).toHaveBeenCalledWith(email, TWO_TERABYTES);
    });

    it('When the reservation does not exist, then a not found error is thrown', async () => {
      const unknownUuid = v4();

      const response = await gateway().assignPlan(unknownUuid, tierId);

      expect(response.status).toBe(HttpStatus.NOT_FOUND);
    });
  });

  describe('POST /gateway/users/:uuid/setup-email', () => {
    it('When the setup email is requested, then the user gets it and the setup is pending', async () => {
      const email = await newEmail();
      const uuid = await existingReservationFor(email);

      const response = await gateway().sendSetupEmail(uuid);

      expect(response.status).toBe(HttpStatus.NO_CONTENT);
      expect(mailer.sendAccountSetupEmail).toHaveBeenCalledWith(
        email,
        expect.anything(),
      );
      expect((await findReservation(uuid)).status).toBe(
        PreCreatedUserStatus.PendingSetup,
      );
    });

    it('When it was already sent, then it is not sent again', async () => {
      const email = await newEmail();
      const uuid = await existingReservationFor(email);
      await gateway().sendSetupEmail(uuid).expect(HttpStatus.NO_CONTENT);

      const response = await gateway().sendSetupEmail(uuid);

      expect(response.status).toBe(HttpStatus.NO_CONTENT);
      expect(mailer.sendAccountSetupEmail).toHaveBeenCalledTimes(1);
    });

    it('When the reservation does not exist, then a not found error is thrown', async () => {
      const unknownUuid = v4();

      const response = await gateway().sendSetupEmail(unknownUuid);

      expect(response.status).toBe(HttpStatus.NOT_FOUND);
    });
  });

  describe('PATCH /gateway/users/pre-create', () => {
    it('When the reservation is cancelled, then it is marked as cancelled', async () => {
      const email = await newEmail();
      const uuid = await existingReservationFor(email);

      const response = await gateway().cancelReservation(uuid);

      expect(response.status).toBe(HttpStatus.OK);
      expect((await findReservation(uuid)).status).toBe(
        PreCreatedUserStatus.Cancelled,
      );
    });

    it('When the reservation does not exist, then a not found error is thrown', async () => {
      const unknownUuid = v4();

      const response = await gateway().cancelReservation(unknownUuid);

      expect(response.status).toBe(HttpStatus.NOT_FOUND);
    });
  });

  describe('Limit overrides', () => {
    it('When the same override is sent twice, then both succeed and the user keeps a single override', async () => {
      const uuid = await registeredUserUuid();

      const first = await gateway().overrideLimit(uuid, 'cli', 'true');
      const second = await gateway().overrideLimit(uuid, 'cli', 'true');

      expect([first.status, second.status]).toEqual([
        HttpStatus.OK,
        HttpStatus.OK,
      ]);
      expect(await overridesOf(uuid)).toEqual([
        { label: LimitLabels.CliAccess, value: 'true' },
      ]);
    });

    it('When an override is changed to another value, then only the new value remains', async () => {
      const uuid = await registeredUserUuid();
      await gateway().overrideLimit(uuid, 'cli', 'true').expect(HttpStatus.OK);

      const response = await gateway().overrideLimit(uuid, 'cli', 'false');

      expect(response.status).toBe(HttpStatus.OK);
      expect(await overridesOf(uuid)).toEqual([
        { label: LimitLabels.CliAccess, value: 'false' },
      ]);
    });

    it('When the feature is not valid, then a bad request error is thrown', async () => {
      const uuid = await registeredUserUuid();

      const responses = [
        await gateway().overrideLimit(uuid, 'constructor', 'true'),
        await gateway().overrideLimit(uuid, 'unknown', 'true'),
      ];

      expect(responses.map(({ status }) => status)).toEqual([
        HttpStatus.BAD_REQUEST,
        HttpStatus.BAD_REQUEST,
      ]);
    });

    it('When the user does not exist, then a not found error is thrown', async () => {
      const unknownUuid = v4();

      const response = await gateway().overrideLimit(
        unknownUuid,
        'cli',
        'true',
      );

      expect(response.status).toBe(HttpStatus.NOT_FOUND);
    });

    describe('File versioning', () => {
      const fileVersioningLabels = [
        LimitLabels.FileVersionEnabled,
        LimitLabels.FileVersionMaxSize,
        LimitLabels.FileVersionRetentionDays,
        LimitLabels.FileVersionMaxNumber,
      ];

      it('When it is enabled from a reference tier, then the user gets the file versioning limits of that tier', async () => {
        const registered = await registeredUser();
        const premiumTierId = await tierIdByLabel('premium_individual');

        const response = await gateway().overrideLimit(
          registered.user.uuid,
          'fileVersioning',
          'true',
          premiumTierId,
        );

        expect(response.status).toBe(HttpStatus.OK);
        const premiumLimits = await app
          .get(SequelizeFeatureLimitsRepository)
          .findLimitsByLabelsAndTier(premiumTierId, fileVersioningLabels);
        expect(sortByLabel(await overridesOf(registered.user.uuid))).toEqual(
          sortByLabel(
            premiumLimits.map(({ label, value }) => ({ label, value })),
          ),
        );
        expect((await fileLimitsOf(registered)).versioning.enabled).toBe(true);
      });

      it('When it is disabled after being enabled, then the user can no longer version files', async () => {
        const registered = await registeredUser();
        const premiumTierId = await tierIdByLabel('premium_individual');
        await gateway()
          .overrideLimit(
            registered.user.uuid,
            'fileVersioning',
            'true',
            premiumTierId,
          )
          .expect(HttpStatus.OK);

        const response = await gateway().overrideLimit(
          registered.user.uuid,
          'fileVersioning',
          'false',
        );

        expect(response.status).toBe(HttpStatus.OK);
        expect((await fileLimitsOf(registered)).versioning.enabled).toBe(false);
      });

      it('When it is enabled without a reference tier or with a tier without file versioning, then a bad request error is thrown', async () => {
        const uuid = (await registeredUser()).user.uuid;
        const freeTierId = await tierIdByLabel('free_individual');

        const responses = [
          await gateway().overrideLimit(uuid, 'fileVersioning', 'true'),
          await gateway().overrideLimit(
            uuid,
            'fileVersioning',
            'true',
            freeTierId,
          ),
        ];

        expect(responses.map(({ status }) => status)).toEqual([
          HttpStatus.BAD_REQUEST,
          HttpStatus.BAD_REQUEST,
        ]);
        expect(await overridesOf(uuid)).toEqual([]);
      });

      async function tierIdByLabel(label: string): Promise<string> {
        const tier = await app
          .get<typeof TierModel>(getModelToken(TierModel))
          .findOne({ where: { label } });

        return tier.id;
      }

      async function fileLimitsOf(registered: TestUserContext) {
        const { body } = await request(app.getHttpServer())
          .get('/files/limits')
          .set('Authorization', `Bearer ${registered.token}`)
          .expect(HttpStatus.OK);

        return body;
      }

      function sortByLabel<T extends { label: string }>(limits: T[]): T[] {
        return [...limits].sort((a, b) => a.label.localeCompare(b.label));
      }
    });

    async function registeredUser(): Promise<TestUserContext> {
      const registered = await createTestUser(app);
      registeredUsers.push(registered);

      return registered;
    }

    async function registeredUserUuid(): Promise<string> {
      return (await registeredUser()).user.uuid;
    }

    async function overridesOf(uuid: string) {
      const { body } = await gateway()
        .getLimitOverrides(uuid)
        .expect(HttpStatus.OK);

      return body.map(({ label, value }) => ({ label, value }));
    }
  });

  it('When the request has no gateway token, then every route throws an unauthorized error', async () => {
    const email = await newEmail();
    const uuid = v4();
    const withoutToken = gateway(null);

    const responses = [
      await withoutToken.reserveAccount(email),
      await withoutToken.getReservation(email),
      await withoutToken.cancelReservation(uuid),
      await withoutToken.assignPlan(uuid, tierId),
      await withoutToken.sendSetupEmail(uuid),
    ];

    expect(responses.map(({ status }) => status)).toEqual(
      new Array(5).fill(HttpStatus.UNAUTHORIZED),
    );
  });

  function gateway(token?: string | null) {
    return gatewayClient(app, token);
  }

  async function newEmail() {
    const { email } = await generateValidRegistrationData();
    emails.push(email);

    return email;
  }

  async function existingReservationFor(email: string): Promise<string> {
    const { body } = await gateway()
      .reserveAccount(email)
      .expect(HttpStatus.OK);

    return body.uuid;
  }

  function findReservation(uuid: string) {
    return preCreatedUserModel.findOne({ where: { uuid } });
  }
});
