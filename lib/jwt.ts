import crypto from 'crypto';
import jwt, { JsonWebTokenError, NotBeforeError, TokenExpiredError } from 'jsonwebtoken';
import { UnauthorizedError } from './errors';

export interface AccessTokenPayload {
  sub: number;
  actorType: 'CUSTOMER' | 'ADMIN';
  cif?: string;
  role?: 'ADMIN_OPS' | 'ADMIN_BIZ' | 'SUPER_ADMIN';
  jti?: string;
  [key: string]: unknown;
}

export interface RefreshTokenPayload {
  sub: number;
  actorType: 'CUSTOMER' | 'ADMIN';
  cif?: string;
  role?: 'ADMIN_OPS' | 'ADMIN_BIZ' | 'SUPER_ADMIN';
  jti?: string;
  [key: string]: unknown;
}

function getAccessSecret(): string {
  return process.env.JWT_ACCESS_SECRET || 'dev-access-secret-key-minimum-32-chars!!';
}

function getRefreshSecret(): string {
  return process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-key-minimum-32-chars!';
}

export function signAccessToken(payload: Record<string, unknown>): string {
  const expiresIn = process.env.JWT_ACCESS_EXPIRES_IN || '15m';
  return jwt.sign(
    {
      ...payload,
      jti: (payload.jti as string | undefined) ?? crypto.randomUUID(),
    },
    getAccessSecret(),
    { expiresIn, algorithm: 'HS256' } as jwt.SignOptions
  );
}

export function verifyAccessToken(token: string): Record<string, unknown> {
  try {
    const decoded = jwt.verify(token, getAccessSecret(), { algorithms: ['HS256'] });
    if (!decoded || typeof decoded === 'string') {
      throw new UnauthorizedError('INVALID_TOKEN', 'Invalid access token payload');
    }
    if (typeof decoded.sub !== 'number' || (decoded.actorType !== 'CUSTOMER' && decoded.actorType !== 'ADMIN')) {
      throw new UnauthorizedError('INVALID_TOKEN', 'Invalid access token claims');
    }
    return decoded as Record<string, unknown>;
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      throw err;
    }
    if (err instanceof TokenExpiredError) {
      throw new UnauthorizedError('TOKEN_EXPIRED', 'Access token has expired');
    }
    if (err instanceof JsonWebTokenError || err instanceof NotBeforeError) {
      throw new UnauthorizedError('INVALID_TOKEN', 'Invalid access token');
    }
    throw new UnauthorizedError('INVALID_TOKEN', 'Invalid access token');
  }
}

export function signRefreshToken(payload: Record<string, unknown>, expiresDays: number): string {
  return jwt.sign(
    {
      ...payload,
      jti: (payload.jti as string | undefined) ?? crypto.randomUUID(),
    },
    getRefreshSecret(),
    { expiresIn: `${expiresDays}d`, algorithm: 'HS256' } as jwt.SignOptions
  );
}

export function verifyRefreshToken(token: string): Record<string, unknown> {
  try {
    const decoded = jwt.verify(token, getRefreshSecret(), { algorithms: ['HS256'] });
    if (!decoded || typeof decoded === 'string') {
      throw new UnauthorizedError('INVALID_TOKEN', 'Invalid refresh token payload');
    }
    if (typeof decoded.sub !== 'number' || (decoded.actorType !== 'CUSTOMER' && decoded.actorType !== 'ADMIN')) {
      throw new UnauthorizedError('INVALID_TOKEN', 'Invalid refresh token claims');
    }
    return decoded as Record<string, unknown>;
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      throw err;
    }
    if (err instanceof TokenExpiredError) {
      throw new UnauthorizedError('TOKEN_EXPIRED', 'Refresh token has expired');
    }
    throw new UnauthorizedError('INVALID_TOKEN', 'Invalid refresh token');
  }
}

export function signBiometricAssertionToken(payload: {
  sub: number;
  deviceId: string;
  challenge: string;
}): string {
  return jwt.sign(
    {
      ...payload,
      purpose: 'BIOMETRIC_ASSERTION',
      jti: crypto.randomUUID(),
    },
    getAccessSecret(),
    { expiresIn: '5m', algorithm: 'HS256' } as jwt.SignOptions
  );
}
