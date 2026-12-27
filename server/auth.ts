import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ActiveSessionContext,
  AuthUser,
  MembershipStatus,
  RolePermissionsConfig,
  StoreRole,
  StoreUnit,
  TenantStatus,
  UserMembershipSummary,
  UserStatus,
} from '../src/domain/types';
import { getTenantSetting } from './db';

export const SESSION_COOKIE_NAME = 'hg_session';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
export const SUPPORT_SESSION_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const INVITE_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hour

const MAX_LOGIN_ATTEMPTS = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

export const DEFAULT_ROLE_PERMISSIONS: RolePermissionsConfig = {
  operatorCanAddPurchases: true,
  operatorCanAddExternalLoanIn: false,
  managerCanCorrectOperations: true,
};

export interface RequestAuthState {
  sessionTokenHash: string;
  user: AuthUser;
  memberships: UserMembershipSummary[];
  activeTenantId: string | null;
  activeTenant: StoreUnit | null;
  activeRole: StoreRole | null;
  isSupportSession: boolean;
  supportReason: string | null;
  supportExpiresAt: string | null;
  permissions: RolePermissionsConfig;
}

declare global {
  namespace Express {
    interface Request {
      auth?: RequestAuthState;
    }
  }
}

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function generateOpaqueToken(): string {
  return randomBytes(32).toString('hex');
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

export function isValidPassword(password: string): { valid: boolean; error?: string } {
  if (!password || password.length < 10) {
    return { valid: false, error: 'A palavra-passe deve ter pelo menos 10 caracteres.' };
  }
  return { valid: true };
}

export function normalizeSlug(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key) {
      try {
        result[key] = decodeURIComponent(val);
      } catch {
        result[key] = val;
      }
    }
  }
  return result;
}

export function isHttpsRequest(req: Request): boolean {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (forwarded.includes('https')) return true;
  if (req.secure) return true;
  return false;
}

function shouldUseSecureCookie(req: Request): boolean {
  const secureEnv = process.env.COOKIE_SECURE;
  if (secureEnv === 'true') return true;
  if (secureEnv === 'false') return false;
  return isHttpsRequest(req) || process.env.NODE_ENV === 'production';
}

function resolveCookieSameSite(isHttps: boolean): 'Lax' | 'None' {
  if (!isHttps) return 'Lax';
  const configured = (process.env.COOKIE_SAME_SITE || '').trim().toLowerCase();
  if (configured === 'lax') return 'Lax';
  return 'None';
}

export function setSessionCookie(req: Request, res: Response, rawToken: string): void {
  const isHttps = shouldUseSecureCookie(req);
  const sameSite = resolveCookieSameSite(isHttps);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
    `SameSite=${sameSite}`,
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = shouldUseSecureCookie(req);
  const sameSite = resolveCookieSameSite(isHttps);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    `SameSite=${sameSite}`,
  ];
  if (isHttps) {
    parts.push('Secure');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function extractSessionToken(req: Request): string | undefined {
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  return undefined;
}

export function auditLog(
  db: DatabaseSync,
  params: {
    tenantId: string | null;
    actorUserId: string | null;
    action: string;
    resourceType: string;
    resourceId?: string | null;
    reason?: string;
    metadata?: Record<string, unknown>;
  }
): void {
  const id = `AUD-${Date.now()}-${randomBytes(4).toString('hex')}`;
  db.prepare(
    `INSERT INTO audit_logs (
      id, tenant_id, actor_user_id, action, resource_type, resource_id, reason, metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.tenantId,
    params.actorUserId,
    params.action,
    params.resourceType,
    params.resourceId ?? null,
    (params.reason || '').slice(0, 500),
    JSON.stringify(params.metadata || {}),
    new Date().toISOString()
  );
}

export function checkLoginRateLimit(
  db: DatabaseSync,
  keys: string[]
): { allowed: boolean; retryAfterMinutes?: number } {
  const now = Date.now();
  for (const key of keys) {
    const row = db
      .prepare('SELECT attempts, window_started_at, locked_until FROM login_attempts WHERE key = ?')
      .get(key) as
      | { attempts: number; window_started_at: string; locked_until: string | null }
      | undefined;
    if (!row) continue;
    if (row.locked_until) {
      const lockedUntilMs = Date.parse(row.locked_until);
      if (lockedUntilMs > now) {
        return {
          allowed: false,
          retryAfterMinutes: Math.max(1, Math.ceil((lockedUntilMs - now) / 60000)),
        };
      }
    }
  }
  return { allowed: true };
}

export function recordLoginFailure(db: DatabaseSync, keys: string[]): void {
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  for (const key of keys) {
    const row = db
      .prepare('SELECT attempts, window_started_at, locked_until FROM login_attempts WHERE key = ?')
      .get(key) as
      | { attempts: number; window_started_at: string; locked_until: string | null }
      | undefined;

    if (!row || now - Date.parse(row.window_started_at) > LOGIN_WINDOW_MS) {
      db.prepare(
        `INSERT INTO login_attempts (key, attempts, window_started_at, locked_until)
         VALUES (?, 1, ?, NULL)
         ON CONFLICT(key) DO UPDATE SET attempts = 1, window_started_at = excluded.window_started_at, locked_until = NULL`
      ).run(key, nowIso);
    } else {
      const nextAttempts = row.attempts + 1;
      const lockedUntil =
        nextAttempts >= MAX_LOGIN_ATTEMPTS
          ? new Date(now + LOGIN_LOCKOUT_MS).toISOString()
          : null;
      db.prepare(
        'UPDATE login_attempts SET attempts = ?, locked_until = ? WHERE key = ?'
      ).run(nextAttempts, lockedUntil, key);
    }
  }
}

export function clearLoginFailures(db: DatabaseSync, keys: string[]): void {
  const stmt = db.prepare('DELETE FROM login_attempts WHERE key = ?');
  for (const key of keys) {
    stmt.run(key);
  }
}

export function countUsers(db: DatabaseSync): number {
  return (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
}

export function getStoreUnitById(db: DatabaseSync, tenantId: string): StoreUnit | null {
  const row = db
    .prepare(
      `SELECT id, slug, name, city, location, internal_code, contact_email, contact_phone,
              status, timezone, is_demo, is_primary, active
       FROM stores WHERE id = ?`
    )
    .get(tenantId) as
    | {
        id: string;
        slug: string | null;
        name: string;
        city: string;
        location: string;
        internal_code: string;
        contact_email: string;
        contact_phone: string;
        status: TenantStatus;
        timezone: string | null;
        is_demo: number;
        is_primary: number;
        active: number;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug || row.id,
    name: row.name,
    city: row.city || row.location || '',
    location: row.location || row.city || '',
    internalCode: row.internal_code || row.id.toUpperCase().slice(0, 10),
    contactEmail: row.contact_email || '',
    contactPhone: row.contact_phone || '',
    status: row.status === 'inactive' || !row.active ? 'inactive' : 'active',
    timezone: row.timezone || 'Europe/Lisbon',
    isDemo: Boolean(row.is_demo),
    isPrimary: Boolean(row.is_primary),
    active: row.status === 'active' && Boolean(row.active),
  };
}

export function getUserMemberships(db: DatabaseSync, userId: string): UserMembershipSummary[] {
  const rows = db
    .prepare(
      `SELECT m.tenant_id, m.role, m.status,
              s.name as tenant_name, s.slug as tenant_slug, s.location, s.city,
              s.internal_code, s.status as tenant_status, s.active as tenant_active
       FROM store_memberships m
       JOIN stores s ON s.id = m.tenant_id
       WHERE m.user_id = ? AND m.status = 'active' AND s.status = 'active' AND s.active = 1
       ORDER BY s.name ASC`
    )
    .all(userId) as Array<{
    tenant_id: string;
    role: StoreRole;
    status: MembershipStatus;
    tenant_name: string;
    tenant_slug: string | null;
    location: string;
    city: string;
    internal_code: string;
    tenant_status: TenantStatus;
    tenant_active: number;
  }>;

  return rows.map((r) => ({
    tenantId: r.tenant_id,
    tenantName: r.tenant_name,
    tenantSlug: r.tenant_slug || r.tenant_id,
    location: r.location || r.city || '',
    internalCode: r.internal_code || r.tenant_id.toUpperCase().slice(0, 10),
    role: r.role,
    status: r.status,
    tenantStatus: r.tenant_status === 'inactive' || !r.tenant_active ? 'inactive' : 'active',
  }));
}

export function createSession(
  db: DatabaseSync,
  userId: string,
  activeTenantId: string | null
): string {
  const rawToken = generateOpaqueToken();
  const tokenHash = sha256Hex(rawToken);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresIso = new Date(now + SESSION_TTL_MS).toISOString();

  db.prepare(
    `INSERT INTO sessions (
      token_hash, user_id, active_tenant_id, expires_at, last_seen_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(tokenHash, userId, activeTenantId, expiresIso, nowIso, nowIso);

  return rawToken;
}

export function revokeSession(db: DatabaseSync, rawToken: string): void {
  const tokenHash = sha256Hex(rawToken);
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').run(
    new Date().toISOString(),
    tokenHash
  );
}

export function revokeAllUserSessions(db: DatabaseSync, userId: string): void {
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
    new Date().toISOString(),
    userId
  );
}

export function revokeUserSessionsForTenant(
  db: DatabaseSync,
  userId: string,
  tenantId: string
): void {
  db.prepare(
    `UPDATE sessions SET revoked_at = ?
     WHERE user_id = ? AND (active_tenant_id = ? OR support_tenant_id = ?) AND revoked_at IS NULL`
  ).run(new Date().toISOString(), userId, tenantId, tenantId);
}

export function resolveSession(
  db: DatabaseSync,
  rawToken: string | undefined
): RequestAuthState | null {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);
  const now = Date.now();

  const row = db
    .prepare(
      `SELECT s.token_hash, s.user_id, s.active_tenant_id, s.support_tenant_id,
              s.support_reason, s.support_expires_at, s.expires_at, s.revoked_at,
              u.email, u.display_name, u.is_platform_admin, u.status as user_status
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        token_hash: string;
        user_id: string;
        active_tenant_id: string | null;
        support_tenant_id: string | null;
        support_reason: string | null;
        support_expires_at: string | null;
        expires_at: string;
        revoked_at: string | null;
        email: string;
        display_name: string;
        is_platform_admin: number;
        user_status: UserStatus;
      }
    | undefined;

  if (!row) return null;
  if (row.revoked_at) return null;
  if (Date.parse(row.expires_at) <= now) {
    db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').run(
      new Date(now).toISOString(),
      tokenHash
    );
    return null;
  }
  if (row.user_status !== 'active') return null;

  db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(
    new Date(now).toISOString(),
    tokenHash
  );

  const user: AuthUser = {
    id: row.user_id,
    email: row.email,
    displayName: row.display_name,
    isPlatformAdmin: Boolean(row.is_platform_admin),
    status: row.user_status,
  };

  const memberships = getUserMemberships(db, user.id);

  // Check if an explicit, time-limited platform support session is active
  let isSupportSession = false;
  let supportReason: string | null = null;
  let supportExpiresAt: string | null = null;
  let activeTenantId: string | null = null;
  let activeRole: StoreRole | null = null;

  if (
    user.isPlatformAdmin &&
    row.support_tenant_id &&
    row.support_expires_at &&
    Date.parse(row.support_expires_at) > now
  ) {
    isSupportSession = true;
    supportReason = row.support_reason;
    supportExpiresAt = row.support_expires_at;
    activeTenantId = row.support_tenant_id;
    activeRole = 'readonly'; // Support access defaults strictly to read-only inspection
  } else {
    // Clear expired support grant
    if (row.support_tenant_id && row.support_expires_at && Date.parse(row.support_expires_at) <= now) {
      db.prepare(
        'UPDATE sessions SET support_tenant_id = NULL, support_reason = NULL, support_expires_at = NULL WHERE token_hash = ?'
      ).run(tokenHash);
    }

    const matching = memberships.find((m) => m.tenantId === row.active_tenant_id);
    if (matching) {
      activeTenantId = matching.tenantId;
      activeRole = matching.role;
    } else if (memberships.length > 0) {
      activeTenantId = memberships[0].tenantId;
      activeRole = memberships[0].role;
      db.prepare('UPDATE sessions SET active_tenant_id = ? WHERE token_hash = ?').run(
        activeTenantId,
        tokenHash
      );
    }
  }

  const activeTenant = activeTenantId ? getStoreUnitById(db, activeTenantId) : null;
  const permissions: RolePermissionsConfig = activeTenantId
    ? {
        ...DEFAULT_ROLE_PERMISSIONS,
        ...getTenantSetting<Partial<RolePermissionsConfig>>(
          db,
          activeTenantId,
          'role_permissions',
          {}
        ),
      }
    : { ...DEFAULT_ROLE_PERMISSIONS };

  return {
    sessionTokenHash: tokenHash,
    user,
    memberships,
    activeTenantId: activeTenant ? activeTenant.id : null,
    activeTenant,
    activeRole: activeTenant ? activeRole : null,
    isSupportSession,
    supportReason,
    supportExpiresAt,
    permissions,
  };
}

export function toPublicSessionContext(auth: RequestAuthState): ActiveSessionContext {
  return {
    user: auth.user,
    memberships: auth.memberships,
    activeTenantId: auth.activeTenantId,
    activeTenant: auth.activeTenant,
    activeRole: auth.activeRole,
    isSupportSession: auth.isSupportSession,
    supportReason: auth.supportReason,
    supportExpiresAt: auth.supportExpiresAt,
    permissions: auth.permissions,
  };
}

export function requireAuth(db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction) => {
    const token = extractSessionToken(req);
    const session = resolveSession(db, token);
    if (!session) {
      return res.status(401).json({
        error: 'Sessão inválida ou expirada. Inicie sessão para continuar.',
        authRequired: true,
      });
    }
    req.auth = session;
    next();
  };
}

export function requireTenant() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ error: 'Autenticação necessária.', authRequired: true });
    }
    if (!req.auth.activeTenantId || !req.auth.activeTenant || !req.auth.activeRole) {
      return res.status(403).json({
        error: 'Nenhuma unidade ativa associada a esta sessão.',
        tenantRequired: true,
      });
    }
    if (req.auth.activeTenant.status !== 'active' && !req.auth.isSupportSession) {
      return res.status(403).json({
        error: 'Esta unidade encontra-se desativada.',
      });
    }
    next();
  };
}

export function requireRole(allowedRoles: StoreRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth || !req.auth.activeRole || !req.auth.activeTenantId) {
      return res.status(403).json({ error: 'Permissões insuficientes para esta operação.' });
    }
    if (!allowedRoles.includes(req.auth.activeRole)) {
      return res.status(403).json({
        error: 'O seu nível de acesso não permite executar esta ação.',
      });
    }
    next();
  };
}

export function requirePlatformAdmin() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.auth) {
      return res.status(401).json({ error: 'Autenticação necessária.', authRequired: true });
    }
    if (!req.auth.user.isPlatformAdmin) {
      return res.status(403).json({
        error: 'Acesso reservado ao Administrador da Plataforma.',
      });
    }
    next();
  };
}
