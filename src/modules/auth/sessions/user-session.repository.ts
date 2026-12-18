import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { UserSessionModel } from './user-session.model';
import { UserSession, type UserSessionAttributes } from './user-session.domain';
import { Time } from '../../../lib/time';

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

  async updateLastRefreshedAt(
    id: UserSessionAttributes['id'],
  ): Promise<boolean> {
    const [updatedSessions] = await this.userSessionModel.update(
      { lastRefreshedAt: Time.now() },
      { where: { id } },
    );

    return updatedSessions > 0;
  }

  async deleteAllExceptLastRefreshed(
    userUuid: UserSessionAttributes['userUuid'],
    sessionsToKeep: number,
  ): Promise<void> {
    await this.userSessionModel.sequelize.query(
      `DELETE FROM user_sessions
       WHERE user_uuid = :userUuid
       AND id NOT IN (
         SELECT id FROM user_sessions
         WHERE user_uuid = :userUuid
         ORDER BY last_refreshed_at DESC
         LIMIT :sessionsToKeep
       )`,
      {
        replacements: { userUuid, sessionsToKeep },
        type: QueryTypes.DELETE,
      },
    );
  }

  private toDomain(model: UserSessionModel): UserSession {
    return UserSession.build(model.toJSON());
  }
}
