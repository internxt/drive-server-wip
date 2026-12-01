import { Test, type TestingModule } from '@nestjs/testing';
import { createMock } from '@golevelup/ts-jest';
import { getModelToken } from '@nestjs/sequelize';
import { v4 } from 'uuid';
import { SequelizeAccountSetupRepository } from './account-setup.repository';
import { AccountSetupModel } from './account-setup.model';
import { AccountSetup } from './account-setup.domain';
import { AccountSetupStatus } from './account-setup.attributes';
import { newAccountSetup } from '../../../test/fixtures';
import { Time } from '../../lib/time';

describe('SequelizeAccountSetupRepository', () => {
  let repository: SequelizeAccountSetupRepository;
  let accountSetupModel: typeof AccountSetupModel;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [SequelizeAccountSetupRepository],
    })
      .useMocker(() => createMock())
      .compile();

    repository = module.get(SequelizeAccountSetupRepository);
    accountSetupModel = module.get<typeof AccountSetupModel>(
      getModelToken(AccountSetupModel),
    );
  });

  describe('findOrCreate', () => {
    it('When it is called, then the account setup of that email is returned, created with the given user uuid and status if it did not exist', async () => {
      const accountSetup = newAccountSetup();
      jest
        .spyOn(accountSetupModel.sequelize, 'query')
        .mockResolvedValueOnce([
          { toJSON: () => ({ ...accountSetup }) },
        ] as any);

      const result = await repository.findOrCreate({
        userUuid: accountSetup.userUuid,
        email: accountSetup.email.toUpperCase(),
        status: AccountSetupStatus.AwaitingPayment,
      });

      expect(result).toBeInstanceOf(AccountSetup);
      expect(result).toMatchObject({ ...accountSetup });
      expect(accountSetupModel.sequelize.query).toHaveBeenCalledWith(
        expect.stringContaining('ON CONFLICT (email)'),
        expect.objectContaining({
          replacements: {
            userUuid: accountSetup.userUuid,
            email: accountSetup.email.toLowerCase(),
            status: AccountSetupStatus.AwaitingPayment,
          },
        }),
      );
    });
  });

  describe('findByUserUuid', () => {
    it('When the account setup exists, then it is returned', async () => {
      const accountSetup = newAccountSetup({ setupEmailSentAt: Time.now() });
      jest.spyOn(accountSetupModel, 'findByPk').mockResolvedValueOnce({
        toJSON: () => ({ ...accountSetup }),
      } as AccountSetupModel);

      const result = await repository.findByUserUuid(accountSetup.userUuid);

      expect(result).toBeInstanceOf(AccountSetup);
      expect(result).toMatchObject({ ...accountSetup });
      expect(accountSetupModel.findByPk).toHaveBeenCalledWith(
        accountSetup.userUuid,
      );
    });

    it('When the account setup does not exist, then nothing is returned', async () => {
      jest.spyOn(accountSetupModel, 'findByPk').mockResolvedValueOnce(null);

      const result = await repository.findByUserUuid(v4());

      expect(result).toBeNull();
    });
  });

  describe('findByEmail', () => {
    it('When the account setup exists, then it is returned', async () => {
      const accountSetup = newAccountSetup();
      jest.spyOn(accountSetupModel, 'findOne').mockResolvedValueOnce({
        toJSON: () => ({ ...accountSetup }),
      } as AccountSetupModel);

      const result = await repository.findByEmail(accountSetup.email);

      expect(result).toBeInstanceOf(AccountSetup);
      expect(result).toMatchObject({ ...accountSetup });
      expect(accountSetupModel.findOne).toHaveBeenCalledWith({
        where: { email: accountSetup.email },
      });
    });

    it('When the account setup does not exist, then nothing is returned', async () => {
      jest.spyOn(accountSetupModel, 'findOne').mockResolvedValueOnce(null);

      const result = await repository.findByEmail('someone@internxt.com');

      expect(result).toBeNull();
    });

    it('When the email has uppercase letters, then it is looked up in lowercase', async () => {
      jest.spyOn(accountSetupModel, 'findOne').mockResolvedValueOnce(null);

      await repository.findByEmail('Someone@Internxt.com');

      expect(accountSetupModel.findOne).toHaveBeenCalledWith({
        where: { email: 'someone@internxt.com' },
      });
    });
  });

  describe('updateByUserUuid', () => {
    it('When it is updated, then only the given fields are changed for that user uuid', async () => {
      const userUuid = v4();
      const setupEmailSentAt = Time.now();

      await repository.updateByUserUuid(userUuid, { setupEmailSentAt });

      expect(accountSetupModel.update).toHaveBeenCalledWith(
        { setupEmailSentAt },
        { where: { userUuid } },
      );
    });
  });

  describe('updateByUserUuidAndStatus', () => {
    it('When it still has the status, then it is updated and the caller knows it won', async () => {
      const userUuid = v4();
      const update = { status: AccountSetupStatus.PendingSetup };
      jest.mocked(accountSetupModel.update).mockResolvedValueOnce([1] as never);

      const result = await repository.updateByUserUuidAndStatus(
        userUuid,
        AccountSetupStatus.AwaitingPayment,
        update,
      );

      expect(result).toBe(true);
      expect(accountSetupModel.update).toHaveBeenCalledWith(update, {
        where: { userUuid, status: AccountSetupStatus.AwaitingPayment },
      });
    });

    it('When it no longer has the status, then nothing is updated and the caller knows it lost', async () => {
      jest.mocked(accountSetupModel.update).mockResolvedValueOnce([0] as never);

      const result = await repository.updateByUserUuidAndStatus(
        v4(),
        AccountSetupStatus.AwaitingPayment,
        { status: AccountSetupStatus.PendingSetup },
      );

      expect(result).toBe(false);
    });
  });

  describe('deleteByEmail', () => {
    it('When it is deleted, then only the account setup of that email is removed, whatever its case', async () => {
      await repository.deleteByEmail('Buyer@Internxt.com');

      expect(accountSetupModel.destroy).toHaveBeenCalledWith({
        where: { email: 'buyer@internxt.com' },
      });
    });
  });
});
