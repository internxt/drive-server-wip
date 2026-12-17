export interface UserSessionAttributes {
  id: string;
  userUuid: string;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export class UserSession implements UserSessionAttributes {
  id: string;
  userUuid: string;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;

  private constructor({
    id,
    userUuid,
    revokedAt,
    createdAt,
    updatedAt,
  }: UserSessionAttributes) {
    this.id = id;
    this.userUuid = userUuid;
    this.revokedAt = revokedAt ?? null;
    this.createdAt = createdAt;
    this.updatedAt = updatedAt;
  }

  static build(attributes: UserSessionAttributes): UserSession {
    return new UserSession(attributes);
  }
}
