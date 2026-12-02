import { HttpStatus, UnprocessableEntityException } from '@nestjs/common';

export const FOLDER_MOVE_INTO_ITSELF = 'FOLDER_MOVE_INTO_ITSELF';

export class FolderMoveIntoItselfException extends UnprocessableEntityException {
  constructor() {
    super({
      message: 'Folder can not be moved into itself or one of its subfolders',
      error: 'Unprocessable Entity',
      statusCode: HttpStatus.UNPROCESSABLE_ENTITY,
      errorCode: FOLDER_MOVE_INTO_ITSELF,
    });
  }
}
