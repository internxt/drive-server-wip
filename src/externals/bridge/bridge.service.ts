import { Logger, Inject, Injectable, HttpStatus } from '@nestjs/common';
import { signWithExpiry } from '../../middlewares/passport';
import { ConfigService } from '@nestjs/config';
import { type FileAttributes } from '../../modules/file/file.domain';
import { type User } from '../../modules/user/user.domain';
import { type UserAttributes } from '../../modules/user/user.attributes';
import { CryptoService } from '../crypto/crypto.service';
import { HttpClient } from '../http/http.service';
import { AxiosError, isAxiosError } from 'axios';
import { Environment } from '@internxt/inxt-js';
import { BridgeUserNotFoundException } from './exception/bridge-user-not-found.exception';
import { BridgeException } from './exception/bridge.exception';
import { BridgeUserEmailAlreadyInUseException } from './exception/bridge-user-email-already-in-use.exception';

const NETWORK_TOKEN_AUDIENCE = 'bridge-network';
const MAX_OLD_FILE_PARTS = 10000;

function signToken(duration: string, secret: string, isDevelopment?: boolean) {
  return signWithExpiry({}, Buffer.from(secret, 'base64').toString('utf8'), {
    algorithm: 'RS256',
    expiresIn: duration,
    ...(isDevelopment ? { allowInsecureKeySizes: true } : null),
  });
}

@Injectable()
export class BridgeService {
  constructor(
    private readonly cryptoService: CryptoService,
    private readonly httpClient: HttpClient,
    @Inject(ConfigService)
    private readonly configService: ConfigService,
  ) {}

  static handleUpdateUserEmailError(error: AxiosError) {
    switch (error.response.status) {
      case HttpStatus.CONFLICT:
        throw new BridgeUserEmailAlreadyInUseException();
      case HttpStatus.NOT_FOUND:
        throw new BridgeUserNotFoundException();
      default:
        throw new BridgeException('Error updating user email');
    }
  }

  static isTemporaryError(error: unknown): boolean {
    if (!isAxiosError(error)) {
      return false;
    }

    const status = error.response?.status;

    return (
      !status ||
      status === HttpStatus.TOO_MANY_REQUESTS ||
      status >= HttpStatus.INTERNAL_SERVER_ERROR
    );
  }

  private authorizationHeaders(user: string, password: string | number) {
    const hashedPassword = this.cryptoService.hashSha256(password.toString());
    const credential = Buffer.from(`${user}:${hashedPassword}`).toString(
      'base64',
    );
    return {
      Authorization: `Basic ${credential}`,
    };
  }

  private clientHeader() {
    return {
      'internxt-client': this.configService.get('apis.storage.internxtClient'),
    };
  }

  createNetworkEnvironment(
    bridgeUser: UserAttributes['bridgeUser'],
    bridgePass: UserAttributes['userId'],
  ): Environment {
    return new Environment({
      bridgePass,
      bridgeUser,
      bridgeUrl: this.networkUrl,
      appDetails: {
        clientName: this.configService.get('apis.storage.internxtClient'),
        clientVersion: '1.0.0',
        customHeaders: {
          ...this.clientHeader(),
        },
      },
    });
  }

  async getDownloadSource(
    owner: Pick<UserAttributes, 'bridgeUser' | 'userId'>,
    bucketId: FileAttributes['bucket'],
    fileId: FileAttributes['fileId'],
  ): Promise<{ urls: string[]; index: string; hmac: string | null } | null> {
    const fileUrl = `${this.networkUrl}/buckets/${bucketId}/files/${fileId}`;
    const params = {
      headers: {
        ...this.authorizationHeaders(owner.bridgeUser, owner.userId),
        ...this.clientHeader(),
      },
    };

    try {
      const { data: file } = await this.httpClient.get(
        `${fileUrl}/info`,
        params,
      );
      let parts: { index: number; url: string }[] = file.shards;

      if (!parts) {
        // Old files (v1) do not include their parts. Parity ones are not content
        const response = await this.httpClient.get(
          `${fileUrl}?skip=0&limit=${MAX_OLD_FILE_PARTS}`,
          params,
        );
        parts = response.data.filter(({ parity }) => !parity);
      }

      if (parts.length === 0 || parts.some(({ url }) => !url)) {
        throw new Error('Missing file parts');
      }

      parts.sort((a, b) => a.index - b.index);

      return {
        urls: parts.map(({ url }) => url),
        index: file.index,
        hmac: file.shards ? (file.hmac?.value ?? null) : null,
      };
    } catch (error) {
      if (error.response?.status === HttpStatus.NOT_FOUND) {
        Logger.warn(
          { bucketId, fileId, error: error.message },
          '[BRIDGE_SERVICE/DOWNLOAD_SOURCE]: File not found in the network',
        );
        return null;
      }

      throw error;
    }
  }

  async createBucket(
    networkUser: UserAttributes['bridgeUser'],
    networkPass: UserAttributes['userId'],
  ): Promise<{
    user: UserAttributes['bridgeUser'];
    encryptionKey: string;
    publicPermissions: string[];
    created: string;
    maxFrameSize: number;
    name: string;
    pubkeys: string[];
    transfer: number;
    storage: number;
    id: string;
  }> {
    const hashedPassword = this.cryptoService.hashSha256(networkPass);
    const credential = Buffer.from(`${networkUser}:${hashedPassword}`).toString(
      'base64',
    );

    const params = {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${credential}`,
        ...this.clientHeader(),
      },
    };

    const url = this.configService.get('apis.storage.url');
    const res = await this.httpClient.post(`${url}/buckets`, {}, params);

    return res.data;
  }

  generateNetworkToken(
    userUuid: string,
    bucketId: string,
    expiresInSeconds: number,
  ): string {
    return signWithExpiry(
      { uuid: userUuid, bucket: bucketId },
      this.configService.get('secrets.bridgeJwt'),
      {
        algorithm: 'HS256',
        expiresIn: expiresInSeconds,
        audience: NETWORK_TOKEN_AUDIENCE,
      },
    );
  }

  get networkUrl(): string {
    return this.configService.get('apis.storage.url');
  }

  async createUser(networkUserId: UserAttributes['bridgeUser']): Promise<{
    userId: UserAttributes['bridgeUser'];
    uuid: UserAttributes['uuid'];
  }> {
    const bcryptId = this.cryptoService.hashBcrypt(networkUserId);
    const networkPassword = this.cryptoService.hashSha256(bcryptId);

    const jwt = signToken(
      '5m',
      this.configService.get('secrets.gateway'),
      this.configService.get('isDevelopment'),
    );

    const response = await this.httpClient.post(
      `${this.networkUrl}/v2/gateway/users`,
      { email: networkUserId, password: networkPassword },
      {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
          ...this.clientHeader(),
        },
      },
    );

    return { userId: bcryptId, uuid: response.data.uuid };
  }

  public async deleteFile(
    user: Pick<User, 'bridgeUser' | 'userId'>,
    bucket: FileAttributes['bucket'],
    bucketEntry: FileAttributes['fileId'],
  ): Promise<void> {
    const url = this.configService.get('apis.storage.url');
    const params = {
      headers: {
        'Content-Type': 'application/json',
        ...this.authorizationHeaders(user.bridgeUser, user.userId),
        ...this.clientHeader(),
      },
    };

    Logger.log(
      `[INXT removeFile]: User: ${user.bridgeUser}, Bucket: ${bucket}, File: ${bucketEntry}`,
    );

    await this.httpClient
      .delete(`${url}/buckets/${bucket}/files/${bucketEntry}`, params)
      .catch((err) => {
        if (err.response.status !== 500) {
          Logger.log(
            `[INXT removeFile]: Error User: ${user.bridgeUser}, Bucket: ${bucket}, File: ${bucketEntry}`,
          );
          return;
        }
        throw err;
      });
  }

  async addStorage(uuid: UserAttributes['uuid'], bytes: number): Promise<void> {
    try {
      const url = this.configService.get('apis.storage.url');
      const username = this.configService.get('apis.storage.auth.username');
      const password = this.configService.get('apis.storage.auth.password');

      const params = {
        headers: { 'Content-Type': 'application/json', ...this.clientHeader() },
        auth: { username, password },
      };

      await this.httpClient.put(
        `${url}/gateway/increment-storage-by-uuid`,
        { uuid, bytes },
        params,
      );
    } catch (error) {
      Logger.error(`
      BridgeService/addStorage: 
      
      Params: 
        uuid: ${uuid}
        bytes: ${bytes}
   
      AddStorage Error: ${error.message}, STATUS: ${error.response?.status}
      `);
    }
  }

  async setStorage(email: UserAttributes['email'], bytes: number) {
    try {
      const url = this.configService.get('apis.storage.url');
      const username = this.configService.get('apis.storage.auth.username');
      const password = this.configService.get('apis.storage.auth.password');

      const params = {
        headers: { 'Content-Type': 'application/json', ...this.clientHeader() },
        auth: { username, password },
      };

      await this.httpClient.post(
        `${url}/gateway/upgrade`,
        { email, bytes },
        params,
      );
    } catch (error) {
      Logger.error(`
      [BRIDGESERVICE/SETSTORAGE]: There was an error while trying to set user storage space Error: ${error.message}, STATUS: ${error.response?.status}
      `);
      throw error;
    }
  }

  async getLimit(
    networkUser: UserAttributes['bridgeUser'],
    networkPass: UserAttributes['userId'],
  ): Promise<number> {
    const hashedNetworkPassword = this.cryptoService.hashSha256(networkPass);
    const basicAuth = Buffer.from(
      `${networkUser}:${hashedNetworkPassword}`,
    ).toString('base64');

    const url = this.configService.get('apis.storage.url');

    return this.httpClient
      .get(`${url}/limit`, {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Basic ${basicAuth}`,
          ...this.clientHeader(),
        },
      })
      .then<number>((response) => response.data.maxSpaceBytes);
  }

  async updateUserEmail(userUUID: string, newEmail: string): Promise<any> {
    try {
      const jwt = signToken(
        '5m',
        this.configService.get('secrets.gateway'),
        this.configService.get('isDevelopment'),
      );

      const params = {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
          ...this.clientHeader(),
        },
      };

      await this.httpClient.patch(
        `${this.networkUrl}/v2/gateway/users/${userUUID}`,
        { email: newEmail },
        params,
      );
    } catch (error) {
      if (error instanceof AxiosError) {
        BridgeService.handleUpdateUserEmailError(error);
      }

      throw error;
    }
  }

  async sendDeactivationEmail(
    user: Pick<User, 'uuid'>,
    deactivationRedirectUrl: string,
  ): Promise<void> {
    try {
      const jwt = signToken(
        '5m',
        this.configService.get('secrets.gateway'),
        this.configService.get('isDevelopment'),
      );

      const params = {
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${jwt}`,
          ...this.clientHeader(),
        },
      };

      await this.httpClient.post(
        `${this.networkUrl}/v2/gateway/users/${user.uuid}/deactivation`,
        { redirect: deactivationRedirectUrl },
        params,
      );
    } catch (error) {
      Logger.error(
        {
          category: 'BRIDGE_SERVICE/DEACTIVATION_EMAIL',
          userUuid: user.uuid,
          error,
          status: error.response?.status,
        },
        'There was an error while trying to send deactivation email',
      );
      throw error;
    }
  }

  async confirmDeactivation(token: string): Promise<string> {
    try {
      const bridgeApiUrl = this.configService.get('apis.storage.url');

      const params = {
        headers: {
          'Content-Type': 'application/json',
          ...this.clientHeader(),
        },
      };

      const response = await this.httpClient.get(
        `${bridgeApiUrl}/deactivations/${token}`,
        params,
      );

      return response.data.email;
    } catch (error) {
      Logger.error(
        {
          status: error.response?.status,
          code: error.code,
          data: error.response?.data,
        },
        '[BRIDGE_SERVICE/DEACTIVATE_USER]: There was an error while trying to deactivate user',
      );

      throw new Error('Bridge deactivation confirmation failed', {
        cause: error,
      });
    }
  }
}
