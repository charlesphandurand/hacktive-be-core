import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { authenticate } from '../../lib/middleware/authenticate';
import { requireAdminRole } from '../../lib/middleware/authorize';
import { validate } from '../../lib/middleware/validate';
import { AnalyticsController } from './analytics.controller';
import {
  billerAnalyticsQuerySchema,
  exportFbiQuerySchema,
  fbiSummaryQuerySchema,
} from './analytics.model';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

const controller = new AnalyticsController();

export const adminAnalyticsRouter = Router();
adminAnalyticsRouter.use(authenticate, requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN'));

adminAnalyticsRouter.get(
  '/fbi-summary',
  validate({ query: fbiSummaryQuerySchema }),
  asyncHandler(controller.getFbiSummary)
);
adminAnalyticsRouter.get(
  '/billers',
  validate({ query: billerAnalyticsQuerySchema }),
  asyncHandler(controller.getBillerAnalytics)
);
adminAnalyticsRouter.get('/mandates', asyncHandler(controller.getMandateKpis));
adminAnalyticsRouter.get(
  '/export',
  validate({ query: exportFbiQuerySchema }),
  asyncHandler(controller.exportFbiCsv)
);

export default adminAnalyticsRouter;
