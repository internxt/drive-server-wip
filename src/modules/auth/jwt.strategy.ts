import {
  Inject,
  UnauthorizedException,
  Logger,
  HttpException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { type User } from '../user/user.domain';
import { UserUseCases } from '../user/user.usecase';
import { Time } from '../../lib/time';
import { CacheManagerService } from '../cache-manager/cache-manager.service';
import { FeatureLimitService } from '../feature-limit/feature-limit.service';
import { type Tier } from '../feature-limit/domain/tier.domain';
import { JwtType } from './constants';

export interface JwtAuthInfo {
  platform?: string;
  tier?: Tier;
  sessionId?: string;
}

const strategyId = 'jwt.standard';
@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, strategyId) {
  static readonly id = strategyId;

  constructor(
    @Inject(UserUseCases)
    private readonly userUseCases: UserUseCases,
    private readonly cacheManagerService: CacheManagerService,
    private readonly featureLimitService: FeatureLimitService,
    configService: ConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: configService.get('secrets.jwt'),
      algorithms: ['HS256'],
    });
  }

  async validate(payload): Promise<[User, JwtAuthInfo]> {
    try {
      if (!payload.payload?.uuid) {
        throw new UnauthorizedException('Old token version detected');
      }

      if (!this.isSessionToken(payload)) {
        throw new UnauthorizedException();
      }

      const isBlacklisted = await this.cacheManagerService.isJwtBlacklisted(
        payload.jti,
      );
      if (isBlacklisted) {
        throw new UnauthorizedException();
      }

      const { uuid, platform } = payload.payload;
      const user = await this.userUseCases.getUser(uuid);
      if (!user) {
        throw new UnauthorizedException();
      }

      const userWithoutLastPasswordChangedAt =
        user.lastPasswordChangedAt === null;

      const tokenIssuedBeforeLastPasswordChange =
        user.lastPasswordChangedAt &&
        user.lastPasswordChangedAt > Time.convertTimestampToDate(payload.iat);

      if (
        !userWithoutLastPasswordChangedAt &&
        tokenIssuedBeforeLastPasswordChange
      ) {
        throw new UnauthorizedException();
      }

      let tier: Tier | undefined;
      if (user.tierId) {
        tier = await this.featureLimitService.getTier(user.tierId);
      }

      const authInfo = {
        platform,
        tier,
        // Tokens issued before sid existed reuse their jti, so every refresh of one token keeps the same session
        sessionId: payload.sid ?? payload.jti,
      };

      if (user.isGuestOnSharedWorkspace()) {
        //  Legacy shared workspaces. It is not the current workspaces implementation.
        const sharedWorkspaceHost = await this.userUseCases.getUserByUsername(
          user.bridgeUser,
        );
        return [sharedWorkspaceHost, authInfo];
      }

      return [user, authInfo];
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        throw err;
      }

      if (!(err instanceof HttpException)) {
        throw err;
      }

      Logger.error(
        `[AUTH/MIDDLEWARE] ERROR validating authorization ${
          err.message
        }, token payload ${payload}, STACK: ${(err as Error).stack},`,
      );
      throw new UnauthorizedException();
    }
  }

  private isSessionToken(payload): boolean {
    const hasSessionClaims = !!payload.jti && !!payload.sub;
    const isEmailActionToken = !!payload.payload.action;
    const isAnotherTokenType =
      !!payload.type && payload.type !== JwtType.Session;

    return hasSessionClaims && !isEmailActionToken && !isAnotherTokenType;
  }
}
