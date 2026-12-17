import { Test, type TestingModule } from '@nestjs/testing';
import { createMock } from '@golevelup/ts-jest';
import {
  MAX_ACTIVE_SESSIONS_PER_USER,
  UserSessionUseCases,
} from './user-session.usecase';
import { SequelizeUserSessionRepository } from './user-session.repository';
import { newUserSession } from '../../../test/fixtures';

describe('UserSessionUseCases', () => {
  let userSessionUseCases: UserSessionUseCases;
  let userSessionRepository: SequelizeUserSessionRepository;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [UserSessionUseCases],
    })
      .useMocker(() => createMock())
      .compile();

    userSessionUseCases = module.get(UserSessionUseCases);
    userSessionRepository = module.get(SequelizeUserSessionRepository);
  });

  describe('createSession', () => {
    it('When a session is created, then the new session is returned', async () => {
      const session = newUserSession();
      jest
        .spyOn(userSessionRepository, 'create')
        .mockResolvedValueOnce(session);

      const result = await userSessionUseCases.createSession(session.userUuid);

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

      await userSessionUseCases.createSession(session.userUuid);

      expect(
        userSessionRepository.revokeActiveBeyondNewest,
      ).toHaveBeenCalledWith(session.userUuid, MAX_ACTIVE_SESSIONS_PER_USER);
    });
  });
});
