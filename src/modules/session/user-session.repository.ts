import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { Op, type WhereOptions } from 'sequelize';
import { Time } from '../../lib/time';
import { UserSessionModel } from './user-session.model';
import { type UserSessionAttributes } from './user-session.attributes';
import { UserSession } from './user-session.domain';

@Injectable()
export class SequelizeUserSessionRepository {
  constructor(
    @InjectModel(UserSessionModel)
    private readonly userSessionModel: typeof UserSessionModel,
  ) {}

  async create(
    userUuid: UserSessionAttributes['userUuid'],
  ): Promise<UserSession> {
    const session = await this.userSessionModel.create({ userUuid });

    return this.toDomain(session);
  }

  async findActiveById(
    id: UserSessionAttributes['id'],
  ): Promise<UserSession | null> {
    const session = await this.userSessionModel.findOne({
      where: { id, revokedAt: null },
    });

    return session ? this.toDomain(session) : null;
  }

  async revoke(id: UserSessionAttributes['id']): Promise<void> {
    await this.userSessionModel.update(
      { revokedAt: Time.now() },
      { where: { id, revokedAt: null } },
    );
  }

  async revokeAllByUserUuid(
    userUuid: UserSessionAttributes['userUuid'],
    options?: { exceptSessionId?: UserSessionAttributes['id'] },
  ): Promise<UserSessionAttributes['id'][]> {
    const where: WhereOptions<UserSessionAttributes> = {
      userUuid,
      revokedAt: null,
      ...(options?.exceptSessionId && {
        id: { [Op.ne]: options.exceptSessionId },
      }),
    };

    const [, revokedSessions] = await this.userSessionModel.update(
      { revokedAt: Time.now() },
      { where, returning: ['id'] },
    );

    return revokedSessions.map(({ id }) => id);
  }

  async revokeActiveBeyondNewest(
    userUuid: UserSessionAttributes['userUuid'],
    sessionsToKeep: number,
  ): Promise<UserSessionAttributes['id'][]> {
    const sessionsBeyondLimit = await this.userSessionModel.findAll({
      attributes: ['id'],
      where: { userUuid, revokedAt: null },
      order: [['createdAt', 'DESC']],
      offset: sessionsToKeep,
    });

    if (sessionsBeyondLimit.length === 0) {
      return [];
    }

    const [, revokedSessions] = await this.userSessionModel.update(
      { revokedAt: Time.now() },
      {
        where: {
          id: sessionsBeyondLimit.map(({ id }) => id),
          revokedAt: null,
        },
        returning: ['id'],
      },
    );

    return revokedSessions.map(({ id }) => id);
  }

  private toDomain(model: UserSessionModel): UserSession {
    return UserSession.build(model.toJSON());
  }
}
