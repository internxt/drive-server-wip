import { Injectable } from '@nestjs/common';
import { SequelizeUserSessionRepository } from './user-session.repository';
import { type UserSessionAttributes } from './user-session.domain';

export const MAX_SESSIONS_PER_USER = 50;

@Injectable()
export class UserSessionService {
  constructor(
    private readonly userSessionRepository: SequelizeUserSessionRepository,
  ) {}

  async createSession(
    userUuid: UserSessionAttributes['userUuid'],
    id?: UserSessionAttributes['id'],
  ): Promise<UserSessionAttributes['id']> {
    const sessionId = await this.userSessionRepository.create(userUuid, id);

    await this.userSessionRepository.deleteAllExceptLastRefreshed(
      userUuid,
      MAX_SESSIONS_PER_USER,
    );

    return sessionId;
  }

  async refreshOrCreateSession(
    userUuid: UserSessionAttributes['userUuid'],
    sessionId?: UserSessionAttributes['id'],
  ): Promise<UserSessionAttributes['id']> {
    const wasRefreshed =
      sessionId &&
      (await this.userSessionRepository.updateLastRefreshedAt(sessionId));

    if (wasRefreshed) {
      return sessionId;
    }

    return this.createSession(userUuid, sessionId);
  }
}
