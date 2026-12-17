import {
  AllowNull,
  BelongsTo,
  Column,
  DataType,
  Default,
  ForeignKey,
  Model,
  PrimaryKey,
  Table,
} from 'sequelize-typescript';
import { UserModel } from '../user/user.model';
import { type UserSessionAttributes } from './user-session.attributes';

@Table({
  underscored: true,
  timestamps: true,
  tableName: 'user_sessions',
})
export class UserSessionModel extends Model implements UserSessionAttributes {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  id: string;

  @ForeignKey(() => UserModel)
  @AllowNull(false)
  @Column(DataType.STRING(36))
  userUuid: string;

  @BelongsTo(() => UserModel, { foreignKey: 'userUuid', targetKey: 'uuid' })
  user: UserModel;

  @AllowNull(true)
  @Column(DataType.DATE)
  revokedAt: Date | null;

  @Column
  createdAt: Date;

  @Column
  updatedAt: Date;
}
