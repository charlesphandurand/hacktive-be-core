import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError, ErrorDetail } from '../errors';
import { logger } from '../logger';
import { sendError } from '../response';

interface OracleDriverErrorLike {
  code?: string;
  errorNum?: number;
  message?: string;
  driverError?: {
    errorNum?: number;
    code?: string;
    message?: string;
  };
}

function extractOracleErrorCode(err: unknown): string | null {
  if (!err || typeof err !== 'object') {
    return null;
  }
  const candidate = err as OracleDriverErrorLike;
  const rawMessage = candidate.driverError?.message || candidate.message || '';
  const match = rawMessage.match(/ORA-\d{5}/);
  if (match) {
    return match[0];
  }
  const errorNum = candidate.driverError?.errorNum ?? candidate.errorNum;
  if (typeof errorNum === 'number') {
    return `ORA-${String(errorNum).padStart(5, '0')}`;
  }
  return null;
}

/**
 * Global Express error handling middleware.
 * Maps AppError, ZodError, and Oracle ORA-* driver errors to standard JSON error envelopes.
 */
export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const requestId = req.requestId;

  if (err instanceof AppError) {
    sendError(res, err.statusCode, err.code, err.message, err.details, requestId);
    return;
  }

  if (err instanceof ZodError) {
    const details: ErrorDetail[] = err.issues.map((issue) => ({
      field: issue.path.join('.') || undefined,
      reason: issue.message,
    }));
    sendError(res, 400, 'VALIDATION_ERROR', 'Request validation failed', details, requestId);
    return;
  }

  if (err && typeof err === 'object') {
    const bodyErr = err as { type?: string; status?: number; message?: string };
    if (bodyErr.type === 'entity.parse.failed') {
      sendError(res, 400, 'INVALID_JSON', 'Malformed JSON request body', undefined, requestId);
      return;
    }
    if (bodyErr.type === 'entity.too.large' || bodyErr.status === 413) {
      sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds size limit', undefined, requestId);
      return;
    }
  }

  if (err instanceof Error && err.message.includes('not allowed by CORS')) {
    sendError(res, 403, 'CORS_FORBIDDEN', 'Origin is not allowed by CORS policy', undefined, requestId);
    return;
  }

  const oraCode = extractOracleErrorCode(err);
  if (oraCode) {
    switch (oraCode) {
      case 'ORA-00001':
        sendError(res, 409, 'CONFLICT', 'Resource already exists (unique constraint violated)', undefined, requestId);
        return;
      case 'ORA-02290':
        sendError(res, 400, 'CONSTRAINT_VIOLATION', 'Data violates database check constraint', undefined, requestId);
        return;
      case 'ORA-02291':
        sendError(res, 400, 'FOREIGN_KEY_VIOLATION', 'Referenced parent record does not exist', undefined, requestId);
        return;
      case 'ORA-02292':
        sendError(res, 409, 'RESOURCE_IN_USE', 'Resource cannot be deleted because child records exist', undefined, requestId);
        return;
      case 'ORA-00054':
        sendError(res, 409, 'RESOURCE_BUSY', 'Resource is currently locked by another transaction; retry shortly', undefined, requestId);
        return;
      default:
        break;
    }
  }

  logger.error('Unhandled application error', {
    requestId,
    method: req.method,
    path: req.originalUrl,
    error: err instanceof Error ? err : { raw: String(err) },
  });

  sendError(res, 500, 'INTERNAL_SERVER_ERROR', 'An unexpected internal error occurred', undefined, requestId);
}
