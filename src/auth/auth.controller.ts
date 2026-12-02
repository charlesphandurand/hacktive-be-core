import { Request, Response } from 'express';
import { sendSuccess } from '../../lib/response';
import { AuthService } from './auth.service';

export class AuthController {
  constructor(private readonly authService = new AuthService()) {}

  registerCustomer = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.registerCustomer(req.body);
    sendSuccess(res, 201, 'Customer registered successfully', result);
  };

  loginCustomer = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.loginCustomer(req.body);
    sendSuccess(res, 200, 'Customer login successful', result);
  };

  loginAdmin = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.loginAdmin(req.body);
    sendSuccess(res, 200, 'Admin login successful', result);
  };

  refresh = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.refreshTokens(req.body.refreshToken);
    sendSuccess(res, 200, 'Token refreshed successfully', result);
  };

  logout = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.logout(req.body.refreshToken, req.auth);
    sendSuccess(res, 200, 'Logout successful', result);
  };

  getMe = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.getMe(req.auth!);
    sendSuccess(res, 200, 'Authenticated profile retrieved', result);
  };

  enrollBiometric = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.enrollBiometric(req.auth!.sub, req.body);
    const statusCode = result.created ? 201 : 200;
    sendSuccess(res, statusCode, 'Biometric device enrolled', {
      biometricId: result.biometricId,
      deviceId: result.deviceId,
      isActive: result.isActive,
    });
  };

  issueBiometricChallenge = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.issueBiometricChallenge(
      req.auth!.sub,
      req.body.deviceId
    );
    sendSuccess(res, 200, 'Biometric challenge issued', result);
  };

  verifyBiometric = async (req: Request, res: Response): Promise<void> => {
    const result = await this.authService.verifyBiometricChallengeAndSignature(
      req.auth!.sub,
      req.body
    );
    sendSuccess(res, 200, 'Biometric signature verified', result);
  };

  revokeBiometricDevice = async (req: Request, res: Response): Promise<void> => {
    await this.authService.revokeBiometricDevice(req.auth!.sub, String(req.params.deviceId));
    sendSuccess(res, 200, 'Biometric device revoked', {
      deviceId: String(req.params.deviceId),
      isActive: false,
    });
  };
}
