import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { authenticate } from '../../lib/middleware/authenticate';
import { requireCustomer } from '../../lib/middleware/authorize';
import { validate } from '../../lib/middleware/validate';
import {
  getCalendarController,
  getMandateDetailController,
  listMandatesController,
  registerMandateController,
  updateMandateStatusController,
} from './subscriptions.controller';
import {
  calendarQuerySchema,
  listMandatesQuerySchema,
  mandateIdParamSchema,
  registerMandateSchema,
  updateMandateStatusSchema,
} from './subscriptions.model';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

const subscriptionsRouter = Router();

subscriptionsRouter.use(authenticate, requireCustomer);

subscriptionsRouter.post(
  '/',
  validate({ body: registerMandateSchema }),
  asyncHandler(registerMandateController)
);

subscriptionsRouter.get(
  '/',
  validate({ query: listMandatesQuerySchema }),
  asyncHandler(listMandatesController)
);

// Static route must be registered strictly before parameterized /:mandateId
subscriptionsRouter.get(
  '/calendar',
  validate({ query: calendarQuerySchema }),
  asyncHandler(getCalendarController)
);

subscriptionsRouter.get(
  '/:mandateId',
  validate({ params: mandateIdParamSchema }),
  asyncHandler(getMandateDetailController)
);

subscriptionsRouter.patch(
  '/:mandateId/status',
  validate({ params: mandateIdParamSchema, body: updateMandateStatusSchema }),
  asyncHandler(updateMandateStatusController)
);

export default subscriptionsRouter;
