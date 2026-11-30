import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { AccountSetupModel } from './account-setup.model';
import {
  type AccountSetupAttributes,
  type AccountSetupStatus,
} from './account-setup.attributes';
import { AccountSetup } from './account-setup.domain';

type AccountSetupUpdate = Partial<
  Omit<AccountSetupAttributes, 'userUuid' | 'email' | 'createdAt' | 'updatedAt'>
>;

@Injectable()
export class SequelizeAccountSetupRepository {
  constructor(
    @InjectModel(AccountSetupModel)
    private readonly accountSetupModel: typeof AccountSetupModel,
  ) {}

  async findByUserUuid(
    userUuid: AccountSetupAttributes['userUuid'],
  ): Promise<AccountSetup | null> {
    const accountSetup = await this.accountSetupModel.findByPk(userUuid);

    return accountSetup ? this.toDomain(accountSetup) : null;
  }

  async findByEmail(
    email: AccountSetupAttributes['email'],
  ): Promise<AccountSetup | null> {
    const accountSetup = await this.accountSetupModel.findOne({
      where: { email },
    });

    return accountSetup ? this.toDomain(accountSetup) : null;
  }

  async updateByUserUuid(
    userUuid: AccountSetupAttributes['userUuid'],
    update: AccountSetupUpdate,
  ): Promise<void> {
    await this.accountSetupModel.update(update, { where: { userUuid } });
  }

  async updateByUserUuidAndStatus(
    userUuid: AccountSetupAttributes['userUuid'],
    status: AccountSetupStatus,
    update: AccountSetupUpdate,
  ): Promise<boolean> {
    const [updatedRows] = await this.accountSetupModel.update(update, {
      where: { userUuid, status },
    });

    return updatedRows > 0;
  }

  private toDomain(model: AccountSetupModel): AccountSetup {
    return AccountSetup.build(model.toJSON());
  }
}
