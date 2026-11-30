import {
  AllowNull,
  Column,
  DataType,
  Model,
  PrimaryKey,
  Table,
  Unique,
} from 'sequelize-typescript';
import {
  AccountSetupStatus,
  type AccountSetupAttributes,
} from './account-setup.attributes';

@Table({
  underscored: true,
  timestamps: true,
  tableName: 'account_setups',
})
export class AccountSetupModel extends Model implements AccountSetupAttributes {
  @PrimaryKey
  @Column(DataType.UUID)
  userUuid: string;

  @Unique
  @AllowNull(false)
  @Column
  email: string;

  @AllowNull(false)
  @Column(DataType.ENUM(...Object.values(AccountSetupStatus)))
  status: AccountSetupStatus;

  @AllowNull(true)
  @Column(DataType.UUID)
  tierId: string | null;

  @AllowNull(true)
  @Column(DataType.DATE)
  setupEmailSentAt: Date | null;

  @AllowNull(false)
  @Column({ type: DataType.INTEGER, defaultValue: 0 })
  setupEmailResendCount: number;
}
