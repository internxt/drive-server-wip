import { createServer, type Server } from 'http';
import { type AddressInfo } from 'net';
import { type NestExpressApplication } from '@nestjs/platform-express';
import { getModelToken } from '@nestjs/sequelize';
import axios from 'axios';
import { Logger, PinoLogger } from 'nestjs-pino';
import { symbols } from 'pino';
import { v4 } from 'uuid';
import { createTestApp } from '../../test/helpers/test-app.helper';
import { UserModel } from '../modules/user/user.model';

describe('Error logs', () => {
  let app: NestExpressApplication;
  let externalService: Server;
  let externalServiceUrl: string;
  let writtenLogs: string[];

  const lastLog = () => JSON.parse(writtenLogs.at(-1));
  const allLogs = () => writtenLogs.join();

  const failToSavePassword = (password: string) =>
    app
      .get(getModelToken(UserModel))
      .update({ password }, { where: { id: 'not-a-number' } })
      .catch((error) => error);

  const failToCallExternalService = (accessToken: string) =>
    axios
      .post(
        `${externalServiceUrl}/users`,
        { name: 'My file' },
        { headers: { Authorization: `Bearer ${accessToken}` } },
      )
      .catch((error) => error);

  beforeAll(async () => {
    app = await createTestApp();
    externalService = createServer((_req, res) => {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ reason: 'Service unavailable' }));
    }).listen(0);
    externalServiceUrl = `http://127.0.0.1:${(externalService.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    writtenLogs = [];
    const backgroundPino = (await app.resolve(PinoLogger)).logger;
    for (const pino of [PinoLogger.root, backgroundPino]) {
      jest.spyOn(pino[symbols.streamSym], 'write').mockImplementation((log) => {
        writtenLogs.push(log);
        return true;
      });
    }
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    externalService.close();
    await app.close();
  });

  it('When saving a password fails, then the query is logged without the password', async () => {
    const password = v4();
    const error = await failToSavePassword(password);

    PinoLogger.root.error({ err: error }, 'Saving the password failed');

    const loggedError = lastLog().err;
    expect(loggedError.message).toContain('invalid input syntax');
    expect(loggedError.sql).toContain('SET "password"=$1');
    expect(loggedError.parameters).toBe('[Redacted]');
    expect(allLogs()).not.toContain(password);
  });

  it('When a call to an external service fails, then the request and the response are logged without the credentials', async () => {
    const accessToken = v4();
    const error = await failToCallExternalService(accessToken);

    PinoLogger.root.error({ err: error }, 'The external service failed');

    const loggedError = lastLog().err;
    expect(loggedError.config.url).toBe(`${externalServiceUrl}/users`);
    expect(loggedError.config.data).toBe('{"name":"My file"}');
    expect(loggedError.response.data).toEqual({
      reason: 'Service unavailable',
    });
    expect(loggedError.config.headers.Authorization).toBe('[Redacted]');
    expect(loggedError.request).toBe('[Redacted]');
    expect(allLogs()).not.toContain(accessToken);
  });

  it('When the error is logged outside a request, then the credentials are not logged either', async () => {
    const accessToken = v4();
    const error = await failToCallExternalService(accessToken);

    app.get(Logger).error({ err: error }, 'The external service failed');

    expect(allLogs()).not.toContain(accessToken);
  });

  it('When the error is logged as "error", then its message is logged and the password is not', async () => {
    const password = v4();
    const error = await failToSavePassword(password);

    PinoLogger.root.error({ error }, 'Saving the password failed');

    expect(lastLog().error.message).toContain('invalid input syntax');
    expect(allLogs()).not.toContain(password);
  });

  it('When the error logged is a plain object, then it is logged unchanged', () => {
    const error = { message: 'Query timed out' };

    PinoLogger.root.error({ error }, 'The query timed out');

    expect(lastLog().error).toEqual(error);
  });
});
