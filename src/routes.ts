import { Request, Response, Router } from 'express';
import { sendSuccess } from '../lib/response';

const apiV1Router = Router();

apiV1Router.get('/', (_req: Request, res: Response) => {
  sendSuccess(res, 200, 'wondr SubSync API v1 is running', {
    service: 'wondr-subsync-core-be',
    version: '1.0.0',
    status: 'ok',
  });
});

// Feature routers will be mounted here as each module is implemented:
// apiV1Router.use('/auth', authRouter);
// apiV1Router.use('/accounts', accountsRouter);
// apiV1Router.use('/billers', billersRouter);
// apiV1Router.use('/subscriptions', subscriptionsRouter);
// apiV1Router.use('/notifications', notificationsRouter);
// apiV1Router.use('/transactions', transactionsRouter);
// apiV1Router.use('/admin/billers', adminBillersRouter);
// apiV1Router.use('/admin/transactions', adminTransactionsRouter);
// apiV1Router.use('/admin/scheduler', adminSchedulerRouter);
// apiV1Router.use('/admin/analytics', adminAnalyticsRouter);

export default apiV1Router;
