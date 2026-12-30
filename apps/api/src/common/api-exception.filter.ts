import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { errorMessage } from '@itp/i18n';
import type { ApiError } from '@itp/types';
import type { Response } from 'express';

/**
 * A domain error with its own code, e.g. `new AppException(404, 'APP_NOT_FOUND')`.
 * The message shown to users comes from mn.json (`errors.<code>`).
 */
export class AppException extends HttpException {
  constructor(
    status: HttpStatus,
    public readonly code: string,
    public readonly details: Record<string, unknown> = {},
    options?: { cause?: unknown },
  ) {
    super(code, status, options);
  }
}

const STATUS_CODES: Partial<Record<number, string>> = {
  [HttpStatus.BAD_REQUEST]: 'VALIDATION_FAILED',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.TOO_MANY_REQUESTS]: 'RATE_LIMITED',
};

export function toApiError(exception: unknown): { status: number; body: ApiError } {
  if (exception instanceof AppException) {
    return {
      status: exception.getStatus(),
      body: {
        code: exception.code,
        message: errorMessage(exception.code),
        details: exception.details,
      },
    };
  }

  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const code = STATUS_CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'VALIDATION_FAILED');
    const details: Record<string, unknown> = {};
    const response = exception.getResponse();
    // Validation pipes put the list of problems in `message`; keep it for the client.
    if (status === HttpStatus.BAD_REQUEST && typeof response === 'object' && response !== null) {
      const problems = (response as { message?: unknown }).message;
      if (Array.isArray(problems)) details.errors = problems;
    }
    return { status, body: { code, message: errorMessage(code), details } };
  }

  return {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    body: { code: 'INTERNAL_ERROR', message: errorMessage('INTERNAL_ERROR'), details: {} },
  };
}

/** Turns every error into `{ code, message, details }`. Internal details are logged, never returned. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { status, body } = toApiError(exception);
    if (status >= 500) {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    }
    response.status(status).json(body);
  }
}
