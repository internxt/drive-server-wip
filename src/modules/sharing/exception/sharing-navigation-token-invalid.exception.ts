import { ForbiddenException, HttpStatus } from '@nestjs/common';

export const SHARING_NAVIGATION_TOKEN_INVALID =
  'SHARING_NAVIGATION_TOKEN_INVALID';

export class SharingNavigationTokenInvalidException extends ForbiddenException {
  constructor(message = 'Sharing navigation token is invalid or expired') {
    super({
      message,
      error: 'Forbidden',
      statusCode: HttpStatus.FORBIDDEN,
      errorCode: SHARING_NAVIGATION_TOKEN_INVALID,
    });
  }
}
