import { NextFunction, Request, Response } from 'express';
import { UnauthorizedError } from '../errors';
import { verifyAccessToken } from '../jwt';

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') {
    return null;
  }
  const parts = authHeader.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1].trim()) {
    return null;
  }
  return parts[1].trim();
}

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  try {
    const token = extractBearerToken(req);
    if (!token) {
      throw new UnauthorizedError('UNAUTHORIZED', 'Missing or malformed Bearer authorization header');
    }

    const decoded = verifyAccessToken(token);
    req.auth = {
      sub: decoded.sub as number,
      actorType: decoded.actorType as 'CUSTOMER' | 'ADMIN',
      role: decoded.role as 'ADMIN_OPS' | 'ADMIN_BIZ' | 'SUPER_ADMIN' | undefined,
      cif: decoded.cif as string | undefined,
      jti: decoded.jti as string | undefined,
    };

    next();
  } catch (err) {
    next(err);
  }
}

export function optionalAuthenticate(req: Request, _res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    next();
    return;
  }
  authenticate(req, _res, next);
}
