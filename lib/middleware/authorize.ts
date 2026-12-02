import { NextFunction, Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../errors';
import { AdminRole } from '../../src/auth/auth.model';

export function requireCustomer(req: Request, _res: Response, next: NextFunction): void {
  if (!req.auth) {
    next(new UnauthorizedError('UNAUTHORIZED', 'Authentication required'));
    return;
  }
  if (req.auth.actorType !== 'CUSTOMER') {
    next(new ForbiddenError('FORBIDDEN', 'Customer access required'));
    return;
  }
  next();
}

export function requireAdminRole(...allowedRoles: AdminRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) {
      next(new UnauthorizedError('UNAUTHORIZED', 'Authentication required'));
      return;
    }
    if (req.auth.actorType !== 'ADMIN') {
      next(new ForbiddenError('FORBIDDEN', 'Admin access required'));
      return;
    }
    if (!req.auth.role || (req.auth.role !== 'SUPER_ADMIN' && !allowedRoles.includes(req.auth.role))) {
      next(new ForbiddenError('FORBIDDEN', 'Insufficient admin role permissions'));
      return;
    }
    next();
  };
}
