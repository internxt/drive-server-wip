import { createMock } from '@golevelup/ts-jest';
import { Test, type TestingModule } from '@nestjs/testing';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { v4 } from 'uuid';
import { AppModule } from '../../src/app.module';
import { asyncLocalStorageMiddleware } from '../../src/common/async-local-storage/async-local-storage';
import { TransformInterceptor } from '../../src/lib/transform.interceptor';
import { AuthGuard } from '../../src/modules/auth/auth.guard';
import { BridgeService } from '../../src/externals/bridge/bridge.service';
import { MailerService } from '../../src/externals/mailer/mailer.service';
import { NewsletterService } from '../../src/externals/newsletter';
import { NotificationListener } from '../../src/externals/notifications/listeners/notification.listener';

class MockBridgeService {
  private readonly networkUsersByEmail = new Map<
    string,
    { userId: string; uuid: string }
  >();

  createUser(email: string) {
    if (!this.networkUsersByEmail.has(email)) {
      this.networkUsersByEmail.set(email, {
        userId: `$2a$08$${v4().replace(/-/g, '').substring(0, 53)}`,
        uuid: v4(),
      });
    }

    return Promise.resolve(this.networkUsersByEmail.get(email));
  }

  async createBucket() {
    return { id: v4().substring(0, 24), name: 'test-bucket' };
  }

  async deleteFile() {
    return;
  }

  setStorage() {
    return Promise.resolve();
  }

  createNetworkEnvironment() {
    return {};
  }
}

const defaultProviders = () =>
  new Map<unknown, unknown>([
    [BridgeService, new MockBridgeService()],
    [MailerService, createMock<MailerService>()],
    [NewsletterService, createMock<NewsletterService>()],
    [NotificationListener, createMock<NotificationListener>()],
  ]);

export interface CreateTestAppOptions {
  enableAuthGuard?: boolean;
  enableValidationPipe?: boolean;
  enableTransformInterceptor?: boolean;
  enableExtendedQueryParser?: boolean;
  overrides?: [token: unknown, value: unknown][];
}

export async function createTestApp(
  options: CreateTestAppOptions = {},
): Promise<NestExpressApplication> {
  const {
    enableAuthGuard = true,
    enableValidationPipe = true,
    enableTransformInterceptor = true,
    enableExtendedQueryParser = true,
    overrides = [],
  } = options;
  const providers = new Map([...defaultProviders(), ...overrides]);
  const moduleBuilder = Test.createTestingModule({ imports: [AppModule] });
  for (const [token, value] of providers) {
    moduleBuilder.overrideProvider(token).useValue(value);
  }
  const moduleFixture: TestingModule = await moduleBuilder.compile();
  const app = moduleFixture.createNestApplication<NestExpressApplication>();
  app.use(asyncLocalStorageMiddleware());
  if (enableAuthGuard) {
    const reflector = app.get(Reflector);
    app.useGlobalGuards(new AuthGuard(reflector));
  }
  if (enableExtendedQueryParser) {
    app.set('query parser', 'extended');
  }
  if (enableValidationPipe) {
    app.useGlobalPipes(
      new ValidationPipe({ transform: true, whitelist: true }),
    );
  }
  if (enableTransformInterceptor) {
    app.useGlobalInterceptors(new TransformInterceptor());
  }
  await app.init();

  return app;
}
