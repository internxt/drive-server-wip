import { Injectable } from '@nestjs/common';
import { SequelizeUserSessionRepository } from './user-session.repository';
import { type UserSession } from './user-session.domain';
import { type UserSessionAttributes } from './user-session.attributes';

export const MAX_ACTIVE_SESSIONS_PER_USER = 50;

@Injectable()
export class UserSessionUseCases {
  constructor(
    private readonly userSessionRepository: SequelizeUserSessionRepository,
  ) {}

  async createSession(
    userUuid: UserSessionAttributes['userUuid'],
  ): Promise<UserSession> {
    const session = await this.userSessionRepository.create(userUuid);

    await this.userSessionRepository.revokeActiveBeyondNewest(
      userUuid,
      MAX_ACTIVE_SESSIONS_PER_USER,
    );

    return session;
  }
}
