import { v4 } from 'uuid';
import { AccountSetupStatus } from './account-setup.attributes';
import { newAccountSetup } from '../../../test/fixtures';

describe('AccountSetup', () => {
  describe('isInProgress', () => {
    it('When it is awaiting payment, then the purchase is in progress', () => {
      const accountSetup = newAccountSetup({
        status: AccountSetupStatus.AwaitingPayment,
      });

      const isInProgress = accountSetup.isInProgress();

      expect(isInProgress).toBe(true);
    });

    it('When the setup email was sent, then the purchase is in progress', () => {
      const accountSetup = newAccountSetup({
        status: AccountSetupStatus.PendingSetup,
      });

      const isInProgress = accountSetup.isInProgress();

      expect(isInProgress).toBe(true);
    });

    it('When it was cancelled, then the purchase is not in progress', () => {
      const accountSetup = newAccountSetup({
        status: AccountSetupStatus.Cancelled,
      });

      const isInProgress = accountSetup.isInProgress();

      expect(isInProgress).toBe(false);
    });
  });

  describe('hasPendingAccountSetup', () => {
    it('When the setup email was sent, then the signup is blocked', () => {
      const accountSetup = newAccountSetup({
        status: AccountSetupStatus.PendingSetup,
      });

      const isPending = accountSetup.hasPendingAccountSetup();

      expect(isPending).toBe(true);
    });

    it('When the plan was paid before the setup email, then the signup is blocked', () => {
      const accountSetup = newAccountSetup({
        status: AccountSetupStatus.AwaitingPayment,
        tierId: v4(),
      });

      const isPending = accountSetup.hasPendingAccountSetup();

      expect(isPending).toBe(true);
    });

    it('When the plan is not paid yet, then the signup is open', () => {
      const accountSetup = newAccountSetup({
        status: AccountSetupStatus.AwaitingPayment,
        tierId: null,
      });

      const isPending = accountSetup.hasPendingAccountSetup();

      expect(isPending).toBe(false);
    });

    it('When it was cancelled, then the signup is open', () => {
      const accountSetup = newAccountSetup({
        status: AccountSetupStatus.Cancelled,
        tierId: v4(),
      });

      const isPending = accountSetup.hasPendingAccountSetup();

      expect(isPending).toBe(false);
    });
  });
});
