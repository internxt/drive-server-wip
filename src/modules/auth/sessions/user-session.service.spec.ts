import { Test, type TestingModule } from '@nestjs/testing';
import { createMock } from '@golevelup/ts-jest';
import { v4 } from 'uuid';
import {
  MAX_ACTIVE_SESSIONS_PER_USER,
  UserSessionService,
} from './user-session.service';
import { SequelizeUserSessionRepository } from './user-session.repository';
import { newUserSession } from '../../../../test/fixtures';

describe('UserSessionService', () => {
  let userSessionService: UserSessionService;
  let userSessionRepository: SequelizeUserSessionRepository;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [UserSessionService],
    })
      .useMocker(() => createMock())
      .compile();

    userSessionService = module.get(UserSessionService);
    userSessionRepository = module.get(SequelizeUserSessionRepository);
  });

  describe('createSession', () => {
    it('When a session is created, then the new session is returned', async () => {
      const session = newUserSession();
      jest
        .spyOn(userSessionRepository, 'create')
        .mockResolvedValueOnce(session);

      const result = await userSessionService.createSession(session.userUuid);

      expect(result).toBe(session);
      expect(userSessionRepository.create).toHaveBeenCalledWith(
        session.userUuid,
      );
    });

    it('When a session is created, then only the newest active sessions of the user up to the limit are kept', async () => {
      const session = newUserSession();
      jest
        .spyOn(userSessionRepository, 'create')
        .mockResolvedValueOnce(session);

      await userSessionService.createSession(session.userUuid);

      expect(
        userSessionRepository.revokeOldestActiveSessionsOverLimit,
      ).toHaveBeenCalledWith(session.userUuid, MAX_ACTIVE_SESSIONS_PER_USER);
    });
  });

  describe('isActive', () => {
    it('When the session is active, then it returns true', async () => {
      const session = newUserSession();
      jest
        .spyOn(userSessionRepository, 'findActiveById')
        .mockResolvedValueOnce(session);

      const result = await userSessionService.isActive(session.id);

      expect(result).toBe(true);
    });

    it('When the session is revoked or does not exist, then it returns false', async () => {
      jest
        .spyOn(userSessionRepository, 'findActiveById')
        .mockResolvedValueOnce(null);

      const result = await userSessionService.isActive(v4());

      expect(result).toBe(false);
    });
  });
});
