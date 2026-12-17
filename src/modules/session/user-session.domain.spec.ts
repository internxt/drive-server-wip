import { newUserSession } from '../../../test/fixtures';
import { Time } from '../../lib/time';

describe('UserSession', () => {
  describe('isRevoked', () => {
    it('When the session has a revocation date, then it is revoked', () => {
      const session = newUserSession({ revokedAt: Time.now() });

      const isRevoked = session.isRevoked();

      expect(isRevoked).toBe(true);
    });

    it('When the session has no revocation date, then it is not revoked', () => {
      const session = newUserSession({ revokedAt: null });

      const isRevoked = session.isRevoked();

      expect(isRevoked).toBe(false);
    });
  });
});
