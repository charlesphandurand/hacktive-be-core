import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { authenticate } from '../../lib/middleware/authenticate';
import { requireCustomer } from '../../lib/middleware/authorize';
import { validate } from '../../lib/middleware/validate';
import { AccountsController } from './accounts.controller';
import { accountIdParamSchema, listAccountsQuerySchema } from './accounts.model';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

const router = Router();
const controller = new AccountsController();

router.use(authenticate, requireCustomer);

// Static /me MUST precede /:accountId
router.get(
  '/me',
  validate({ query: listAccountsQuerySchema }),
  asyncHandler(controller.getMyAccounts)
);
router.get(
  '/:accountId',
  validate({ params: accountIdParamSchema }),
  asyncHandler(controller.getAccountById)
);

export default router;
