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
import { v7 } from 'uuid';
import { type UserSessionAttributes } from './user-session.domain';
import { UserModel } from '../../user/user.model';
import { Time } from '../../../lib/time';

@Table({
  underscored: true,
  timestamps: true,
  tableName: 'user_sessions',
})
export class UserSessionModel extends Model implements UserSessionAttributes {
  @PrimaryKey
  @Default(() => v7())
  @Column(DataType.UUID)
  id: string;

  @ForeignKey(() => UserModel)
  @AllowNull(false)
  @Column(DataType.STRING(36))
  userUuid: string;

  @BelongsTo(() => UserModel, { foreignKey: 'userUuid', targetKey: 'uuid' })
  user: UserModel;

  @AllowNull(false)
  @Default(() => Time.now())
  @Column(DataType.DATE)
  lastRefreshedAt: Date;

  @Column
  createdAt: Date;

  @Column
  updatedAt: Date;
}
