import { Test, type TestingModule } from '@nestjs/testing';
import { createMock } from '@golevelup/ts-jest';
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
    it('When a session is created, then its id is returned', async () => {
      const session = newUserSession();
      jest
        .spyOn(userSessionRepository, 'create')
        .mockResolvedValueOnce(session.id);

      const result = await userSessionService.createSession(session.userUuid);

      expect(result).toBe(session.id);
      expect(userSessionRepository.create).toHaveBeenCalledWith(
        session.userUuid,
        undefined,
      );
    });

    it('When a session is created, then only the last refreshed sessions up to the limit are kept', async () => {
      const session = newUserSession();
      jest
        .spyOn(userSessionRepository, 'create')
        .mockResolvedValueOnce(session.id);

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

    it('When the session of the token is not stored, then it is created with the same id', async () => {
      const session = newUserSession();
      jest
        .spyOn(userSessionRepository, 'updateLastRefreshedAt')
        .mockResolvedValueOnce(false);
      jest
        .spyOn(userSessionRepository, 'create')
        .mockResolvedValueOnce(session.id);

      const result = await userSessionService.refreshOrCreateSession(
        session.userUuid,
        session.id,
      );

      expect(result).toBe(session.id);
      expect(userSessionRepository.create).toHaveBeenCalledWith(
        session.userUuid,
        session.id,
      );
    });

    it('When there is no session yet, then a new session is created', async () => {
      const newSession = newUserSession();
      jest
        .spyOn(userSessionRepository, 'create')
        .mockResolvedValueOnce(newSession.id);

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
