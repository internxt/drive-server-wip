import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { AccountSetupModel } from './account-setup.model';
import {
  type AccountSetupAttributes,
  type AccountSetupStatus,
} from './account-setup.attributes';
import { AccountSetup } from './account-setup.domain';

type AccountSetupUpdate = Partial<
  Omit<AccountSetupAttributes, 'email' | 'createdAt' | 'updatedAt'>
>;

@Injectable()
export class SequelizeAccountSetupRepository {
  constructor(
    @InjectModel(AccountSetupModel)
    private readonly accountSetupModel: typeof AccountSetupModel,
  ) {}

  async findOrCreate(
    attributes: Pick<AccountSetupAttributes, 'userUuid' | 'email' | 'status'>,
  ): Promise<AccountSetup> {
    const { userUuid, email, status } = attributes;
    const [accountSetup] = await this.accountSetupModel.sequelize.query(
      `
      INSERT INTO account_setups (user_uuid, email, status)
      VALUES (:userUuid, :email, :status)
      ON CONFLICT (email) DO UPDATE SET email = EXCLUDED.email
      RETURNING *
      `,
      {
        replacements: { userUuid, email: email.toLowerCase(), status },
        model: AccountSetupModel,
        mapToModel: true,
        type: QueryTypes.SELECT,
      },
    );

    return this.toDomain(accountSetup);
  }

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
      where: { email: email.toLowerCase() },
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

  async deleteByEmail(email: AccountSetupAttributes['email']): Promise<void> {
    await this.accountSetupModel.destroy({
      where: { email: email.toLowerCase() },
    });
  }

  private toDomain(model: AccountSetupModel): AccountSetup {
    return AccountSetup.build(model.toJSON());
  }
}
