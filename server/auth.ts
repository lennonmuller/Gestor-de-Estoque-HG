import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { getSetting, setSetting } from './db';

const sessions = new Map<string, { createdAt: number }>();
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export function hashPasscode(passcode: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPasscode(passcode: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = scryptSync(passcode, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return timingSafeEqual(derived, keyBuf);
}

export function getEnvPasscode(): string {
  return (process.env.STORE_ACCESS_CODE || '').trim();
}

export function isAuthRequired(db: DatabaseSync): boolean {
  if (getEnvPasscode().length > 0) return true;
  const storedHash = getSetting<string | null>(db, 'passcode_hash', null);
  return Boolean(storedHash && storedHash.length > 0);
}

export function createSessionToken(): string {
  const token = randomBytes(32).toString('hex');
  sessions.set(token, { createdAt: Date.now() });
  return token;
}

export function revokeSessionToken(token: string): void {
  sessions.delete(token);
}

export function isValidToken(token: string | undefined): boolean {
  if (!token) return false;
  const entry = sessions.get(token);
  if (!entry) return false;
  if (Date.now() - entry.createdAt > SESSION_TTL_MS) {
    sessions.delete(token);
    return false;
  }
  return true;
}

export function extractBearerToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return undefined;
  return auth.slice(7).trim();
}

export function requireAuthMiddleware(db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!isAuthRequired(db)) {
      return next();
    }
    const token = extractBearerToken(req);
    if (!isValidToken(token)) {
      return res.status(401).json({
        error: 'Acesso privado ativo. Introduza o código de acesso da loja.',
        authRequired: true,
      });
    }
    next();
  };
}

export function verifyStorePasscode(db: DatabaseSync, candidate: string): boolean {
  const envCode = getEnvPasscode();
  if (envCode.length > 0) {
    // Constant-time comparison against env var
    const a = Buffer.from(candidate);
    const b = Buffer.from(envCode);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }
  const storedHash = getSetting<string | null>(db, 'passcode_hash', null);
  if (!storedHash) return false;
  return verifyPasscode(candidate, storedHash);
}

export function setStorePasscode(db: DatabaseSync, newCode: string): void {
  setSetting(db, 'passcode_hash', hashPasscode(newCode));
}

export function clearStorePasscode(db: DatabaseSync): void {
  setSetting(db, 'passcode_hash', null);
  sessions.clear();
}
