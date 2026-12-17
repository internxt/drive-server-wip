import { createParamDecorator, type ExecutionContext } from '@nestjs/common';

export const sessionIdFactory = (
  _,
  ctx: ExecutionContext,
): string | undefined => {
  const req = ctx.switchToHttp().getRequest();
  return req.authInfo?.sessionId;
};

export const SessionId = createParamDecorator(sessionIdFactory);
