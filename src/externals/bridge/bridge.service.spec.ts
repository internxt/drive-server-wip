import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { type Logger } from '@nestjs/common';
import { createMock } from '@golevelup/ts-jest';
import { User } from '../../modules/user/user.domain';
import { CryptoService } from '../crypto/crypto.service';
import { HttpClientModule } from '../http/http.module';
import { HttpClient } from '../http/http.service';
import { BridgeService } from './bridge.service';
import {
  AxiosError,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from 'axios';
import { CryptoModule } from '../crypto/crypto.module';
import { verify, type JwtPayload } from 'jsonwebtoken';
import { generateKeyPairSync } from 'crypto';

describe('Bridge Service', () => {
  let service: BridgeService;
  let httpClient: HttpClient;
  let cryptoService: CryptoService;
  let configService: ConfigService;

  const mockedUser = User.build({
    id: 2,
    userId: 'userId',
    name: 'User Owner',
    lastname: 'Lastname',
    email: 'fake@internxt.com',
    username: 'fake',
    bridgeUser: 'fake@internxt.com',
    rootFolderId: 1,
    errorLoginCount: 0,
    isEmailActivitySended: 1,
    referralCode: null,
    referrer: null,
    syncDate: new Date(),
    uuid: 'uuid',
    lastResend: new Date(),
    credit: null,
    welcomePack: true,
    registerCompleted: true,
    backupsBucket: 'bucket',
    sharedWorkspace: true,
    avatar: 'avatar',
    password: '',
    mnemonic: '',
    hKey: undefined,
    secret_2FA: '',
    lastPasswordChangedAt: new Date(),
    emailVerified: false,
  });

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [ConfigModule, HttpClientModule, CryptoModule],
      providers: [BridgeService],
    })
      .setLogger(createMock<Logger>())
      .compile();

    service = module.get<BridgeService>(BridgeService);
    httpClient = module.get<HttpClient>(HttpClient);
    configService = module.get<ConfigService>(ConfigService);
    cryptoService = module.get<CryptoService>(CryptoService);
  });

  describe('delete file', () => {
    it('should generate the correct call', async () => {
      const testUrl = 'bridge.test.com';
      const hash = '36121346839494429743';
      const response: AxiosResponse<void> = {
        data: null,
        status: 200,
        headers: {},
        config: {} as InternalAxiosRequestConfig,
        statusText: 'OK',
      };
      jest.spyOn(configService, 'get').mockReturnValue(testUrl);
      jest.spyOn(cryptoService, 'hashSha256').mockReturnValue(hash);
      jest.spyOn(httpClient, 'delete').mockResolvedValueOnce(response);

      await service.deleteFile(
        mockedUser,
        'cc925fa0-a145-58b8-8959-8b3796fd025f',
        '6c4f6109-0f64-565d-b0c4-25091a3ec247',
      );

      expect(httpClient.delete).toHaveBeenCalledTimes(1);
      expect(httpClient.delete).toHaveBeenCalledWith(
        testUrl +
          '/buckets/cc925fa0-a145-58b8-8959-8b3796fd025f/files/6c4f6109-0f64-565d-b0c4-25091a3ec247',
        {
          headers: {
            'Content-Type': 'application/json',
            Authorization:
              'Basic ZmFrZUBpbnRlcm54dC5jb206MzYxMjEzNDY4Mzk0OTQ0Mjk3NDM=',
            'internxt-client': testUrl,
          },
        },
      );
    });
  });

  describe('sendDeactivationEmail', () => {
    const testBridgeApiUrl = 'bridge.test.com';
    const deactivationRedirectUrl = 'http://example.com/deactivations';
    const { publicKey, privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const config = {
      'apis.storage.url': testBridgeApiUrl,
      'secrets.gateway': Buffer.from(privateKey).toString('base64'),
      isDevelopment: false,
    };

    beforeEach(() => {
      jest
        .spyOn(configService, 'get')
        .mockImplementation((key: string) => config[key]);
    });

    it('When the deactivation email is requested, then it calls the bridge gateway with a signed token', async () => {
      const response: AxiosResponse<void> = {
        data: null,
        status: 200,
        headers: {},
        config: {} as InternalAxiosRequestConfig,
        statusText: 'OK',
      };
      jest.spyOn(httpClient, 'post').mockResolvedValueOnce(response);

      await service.sendDeactivationEmail(mockedUser, deactivationRedirectUrl);

      expect(httpClient.post).toHaveBeenCalledTimes(1);
      const [url, body, params] = (httpClient.post as jest.Mock).mock.calls[0];
      expect(url).toBe(
        `${testBridgeApiUrl}/v2/gateway/users/${mockedUser.uuid}/deactivation`,
      );
      expect(body).toStrictEqual({ redirect: deactivationRedirectUrl });
      const token = params.headers.Authorization.replace('Bearer ', '');
      expect(() =>
        verify(token, publicKey, { algorithms: ['RS256'] }),
      ).not.toThrow();
    });

    it('When the request to bridge fails, then it throws', async () => {
      jest.spyOn(httpClient, 'post').mockRejectedValueOnce(new Error());

      await expect(
        service.sendDeactivationEmail(mockedUser, deactivationRedirectUrl),
      ).rejects.toThrow();
    });
  });

  describe('confirmDeactivation', () => {
    const testBridgeApiUrl = 'bridge.test.com';
    const token = 'deactivationToken';
    const email = 'test@email.com';

    it('When user deactivation is being confirmed, it should make the request successfully', async () => {
      const response: AxiosResponse<{ email: string }> = {
        data: { email },
        status: 200,
        headers: {},
        config: {} as InternalAxiosRequestConfig,
        statusText: 'OK',
      };

      jest.spyOn(configService, 'get').mockReturnValue(testBridgeApiUrl);
      jest.spyOn(httpClient, 'get').mockResolvedValueOnce(response);

      await service.confirmDeactivation(token);

      expect(httpClient.get).toHaveBeenCalledTimes(1);
      expect(httpClient.get).toHaveBeenCalledWith(
        `${testBridgeApiUrl}/deactivations/${token}`,
        expect.any(Object),
      );
    });

    it('When confirming the deactivation fails, then the error raised does not include the deactivation link', async () => {
      const bridgeError = Object.assign(
        new Error('Request failed with status code 500'),
        { config: { url: `${testBridgeApiUrl}/deactivations/${token}` } },
      );
      jest.spyOn(configService, 'get').mockReturnValue(testBridgeApiUrl);
      jest.spyOn(httpClient, 'get').mockRejectedValueOnce(bridgeError);

      const error = await service
        .confirmDeactivation(token)
        .catch((error) => error);

      expect(error).toEqual(
        new Error('Bridge deactivation confirmation failed'),
      );
      expect(error).not.toHaveProperty('config');
    });
  });
  describe('network tokens', () => {
    const secret = 'network-secret';
    const decode = (token: string) =>
      verify(token, secret, { algorithms: ['HS256'] }) as JwtPayload;

    beforeEach(() => {
      jest
        .spyOn(configService, 'get')
        .mockImplementation((key: string) =>
          key === 'secrets.bridgeJwt' ? secret : undefined,
        );
    });

    it('When a network token is generated, then it is only valid for the given user and bucket', () => {
      const token = service.generateNetworkToken('user-uuid', 'bucket-id', 60);

      const payload = decode(token);
      expect(payload).toMatchObject({
        uuid: 'user-uuid',
        bucket: 'bucket-id',
        aud: 'bridge-network',
      });
      expect(payload.exp - payload.iat).toBe(60);
    });
  });

  describe('download source', () => {
    const fileUrl = 'https://bridge.test/buckets/bucket/files/file-id';

    const givenBridgeReturns = (...bodies: object[]) => {
      const get = jest.spyOn(httpClient, 'get');
      bodies.forEach((data) =>
        get.mockResolvedValueOnce({ data } as AxiosResponse),
      );
      return get;
    };

    const getSource = () =>
      service.getDownloadSource(mockedUser, 'bucket', 'file-id');

    beforeEach(() => {
      jest.spyOn(configService, 'get').mockReturnValue('https://bridge.test');
    });

    it('When the file exists, then its url, index and hmac are returned using the owner credentials', async () => {
      const get = givenBridgeReturns({
        index: 'index',
        hmac: { type: 'sha512', value: 'hmac' },
        shards: [{ index: 0, url: 'url' }],
      });

      const source = await getSource();

      expect(source).toEqual({ urls: ['url'], index: 'index', hmac: 'hmac' });
      expect(get).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith(`${fileUrl}/info`, {
        headers: expect.objectContaining({
          Authorization: expect.stringMatching(/^Basic /),
        }),
      });
    });

    it('When an old file is split in parts, then the urls of its content are returned in order', async () => {
      const get = givenBridgeReturns({ index: 'index' }, [
        { index: 2, url: 'parity', parity: true },
        { index: 1, url: 'second', parity: false },
        { index: 0, url: 'first', parity: false },
      ]);

      const source = await getSource();

      expect(source).toEqual({
        urls: ['first', 'second'],
        index: 'index',
        hmac: null,
      });
      expect(get).toHaveBeenLastCalledWith(
        `${fileUrl}?skip=0&limit=10000`,
        expect.anything(),
      );
    });

    it('When a part of an old file is missing, then it fails', async () => {
      givenBridgeReturns({ index: 'index' }, [
        { index: 0, url: 'first' },
        { index: 1 },
      ]);

      await expect(getSource()).rejects.toThrow('Missing file parts');
    });

    it('When the file is not in the network, then it can not be downloaded', async () => {
      jest
        .spyOn(httpClient, 'get')
        .mockRejectedValueOnce({ response: { status: 404 } });

      const source = await getSource();

      expect(source).toBeNull();
    });

    it.each([
      ['responds with an error', { response: { status: 500 } }],
      ['does not respond', new Error('timeout')],
    ])('When the network %s, then it fails', async (_reason, error) => {
      jest.spyOn(httpClient, 'get').mockRejectedValueOnce(error);

      await expect(getSource()).rejects.toBe(error);
    });
  });

  describe('Temporary errors', () => {
    const errorWithStatus = (status?: number) =>
      new AxiosError(
        'Network error',
        undefined,
        undefined,
        undefined,
        status ? ({ status } as AxiosResponse) : undefined,
      );

    it.each([undefined, 429, 500, 503])(
      'When the network fails with status %s, then the error is temporary',
      (status) => {
        const isTemporary = BridgeService.isTemporaryError(
          errorWithStatus(status),
        );

        expect(isTemporary).toBe(true);
      },
    );

    it.each([400, 401, 403])(
      'When the network rejects the request with status %s, then the error is not temporary',
      (status) => {
        const isTemporary = BridgeService.isTemporaryError(
          errorWithStatus(status),
        );

        expect(isTemporary).toBe(false);
      },
    );

    it('When the error does not come from the network, then it is not temporary', () => {
      const isTemporary = BridgeService.isTemporaryError(new TypeError('bug'));

      expect(isTemporary).toBe(false);
    });
  });
});
