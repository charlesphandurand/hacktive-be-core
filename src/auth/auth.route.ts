import { NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { authenticate, optionalAuthenticate } from '../../lib/middleware/authenticate';
import { requireCustomer } from '../../lib/middleware/authorize';
import { validate } from '../../lib/middleware/validate';
import { AuthController } from './auth.controller';
import {
  adminLoginSchema,
  biometricChallengeSchema,
  biometricEnrollSchema,
  biometricRevokeParamsSchema,
  biometricVerifySchema,
  customerLoginSchema,
  customerRegisterSchema,
  logoutSchema,
  refreshTokenSchema,
} from './auth.model';

function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

const router = Router();
const controller = new AuthController();

// Public authentication & session lifecycle routes
router.post(
  '/customer/register',
  validate({ body: customerRegisterSchema }),
  asyncHandler(controller.registerCustomer)
);
router.post(
  '/customer/login',
  validate({ body: customerLoginSchema }),
  asyncHandler(controller.loginCustomer)
);
router.post(
  '/admin/login',
  validate({ body: adminLoginSchema }),
  asyncHandler(controller.loginAdmin)
);
router.post('/refresh', validate({ body: refreshTokenSchema }), asyncHandler(controller.refresh));
router.post(
  '/logout',
  optionalAuthenticate,
  validate({ body: logoutSchema }),
  asyncHandler(controller.logout)
);

// Authenticated profile (Customer or Admin)
router.get('/me', authenticate, asyncHandler(controller.getMe));

// Customer-only device biometric routes
router.post(
  '/biometrics/enroll',
  authenticate,
  requireCustomer,
  validate({ body: biometricEnrollSchema }),
  asyncHandler(controller.enrollBiometric)
);
router.post(
  '/biometrics/challenge',
  authenticate,
  requireCustomer,
  validate({ body: biometricChallengeSchema }),
  asyncHandler(controller.issueBiometricChallenge)
);
router.post(
  '/biometrics/verify',
  authenticate,
  requireCustomer,
  validate({ body: biometricVerifySchema }),
  asyncHandler(controller.verifyBiometric)
);
router.delete(
  '/biometrics/:deviceId',
  authenticate,
  requireCustomer,
  validate({ params: biometricRevokeParamsSchema }),
  asyncHandler(controller.revokeBiometricDevice)
);

export default router;
