import { NextFunction, Request, Response, Router } from 'express';
import { AppError } from '../lib/errors';
import { authenticate } from '../lib/middleware/authenticate';
import { requireAdminRole, requireCustomer } from '../lib/middleware/authorize';
import { sendSuccess } from '../lib/response';
import authRouter from './auth/auth.route';
import accountsRouter from './accounts/accounts.route';

const apiV1Router = Router();

function notImplementedHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(501, 'NOT_IMPLEMENTED', 'Endpoint is not implemented yet'));
}

apiV1Router.get('/', (_req: Request, res: Response) => {
  sendSuccess(res, 200, 'wondr SubSync API v1 is running', {
    service: 'wondr-subsync-core-be',
    version: '1.0.0',
    status: 'ok',
  });
});

// Implemented feature modules
apiV1Router.use('/auth', authRouter);
apiV1Router.use('/accounts', accountsRouter);

// RBAC boundary guards for pending feature modules (replaced as each feature is built)
apiV1Router.use('/subscriptions', authenticate, requireCustomer, notImplementedHandler);
apiV1Router.use('/notifications', authenticate, requireCustomer, notImplementedHandler);

const adminBillersGuard = Router();
adminBillersGuard.use(authenticate);
adminBillersGuard.get('/', requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'), notImplementedHandler);
adminBillersGuard.patch('/:billerId/status', requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'), notImplementedHandler);
adminBillersGuard.post('/', requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN'), notImplementedHandler);
adminBillersGuard.put('/:billerId', requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN'), notImplementedHandler);
adminBillersGuard.delete('/:billerId', requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN'), notImplementedHandler);
apiV1Router.use('/admin/billers', adminBillersGuard);

apiV1Router.use(
  '/admin/transactions',
  authenticate,
  requireAdminRole('ADMIN_OPS', 'SUPER_ADMIN'),
  notImplementedHandler
);

const adminSchedulerGuard = Router();
adminSchedulerGuard.use(authenticate);
adminSchedulerGuard.get('/status', requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'), notImplementedHandler);
adminSchedulerGuard.use(requireAdminRole('ADMIN_OPS', 'SUPER_ADMIN'), notImplementedHandler);
apiV1Router.use('/admin/scheduler', adminSchedulerGuard);

apiV1Router.use(
  '/admin/analytics',
  authenticate,
  requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN'),
  notImplementedHandler
);

export default apiV1Router;
