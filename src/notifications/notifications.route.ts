import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { authenticate } from '../../lib/middleware/authenticate';
import { requireAdminRole, requireCustomer } from '../../lib/middleware/authorize';
import { validate } from '../../lib/middleware/validate';
import { NotificationsController } from './notifications.controller';
import {
  adminSendNotificationSchema,
  deviceTokenIdParamSchema,
  listNotificationsQuerySchema,
  notificationIdParamSchema,
  readAllBodySchema,
  registerDeviceTokenSchema,
  updatePreferencesSchema,
} from './notifications.model';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

const controller = new NotificationsController();

export const customerNotificationsRouter = Router();
customerNotificationsRouter.use(authenticate, requireCustomer);

// Static paths MUST be registered strictly before parameterized /:notificationId
customerNotificationsRouter.get('/preferences', asyncHandler(controller.getPreferences));
customerNotificationsRouter.put(
  '/preferences',
  validate({ body: updatePreferencesSchema }),
  asyncHandler(controller.updatePreferences)
);
customerNotificationsRouter.get('/upcoming-preview', asyncHandler(controller.getUpcomingPreview));

customerNotificationsRouter.put(
  '/device-tokens',
  validate({ body: registerDeviceTokenSchema }),
  asyncHandler(controller.registerDeviceToken)
);
customerNotificationsRouter.get('/device-tokens', asyncHandler(controller.listDeviceTokens));
customerNotificationsRouter.delete(
  '/device-tokens/:deviceTokenId',
  validate({ params: deviceTokenIdParamSchema }),
  asyncHandler(controller.deactivateDeviceToken)
);

customerNotificationsRouter.patch(
  '/read-all',
  validate({ body: readAllBodySchema }),
  asyncHandler(controller.markAllCustomerNotificationsRead)
);

customerNotificationsRouter.get(
  '/',
  validate({ query: listNotificationsQuerySchema }),
  asyncHandler(controller.listCustomerNotifications)
);
customerNotificationsRouter.get(
  '/:notificationId',
  validate({ params: notificationIdParamSchema }),
  asyncHandler(controller.getCustomerNotificationById)
);
customerNotificationsRouter.patch(
  '/:notificationId/read',
  validate({ params: notificationIdParamSchema }),
  asyncHandler(controller.markCustomerNotificationRead)
);

export const adminNotificationsRouter = Router();
adminNotificationsRouter.use(authenticate);

// Static paths MUST be registered strictly before parameterized /:notificationId
adminNotificationsRouter.patch(
  '/read-all',
  requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'),
  validate({ body: readAllBodySchema }),
  asyncHandler(controller.markAllAdminNotificationsRead)
);
adminNotificationsRouter.post(
  '/send',
  requireAdminRole('ADMIN_OPS', 'SUPER_ADMIN'),
  validate({ body: adminSendNotificationSchema }),
  asyncHandler(controller.adminSendNotification)
);

adminNotificationsRouter.get(
  '/',
  requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'),
  validate({ query: listNotificationsQuerySchema }),
  asyncHandler(controller.listAdminNotifications)
);
adminNotificationsRouter.get(
  '/:notificationId',
  requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'),
  validate({ params: notificationIdParamSchema }),
  asyncHandler(controller.getAdminNotificationById)
);
adminNotificationsRouter.patch(
  '/:notificationId/read',
  requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'),
  validate({ params: notificationIdParamSchema }),
  asyncHandler(controller.markAdminNotificationRead)
);
