export interface ErrorDetail {
  field?: string;
  reason: string;
}

/**
 * Base operational error mapped to a structured HTTP JSON error envelope.
 */
export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: ErrorDetail[];
  public readonly isOperational: boolean;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: ErrorDetail[],
    isOperational = true
  ) {
    super(message);
    this.name = new.target.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = isOperational;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class BadRequestError extends AppError {
  constructor(code = 'BAD_REQUEST', message = 'Invalid request', details?: ErrorDetail[]) {
    super(400, code, message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(code = 'UNAUTHORIZED', message = 'Authentication required', details?: ErrorDetail[]) {
    super(401, code, message, details);
  }
}

export class ForbiddenError extends AppError {
  constructor(code = 'FORBIDDEN', message = 'Access denied', details?: ErrorDetail[]) {
    super(403, code, message, details);
  }
}

export class NotFoundError extends AppError {
  constructor(code = 'NOT_FOUND', message = 'Resource not found', details?: ErrorDetail[]) {
    super(404, code, message, details);
  }
}

export class ConflictError extends AppError {
  constructor(code = 'CONFLICT', message = 'Resource conflict', details?: ErrorDetail[]) {
    super(409, code, message, details);
  }
}

export class UnprocessableEntityError extends AppError {
  constructor(
    code = 'UNPROCESSABLE_ENTITY',
    message = 'Business rule validation failed',
    details?: ErrorDetail[]
  ) {
    super(422, code, message, details);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(
    code = 'SERVICE_UNAVAILABLE',
    message = 'Service temporarily unavailable',
    details?: ErrorDetail[]
  ) {
    super(503, code, message, details);
  }
}
