export enum AccountSetupStatus {
  AwaitingPayment = 'awaiting_payment',
  PendingSetup = 'pending_setup',
  Cancelled = 'cancelled',
}

export interface AccountSetupAttributes {
  userUuid: string;
  email: string;
  status: AccountSetupStatus;
  tierId: string | null;
  setupEmailSentAt: Date | null;
  setupEmailResendCount: number;
  createdAt?: Date;
  updatedAt?: Date;
}
