import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { authenticate } from '../../lib/middleware/authenticate';
import { requireAdminRole, requireCustomer } from '../../lib/middleware/authorize';
import { validate } from '../../lib/middleware/validate';
import { BillersController } from './billers.controller';
import {
  adminListBillersQuerySchema,
  billerIdParamSchema,
  createBillerSchema,
  customerListBillersQuerySchema,
  inquiryBillBodySchema,
  updateBillerSchema,
  updateBillerStatusSchema,
} from './billers.model';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

const controller = new BillersController();

export const customerBillersRouter = Router();
customerBillersRouter.use(authenticate, requireCustomer);
customerBillersRouter.get(
  '/',
  validate({ query: customerListBillersQuerySchema }),
  asyncHandler(controller.listCustomerBillers)
);
customerBillersRouter.get(
  '/:billerId',
  validate({ params: billerIdParamSchema }),
  asyncHandler(controller.getCustomerBillerById)
);
customerBillersRouter.post(
  '/:billerId/inquiry',
  validate({ params: billerIdParamSchema, body: inquiryBillBodySchema }),
  asyncHandler(controller.inquiryBill)
);

export const adminBillersRouter = Router();
adminBillersRouter.use(authenticate);
adminBillersRouter.get(
  '/',
  requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'),
  validate({ query: adminListBillersQuerySchema }),
  asyncHandler(controller.listAdminBillers)
);
adminBillersRouter.post(
  '/',
  requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN'),
  validate({ body: createBillerSchema }),
  asyncHandler(controller.createBiller)
);
adminBillersRouter.put(
  '/:billerId',
  requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN'),
  validate({ params: billerIdParamSchema, body: updateBillerSchema }),
  asyncHandler(controller.updateBiller)
);
adminBillersRouter.patch(
  '/:billerId/status',
  requireAdminRole('ADMIN_OPS', 'ADMIN_BIZ', 'SUPER_ADMIN'),
  validate({ params: billerIdParamSchema, body: updateBillerStatusSchema }),
  asyncHandler(controller.updateBillerStatus)
);
adminBillersRouter.delete(
  '/:billerId',
  requireAdminRole('ADMIN_BIZ', 'SUPER_ADMIN'),
  validate({ params: billerIdParamSchema }),
  asyncHandler(controller.softDeleteBiller)
);
