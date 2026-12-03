import { NextFunction, Request, Response, Router } from 'express';
import { AppError } from '../lib/errors';
import { authenticate } from '../lib/middleware/authenticate';
import { requireAdminRole } from '../lib/middleware/authorize';
import { sendSuccess } from '../lib/response';
import authRouter from './auth/auth.route';
import accountsRouter from './accounts/accounts.route';
import { adminBillersRouter, customerBillersRouter } from './billers/billers.route';
import {
  adminNotificationsRouter,
  customerNotificationsRouter,
} from './notifications/notifications.route';
import subscriptionsRouter from './subscriptions/subscriptions.route';
import {
  adminTransactionsRouter,
  customerTransactionsRouter,
} from './transactions/transactions.route';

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
apiV1Router.use('/billers', customerBillersRouter);
apiV1Router.use('/admin/billers', adminBillersRouter);
apiV1Router.use('/subscriptions', subscriptionsRouter);
apiV1Router.use('/notifications', customerNotificationsRouter);
apiV1Router.use('/admin/notifications', adminNotificationsRouter);
apiV1Router.use('/transactions', customerTransactionsRouter);
apiV1Router.use('/admin/transactions', adminTransactionsRouter);

// RBAC boundary guards for pending feature modules (replaced as each feature is built)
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
