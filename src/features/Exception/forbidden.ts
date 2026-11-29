import { ErrorCodes, HttpException } from "./root";

export class ForbiddenException extends HttpException {
  constructor(message: string, errorCode: ErrorCodes = ErrorCodes.FORBIDDEN, errors?: any) {
    super(403, message, errorCode, errors ?? null);
  }
}