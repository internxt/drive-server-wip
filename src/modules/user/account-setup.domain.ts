import {
  AccountSetupStatus,
  type AccountSetupAttributes,
} from './account-setup.attributes';

export class AccountSetup implements AccountSetupAttributes {
  userUuid: string;
  email: string;
  status: AccountSetupStatus;
  tierId: string | null;
  setupEmailSentAt: Date | null;
  setupEmailResendCount: number;
  createdAt?: Date;
  updatedAt?: Date;

  private constructor({
    userUuid,
    email,
    status,
    tierId,
    setupEmailSentAt,
    setupEmailResendCount,
    createdAt,
    updatedAt,
  }: AccountSetupAttributes) {
    this.userUuid = userUuid;
    this.email = email;
    this.status = status;
    this.tierId = tierId ?? null;
    this.setupEmailSentAt = setupEmailSentAt ?? null;
    this.setupEmailResendCount = setupEmailResendCount ?? 0;
    this.createdAt = createdAt;
    this.updatedAt = updatedAt;
  }

  static build(attributes: AccountSetupAttributes): AccountSetup {
    return new AccountSetup(attributes);
  }

  isAwaitingPayment(): boolean {
    return this.status === AccountSetupStatus.AwaitingPayment;
  }

  isPendingSetup(): boolean {
    return this.status === AccountSetupStatus.PendingSetup;
  }

  isInProgress(): boolean {
    return this.isAwaitingPayment() || this.isPendingSetup();
  }

  hasPendingAccountSetup(): boolean {
    const hasPaidBeforeTheSetupEmail =
      this.isAwaitingPayment() && this.tierId != null;

    return this.isPendingSetup() || hasPaidBeforeTheSetupEmail;
  }
}
