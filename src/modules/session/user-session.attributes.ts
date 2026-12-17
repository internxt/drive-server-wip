export interface UserSessionAttributes {
  id: string;
  userUuid: string;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
