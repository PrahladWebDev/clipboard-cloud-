import { createHash, randomBytes, randomInt } from 'crypto';

/** Generates a random, human-friendly 6-digit pairing code. */
export function generatePairingCode(): string {
  return randomInt(100000, 1000000).toString();
}

/** A secret that proves a device was let into a session. */
export function generateToken(): string {
  return randomBytes(24).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
