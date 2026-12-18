import { type ExecutionContext } from '@nestjs/common';
import { v4 } from 'uuid';
import { sessionIdFactory } from './session-id.decorator';

const contextWithRequest = (req): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => req }),
  }) as unknown as ExecutionContext;

describe('sessionIdFactory', () => {
  it('When the token belongs to a session, then the session id is returned', () => {
    const sessionId = v4();
    const context = contextWithRequest({ authInfo: { sessionId } });

    const result = sessionIdFactory(null, context);

    expect(result).toBe(sessionId);
  });

  it('When the token does not belong to a session, then nothing is returned', () => {
    const context = contextWithRequest({ authInfo: {} });

    const result = sessionIdFactory(null, context);

    expect(result).toBeUndefined();
  });
});
