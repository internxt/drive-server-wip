import { Test, type TestingModule } from '@nestjs/testing';
import { createMock } from '@golevelup/ts-jest';
import { v4 } from 'uuid';
import {
  MAX_SESSIONS_PER_USER,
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

    it('When a session is created, then only the last refreshed sessions up to the limit are kept', async () => {
      const session = newUserSession();
      jest
        .spyOn(userSessionRepository, 'create')
        .mockResolvedValueOnce(session);

      await userSessionService.createSession(session.userUuid);

      expect(
        userSessionRepository.deleteAllExceptLastRefreshed,
      ).toHaveBeenCalledWith(session.userUuid, MAX_SESSIONS_PER_USER);
    });
  });

  describe('refreshOrCreateSession', () => {
    it('When the session exists, then it is refreshed and kept', async () => {
      const session = newUserSession();
      jest
        .spyOn(userSessionRepository, 'updateLastRefreshedAt')
        .mockResolvedValueOnce(true);

      const result = await userSessionService.refreshOrCreateSession(
        session.userUuid,
        session.id,
      );

      expect(result).toBe(session.id);
      expect(userSessionRepository.updateLastRefreshedAt).toHaveBeenCalledWith(
        session.id,
      );
      expect(userSessionRepository.create).not.toHaveBeenCalled();
    });

    it('When the session no longer exists, then a new session is created', async () => {
      const newSession = newUserSession();
      jest
        .spyOn(userSessionRepository, 'updateLastRefreshedAt')
        .mockResolvedValueOnce(false);
      jest
        .spyOn(userSessionRepository, 'create')
        .mockResolvedValueOnce(newSession);

      const result = await userSessionService.refreshOrCreateSession(
        newSession.userUuid,
        v4(),
      );

      expect(result).toBe(newSession.id);
      expect(userSessionRepository.create).toHaveBeenCalledWith(
        newSession.userUuid,
      );
    });

    it('When there is no session yet, then a new session is created', async () => {
      const newSession = newUserSession();
      jest
        .spyOn(userSessionRepository, 'create')
        .mockResolvedValueOnce(newSession);

      const result = await userSessionService.refreshOrCreateSession(
        newSession.userUuid,
      );

      expect(result).toBe(newSession.id);
      expect(
        userSessionRepository.updateLastRefreshedAt,
      ).not.toHaveBeenCalled();
    });
  });
});
