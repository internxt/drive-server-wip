import { Test, type TestingModule } from '@nestjs/testing';
import { createMock } from '@golevelup/ts-jest';
import { getModelToken } from '@nestjs/sequelize';
import { Op } from 'sequelize';
import { v4 } from 'uuid';
import { SequelizeUserSessionRepository } from './user-session.repository';
import { UserSessionModel } from './user-session.model';
import { UserSession } from './user-session.domain';
import { newUserSession } from '../../../../test/fixtures';
import { Time } from '../../../lib/time';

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

  afterEach(() => {
    jest.useRealTimers();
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

  describe('findActiveById', () => {
    it('When the session is active, then it is returned', async () => {
      const session = newUserSession();
      jest.spyOn(userSessionModel, 'findOne').mockResolvedValueOnce({
        toJSON: () => ({ ...session }),
      } as UserSessionModel);

      const result = await repository.findActiveById(session.id);

      expect(result).toBeInstanceOf(UserSession);
      expect(result).toMatchObject({ ...session });
      expect(userSessionModel.findOne).toHaveBeenCalledWith({
        where: { id: session.id, revokedAt: null },
      });
    });

    it('When the session does not exist or is revoked, then nothing is returned', async () => {
      jest.spyOn(userSessionModel, 'findOne').mockResolvedValueOnce(null);

      const result = await repository.findActiveById(v4());

      expect(result).toBeNull();
    });
  });

  describe('revoke', () => {
    it('When a session is revoked, then it is marked as revoked now if it was still active', async () => {
      const now = Time.now();
      jest.useFakeTimers({ now });
      const sessionId = v4();

      await repository.revoke(sessionId);

      expect(userSessionModel.update).toHaveBeenCalledWith(
        { revokedAt: now },
        { where: { id: sessionId, revokedAt: null } },
      );
    });
  });

  describe('revokeAllByUserUuid', () => {
    it('When all the sessions of a user are revoked, then the ids of the revoked sessions are returned', async () => {
      const now = Time.now();
      jest.useFakeTimers({ now });
      const userUuid = v4();
      const revokedSessions = [
        newUserSession({ userUuid }),
        newUserSession({ userUuid }),
      ];
      jest
        .spyOn(userSessionModel, 'update')
        .mockResolvedValueOnce([
          revokedSessions.length,
          revokedSessions as unknown as UserSessionModel[],
        ] as any);

      const result = await repository.revokeAllByUserUuid(userUuid);

      expect(result).toEqual(revokedSessions.map(({ id }) => id));
      expect(userSessionModel.update).toHaveBeenCalledWith(
        { revokedAt: now },
        { where: { userUuid, revokedAt: null }, returning: ['id'] },
      );
    });

    it('When a session is excluded, then every other session of the user is revoked', async () => {
      const userUuid = v4();
      const currentSessionId = v4();
      jest
        .spyOn(userSessionModel, 'update')
        .mockResolvedValueOnce([0, []] as any);

      await repository.revokeAllByUserUuid(userUuid, {
        exceptSessionId: currentSessionId,
      });

      expect(userSessionModel.update).toHaveBeenCalledWith(expect.anything(), {
        where: {
          userUuid,
          revokedAt: null,
          id: { [Op.ne]: currentSessionId },
        },
        returning: ['id'],
      });
    });
  });
  describe('revokeOldestActiveSessionsOverLimit', () => {
    it('When the user has more active sessions than the ones to keep, then the oldest ones are revoked and their ids returned', async () => {
      const now = Time.now();
      jest.useFakeTimers({ now });
      const userUuid = v4();
      const oldestSessions = [
        newUserSession({ userUuid }),
        newUserSession({ userUuid }),
      ];
      const oldestSessionIds = oldestSessions.map(({ id }) => id);
      jest
        .spyOn(userSessionModel, 'findAll')
        .mockResolvedValueOnce(oldestSessions as unknown as UserSessionModel[]);
      jest
        .spyOn(userSessionModel, 'update')
        .mockResolvedValueOnce([
          oldestSessions.length,
          oldestSessions as unknown as UserSessionModel[],
        ] as any);

      const result = await repository.revokeOldestActiveSessionsOverLimit(
        userUuid,
        50,
      );

      expect(result).toEqual(oldestSessionIds);
      expect(userSessionModel.findAll).toHaveBeenCalledWith({
        attributes: ['id'],
        where: { userUuid, revokedAt: null },
        order: [['createdAt', 'DESC']],
        offset: 50,
      });
      expect(userSessionModel.update).toHaveBeenCalledWith(
        { revokedAt: now },
        {
          where: { id: oldestSessionIds, revokedAt: null },
          returning: ['id'],
        },
      );
    });

    it('When the user does not have more active sessions than the ones to keep, then nothing is revoked', async () => {
      jest.spyOn(userSessionModel, 'findAll').mockResolvedValueOnce([]);

      const result = await repository.revokeOldestActiveSessionsOverLimit(
        v4(),
        50,
      );

      expect(result).toEqual([]);
      expect(userSessionModel.update).not.toHaveBeenCalled();
    });
  });
});
