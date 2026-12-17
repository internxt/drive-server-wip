import { Injectable } from '@nestjs/common';
import { SequelizeUserSessionRepository } from './user-session.repository';
import {
  type UserSession,
  type UserSessionAttributes,
} from './user-session.domain';

export const MAX_ACTIVE_SESSIONS_PER_USER = 50;

@Injectable()
export class UserSessionService {
  constructor(
    private readonly userSessionRepository: SequelizeUserSessionRepository,
  ) {}

  async createSession(
    userUuid: UserSessionAttributes['userUuid'],
  ): Promise<UserSession> {
    const session = await this.userSessionRepository.create(userUuid);

    await this.userSessionRepository.revokeOldestActiveSessionsOverLimit(
      userUuid,
      MAX_ACTIVE_SESSIONS_PER_USER,
    );

    return session;
  }

  async isActive(sessionId: UserSessionAttributes['id']): Promise<boolean> {
    const session = await this.userSessionRepository.findActiveById(sessionId);

    return session !== null;
  }
}
