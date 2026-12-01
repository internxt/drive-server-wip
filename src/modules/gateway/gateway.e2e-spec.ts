import { createMock } from '@golevelup/ts-jest';
import { HttpStatus } from '@nestjs/common';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { getModelToken } from '@nestjs/sequelize';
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
import { AccountSetupStatus } from '../user/account-setup.attributes';
import { BridgeService } from '../../externals/bridge/bridge.service';
import { MailerService } from '../../externals/mailer/mailer.service';
import { AccountSetupModel } from '../user/account-setup.model';
import { TierModel } from '../feature-limit/models/tier.model';

describe('Gateway', () => {
  let app: NestExpressApplication;
  let accountSetupModel: typeof AccountSetupModel;
  let setStorage: jest.SpyInstance;
  let createNetworkUser: jest.SpyInstance;
  const mailer = createMock<MailerService>();
  let tierId: string;
  let emails: string[] = [];
  let registeredUsers: TestUserContext[] = [];

  beforeAll(async () => {
    trustGatewayKeys();
    app = await createTestApp({ overrides: [[MailerService, mailer]] });
    accountSetupModel = app.get(getModelToken(AccountSetupModel));
    setStorage = jest.spyOn(app.get(BridgeService), 'setStorage');
    createNetworkUser = jest.spyOn(app.get(BridgeService), 'createUser');

    const tier = await app
      .get<typeof TierModel>(getModelToken(TierModel))
      .findOne();
    tierId = tier.id;
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(async () => {
    await accountSetupModel.destroy({ where: { email: emails } });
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
        status: AccountSetupStatus.AwaitingPayment,
      });
    });

    it('When the same email is reserved again, then the same reservation is returned', async () => {
      const email = await newEmail();
      const uuid = await existingReservationFor(email);

      const response = await gateway().reserveAccount(email);

      expect(response.status).toBe(HttpStatus.OK);
      expect(response.body).toEqual({
        uuid,
        status: AccountSetupStatus.AwaitingPayment,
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
      createNetworkUser.mockClear();

      const response = await gateway().reserveAccount(email);

      expect(response.status).toBe(HttpStatus.OK);
      expect(response.body).toEqual({
        uuid,
        status: AccountSetupStatus.AwaitingPayment,
      });
      expect(createNetworkUser).toHaveBeenCalledWith(email);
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
        status: AccountSetupStatus.AwaitingPayment,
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
        AccountSetupStatus.PendingSetup,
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
        AccountSetupStatus.Cancelled,
      );
    });

    it('When the reservation does not exist, then a not found error is thrown', async () => {
      const unknownUuid = v4();

      const response = await gateway().cancelReservation(unknownUuid);

      expect(response.status).toBe(HttpStatus.NOT_FOUND);
    });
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
    return accountSetupModel.findOne({ where: { userUuid: uuid } });
  }
});
