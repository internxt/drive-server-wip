import { Logger, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SequelizeModule } from '@nestjs/sequelize';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { LoggerModule } from 'nestjs-pino';
import { stdSerializers } from 'pino-http';
import { FileModule } from './modules/file/file.module';
import { TrashModule } from './modules/trash/trash.module';
import { FolderModule } from './modules/folder/folder.module';
import { AuthModule } from './modules/auth/auth.module';
import { UserModule } from './modules/user/user.module';
import configuration from './config/configuration';
import { NotificationModule } from './externals/notifications/notifications.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { ShareModule } from './modules/share/share.module';
import { SendModule } from './modules/send/send.module';
import { BridgeModule } from './externals/bridge/bridge.module';
import { DeviceModule } from './modules/device/device.module';
import { CryptoModule } from './externals/crypto/crypto.module';
import { SharedWorkspaceModule } from './shared-workspace/shared-workspace.module';
import { ThumbnailModule } from './modules/thumbnail/thumbnail.module';
import { FavoriteModule } from './modules/favorite/favorite.module';
import { FuzzySearchModule } from './modules/fuzzy-search/fuzzy-search.module';
import { SharingModule } from './modules/sharing/sharing.module';
import { AppSumoModule } from './modules/app-sumo/app-sumo.module';
import { PlanModule } from './modules/plan/plan.module';
import { WorkspacesModule } from './modules/workspaces/workspaces.module';
import { GatewayModule } from './modules/gateway/gateway.module';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { HttpGlobalExceptionFilter } from './common/filters/http-global-exception-filter.exception';
import { JobsModule } from './modules/jobs/jobs.module';
import { nanoid } from 'nanoid';
import { getClientIdFromHeaders } from './common/decorators/client.decorator';
import { AuthGuard } from './modules/auth/auth.guard';
import { CacheManagerModule } from './modules/cache-manager/cache-manager.module';
import { ReferralModule } from './modules/referral/referral.module';
import { HealthModule } from './infrastructure/health/health.module';
import { ClientVersionModule } from './modules/client-version/client-version.module';
import { ClientVersionGuard } from './modules/client-version/client-version.guard';
import { OutdatedClientInterceptor } from './modules/client-version/outdated-client-notification/outdated-client.interceptor';
import { ClsModule } from 'nestjs-cls';
import {
  HEAVY_READ_POOL_CONNECTION,
  heavyReadPoolModels,
} from './config/heavy-read-pool-connection';

const isCronjobInstance = process.env.EXECUTE_JOBS === 'true';
const appName = isCronjobInstance ? 'drive-server-cronjob' : 'drive-server';

const sensitiveErrorPaths = [
  'parameters',
  'original.parameters',
  'parent.parameters',
  'errors[*].instance',
  'aggregateErrors[*].instance',
  'config.headers.Authorization',
  'config.headers.authorization',
  'config.auth',
  'request',
  'response.config',
  'response.request',
];

@Module({
  imports: [
    ClsModule.forRoot({
      global: true,
      middleware: { mount: false },
    }),
    LoggerModule.forRoot({
      pinoHttp: {
        name: appName,
        genReqId: (_req) => nanoid(),
        level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
        base: undefined,
        transport:
          process.env.NODE_ENV === 'development'
            ? {
                target: 'pino-pretty',
                options: {
                  colorize: true,
                  translateTime: true,
                  singleLine: true,
                  levelFirst: true,
                },
              }
            : undefined,
        formatters: {
          level: (label) => {
            return { level: label };
          },
        },
        serializers: {
          req: (req) => ({
            reqId: req.id,
            clientId: getClientIdFromHeaders(req),
            version: req.headers['internxt-version'],
          }),
          res: () => undefined,
          error: (error) =>
            error instanceof Error ? stdSerializers.err(error) : error,
        },
        redact: [
          'req.headers.authorization',
          ...sensitiveErrorPaths.flatMap((path) => [
            `err.${path}`,
            `error.${path}`,
          ]),
        ],
        autoLogging: false,
      },
    }),
    ConfigModule.forRoot({
      envFilePath: [`.env.${process.env.NODE_ENV}`],
      load: [configuration],
      isGlobal: true,
    }),
    SequelizeModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => ({
        dialect: 'postgres',
        autoLoadModels: true,
        synchronize: false,
        host: configService.get('database.host'),
        port: configService.get('database.port'),
        username: configService.get('database.username'),
        password: configService.get('database.password'),
        database: configService.get('database.database'),
        replication:
          !configService.get('isDevelopment') && !isCronjobInstance
            ? configService.get('database.replication')
            : false,
        pool: {
          maxConnections: Number.MAX_SAFE_INTEGER,
          maxIdleTime: 30000,
          max: 20,
          min: 0,
          idle: 20000,
          acquire: 20000,
        },
        dialectOptions: {
          ...(configService.get('isProduction')
            ? { ssl: { require: true, rejectUnauthorized: false } }
            : {}),
          application_name: appName,
          // Cancels queries exceeding their timeout to prevent long-running queries.
          // Cronjob instances get a longer timeout (10 min) since they may run heavier operations.
          statement_timeout: isCronjobInstance ? 600000 : 115000,
        },
        logging: !configService.get('database.debug')
          ? false
          : (sql: string) => {
              const logger = new Logger('SequelizeSQL');
              try {
                const oneLineQuery = sql
                  .replace(/^Executing \([^)]+\):\s*/, '')
                  .replace(/\s+/g, ' ')
                  .trim();
                logger.debug(oneLineQuery);
              } catch (error) {
                logger.debug('Failed to format sql', sql);
              }
            },
      }),
    }),
    SequelizeModule.forRootAsync({
      name: HEAVY_READ_POOL_CONNECTION,
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => {
        const heavyReadPoolUrl = configService.get(
          'database.heavyReadPool.url',
        );
        const useHeavyReadPool = !!heavyReadPoolUrl;
        if (!useHeavyReadPool) {
          new Logger('HeavyReadPool').warn(
            'HEAVY_READ_PGBOUNCER_URL not set, heavy read pool falls back to the main database config instead of pooling',
          );
        }
        const useReplication =
          !configService.get('isDevelopment') && !isCronjobInstance;

        return {
          name: HEAVY_READ_POOL_CONNECTION,
          dialect: 'postgres',
          // Binds a copy of each model to this connection, leaving the default connection models untouched
          repositoryMode: true,
          autoLoadModels: false,
          models: heavyReadPoolModels,
          synchronize: false,
          ...(useHeavyReadPool
            ? { uri: heavyReadPoolUrl }
            : {
                host: configService.get('database.host'),
                port: configService.get('database.port'),
                username: configService.get('database.username'),
                password: configService.get('database.password'),
                database: configService.get('database.database'),
                replication: useReplication
                  ? configService.get('database.replication')
                  : false,
              }),
          pool: {
            max: 20,
            min: 0,
            idle: 20000,
            acquire: 20000,
          },
          dialectOptions: {
            ...(configService.get('isProduction')
              ? { ssl: { require: true, rejectUnauthorized: false } }
              : {}),
            application_name: `${appName}-heavy-read-pool`,
            ...(useHeavyReadPool ? {} : { statement_timeout: 115000 }),
          },
          logging: false,
        };
      },
    }),
    EventEmitterModule.forRoot({ wildcard: true, delimiter: '.' }),
    ...(isCronjobInstance ? [JobsModule] : []),
    NotificationModule,
    NotificationsModule,
    FileModule,
    FolderModule,
    ShareModule,
    TrashModule,
    AuthModule,
    UserModule,
    SendModule,
    BridgeModule,
    DeviceModule,
    CryptoModule,
    SharedWorkspaceModule,
    ThumbnailModule,
    FavoriteModule,
    FuzzySearchModule,
    SharingModule,
    AppSumoModule,
    PlanModule,
    WorkspacesModule,
    GatewayModule,
    CacheManagerModule,
    ReferralModule,
    HealthModule,
    ClientVersionModule,
  ],
  controllers: [],
  providers: [
    {
      provide: APP_FILTER,
      useClass: HttpGlobalExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: ClientVersionGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: OutdatedClientInterceptor,
    },
  ],
})
export class AppModule {}
