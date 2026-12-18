export interface UserSessionAttributes {
  id: string;
  userUuid: string;
  lastRefreshedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export class UserSession implements UserSessionAttributes {
  id: string;
  userUuid: string;
  lastRefreshedAt: Date;
  createdAt: Date;
  updatedAt: Date;

  private constructor({
    id,
    userUuid,
    lastRefreshedAt,
    createdAt,
    updatedAt,
  }: UserSessionAttributes) {
    this.id = id;
    this.userUuid = userUuid;
    this.lastRefreshedAt = lastRefreshedAt;
    this.createdAt = createdAt;
    this.updatedAt = updatedAt;
  }

  static build(attributes: UserSessionAttributes): UserSession {
    return new UserSession(attributes);
  }
}
