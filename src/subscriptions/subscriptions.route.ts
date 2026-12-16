import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { authenticate } from '../../lib/middleware/authenticate';
import { requireCustomer } from '../../lib/middleware/authorize';
import { validate } from '../../lib/middleware/validate';
import {
  acknowledgePriceHikeController,
  cancelManualReminderController,
  createManualReminderController,
  getCalendarController,
  getMandateDetailController,
  listMandatesController,
  listManualRemindersController,
  registerMandateController,
  updateMandateStatusController,
} from './subscriptions.controller';
import {
  calendarQuerySchema,
  createManualReminderSchema,
  listMandatesQuerySchema,
  mandateIdParamSchema,
  registerMandateSchema,
  reminderIdParamSchema,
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

// Static & resource sub-routes must be registered strictly before parameterized /:mandateId
subscriptionsRouter.get(
  '/calendar',
  validate({ query: calendarQuerySchema }),
  asyncHandler(getCalendarController)
);

subscriptionsRouter.post(
  '/manual-reminders',
  validate({ body: createManualReminderSchema }),
  asyncHandler(createManualReminderController)
);

subscriptionsRouter.get(
  '/manual-reminders',
  asyncHandler(listManualRemindersController)
);

subscriptionsRouter.delete(
  '/manual-reminders/:reminderId',
  validate({ params: reminderIdParamSchema }),
  asyncHandler(cancelManualReminderController)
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

subscriptionsRouter.post(
  '/:mandateId/price-hike/acknowledge',
  validate({ params: mandateIdParamSchema }),
  asyncHandler(acknowledgePriceHikeController)
);

export default subscriptionsRouter;
