import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { BadRequestError } from './errors';

const BCRYPT_COST = 10;
const CHALLENGE_TTL_MS = 120 * 1000;

interface ChallengeRecord {
  userId: number;
  deviceId: string;
  expiresAtMs: number;
}

// Single-use in-memory challenge store keyed by challenge hex string
const challengeStore = new Map<string, ChallengeRecord>();

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export async function comparePassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function sha256(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * Parses and validates an RSA-2048 or ECDSA P-256 public key (SPKI or PKCS#1, Base64 DER or PEM).
 * Strips whitespace/line breaks inserted by mobile Base64 encoders and rejects private/malformed keys.
 */
export function parsePublicKey(publicKeyInput: string): crypto.KeyObject {
  const trimmed = publicKeyInput.trim();
  if (!trimmed || trimmed.includes('PRIVATE KEY')) {
    throw new BadRequestError('INVALID_PUBLIC_KEY', 'Invalid biometric public key format');
  }

  try {
    let keyObj: crypto.KeyObject;
    if (trimmed.includes('-----BEGIN PUBLIC KEY-----')) {
      keyObj = crypto.createPublicKey({ key: trimmed, format: 'pem', type: 'spki' });
    } else if (trimmed.includes('-----BEGIN RSA PUBLIC KEY-----')) {
      keyObj = crypto.createPublicKey({ key: trimmed, format: 'pem', type: 'pkcs1' });
    } else {
      const compact = trimmed.replace(/\s+/g, '');
      if (!compact || compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
        throw new Error('Invalid base64 public key');
      }
      const derBuffer = Buffer.from(compact, 'base64');
      try {
        keyObj = crypto.createPublicKey({ key: derBuffer, format: 'der', type: 'spki' });
      } catch {
        keyObj = crypto.createPublicKey({ key: derBuffer, format: 'der', type: 'pkcs1' });
      }
    }

    if (keyObj.type !== 'public') {
      throw new Error('Not a public key');
    }

    if (keyObj.asymmetricKeyType !== 'rsa' && keyObj.asymmetricKeyType !== 'ec') {
      throw new Error('Unsupported key algorithm');
    }

    return keyObj;
  } catch {
    throw new BadRequestError('INVALID_PUBLIC_KEY', 'Invalid biometric public key format');
  }
}

/**
 * Validates a biometric public key and returns its canonical whitespace-free Base64 SPKI DER string.
 */
export function normalizePublicKeyToSpkiBase64(publicKeyInput: string): string {
  const keyObj = parsePublicKey(publicKeyInput);
  return keyObj.export({ type: 'spki', format: 'der' }).toString('base64');
}

/**
 * Verifies a Base64-encoded SHA-256 RSA/ECDSA signature against a stored public key.
 * Tolerates Base64 whitespace/newlines from mobile bridges and returns false cleanly on mismatch.
 */
export function verifyBiometricSignature(
  challenge: string,
  signatureBase64: string,
  publicKeyInput: string
): boolean {
  try {
    const compactSig = signatureBase64.replace(/\s+/g, '');
    if (!compactSig || !/^[A-Za-z0-9+/]+={0,2}$/.test(compactSig) || compactSig.length % 4 !== 0) {
      return false;
    }

    const sigBuffer = Buffer.from(compactSig, 'base64');
    if (sigBuffer.length === 0) {
      return false;
    }

    const keyObj = parsePublicKey(publicKeyInput);
    return crypto.verify('sha256', Buffer.from(challenge, 'utf8'), keyObj, sigBuffer);
  } catch {
    return false;
  }
}

/**
 * Generates a single-use 32-byte CSPRNG hex challenge valid for 120 seconds.
 */
export function issueBiometricChallenge(
  userId: number,
  deviceId: string
): { challenge: string; expiresInSeconds: number } {
  const now = Date.now();
  // Prune expired challenges opportunistically
  for (const [key, rec] of challengeStore.entries()) {
    if (rec.expiresAtMs < now) {
      challengeStore.delete(key);
    }
  }

  const challenge = crypto.randomBytes(32).toString('hex');
  challengeStore.set(challenge, {
    userId,
    deviceId,
    expiresAtMs: now + CHALLENGE_TTL_MS,
  });

  return { challenge, expiresInSeconds: 120 };
}

/**
 * Validates and consumes a single-use challenge for the given (userId, deviceId).
 * Returns false if missing, expired, or bound to a different user/device.
 */
export function consumeBiometricChallenge(
  userId: number,
  deviceId: string,
  challenge: string
): boolean {
  const record = challengeStore.get(challenge);
  if (!record) {
    return false;
  }

  // Only consume if bound to this (userId, deviceId) so another user cannot invalidate it prematurely
  if (record.userId !== userId || record.deviceId !== deviceId) {
    return false;
  }

  challengeStore.delete(challenge);
  return Date.now() <= record.expiresAtMs;
}

/**
 * Invalidates all pending biometric challenges for a revoked device.
 */
export function invalidateChallengesForDevice(userId: number, deviceId: string): void {
  for (const [key, rec] of challengeStore.entries()) {
    if (rec.userId === userId && rec.deviceId === deviceId) {
      challengeStore.delete(key);
    }
  }
}
