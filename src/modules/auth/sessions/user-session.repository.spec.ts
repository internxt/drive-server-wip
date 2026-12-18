import { Test, type TestingModule } from '@nestjs/testing';
import { createMock } from '@golevelup/ts-jest';
import { getModelToken } from '@nestjs/sequelize';
import { QueryTypes } from 'sequelize';
import { v4 } from 'uuid';
import { SequelizeUserSessionRepository } from './user-session.repository';
import { UserSessionModel } from './user-session.model';
import { UserSession } from './user-session.domain';
import { newUserSession } from '../../../../test/fixtures';

describe('SequelizeUserSessionRepository', () => {
  let repository: SequelizeUserSessionRepository;
  let userSessionModel: typeof UserSessionModel;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [SequelizeUserSessionRepository],
    })
      .useMocker(() => createMock())
      .compile();

    repository = module.get(SequelizeUserSessionRepository);
    userSessionModel = module.get<typeof UserSessionModel>(
      getModelToken(UserSessionModel),
    );
  });

  describe('create', () => {
    it('When a session is created for a user, then the new session is returned', async () => {
      const session = newUserSession();
      jest.spyOn(userSessionModel, 'create').mockResolvedValueOnce({
        toJSON: () => ({ ...session }),
      } as UserSessionModel);

      const result = await repository.create(session.userUuid);

      expect(result).toBeInstanceOf(UserSession);
      expect(result).toMatchObject({ ...session });
      expect(userSessionModel.create).toHaveBeenCalledWith({
        userUuid: session.userUuid,
      });
    });
  });

  describe('deleteAllExceptLastRefreshed', () => {
    it('When the sessions of a user are trimmed, then only that user and the given limit are used', async () => {
      const userUuid = v4();
      const query = jest.fn();
      Object.defineProperty(userSessionModel, 'sequelize', {
        value: { query },
      });

      await repository.deleteAllExceptLastRefreshed(userUuid, 50);

      expect(query).toHaveBeenCalledWith(
        expect.stringContaining('ORDER BY last_refreshed_at DESC'),
        {
          replacements: { userUuid, sessionsToKeep: 50 },
          type: QueryTypes.DELETE,
        },
      );
    });
  });
});
