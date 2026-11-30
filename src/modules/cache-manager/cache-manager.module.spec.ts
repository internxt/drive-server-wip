import { Test } from '@nestjs/testing';
import { CacheManagerModule } from './cache-manager.module';
import { ConfigModule } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import { EventEmitter } from 'events';
import * as keyvRedis from '@keyv/redis';

jest.mock('@keyv/redis');

describe('CacheManagerModule', () => {
  let loggerErrorSpy;
  let mockRedisClient;

  beforeEach(() => {
    mockRedisClient = new EventEmitter();
    (keyvRedis.createKeyv as jest.Mock) = jest
      .fn()
      .mockReturnValue(mockRedisClient);
    loggerErrorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => {
    jest.clearAllMocks();
    loggerErrorSpy.mockRestore();
  });

  it('When the cache connection fails, then the error is logged without the connection details', async () => {
    await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              cache: {
                redisConnectionString: 'redis://:cache-password@localhost:6379',
              },
            }),
          ],
        }),
        CacheManagerModule,
      ],
    })
      .overrideProvider('CACHE_MANAGER')
      .useValue({})
      .compile();
    const error = new Error('Connection refused');

    mockRedisClient.emit('error', error);

    expect(loggerErrorSpy).toHaveBeenCalledWith(
      { err: error },
      'Error on redis client',
    );
  });
});
