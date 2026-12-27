import express from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { allocateFefo, normalizeStoreTimezone, todayIsoDate, todayIsoInTimezone } from '../src/domain/fefo';
import { computeDailyTargets } from '../src/domain/targets';
import type {
  AppSnapshot,
  InvitationStatus,
  LossReason,
  MembershipStatus,
  RolePermissionsConfig,
  StoreInvitationRecord,
  StoreRole,
  StoreUserRecord,
  TenantStatus,
  UserStatus,
} from '../src/domain/types';
import {
  auditLog,
  checkLoginRateLimit,
  clearLoginFailures,
  clearSessionCookie,
  countUsers,
  createSession,
  DEFAULT_ROLE_PERMISSIONS,
  extractSessionToken,
  generateOpaqueToken,
  getStoreUnitById,
  getUserMemberships,
  hashPassword,
  INVITE_TTL_MS,
  isValidEmail,
  isValidPassword,
  normalizeSlug,
  recordLoginFailure,
  requireAuth,
  requirePlatformAdmin,
  requireRole,
  requireTenant,
  RESET_TOKEN_TTL_MS,
  resolveSession,
  revokeAllUserSessions,
  revokeSession,
  revokeUserSessionsForTenant,
  setSessionCookie,
  sha256Hex,
  SUPPORT_SESSION_TTL_MS,
  toPublicSessionContext,
  verifyPassword,
} from './auth';
import { getTenantSetting, setTenantSetting } from './db';
import {
  getStoreTimezone,
  isValidLossReason,
  readTenantLosses,
  runExpiryWriteOffAllTenants,
  runExpiryWriteOffForTenant,
} from './expiry';
import {
  assertFlavorBelongsToTenant,
  assertLotBelongsToTenant,
  createNotification,
  generateTransferCode,
  listAuditLogs,
  listStoreUnits,
  newId,
  readTenantSnapshot,
} from './repositories';
import {
  clearDemoDataForTenant,
  ensureBaseCatalogForTenant,
  seedDemoDataForTenant,
} from './seed';

const VALID_ROLES: StoreRole[] = ['admin', 'manager', 'operator', 'readonly'];

function isStoreRole(val: unknown): val is StoreRole {
  return typeof val === 'string' && VALID_ROLES.includes(val as StoreRole);
}

function getClientIpHash(req: Request): string {
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  return `ip:${sha256Hex(ip).slice(0, 24)}`;
}

function getEmailKey(email: string): string {
  return `em:${sha256Hex(email.trim().toLowerCase()).slice(0, 24)}`;
}

function maskEmail(email: string): string {
  const [user, domain] = email.split('@');
  if (!user || !domain) return '***';
  const visible = user.slice(0, Math.min(2, user.length));
  return `${visible}***@${domain}`;
}

function getActiveStoreSnapshotOrThrow(db: DatabaseSync, tenantId: string): AppSnapshot {
  return readTenantSnapshot(db, tenantId);
}

export function createApiRouter(db: DatabaseSync): express.Router {
  const router = express.Router();

  // Detect parameter tampering (attempts to pass forged tenant_id / store_id on tenant-scoped routes)
  const warnAndIgnoreTampering = (req: Request, resource: string) => {
    const activeTenantId = req.auth?.activeTenantId;
    if (!activeTenantId) return false;
    const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const queryObj = (req.query && typeof req.query === 'object' ? req.query : {}) as Record<
      string,
      unknown
    >;
    const headerTenant = req.headers['x-tenant-id'];

    const candidates = [
      bodyObj.tenantId,
      bodyObj.tenant_id,
      bodyObj.storeId,
      bodyObj.store_id,
      queryObj.tenantId,
      queryObj.tenant_id,
      headerTenant,
    ].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);

    const forged = candidates.find((c) => c.trim() !== activeTenantId);
    if (forged) {
      auditLog(db, {
        tenantId: activeTenantId,
        actorUserId: req.auth?.user.id ?? null,
        action: 'tenant_tamper_blocked',
        resourceType: resource,
        reason: 'Tentativa de envio de identificador de loja diferente da sessão ativa.',
        metadata: { attemptedTenantId: forged.slice(0, 80) },
      });
      return true;
    }
    return false;
  };

  // =========================================================================
  // 0. HEALTH CHECK & SECRET-PROTECTED SCHEDULED AUTOMATION
  // =========================================================================

  router.get('/health', (_req: Request, res: Response) => {
    try {
      db.prepare('SELECT 1 as ok').get();
      res.json({ status: 'ok', database: 'ok', timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ status: 'error', database: 'unavailable' });
    }
  });

  router.post('/internal/expiry-check', (req: Request, res: Response) => {
    const configuredSecret = (process.env.CRON_SECRET || '').trim();
    if (!configuredSecret) {
      return res.status(503).json({
        error: 'CRON_SECRET não configurado no servidor. Endpoint externo desativado.',
      });
    }
    const authHeader = String(req.headers.authorization || '');
    const provided = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const expectedBuf = Buffer.from(configuredSecret, 'utf8');
    const providedBuf = Buffer.from(provided, 'utf8');
    if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
      return res.status(401).json({ error: 'Não autorizado.' });
    }

    const summaries = runExpiryWriteOffAllTenants(db, 'external_cron');
    const totalLotsProcessed = summaries.reduce((s, r) => s + r.lotsProcessed, 0);
    const totalUnitsWrittenOff = summaries.reduce((s, r) => s + r.unitsWrittenOff, 0);
    const failedCount = summaries.filter((r) => r.status === 'failed').length;
    res.status(failedCount > 0 ? 207 : 200).json({
      ok: failedCount === 0,
      tenantsChecked: summaries.length,
      totalLotsProcessed,
      totalUnitsWrittenOff,
      failedCount,
      summaries,
    });
  });

  // =========================================================================
  // 1. PUBLIC AUTHENTICATION & BOOTSTRAP ROUTES
  // =========================================================================

  router.get('/auth/status', (req: Request, res: Response) => {
    const needsBootstrap = countUsers(db) === 0;
    const token = extractSessionToken(req);
    const session = resolveSession(db, token);
    const existingStores = needsBootstrap
      ? (db
          .prepare(
            'SELECT id, name, location, city, is_primary FROM stores ORDER BY is_primary DESC, name ASC'
          )
          .all() as Array<{
          id: string;
          name: string;
          location: string;
          city: string;
          is_primary: number;
        }>).map((s) => ({
          id: s.id,
          name: s.name,
          location: s.location || s.city || '',
          isPrimary: Boolean(s.is_primary),
        }))
      : [];
    res.json({
      needsBootstrap,
      authenticated: Boolean(session),
      session: session ? toPublicSessionContext(session) : null,
      existingStores,
    });
  });

  // Initial first-time setup (ONLY available when users table is completely empty)
  router.post('/auth/bootstrap', (req: Request, res: Response) => {
    if (countUsers(db) > 0) {
      return res.status(403).json({
        error: 'A configuração inicial já foi concluída. Utilize o início de sessão.',
      });
    }

    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const displayName = String(req.body?.displayName || '').trim().slice(0, 80) || 'Administrador';
    const requestedTenantId = String(req.body?.tenantId || '').trim();
    const createNewStore = Boolean(req.body?.createNewStore);
    const initialStoreName = String(req.body?.storeName || '').trim().slice(0, 100);
    const initialStoreLocation = String(req.body?.storeLocation || '').trim().slice(0, 100);

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Introduza um email válido.' });
    }
    const pwCheck = isValidPassword(password);
    if (!pwCheck.valid) {
      return res.status(400).json({ error: pwCheck.error });
    }

    const now = new Date().toISOString();
    const userId = newId('USR');
    let primaryTenantId: string;

    db.exec('BEGIN');
    try {
      const selectedStore =
        !createNewStore && requestedTenantId
          ? (db.prepare('SELECT id FROM stores WHERE id = ?').get(requestedTenantId) as
              | { id: string }
              | undefined)
          : undefined;

      if (!createNewStore && requestedTenantId && !selectedStore) {
        db.exec('ROLLBACK');
        return res.status(400).json({ error: 'A unidade selecionada não existe.' });
      }

      const fallbackStore = !createNewStore
        ? selectedStore ||
          (db.prepare('SELECT id FROM stores WHERE is_primary = 1 ORDER BY id ASC LIMIT 1').get() as
            | { id: string }
            | undefined) ||
          (db.prepare('SELECT id FROM stores ORDER BY id ASC LIMIT 1').get() as
            | { id: string }
            | undefined)
        : undefined;

      if (fallbackStore) {
        primaryTenantId = fallbackStore.id;
      } else {
        if (!initialStoreName) {
          db.exec('ROLLBACK');
          return res.status(400).json({ error: 'Indique o nome da primeira unidade.' });
        }
        const baseSlug = normalizeSlug(initialStoreName) || `loja-${randomBytes(2).toString('hex')}`;
        let slug = baseSlug;
        let attempt = 1;
        while (db.prepare('SELECT id FROM stores WHERE id = ? OR slug = ?').get(slug, slug)) {
          attempt++;
          slug = `${baseSlug}-${attempt}`;
        }
        primaryTenantId = slug;
        const internalCode = slug.toUpperCase().slice(0, 10);
        const hasAnyStore = Boolean(db.prepare('SELECT id FROM stores LIMIT 1').get());
        db.prepare(
          `INSERT INTO stores (
            id, slug, name, city, location, internal_code, contact_email, contact_phone,
            is_primary, status, active, is_demo, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, '', '', ?, 'active', 1, 0, ?, ?)`
        ).run(
          primaryTenantId,
          slug,
          initialStoreName,
          initialStoreLocation || 'Lisboa',
          initialStoreLocation || 'Lisboa',
          internalCode,
          hasAnyStore ? 0 : 1,
          now,
          now
        );
      }

      ensureBaseCatalogForTenant(db, primaryTenantId);

      db.prepare(
        `INSERT INTO users (
          id, email, password_hash, display_name, is_platform_admin, status,
          failed_login_attempts, locked_until, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 1, 'active', 0, NULL, ?, ?)`
      ).run(userId, email, hashPassword(password), displayName, now, now);

      db.prepare(
        `INSERT INTO store_memberships (
          id, user_id, tenant_id, role, status, created_at, updated_at
        ) VALUES (?, ?, ?, 'admin', 'active', ?, ?)`
      ).run(newId('MEM'), userId, primaryTenantId, now, now);

      auditLog(db, {
        tenantId: primaryTenantId,
        actorUserId: userId,
        action: 'platform_bootstrap',
        resourceType: 'user',
        resourceId: userId,
        reason: 'Configuração inicial do primeiro administrador da plataforma.',
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Bootstrap error:', err);
      return res.status(500).json({ error: 'Erro ao concluir a configuração inicial.' });
    }

    const rawToken = createSession(db, userId, primaryTenantId);
    setSessionCookie(req, res, rawToken);
    const session = resolveSession(db, rawToken);
    res.status(201).json({
      authenticated: true,
      session: session ? toPublicSessionContext(session) : null,
    });
  });

  router.post('/auth/login', (req: Request, res: Response) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');

    if (!email || !password) {
      return res.status(400).json({ error: 'Preencha o email e a palavra-passe.' });
    }

    const rateKeys = [getClientIpHash(req), getEmailKey(email)];
    const limit = checkLoginRateLimit(db, rateKeys);
    if (!limit.allowed) {
      return res.status(429).json({
        error: `Demasiadas tentativas falhadas. Tente novamente dentro de ${limit.retryAfterMinutes} minuto(s).`,
      });
    }

    const userRow = db
      .prepare(
        `SELECT id, email, password_hash, display_name, is_platform_admin, status
         FROM users WHERE email = ? COLLATE NOCASE`
      )
      .get(email) as
      | {
          id: string;
          email: string;
          password_hash: string;
          display_name: string;
          is_platform_admin: number;
          status: UserStatus;
        }
      | undefined;

    if (!userRow || !verifyPassword(password, userRow.password_hash)) {
      recordLoginFailure(db, rateKeys);
      auditLog(db, {
        tenantId: null,
        actorUserId: userRow?.id ?? null,
        action: 'auth_login_failed',
        resourceType: 'session',
        reason: 'Credenciais inválidas.',
      });
      return res.status(401).json({ error: 'Email ou palavra-passe incorretos.' });
    }

    if (userRow.status !== 'active') {
      return res.status(403).json({
        error: 'A sua conta encontra-se suspensa. Contacte o administrador da unidade.',
      });
    }

    clearLoginFailures(db, rateKeys);

    const memberships = getUserMemberships(db, userRow.id);
    if (memberships.length === 0 && !userRow.is_platform_admin) {
      return res.status(403).json({
        error: 'A sua conta não tem nenhuma unidade ativa associada.',
      });
    }

    const initialTenantId = memberships.length > 0 ? memberships[0].tenantId : null;
    const rawToken = createSession(db, userRow.id, initialTenantId);
    setSessionCookie(req, res, rawToken);

    auditLog(db, {
      tenantId: initialTenantId,
      actorUserId: userRow.id,
      action: 'auth_login',
      resourceType: 'session',
    });

    const session = resolveSession(db, rawToken);
    res.json({
      authenticated: true,
      session: session ? toPublicSessionContext(session) : null,
    });
  });

  router.post('/auth/logout', (req: Request, res: Response) => {
    const token = extractSessionToken(req);
    const session = resolveSession(db, token);
    if (token) {
      revokeSession(db, token);
    }
    clearSessionCookie(req, res);
    if (session) {
      auditLog(db, {
        tenantId: session.activeTenantId,
        actorUserId: session.user.id,
        action: 'auth_logout',
        resourceType: 'session',
      });
    }
    res.json({ ok: true, authenticated: false });
  });

  // Public invite preview (safe minimal fields)
  router.get('/auth/invite/:token', (req: Request, res: Response) => {
    const rawToken = String(req.params.token || '').trim();
    if (rawToken.length < 16) {
      return res.status(404).json({ error: 'Convite inválido.' });
    }
    const tokenHash = sha256Hex(rawToken);
    const inv = db
      .prepare(
        `SELECT i.id, i.tenant_id, i.email, i.role, i.status, i.expires_at,
                s.name as tenant_name, s.location as tenant_location
         FROM invitations i
         JOIN stores s ON s.id = i.tenant_id
         WHERE i.token_hash = ?`
      )
      .get(tokenHash) as
      | {
          id: string;
          tenant_id: string;
          email: string;
          role: StoreRole;
          status: InvitationStatus;
          expires_at: string;
          tenant_name: string;
          tenant_location: string;
        }
      | undefined;

    if (!inv) {
      return res.status(404).json({ error: 'Convite não encontrado.' });
    }
    const expired = Date.parse(inv.expires_at) <= Date.now();
    const effectiveStatus = inv.status === 'pending' && expired ? 'expired' : inv.status;
    if (effectiveStatus !== inv.status && effectiveStatus === 'expired') {
      db.prepare("UPDATE invitations SET status = 'expired' WHERE id = ?").run(inv.id);
    }

    const existingUser = db
      .prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE')
      .get(inv.email) as { id: string } | undefined;

    res.json({
      tenantName: inv.tenant_name,
      tenantLocation: inv.tenant_location,
      maskedEmail: maskEmail(inv.email),
      email: inv.email,
      role: inv.role,
      status: effectiveStatus,
      expiresAt: inv.expires_at,
      accountExists: Boolean(existingUser),
    });
  });

  // Accept invite
  router.post('/auth/invite/:token/accept', (req: Request, res: Response) => {
    const rawToken = String(req.params.token || '').trim();
    const displayName = String(req.body?.displayName || '').trim().slice(0, 80);
    const password = String(req.body?.password || '');

    const tokenHash = sha256Hex(rawToken);
    const inv = db
      .prepare(
        `SELECT id, tenant_id, email, role, status, expires_at, invited_by_user_id
         FROM invitations WHERE token_hash = ?`
      )
      .get(tokenHash) as
      | {
          id: string;
          tenant_id: string;
          email: string;
          role: StoreRole;
          status: InvitationStatus;
          expires_at: string;
          invited_by_user_id: string;
        }
      | undefined;

    if (!inv || inv.status !== 'pending' || Date.parse(inv.expires_at) <= Date.now()) {
      return res.status(400).json({ error: 'Este convite já não está válido ou expirou.' });
    }

    const now = new Date().toISOString();
    let userId: string;

    const existingUser = db
      .prepare(
        'SELECT id, password_hash, status FROM users WHERE email = ? COLLATE NOCASE'
      )
      .get(inv.email) as
      | { id: string; password_hash: string; status: UserStatus }
      | undefined;

    if (existingUser) {
      if (existingUser.status !== 'active') {
        return res.status(403).json({ error: 'A conta associada a este email está suspensa.' });
      }
      if (!verifyPassword(password, existingUser.password_hash)) {
        return res.status(401).json({
          error: 'Esta conta já existe. Confirme a palavra-passe atual para aceitar o convite.',
        });
      }
      userId = existingUser.id;
    } else {
      const pwCheck = isValidPassword(password);
      if (!pwCheck.valid) {
        return res.status(400).json({ error: pwCheck.error });
      }
      userId = newId('USR');
    }

    db.exec('BEGIN');
    try {
      if (!existingUser) {
        db.prepare(
          `INSERT INTO users (
            id, email, password_hash, display_name, is_platform_admin, status,
            failed_login_attempts, locked_until, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 0, 'active', 0, NULL, ?, ?)`
        ).run(
          userId,
          inv.email,
          hashPassword(password),
          displayName || inv.email.split('@')[0],
          now,
          now
        );
      }

      db.prepare(
        `INSERT INTO store_memberships (
          id, user_id, tenant_id, role, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'active', ?, ?)
        ON CONFLICT(user_id, tenant_id) DO UPDATE SET role = excluded.role, status = 'active', updated_at = excluded.updated_at`
      ).run(newId('MEM'), userId, inv.tenant_id, inv.role, now, now);

      db.prepare("UPDATE invitations SET status = 'accepted', accepted_at = ? WHERE id = ?").run(
        now,
        inv.id
      );

      createNotification(db, {
        tenantId: inv.tenant_id,
        type: 'invite_accepted',
        title: 'Convite aceite',
        message: `Um novo utilizador (${inv.role}) aceitou o convite da unidade.`,
        relatedEntityId: inv.id,
      });

      auditLog(db, {
        tenantId: inv.tenant_id,
        actorUserId: userId,
        action: 'invitation_accepted',
        resourceType: 'invitation',
        resourceId: inv.id,
        metadata: { role: inv.role },
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Accept invite error:', err);
      return res.status(500).json({ error: 'Erro ao aceitar o convite.' });
    }

    const sessionToken = createSession(db, userId, inv.tenant_id);
    setSessionCookie(req, res, sessionToken);
    const session = resolveSession(db, sessionToken);
    res.json({
      authenticated: true,
      session: session ? toPublicSessionContext(session) : null,
    });
  });

  // Public forgot password (never reveals if email exists; notifies store admin without SMTP)
  router.post('/auth/forgot-password', (req: Request, res: Response) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (isValidEmail(email)) {
      const user = db
        .prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE')
        .get(email) as { id: string } | undefined;
      if (user) {
        const memberships = getUserMemberships(db, user.id);
        for (const m of memberships) {
          createNotification(db, {
            tenantId: m.tenantId,
            type: 'password_reset_request',
            title: 'Pedido de redefinição de palavra-passe',
            message:
              'Um utilizador desta unidade pediu um link de recuperação. Gere o link seguro em Gestão de Utilizadores.',
            relatedEntityId: user.id,
          });
        }
        auditLog(db, {
          tenantId: memberships[0]?.tenantId ?? null,
          actorUserId: user.id,
          action: 'password_reset_requested',
          resourceType: 'user',
          resourceId: user.id,
        });
      }
    }

    res.json({
      ok: true,
      message:
        'Se o email existir na plataforma, foi registado um aviso para o Administrador da sua unidade gerar um link seguro de redefinição.',
    });
  });

  router.get('/auth/reset-password/:token', (req: Request, res: Response) => {
    const rawToken = String(req.params.token || '').trim();
    if (rawToken.length < 16) {
      return res.status(404).json({ valid: false, error: 'Link inválido.' });
    }
    const row = db
      .prepare(
        `SELECT r.id, r.expires_at, r.used_at, u.email
         FROM password_reset_tokens r
         JOIN users u ON u.id = r.user_id
         WHERE r.token_hash = ?`
      )
      .get(sha256Hex(rawToken)) as
      | { id: string; expires_at: string; used_at: string | null; email: string }
      | undefined;

    if (!row || row.used_at || Date.parse(row.expires_at) <= Date.now()) {
      return res.status(400).json({ valid: false, error: 'Este link expirou ou já foi utilizado.' });
    }

    res.json({
      valid: true,
      maskedEmail: maskEmail(row.email),
      expiresAt: row.expires_at,
    });
  });

  router.post('/auth/reset-password/:token', (req: Request, res: Response) => {
    const rawToken = String(req.params.token || '').trim();
    const newPassword = String(req.body?.password || '');

    const pwCheck = isValidPassword(newPassword);
    if (!pwCheck.valid) {
      return res.status(400).json({ error: pwCheck.error });
    }

    const tokenHash = sha256Hex(rawToken);
    const row = db
      .prepare(
        'SELECT id, user_id, expires_at, used_at FROM password_reset_tokens WHERE token_hash = ?'
      )
      .get(tokenHash) as
      | { id: string; user_id: string; expires_at: string; used_at: string | null }
      | undefined;

    if (!row || row.used_at || Date.parse(row.expires_at) <= Date.now()) {
      return res.status(400).json({ error: 'Este link expirou ou já foi utilizado.' });
    }

    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
        hashPassword(newPassword),
        now,
        row.user_id
      );
      db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(now, row.id);
      revokeAllUserSessions(db, row.user_id);
      auditLog(db, {
        tenantId: null,
        actorUserId: row.user_id,
        action: 'password_reset_completed',
        resourceType: 'user',
        resourceId: row.user_id,
      });
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Reset password error:', err);
      return res.status(500).json({ error: 'Erro ao redefinir a palavra-passe.' });
    }

    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // =========================================================================
  // 2. AUTHENTICATED SESSION MANAGEMENT
  // =========================================================================

  const authGate = requireAuth(db);
  const tenantGate = requireTenant();

  router.get('/auth/me', authGate, (req: Request, res: Response) => {
    res.json({ session: toPublicSessionContext(req.auth!) });
  });

  router.post('/auth/switch-tenant', authGate, (req: Request, res: Response) => {
    const requestedTenantId = String(req.body?.tenantId || '').trim();
    if (!requestedTenantId) {
      return res.status(400).json({ error: 'Indique a unidade pretendida.' });
    }

    const matching = req.auth!.memberships.find((m) => m.tenantId === requestedTenantId);
    if (!matching) {
      auditLog(db, {
        tenantId: req.auth!.activeTenantId,
        actorUserId: req.auth!.user.id,
        action: 'unauthorized_tenant_switch',
        resourceType: 'store',
        resourceId: requestedTenantId,
        reason: 'Utilizador tentou mudar para uma unidade sem associação autorizada.',
      });
      return res.status(403).json({
        error: 'Não tem autorização para aceder a esta unidade.',
      });
    }

    db.prepare(
      `UPDATE sessions
       SET active_tenant_id = ?, support_tenant_id = NULL, support_reason = NULL, support_expires_at = NULL
       WHERE token_hash = ?`
    ).run(matching.tenantId, req.auth!.sessionTokenHash);

    auditLog(db, {
      tenantId: matching.tenantId,
      actorUserId: req.auth!.user.id,
      action: 'tenant_switched',
      resourceType: 'store',
      resourceId: matching.tenantId,
    });

    const updated = resolveSession(db, extractSessionToken(req));
    res.json({ session: updated ? toPublicSessionContext(updated) : null });
  });

  router.post('/auth/exit-support', authGate, (req: Request, res: Response) => {
    db.prepare(
      `UPDATE sessions
       SET support_tenant_id = NULL, support_reason = NULL, support_expires_at = NULL
       WHERE token_hash = ?`
    ).run(req.auth!.sessionTokenHash);

    const updated = resolveSession(db, extractSessionToken(req));
    res.json({ session: updated ? toPublicSessionContext(updated) : null });
  });

  router.post('/auth/change-password', authGate, (req: Request, res: Response) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');

    const userRow = db
      .prepare('SELECT password_hash FROM users WHERE id = ?')
      .get(req.auth!.user.id) as { password_hash: string } | undefined;

    if (!userRow || !verifyPassword(currentPassword, userRow.password_hash)) {
      return res.status(401).json({ error: 'A palavra-passe atual está incorreta.' });
    }
    const pwCheck = isValidPassword(newPassword);
    if (!pwCheck.valid) {
      return res.status(400).json({ error: pwCheck.error });
    }

    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
      hashPassword(newPassword),
      new Date().toISOString(),
      req.auth!.user.id
    );
    // Revoke all other sessions while preserving current one
    db.prepare(
      'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND token_hash != ? AND revoked_at IS NULL'
    ).run(new Date().toISOString(), req.auth!.user.id, req.auth!.sessionTokenHash);

    auditLog(db, {
      tenantId: req.auth!.activeTenantId,
      actorUserId: req.auth!.user.id,
      action: 'password_changed',
      resourceType: 'user',
      resourceId: req.auth!.user.id,
    });

    res.json({ ok: true });
  });

  // =========================================================================
  // 3. TENANT-SCOPED OPERATIONAL ROUTES
  // =========================================================================

  // Bootstrap snapshot (Read — all active store roles)
  router.get('/bootstrap', authGate, tenantGate, (req: Request, res: Response) => {
    if (warnAndIgnoreTampering(req, 'bootstrap')) {
      return res.status(403).json({
        error: 'Acesso negado: não é permitido consultar outra unidade através de parâmetros.',
      });
    }
    const tenantId = req.auth!.activeTenantId!;
    runExpiryWriteOffForTenant(db, tenantId, {
      actorUserId: req.auth!.user.id,
      trigger: 'session_snapshot',
    });
    const snapshot = getActiveStoreSnapshotOrThrow(db, tenantId);
    res.json(snapshot);
  });

  // Mark notifications read
  router.post(
    '/notifications/read',
    authGate,
    tenantGate,
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const notificationId = typeof req.body?.id === 'string' ? req.body.id : null;
      const now = new Date().toISOString();
      if (notificationId) {
        db.prepare(
          'UPDATE notifications SET read_at = ? WHERE id = ? AND tenant_id = ?'
        ).run(now, notificationId, tenantId);
      } else {
        db.prepare('UPDATE notifications SET read_at = ? WHERE tenant_id = ? AND read_at IS NULL').run(
          now,
          tenantId
        );
      }
      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  // Add Purchase Entry (New Lot)
  router.post(
    '/entries/purchase',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager', 'operator']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'purchase')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      if (req.auth!.activeRole === 'operator' && !req.auth!.permissions.operatorCanAddPurchases) {
        return res.status(403).json({
          error: 'O seu perfil de Operador não tem permissão para registar compras nesta unidade.',
        });
      }

      const flavorId = String(req.body?.flavorId || '');
      const qty = Number(req.body?.qty);
      const expiryDate = String(req.body?.expiryDate || '');
      const entryDate = String(req.body?.entryDate || todayIsoDate());
      const totalCostRaw = req.body?.totalCost;
      const notes = String(req.body?.notes || '').trim();

      if (!Number.isInteger(qty) || qty <= 0) {
        return res.status(400).json({ error: 'A quantidade deve ser um número inteiro positivo.' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
        return res.status(400).json({ error: 'Data de validade inválida (AAAA-MM-DD).' });
      }
      const flavor = assertFlavorBelongsToTenant(db, tenantId, flavorId);
      if (!flavor) {
        return res.status(404).json({ error: 'Sabor não encontrado nesta unidade.' });
      }

      const totalCost =
        totalCostRaw === null || totalCostRaw === undefined || totalCostRaw === ''
          ? null
          : Number(totalCostRaw);
      if (totalCost !== null && (Number.isNaN(totalCost) || totalCost < 0)) {
        return res.status(400).json({ error: 'Custo total inválido.' });
      }
      const unitCost = totalCost !== null ? Number((totalCost / qty).toFixed(4)) : null;

      const lotId = newId('LOT');
      const opId = newId('OP');
      const now = new Date().toISOString();

      db.exec('BEGIN');
      try {
        db.prepare(
          `INSERT INTO lots (
            id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
            origin_type, origin_store_id, origin_transfer_id, total_cost, unit_cost,
            notes, created_by_user_id, is_demo, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'purchase', NULL, NULL, ?, ?, ?, ?, 0, ?)`
        ).run(
          lotId,
          tenantId,
          flavorId,
          qty,
          qty,
          entryDate,
          expiryDate,
          totalCost,
          unitCost,
          notes,
          req.auth!.user.id,
          now
        );

        db.prepare(
          `INSERT INTO operations_log (
            id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
            related_op_id, actor_user_id, notes, is_demo
          ) VALUES (?, ?, ?, 'purchase', ?, ?, ?, 'Compra Fornecedor', NULL, ?, ?, 0)`
        ).run(opId, tenantId, now, flavorId, lotId, qty, req.auth!.user.id, notes);

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Purchase error:', err);
        return res.status(500).json({ error: 'Erro ao registar entrada de compra.' });
      }

      res.status(201).json({
        lotId,
        opId,
        snapshot: getActiveStoreSnapshotOrThrow(db, tenantId),
      });
    }
  );

  // Add External Loan-In Entry (for external partner stores not using the platform)
  router.post(
    '/entries/loan-in',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager', 'operator']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'loan_in')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      if (
        req.auth!.activeRole === 'operator' &&
        !req.auth!.permissions.operatorCanAddExternalLoanIn
      ) {
        return res.status(403).json({
          error:
            'O seu perfil de Operador não tem permissão para registar empréstimos recebidos.',
        });
      }

      const partnerStoreId = String(req.body?.partnerStoreId || '');
      const flavorId = String(req.body?.flavorId || '');
      const qty = Number(req.body?.qty);
      const expiryDate = String(req.body?.expiryDate || '');
      const entryDate = String(req.body?.entryDate || todayIsoDate());
      const notes = String(req.body?.notes || '').trim();

      if (!partnerStoreId || partnerStoreId === tenantId) {
        return res.status(400).json({ error: 'Selecione uma loja parceira diferente.' });
      }
      if (!Number.isInteger(qty) || qty <= 0) {
        return res.status(400).json({ error: 'Quantidade inválida.' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
        return res.status(400).json({ error: 'Data de validade inválida.' });
      }
      const partner = db
        .prepare('SELECT id, name FROM stores WHERE id = ?')
        .get(partnerStoreId) as { id: string; name: string } | undefined;
      if (!partner) {
        return res.status(404).json({ error: 'Loja parceira não encontrada.' });
      }
      if (!assertFlavorBelongsToTenant(db, tenantId, flavorId)) {
        return res.status(404).json({ error: 'Sabor não encontrado nesta unidade.' });
      }

      const lotId = newId('LOT');
      const loanId = newId('LN');
      const opId = newId('OP');
      const now = new Date().toISOString();

      db.exec('BEGIN');
      try {
        db.prepare(
          `INSERT INTO lots (
            id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
            origin_type, origin_store_id, origin_transfer_id, total_cost, unit_cost,
            notes, created_by_user_id, is_demo, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'loan_in', ?, NULL, NULL, NULL, ?, ?, 0, ?)`
        ).run(
          lotId,
          tenantId,
          flavorId,
          qty,
          qty,
          entryDate,
          expiryDate,
          partnerStoreId,
          notes,
          req.auth!.user.id,
          now
        );

        db.prepare(
          `INSERT INTO loans (
            id, tenant_id, direction, partner_store_id, partner_tenant_id, transfer_id,
            flavor_id, lot_id, expiry_date, qty_total, qty_returned, loan_date, status,
            notes, created_by_user_id, is_demo, created_at
          ) VALUES (?, ?, 'owed_by_us', ?, ?, NULL, ?, ?, ?, ?, 0, ?, 'open', ?, ?, 0, ?)`
        ).run(
          loanId,
          tenantId,
          partnerStoreId,
          partnerStoreId,
          flavorId,
          lotId,
          expiryDate,
          qty,
          entryDate,
          notes,
          req.auth!.user.id,
          now
        );

        db.prepare(
          `INSERT INTO operations_log (
            id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
            related_op_id, actor_user_id, notes, is_demo
          ) VALUES (?, ?, ?, 'loan_in', ?, ?, ?, ?, ?, ?, ?, 0)`
        ).run(
          opId,
          tenantId,
          now,
          flavorId,
          lotId,
          qty,
          partner.name,
          loanId,
          req.auth!.user.id,
          notes
        );

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Loan-in error:', err);
        return res.status(500).json({ error: 'Erro ao registar empréstimo recebido.' });
      }

      res.status(201).json({
        lotId,
        loanId,
        opId,
        snapshot: getActiveStoreSnapshotOrThrow(db, tenantId),
      });
    }
  );

  // Submit Daily Sales (FEFO deduction strictly inside active tenant)
  router.post(
    '/sales/daily',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager', 'operator']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'daily_sales')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      const storeName = req.auth!.activeTenant!.name;
      const storeTz = getStoreTimezone(db, tenantId);
      runExpiryWriteOffForTenant(db, tenantId, {
        actorUserId: req.auth!.user.id,
        trigger: 'pre_sale',
      });
      const saleDate = String(req.body?.saleDate || todayIsoInTimezone(storeTz));
      const items = Array.isArray(req.body?.items) ? req.body.items : [];
      const notes = String(req.body?.notes || '').trim();

      if (!/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) {
        return res.status(400).json({ error: 'Data de venda inválida.' });
      }

      const activeItems = (items as Array<{ qtySold?: unknown; flavorId?: unknown; qtyDayShift?: unknown; qtyNightShift?: unknown }>).filter(
        (it) => Number(it?.qtySold) > 0
      );
      if (activeItems.length === 0) {
        return res.status(400).json({ error: 'Introduza pelo menos um sabor com venda > 0.' });
      }

      const now = new Date().toISOString();
      const snapshotBefore = getActiveStoreSnapshotOrThrow(db, tenantId);
      const targetsBefore = computeDailyTargets({
        categories: snapshotBefore.categories,
        flavors: snapshotBefore.flavors,
        lots: snapshotBefore.lots,
        salesLogs: snapshotBefore.salesLogs,
        settings: snapshotBefore.settings,
        refDate: saleDate,
      });

      db.exec('BEGIN');
      try {
        for (const item of activeItems) {
          const flavorId = String(item.flavorId || '');
          const qtySold = Number(item.qtySold);
          if (!Number.isInteger(qtySold) || qtySold <= 0) {
            db.exec('ROLLBACK');
            return res.status(400).json({ error: 'Quantidade vendida deve ser inteira positiva.' });
          }

          const flavor = assertFlavorBelongsToTenant(db, tenantId, flavorId);
          if (!flavor) {
            db.exec('ROLLBACK');
            return res.status(404).json({ error: 'Sabor não encontrado nesta unidade.' });
          }

          const dayShiftRaw = item.qtyDayShift;
          const nightShiftRaw = item.qtyNightShift;
          let qtyDay = 0;
          let qtyNight = 0;
          if (dayShiftRaw !== null && dayShiftRaw !== undefined && nightShiftRaw !== null && nightShiftRaw !== undefined) {
            qtyDay = Number(dayShiftRaw);
            qtyNight = Number(nightShiftRaw);
            if (!Number.isInteger(qtyDay) || !Number.isInteger(qtyNight) || qtyDay < 0 || qtyNight < 0 || qtyDay + qtyNight !== qtySold) {
              db.exec('ROLLBACK');
              return res.status(400).json({
                error: `A soma dos turnos (${qtyDay} + ${qtyNight}) deve igualar o total vendido (${qtySold}) para ${flavor.name}.`,
              });
            }
          } else {
            qtyDay = Math.round((qtySold * snapshotBefore.settings.shiftSplitDayPct) / 100);
            qtyNight = qtySold - qtyDay;
          }

          const tenantLots = (
            db
              .prepare(
                `SELECT id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
                        origin_type, origin_store_id, total_cost, unit_cost, notes, is_demo, created_at
                 FROM lots WHERE store_id = ? AND flavor_id = ? AND qty_remaining > 0
                 ORDER BY expiry_date ASC, created_at ASC`
              )
              .all(tenantId, flavorId) as Array<{
              id: string;
              store_id: string;
              flavor_id: string;
              qty_initial: number;
              qty_remaining: number;
              entry_date: string;
              expiry_date: string;
              origin_type: 'purchase' | 'loan_in' | 'return_in' | 'transfer_in';
              origin_store_id: string | null;
              total_cost: number | null;
              unit_cost: number | null;
              notes: string;
              is_demo: number;
              created_at: string;
            }>
          ).map((l) => ({
            id: l.id,
            storeId: l.store_id,
            flavorId: l.flavor_id,
            qtyInitial: l.qty_initial,
            qtyRemaining: l.qty_remaining,
            entryDate: l.entry_date,
            expiryDate: l.expiry_date,
            originType: l.origin_type,
            originStoreId: l.origin_store_id,
            totalCost: l.total_cost,
            unitCost: l.unit_cost,
            notes: l.notes,
            isDemo: Boolean(l.is_demo),
            createdAt: l.created_at,
          }));

          const fefo = allocateFefo(tenantLots, flavorId, qtySold, saleDate);
          if (!fefo.valid) {
            db.exec('ROLLBACK');
            return res.status(400).json({
              error: `${flavor.name}: ${fefo.error || 'Estoque insuficiente.'}`,
            });
          }

          for (const alloc of fefo.allocations) {
            db.prepare(
              `UPDATE lots
               SET qty_remaining = qty_remaining - ?,
                   status = CASE WHEN qty_remaining - ? <= 0 THEN 'depleted' ELSE status END
               WHERE id = ? AND store_id = ?`
            ).run(alloc.deductQty, alloc.deductQty, alloc.lotId, tenantId);
            db.prepare(
              `INSERT INTO operations_log (
                id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
                related_op_id, actor_user_id, notes, is_demo
              ) VALUES (?, ?, ?, 'sale', ?, ?, ?, ?, NULL, ?, ?, 0)`
            ).run(
              newId('OP'),
              tenantId,
              now,
              flavorId,
              alloc.lotId,
              -alloc.deductQty,
              `Venda ${storeName}`,
              req.auth!.user.id,
              notes || `Venda diária ${saleDate} (${qtyDay} diurno / ${qtyNight} noturno)`
            );
          }

          const targetDetail = targetsBefore.find((t) => t.flavorId === flavorId);
          db.prepare(
            `INSERT INTO daily_sales_logs (
              id, tenant_id, sale_date, flavor_id, qty_sold, qty_day_shift, qty_night_shift,
              target_at_close, notes, updated_by_user_id, is_demo, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            ON CONFLICT(tenant_id, sale_date, flavor_id) DO UPDATE SET
              qty_sold = daily_sales_logs.qty_sold + excluded.qty_sold,
              qty_day_shift = daily_sales_logs.qty_day_shift + excluded.qty_day_shift,
              qty_night_shift = daily_sales_logs.qty_night_shift + excluded.qty_night_shift,
              target_at_close = COALESCE(daily_sales_logs.target_at_close, excluded.target_at_close),
              notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE daily_sales_logs.notes END,
              updated_by_user_id = excluded.updated_by_user_id,
              updated_at = excluded.updated_at`
          ).run(
            newId('SAL'),
            tenantId,
            saleDate,
            flavorId,
            qtySold,
            qtyDay,
            qtyNight,
            targetDetail?.dailyTarget ?? null,
            notes,
            req.auth!.user.id,
            now
          );
        }

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Daily sales error:', err);
        return res.status(500).json({ error: 'Erro ao registar vendas diárias.' });
      }

      res.status(201).json({
        ok: true,
        snapshot: getActiveStoreSnapshotOrThrow(db, tenantId),
      });
    }
  );

  // External Loan Out (legacy manual loan flow preserved)
  router.post(
    '/loans/out',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'loan_out')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      const storeTz = getStoreTimezone(db, tenantId);
      const storeToday = todayIsoInTimezone(storeTz);
      runExpiryWriteOffForTenant(db, tenantId, {
        actorUserId: req.auth!.user.id,
        trigger: 'pre_loan_out',
      });
      const partnerStoreId = String(req.body?.partnerStoreId || '');
      const flavorId = String(req.body?.flavorId || '');
      const lotId = String(req.body?.lotId || '');
      const qty = Number(req.body?.qty);
      const loanDate = String(req.body?.loanDate || storeToday);
      const notes = String(req.body?.notes || '').trim();

      if (!partnerStoreId || partnerStoreId === tenantId) {
        return res.status(400).json({ error: 'Selecione uma loja parceira diferente.' });
      }
      if (!Number.isInteger(qty) || qty <= 0) {
        return res.status(400).json({ error: 'Quantidade inválida.' });
      }
      const partner = db
        .prepare('SELECT id, name FROM stores WHERE id = ?')
        .get(partnerStoreId) as { id: string; name: string } | undefined;
      if (!partner) {
        return res.status(404).json({ error: 'Loja parceira não encontrada.' });
      }

      const lot = assertLotBelongsToTenant(db, tenantId, lotId);
      if (!lot || lot.flavor_id !== flavorId) {
        return res.status(404).json({ error: 'Lote não encontrado nesta unidade.' });
      }
      if (lot.expiry_date < storeToday) {
        return res.status(400).json({ error: 'Não é permitido emprestar um lote já vencido.' });
      }
      if (lot.qty_remaining < qty) {
        return res.status(400).json({
          error: `Quantidade insuficiente no lote selecionado (${lot.qty_remaining} un. disponíveis).`,
        });
      }

      const loanId = newId('LN');
      const opId = newId('OP');
      const now = new Date().toISOString();

      db.exec('BEGIN');
      try {
        db.prepare('UPDATE lots SET qty_remaining = qty_remaining - ? WHERE id = ? AND store_id = ?').run(
          qty,
          lotId,
          tenantId
        );
        db.prepare(
          `INSERT INTO loans (
            id, tenant_id, direction, partner_store_id, partner_tenant_id, transfer_id,
            flavor_id, lot_id, expiry_date, qty_total, qty_returned, loan_date, status,
            notes, created_by_user_id, is_demo, created_at
          ) VALUES (?, ?, 'owed_to_us', ?, ?, NULL, ?, ?, ?, ?, 0, ?, 'open', ?, ?, 0, ?)`
        ).run(
          loanId,
          tenantId,
          partnerStoreId,
          partnerStoreId,
          flavorId,
          lotId,
          lot.expiry_date,
          qty,
          loanDate,
          notes,
          req.auth!.user.id,
          now
        );
        db.prepare(
          `INSERT INTO operations_log (
            id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
            related_op_id, actor_user_id, notes, is_demo
          ) VALUES (?, ?, ?, 'loan_out', ?, ?, ?, ?, ?, ?, ?, 0)`
        ).run(opId, tenantId, now, flavorId, lotId, -qty, partner.name, loanId, req.auth!.user.id, notes);

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Loan out error:', err);
        return res.status(500).json({ error: 'Erro ao registar empréstimo enviado.' });
      }

      res.status(201).json({
        loanId,
        opId,
        snapshot: getActiveStoreSnapshotOrThrow(db, tenantId),
      });
    }
  );

  // Register Loan Return (manual loans)
  router.post(
    '/loans/return',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'loan_return')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      const loanId = String(req.body?.loanId || '');
      const qtyReturned = Number(req.body?.qtyReturned);
      const returnDate = String(req.body?.returnDate || todayIsoDate());
      const expiryDate = String(req.body?.expiryDate || '');
      const lotId = req.body?.lotId ? String(req.body.lotId) : null;
      const notes = String(req.body?.notes || '').trim();

      if (!Number.isInteger(qtyReturned) || qtyReturned <= 0) {
        return res.status(400).json({ error: 'Quantidade devolvida inválida.' });
      }

      const loan = db
        .prepare(
          `SELECT l.*, s.name as partner_name
           FROM loans l
           JOIN stores s ON s.id = l.partner_store_id
           WHERE l.id = ? AND l.tenant_id = ?`
        )
        .get(loanId, tenantId) as
        | {
            id: string;
            direction: 'owed_by_us' | 'owed_to_us';
            partner_store_id: string;
            partner_name: string;
            flavor_id: string;
            qty_total: number;
            qty_returned: number;
            status: 'open' | 'partial' | 'settled';
          }
        | undefined;

      if (!loan) {
        return res.status(404).json({ error: 'Empréstimo não encontrado nesta unidade.' });
      }
      const pending = loan.qty_total - loan.qty_returned;
      if (qtyReturned > pending) {
        return res.status(400).json({
          error: `A quantidade excede o pendente (${pending} un.).`,
        });
      }

      const nextReturned = loan.qty_returned + qtyReturned;
      const nextStatus = nextReturned >= loan.qty_total ? 'settled' : 'partial';
      const now = new Date().toISOString();

      db.exec('BEGIN');
      try {
        if (loan.direction === 'owed_to_us') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)) {
            db.exec('ROLLBACK');
            return res.status(400).json({ error: 'Indique a validade das garrafas devolvidas.' });
          }
          const newLotId = newId('LOT');
          db.prepare(
            `INSERT INTO lots (
              id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
              origin_type, origin_store_id, origin_transfer_id, total_cost, unit_cost,
              notes, created_by_user_id, is_demo, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'return_in', ?, NULL, NULL, NULL, ?, ?, 0, ?)`
          ).run(
            newLotId,
            tenantId,
            loan.flavor_id,
            qtyReturned,
            qtyReturned,
            returnDate,
            expiryDate,
            loan.partner_store_id,
            notes || `Devolução de ${loan.partner_name}`,
            req.auth!.user.id,
            now
          );
          db.prepare(
            `INSERT INTO operations_log (
              id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
              related_op_id, actor_user_id, notes, is_demo
            ) VALUES (?, ?, ?, 'return_in', ?, ?, ?, ?, ?, ?, ?, 0)`
          ).run(
            newId('OP'),
            tenantId,
            now,
            loan.flavor_id,
            newLotId,
            qtyReturned,
            loan.partner_name,
            loan.id,
            req.auth!.user.id,
            notes
          );
        } else {
          if (!lotId) {
            db.exec('ROLLBACK');
            return res.status(400).json({ error: 'Selecione o lote usado para devolver.' });
          }
          const lot = assertLotBelongsToTenant(db, tenantId, lotId);
          if (!lot || lot.flavor_id !== loan.flavor_id) {
            db.exec('ROLLBACK');
            return res.status(404).json({ error: 'Lote inválido nesta unidade.' });
          }
          if (lot.qty_remaining < qtyReturned) {
            db.exec('ROLLBACK');
            return res.status(400).json({ error: 'Estoque insuficiente no lote selecionado.' });
          }
          db.prepare('UPDATE lots SET qty_remaining = qty_remaining - ? WHERE id = ? AND store_id = ?').run(
            qtyReturned,
            lotId,
            tenantId
          );
          db.prepare(
            `INSERT INTO operations_log (
              id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
              related_op_id, actor_user_id, notes, is_demo
            ) VALUES (?, ?, ?, 'return_out', ?, ?, ?, ?, ?, ?, ?, 0)`
          ).run(
            newId('OP'),
            tenantId,
            now,
            loan.flavor_id,
            lotId,
            -qtyReturned,
            loan.partner_name,
            loan.id,
            req.auth!.user.id,
            notes
          );
        }

        db.prepare('UPDATE loans SET qty_returned = ?, status = ? WHERE id = ? AND tenant_id = ?').run(
          nextReturned,
          nextStatus,
          loan.id,
          tenantId
        );

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Loan return error:', err);
        return res.status(500).json({ error: 'Erro ao registar devolução.' });
      }

      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  // Correct Operation (traceable compensating entry)
  router.post(
    '/operations/correct',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'operation_correction')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      if (
        req.auth!.activeRole === 'manager' &&
        !req.auth!.permissions.managerCanCorrectOperations
      ) {
        return res.status(403).json({
          error:
            'Esta unidade exige aprovação do Administrador para corrigir movimentações.',
        });
      }

      const operationId = String(req.body?.operationId || '');
      const reason = String(req.body?.reason || '').trim();
      const adjustQty =
        req.body?.adjustQty === null || req.body?.adjustQty === undefined || req.body?.adjustQty === ''
          ? null
          : Number(req.body.adjustQty);

      if (reason.length < 4) {
        return res.status(400).json({ error: 'Indique um motivo válido para a correção.' });
      }

      const op = db
        .prepare('SELECT * FROM operations_log WHERE id = ? AND tenant_id = ?')
        .get(operationId, tenantId) as
        | {
            id: string;
            flavor_id: string;
            lot_id: string | null;
            qty_delta: number;
            type: string;
          }
        | undefined;

      if (!op) {
        return res.status(404).json({ error: 'Operação não encontrada nesta unidade.' });
      }
      if (['expiry_writeoff', 'manual_loss', 'loss_reversal'].includes(op.type)) {
        return res.status(400).json({
          error:
            'Registos de perdas e baixas por vencimento só podem ser ajustados por Estorno Auditável em Relatórios → Perdas e Desperdício.',
        });
      }

      const delta = adjustQty !== null ? adjustQty : -op.qty_delta;
      if (!Number.isInteger(delta) || delta === 0) {
        return res.status(400).json({ error: 'O ajuste deve ser um inteiro diferente de zero.' });
      }

      const now = new Date().toISOString();
      const corrId = newId('OP-CORR');

      db.exec('BEGIN');
      try {
        if (op.lot_id) {
          const lot = assertLotBelongsToTenant(db, tenantId, op.lot_id);
          if (lot) {
            if (lot.qty_remaining + delta < 0) {
              db.exec('ROLLBACK');
              return res.status(400).json({
                error: `A correção deixaria o lote ${op.lot_id} negativo (${lot.qty_remaining + delta}).`,
              });
            }
            db.prepare('UPDATE lots SET qty_remaining = qty_remaining + ? WHERE id = ? AND store_id = ?').run(
              delta,
              op.lot_id,
              tenantId
            );
          }
        }

        db.prepare(
          `INSERT INTO operations_log (
            id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
            related_op_id, actor_user_id, notes, is_demo
          ) VALUES (?, ?, ?, 'correction', ?, ?, ?, 'Correção Auditada', ?, ?, ?, 0)`
        ).run(
          corrId,
          tenantId,
          now,
          op.flavor_id,
          op.lot_id,
          delta,
          op.id,
          req.auth!.user.id,
          reason
        );

        auditLog(db, {
          tenantId,
          actorUserId: req.auth!.user.id,
          action: 'operation_corrected',
          resourceType: 'operation',
          resourceId: op.id,
          reason,
          metadata: { delta, lotId: op.lot_id, correctionOpId: corrId },
        });

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Correct op error:', err);
        return res.status(500).json({ error: 'Erro ao registar correção.' });
      }

      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  // Settings & Dynamic Store Identity (Admin only)
  router.put(
    '/settings',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'settings')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      const shiftSplitDayPct = Number(req.body?.shiftSplitDayPct);
      const alertThresholds = req.body?.alertThresholds || {};
      const criticalDays = Number(alertThresholds.criticalDays);
      const warningDays = Number(alertThresholds.warningDays);
      const attentionDays = Number(alertThresholds.attentionDays);

      if (
        Number.isNaN(shiftSplitDayPct) ||
        shiftSplitDayPct < 10 ||
        shiftSplitDayPct > 90
      ) {
        return res.status(400).json({ error: 'Percentagem diurna deve ficar entre 10% e 90%.' });
      }
      if (
        !Number.isInteger(criticalDays) ||
        !Number.isInteger(warningDays) ||
        !Number.isInteger(attentionDays) ||
        criticalDays < 0 ||
        warningDays <= criticalDays ||
        attentionDays <= warningDays
      ) {
        return res.status(400).json({
          error: 'Os limiares de validade devem obedecer: crítico < aviso < atenção.',
        });
      }

      const storeName =
        typeof req.body?.storeName === 'string' && req.body.storeName.trim()
          ? req.body.storeName.trim().slice(0, 100)
          : req.auth!.activeTenant!.name;
      const storeLocation =
        typeof req.body?.storeLocation === 'string'
          ? req.body.storeLocation.trim().slice(0, 100)
          : req.auth!.activeTenant!.location;
      const storeInternalCode =
        typeof req.body?.storeInternalCode === 'string'
          ? req.body.storeInternalCode.trim().slice(0, 24)
          : req.auth!.activeTenant!.internalCode;
      const storeContactEmail =
        typeof req.body?.storeContactEmail === 'string'
          ? req.body.storeContactEmail.trim().slice(0, 120)
          : req.auth!.activeTenant!.contactEmail;
      const storeContactPhone =
        typeof req.body?.storeContactPhone === 'string'
          ? req.body.storeContactPhone.trim().slice(0, 40)
          : req.auth!.activeTenant!.contactPhone;
      const timezone = normalizeStoreTimezone(
        typeof req.body?.timezone === 'string'
          ? req.body.timezone
          : req.auth!.activeTenant!.timezone
      );
      const shiftHoursLabel =
        typeof req.body?.shiftHoursLabel === 'string' && req.body.shiftHoursLabel.trim()
          ? req.body.shiftHoursLabel.trim().slice(0, 100)
          : 'Diurno 08:00–16:00 · Noturno 16:00–23:00';

      db.prepare(
        `UPDATE stores
         SET name = ?, location = ?, city = ?, internal_code = ?, contact_email = ?, contact_phone = ?, timezone = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        storeName,
        storeLocation,
        storeLocation,
        storeInternalCode,
        storeContactEmail,
        storeContactPhone,
        timezone,
        new Date().toISOString(),
        tenantId
      );

      setTenantSetting(db, tenantId, 'config', {
        primaryStoreId: tenantId,
        shiftSplitDayPct: Math.round(shiftSplitDayPct),
        shiftSplitNightPct: 100 - Math.round(shiftSplitDayPct),
        shiftHoursLabel,
        alertThresholds: { criticalDays, warningDays, attentionDays },
      });

      if (req.body?.rolePermissions && typeof req.body.rolePermissions === 'object') {
        const rp = req.body.rolePermissions as Partial<RolePermissionsConfig>;
        const currentPerms = getTenantSetting<RolePermissionsConfig>(
          db,
          tenantId,
          'role_permissions',
          DEFAULT_ROLE_PERMISSIONS
        );
        setTenantSetting(db, tenantId, 'role_permissions', {
          operatorCanAddPurchases:
            typeof rp.operatorCanAddPurchases === 'boolean'
              ? rp.operatorCanAddPurchases
              : currentPerms.operatorCanAddPurchases,
          operatorCanAddExternalLoanIn:
            typeof rp.operatorCanAddExternalLoanIn === 'boolean'
              ? rp.operatorCanAddExternalLoanIn
              : currentPerms.operatorCanAddExternalLoanIn,
          managerCanCorrectOperations:
            typeof rp.managerCanCorrectOperations === 'boolean'
              ? rp.managerCanCorrectOperations
              : currentPerms.managerCanCorrectOperations,
        });
      }

      auditLog(db, {
        tenantId,
        actorUserId: req.auth!.user.id,
        action: 'settings_updated',
        resourceType: 'store',
        resourceId: tenantId,
      });

      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  // Catalog Management (Admin only, tenant-scoped)
  router.post(
    '/catalog/categories',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const name = String(req.body?.name || '').trim().slice(0, 60);
      if (!name) return res.status(400).json({ error: 'Nome da categoria obrigatório.' });
      const id = newId('cat');
      const maxOrder = (
        db
          .prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM categories WHERE tenant_id = ?')
          .get(tenantId) as { m: number }
      ).m;
      try {
        db.prepare(
          'INSERT INTO categories (id, tenant_id, name, sort_order, active) VALUES (?, ?, ?, ?, 1)'
        ).run(id, tenantId, name, maxOrder + 1);
      } catch {
        return res.status(409).json({ error: 'Já existe uma categoria com esse nome nesta unidade.' });
      }
      res.status(201).json({ id, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  router.post(
    '/catalog/flavors',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const categoryId = String(req.body?.categoryId || '');
      const name = String(req.body?.name || '').trim().slice(0, 60);
      const dailyCapacity = Number(req.body?.dailyCapacity || 15);
      const sellingPriceRaw = req.body?.sellingPrice;
      const sellingPrice =
        sellingPriceRaw === null || sellingPriceRaw === undefined || sellingPriceRaw === ''
          ? null
          : Number(sellingPriceRaw);

      if (!name) return res.status(400).json({ error: 'Nome do sabor obrigatório.' });
      const cat = db
        .prepare('SELECT id FROM categories WHERE id = ? AND tenant_id = ?')
        .get(categoryId, tenantId);
      if (!cat) {
        return res.status(404).json({ error: 'Categoria não encontrada nesta unidade.' });
      }

      const id = newId('fl');
      try {
        db.prepare(
          'INSERT INTO flavors (id, tenant_id, category_id, name, selling_price, daily_capacity, active) VALUES (?, ?, ?, ?, ?, ?, 1)'
        ).run(id, tenantId, categoryId, name, sellingPrice, Math.max(1, Math.round(dailyCapacity)));
      } catch {
        return res.status(409).json({ error: 'Já existe um sabor com esse nome nesta categoria.' });
      }
      res.status(201).json({ id, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  router.patch(
    '/catalog/flavors/:id',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const id = String(req.params.id || '');
      const existing = db
        .prepare('SELECT * FROM flavors WHERE id = ? AND tenant_id = ?')
        .get(id, tenantId) as
        | { id: string; selling_price: number | null; daily_capacity: number; active: number }
        | undefined;
      if (!existing) {
        return res.status(404).json({ error: 'Sabor não encontrado nesta unidade.' });
      }

      const nextPrice =
        req.body?.sellingPrice !== undefined
          ? req.body.sellingPrice === null || req.body.sellingPrice === ''
            ? null
            : Number(req.body.sellingPrice)
          : existing.selling_price;
      const nextCap =
        req.body?.dailyCapacity !== undefined
          ? Math.max(1, Math.round(Number(req.body.dailyCapacity)))
          : existing.daily_capacity;
      const nextActive =
        req.body?.active !== undefined ? (req.body.active ? 1 : 0) : existing.active;

      db.prepare(
        'UPDATE flavors SET selling_price = ?, daily_capacity = ?, active = ? WHERE id = ? AND tenant_id = ?'
      ).run(nextPrice, nextCap, nextActive, id, tenantId);

      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  // Demo data management (Admin only, strictly scoped to active tenant)
  router.post(
    '/demo/reset',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      seedDemoDataForTenant(db, tenantId, true);
      auditLog(db, {
        tenantId,
        actorUserId: req.auth!.user.id,
        action: 'demo_data_loaded',
        resourceType: 'store',
        resourceId: tenantId,
      });
      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  router.post(
    '/demo/clear',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      clearDemoDataForTenant(db, tenantId);
      auditLog(db, {
        tenantId,
        actorUserId: req.auth!.user.id,
        action: 'demo_data_cleared',
        resourceType: 'store',
        resourceId: tenantId,
      });
      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  // Backup & Restore (Admin only, strictly isolated to active tenant)
  router.get(
    '/backup',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const snapshot = getActiveStoreSnapshotOrThrow(db, tenantId);
      auditLog(db, {
        tenantId,
        actorUserId: req.auth!.user.id,
        action: 'backup_exported',
        resourceType: 'store',
        resourceId: tenantId,
      });
      res.json({
        exportedAt: new Date().toISOString(),
        app: 'gestor-estoque-sumos-multitenant',
        tenantId,
        tenantName: snapshot.activeTenant.name,
        version: 2,
        data: snapshot,
      });
    }
  );

  router.post(
    '/restore',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'restore')) {
        return res.status(403).json({ error: 'Operação bloqueada: backup de outra loja.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      const payload = (req.body?.data || req.body) as Partial<AppSnapshot>;
      if (!payload || !Array.isArray(payload.categories) || !Array.isArray(payload.flavors)) {
        return res.status(400).json({ error: 'Ficheiro de backup inválido.' });
      }

      db.exec('BEGIN');
      try {
        db.prepare('DELETE FROM inventory_losses WHERE tenant_id = ?').run(tenantId);
        db.prepare('DELETE FROM operations_log WHERE tenant_id = ?').run(tenantId);
        db.prepare('DELETE FROM daily_sales_logs WHERE tenant_id = ?').run(tenantId);
        db.prepare('DELETE FROM loans WHERE tenant_id = ?').run(tenantId);
        db.prepare('DELETE FROM lots WHERE store_id = ?').run(tenantId);
        db.prepare('DELETE FROM flavors WHERE tenant_id = ?').run(tenantId);
        db.prepare('DELETE FROM categories WHERE tenant_id = ?').run(tenantId);

        const insCat = db.prepare(
          'INSERT INTO categories (id, tenant_id, name, sort_order, active) VALUES (?, ?, ?, ?, ?)'
        );
        const catIdMap = new Map<string, string>();
        for (const c of payload.categories) {
          const newCatId = `${tenantId.slice(0, 6)}-${c.id}`;
          catIdMap.set(c.id, newCatId);
          insCat.run(newCatId, tenantId, c.name, c.sortOrder || 0, c.active ? 1 : 0);
        }

        const insFl = db.prepare(
          'INSERT INTO flavors (id, tenant_id, category_id, name, selling_price, daily_capacity, active) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        const flIdMap = new Map<string, string>();
        for (const f of payload.flavors) {
          const mappedCat = catIdMap.get(f.categoryId);
          if (!mappedCat) continue;
          const newFlId = `${tenantId.slice(0, 6)}-${f.id}`;
          flIdMap.set(f.id, newFlId);
          insFl.run(
            newFlId,
            tenantId,
            mappedCat,
            f.name,
            f.sellingPrice ?? null,
            f.dailyCapacity || 15,
            f.active ? 1 : 0
          );
        }

        const insLot = db.prepare(
          `INSERT INTO lots (
            id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
            origin_type, origin_store_id, origin_transfer_id, total_cost, unit_cost, notes,
            created_by_user_id, is_demo, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`
        );
        const lotIdMap = new Map<string, string>();
        for (const l of payload.lots || []) {
          const mappedFl = flIdMap.get(l.flavorId);
          if (!mappedFl) continue;
          const newLotId = `${tenantId.slice(0, 6)}-${l.id}`;
          lotIdMap.set(l.id, newLotId);
          insLot.run(
            newLotId,
            tenantId,
            mappedFl,
            l.qtyInitial,
            l.qtyRemaining,
            l.entryDate,
            l.expiryDate,
            l.originType || 'purchase',
            null,
            l.totalCost ?? null,
            l.unitCost ?? null,
            l.notes || '',
            req.auth!.user.id,
            l.isDemo ? 1 : 0,
            l.createdAt || new Date().toISOString()
          );
        }

        const insSales = db.prepare(
          `INSERT INTO daily_sales_logs (
            id, tenant_id, sale_date, flavor_id, qty_sold, qty_day_shift, qty_night_shift,
            target_at_close, notes, updated_by_user_id, is_demo, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const s of payload.salesLogs || []) {
          const mappedFl = flIdMap.get(s.flavorId);
          if (!mappedFl) continue;
          insSales.run(
            newId('SAL'),
            tenantId,
            s.saleDate,
            mappedFl,
            s.qtySold,
            s.qtyDayShift || 0,
            s.qtyNightShift || 0,
            s.targetAtClose ?? null,
            s.notes || '',
            req.auth!.user.id,
            s.isDemo ? 1 : 0,
            s.updatedAt || new Date().toISOString()
          );
        }

        const insOps = db.prepare(
          `INSERT INTO operations_log (
            id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
            related_op_id, actor_user_id, notes, is_demo
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
        );
        for (const o of payload.operations || []) {
          const mappedFl = flIdMap.get(o.flavorId);
          if (!mappedFl) continue;
          insOps.run(
            newId('OP'),
            tenantId,
            o.timestamp || new Date().toISOString(),
            o.type,
            mappedFl,
            o.lotId ? lotIdMap.get(o.lotId) ?? null : null,
            o.qtyDelta,
            o.originOrDest || '',
            req.auth!.user.id,
            o.notes || '',
            o.isDemo ? 1 : 0
          );
        }

        const insLoss = db.prepare(
          `INSERT INTO inventory_losses (
            id, tenant_id, lot_id, category_id, category_name_snapshot, flavor_id,
            flavor_name_snapshot, qty_lost, expiry_date, write_off_date, reason, source,
            unit_cost, total_estimated_loss, notes, status, reversed_at,
            reversed_by_user_id, reversal_reason, actor_user_id, related_op_id,
            is_demo, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, ?, ?)`
        );
        for (const loss of payload.losses || []) {
          const mappedLot = lotIdMap.get(loss.lotId);
          if (!mappedLot) continue;
          insLoss.run(
            newId('PERDA'),
            tenantId,
            mappedLot,
            loss.categoryId ? catIdMap.get(loss.categoryId) ?? null : null,
            loss.categoryNameSnapshot || '',
            loss.flavorId ? flIdMap.get(loss.flavorId) ?? null : null,
            loss.flavorNameSnapshot || '',
            loss.qtyLost,
            loss.expiryDate,
            loss.writeOffDate,
            isValidLossReason(loss.reason) ? loss.reason : 'other',
            loss.source === 'auto_expiry' ? 'auto_expiry' : 'manual',
            loss.unitCost ?? null,
            loss.totalEstimatedLoss ?? null,
            loss.notes || '',
            loss.status === 'reversed' ? 'reversed' : 'active',
            loss.reversedAt ?? null,
            loss.reversalReason ?? null,
            req.auth!.user.id,
            loss.isDemo ? 1 : 0,
            loss.createdAt || new Date().toISOString()
          );
        }

        auditLog(db, {
          tenantId,
          actorUserId: req.auth!.user.id,
          action: 'backup_restored',
          resourceType: 'store',
          resourceId: tenantId,
        });

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Restore error:', err);
        return res.status(500).json({ error: 'Erro ao restaurar backup da unidade.' });
      }

      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  // Store-scoped Audit Log (Admin only)
  router.get(
    '/audit-logs',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      res.json({ logs: listAuditLogs(db, tenantId, 120) });
    }
  );

  // =========================================================================
  // 3B. LOSSES & AUTOMATIC EXPIRY WRITE-OFF (Tenant-Scoped, Auditable)
  // =========================================================================

  router.get('/losses', authGate, tenantGate, (req: Request, res: Response) => {
    if (warnAndIgnoreTampering(req, 'losses_list')) {
      return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
    }
    const tenantId = req.auth!.activeTenantId!;
    runExpiryWriteOffForTenant(db, tenantId, {
      actorUserId: req.auth!.user.id,
      trigger: 'losses_query',
    });

    const startDate = typeof req.query.startDate === 'string' ? req.query.startDate : '';
    const endDate = typeof req.query.endDate === 'string' ? req.query.endDate : '';
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId : '';
    const flavorId = typeof req.query.flavorId === 'string' ? req.query.flavorId : '';
    const lotId = typeof req.query.lotId === 'string' ? req.query.lotId : '';
    const reason = typeof req.query.reason === 'string' ? req.query.reason : '';

    const allLosses = readTenantLosses(db, tenantId);
    const filtered = allLosses.filter((l) => {
      if (startDate && l.writeOffDate < startDate) return false;
      if (endDate && l.writeOffDate > endDate) return false;
      if (categoryId && categoryId !== 'all' && l.categoryId !== categoryId) return false;
      if (flavorId && flavorId !== 'all' && l.flavorId !== flavorId) return false;
      if (lotId && lotId !== 'all' && !l.lotId.toLowerCase().includes(lotId.toLowerCase())) return false;
      if (reason && reason !== 'all' && l.reason !== reason) return false;
      return true;
    });

    res.json({ losses: filtered });
  });

  router.post(
    '/losses/run-check',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'expiry_run_check')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      const summary = runExpiryWriteOffForTenant(db, tenantId, {
        actorUserId: req.auth!.user.id,
        trigger: 'manual_trigger',
      });
      res.json({
        summary,
        snapshot: getActiveStoreSnapshotOrThrow(db, tenantId),
      });
    }
  );

  router.post(
    '/losses/manual',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'manual_loss')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      runExpiryWriteOffForTenant(db, tenantId, {
        actorUserId: req.auth!.user.id,
        trigger: 'pre_manual_loss',
      });

      const lotId = String(req.body?.lotId || '').trim();
      const qty = Number(req.body?.qty);
      const reason = req.body?.reason as LossReason;
      const notes = String(req.body?.notes || '').trim().slice(0, 400);

      if (!lotId) {
        return res.status(400).json({ error: 'Selecione o lote afetado.' });
      }
      if (!Number.isInteger(qty) || qty <= 0) {
        return res.status(400).json({ error: 'A quantidade perdida deve ser um número inteiro positivo.' });
      }
      if (!isValidLossReason(reason)) {
        return res.status(400).json({ error: 'Selecione um motivo de perda válido.' });
      }
      if (notes.length < 3) {
        return res.status(400).json({
          error: 'Descreva o motivo/observação da perda manual (mínimo 3 caracteres).',
        });
      }

      const lot = assertLotBelongsToTenant(db, tenantId, lotId);
      if (!lot) {
        return res.status(404).json({ error: 'Lote não encontrado nesta unidade.' });
      }
      if (lot.qty_remaining < qty) {
        return res.status(400).json({
          error: `Quantidade excede o saldo disponível do lote (${lot.qty_remaining} un.).`,
        });
      }

      const flavor = assertFlavorBelongsToTenant(db, tenantId, lot.flavor_id);
      const storeTz = getStoreTimezone(db, tenantId);
      const writeOffDate = todayIsoInTimezone(storeTz);
      const nowIso = new Date().toISOString();
      const lossId = newId('PERDA');
      const opId = newId('OP-PERDA');
      const unitCost =
        lot.unit_cost !== null && Number.isFinite(lot.unit_cost) ? Number(lot.unit_cost) : null;
      const totalEstimatedLoss =
        unitCost !== null ? Number((unitCost * qty).toFixed(2)) : null;

      db.exec('BEGIN IMMEDIATE;');
      try {
        const nextQty = lot.qty_remaining - qty;
        const nextStatus =
          nextQty === 0
            ? reason === 'expiry'
              ? 'expired_closed'
              : 'depleted'
            : lot.status;

        db.prepare(
          `UPDATE lots
           SET qty_remaining = ?,
               qty_expired_written_off = qty_expired_written_off + ?,
               status = ?
           WHERE id = ? AND store_id = ?`
        ).run(nextQty, reason === 'expiry' ? qty : 0, nextStatus, lot.id, tenantId);

        db.prepare(
          `INSERT INTO inventory_losses (
            id, tenant_id, lot_id, category_id, category_name_snapshot, flavor_id,
            flavor_name_snapshot, qty_lost, expiry_date, write_off_date, reason, source,
            unit_cost, total_estimated_loss, notes, status, reversed_at,
            reversed_by_user_id, reversal_reason, actor_user_id, related_op_id,
            is_demo, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, 'active', NULL, NULL, NULL, ?, ?, ?, ?)`
        ).run(
          lossId,
          tenantId,
          lot.id,
          flavor?.category_id ?? null,
          flavor?.category_name ?? '',
          lot.flavor_id,
          flavor?.name ?? lot.flavor_id,
          qty,
          lot.expiry_date,
          writeOffDate,
          reason,
          unitCost,
          totalEstimatedLoss,
          notes,
          req.auth!.user.id,
          opId,
          lot.is_demo ? 1 : 0,
          nowIso
        );

        db.prepare(
          `INSERT INTO operations_log (
            id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
            related_op_id, actor_user_id, notes, is_demo
          ) VALUES (?, ?, ?, 'manual_loss', ?, ?, ?, 'Baixa Manual de Perda', ?, ?, ?, ?)`
        ).run(
          opId,
          tenantId,
          nowIso,
          lot.flavor_id,
          lot.id,
          -qty,
          lossId,
          req.auth!.user.id,
          notes,
          lot.is_demo ? 1 : 0
        );

        auditLog(db, {
          tenantId,
          actorUserId: req.auth!.user.id,
          action: 'manual_loss_recorded',
          resourceType: 'inventory_loss',
          resourceId: lossId,
          reason: notes,
          metadata: { lotId: lot.id, qty, reason, unitCost, totalEstimatedLoss },
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        console.error('Manual loss error:', err);
        return res.status(500).json({ error: 'Erro ao registar perda manual.' });
      }

      res.status(201).json({
        lossId,
        opId,
        snapshot: getActiveStoreSnapshotOrThrow(db, tenantId),
      });
    }
  );

  router.post(
    '/losses/:id/reverse',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'loss_reversal')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const tenantId = req.auth!.activeTenantId!;
      const lossId = String(req.params.id || '').trim();
      const reversalReason = String(req.body?.reason || '').trim().slice(0, 400);

      if (reversalReason.length < 4) {
        return res.status(400).json({
          error: 'Indique o motivo do estorno auditável (mínimo 4 caracteres).',
        });
      }

      const loss = db
        .prepare('SELECT * FROM inventory_losses WHERE id = ? AND tenant_id = ?')
        .get(lossId, tenantId) as
        | {
            id: string;
            lot_id: string;
            flavor_id: string | null;
            qty_lost: number;
            expiry_date: string;
            reason: LossReason;
            source: 'auto_expiry' | 'manual';
            status: 'active' | 'reversed';
            is_demo: number;
          }
        | undefined;

      if (!loss) {
        return res.status(404).json({ error: 'Registo de perda não encontrado nesta unidade.' });
      }
      if (loss.status === 'reversed') {
        return res.status(400).json({ error: 'Este registo de perda já foi estornado.' });
      }

      const lot = assertLotBelongsToTenant(db, tenantId, loss.lot_id);
      const storeTz = getStoreTimezone(db, tenantId);
      const storeToday = todayIsoInTimezone(storeTz);
      const nowIso = new Date().toISOString();
      const opId = newId('OP-EST');

      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare(
          `UPDATE inventory_losses
           SET status = 'reversed',
               reversed_at = ?,
               reversed_by_user_id = ?,
               reversal_reason = ?
           WHERE id = ? AND tenant_id = ?`
        ).run(nowIso, req.auth!.user.id, reversalReason, loss.id, tenantId);

        let restoredNote = `Estorno auditável da perda ${loss.id}: ${reversalReason}`;
        if (lot) {
          const isCurrentlyExpired = lot.expiry_date < storeToday;
          const nextStatus = isCurrentlyExpired ? 'expired_closed' : 'active';
          const decExpired = loss.reason === 'expiry' ? loss.qty_lost : 0;
          if (!isCurrentlyExpired) {
            db.prepare(
              `UPDATE lots
               SET qty_remaining = qty_remaining + ?,
                   qty_expired_written_off = MAX(0, qty_expired_written_off - ?),
                   status = ?
               WHERE id = ? AND store_id = ?`
            ).run(loss.qty_lost, decExpired, nextStatus, lot.id, tenantId);
          } else {
            // Do not make expired stock sellable again — keep lot closed and record audit note clearly
            db.prepare(
              `UPDATE lots
               SET qty_expired_written_off = MAX(0, qty_expired_written_off - ?),
                   status = 'expired_closed'
               WHERE id = ? AND store_id = ?`
            ).run(decExpired, lot.id, tenantId);
            restoredNote += ' (Lote já vencido: mantido fora de venda para segurança alimentar.)';
          }
        }

        if (loss.flavor_id) {
          db.prepare(
            `INSERT INTO operations_log (
              id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
              related_op_id, actor_user_id, notes, is_demo
            ) VALUES (?, ?, ?, 'loss_reversal', ?, ?, ?, 'Estorno de Perda Auditado', ?, ?, ?, ?)`
          ).run(
            opId,
            tenantId,
            nowIso,
            loss.flavor_id,
            loss.lot_id,
            loss.qty_lost,
            loss.id,
            req.auth!.user.id,
            restoredNote,
            loss.is_demo ? 1 : 0
          );
        }

        auditLog(db, {
          tenantId,
          actorUserId: req.auth!.user.id,
          action: 'loss_reversed',
          resourceType: 'inventory_loss',
          resourceId: loss.id,
          reason: reversalReason,
          metadata: { lotId: loss.lot_id, qtyLost: loss.qty_lost, reversalOpId: opId },
        });

        db.exec('COMMIT;');
      } catch (err) {
        db.exec('ROLLBACK;');
        console.error('Reverse loss error:', err);
        return res.status(500).json({ error: 'Erro ao estornar registo de perda.' });
      }

      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  // =========================================================================
  // 4. INTEGRATED INTER-STORE TRANSFERS (Bilateral, No Double Counting)
  // =========================================================================

  router.post(
    '/transfers',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager']),
    (req: Request, res: Response) => {
      if (warnAndIgnoreTampering(req, 'transfer_create')) {
        return res.status(403).json({ error: 'Operação bloqueada: loja inválida.' });
      }
      const originTenantId = req.auth!.activeTenantId!;
      const storeTz = getStoreTimezone(db, originTenantId);
      const storeToday = todayIsoInTimezone(storeTz);
      runExpiryWriteOffForTenant(db, originTenantId, {
        actorUserId: req.auth!.user.id,
        trigger: 'pre_transfer_create',
      });
      const destinationTenantId = String(req.body?.destinationTenantId || '').trim();
      const sourceLotId = String(req.body?.sourceLotId || '').trim();
      const qty = Number(req.body?.qty);
      const reason = String(req.body?.reason || '').trim().slice(0, 200);
      const notes = String(req.body?.notes || '').trim().slice(0, 400);
      const sendNow = req.body?.sendNow !== false;

      if (!destinationTenantId || destinationTenantId === originTenantId) {
        return res.status(400).json({ error: 'Selecione uma unidade de destino diferente.' });
      }
      if (!Number.isInteger(qty) || qty <= 0) {
        return res.status(400).json({ error: 'Quantidade deve ser um número inteiro positivo.' });
      }

      const destStore = getStoreUnitById(db, destinationTenantId);
      if (!destStore || destStore.status !== 'active') {
        return res.status(404).json({ error: 'Unidade de destino não encontrada ou inativa.' });
      }

      const lot = assertLotBelongsToTenant(db, originTenantId, sourceLotId);
      if (!lot) {
        return res.status(404).json({ error: 'Lote de origem não encontrado nesta unidade.' });
      }
      if (lot.expiry_date < storeToday) {
        return res.status(400).json({ error: 'Não é possível transferir um lote já vencido.' });
      }
      if (lot.qty_remaining < qty) {
        return res.status(400).json({
          error: `Quantidade insuficiente no lote selecionado (${lot.qty_remaining} un. disponíveis).`,
        });
      }

      const flavor = assertFlavorBelongsToTenant(db, originTenantId, lot.flavor_id);
      if (!flavor) {
        return res.status(404).json({ error: 'Sabor do lote não encontrado.' });
      }

      const transferId = newId('TRF');
      const transferCode = generateTransferCode(db);
      const now = new Date().toISOString();
      const status = sendNow ? 'in_transit' : 'pending';
      const qtySent = sendNow ? qty : 0;

      db.exec('BEGIN');
      try {
        if (sendNow) {
          db.prepare(
            'UPDATE lots SET qty_remaining = qty_remaining - ? WHERE id = ? AND store_id = ?'
          ).run(qty, lot.id, originTenantId);

          db.prepare(
            `INSERT INTO operations_log (
              id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
              related_op_id, actor_user_id, notes, is_demo
            ) VALUES (?, ?, ?, 'transfer_out', ?, ?, ?, ?, ?, ?, ?, 0)`
          ).run(
            newId('OP'),
            originTenantId,
            now,
            flavor.id,
            lot.id,
            -qty,
            destStore.name,
            transferCode,
            req.auth!.user.id,
            notes || `Transferência ${transferCode} enviada para ${destStore.name}`
          );
        }

        db.prepare(
          `INSERT INTO inter_store_transfers (
            id, transfer_code, origin_tenant_id, destination_tenant_id,
            origin_flavor_id, destination_flavor_id, flavor_name_snapshot, category_name_snapshot,
            source_lot_id, destination_lot_id, expiry_date, qty_requested, qty_sent,
            qty_received, qty_returned, status, reason, notes,
            created_by_user_id, confirmed_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?, ?, 0, 0, ?, ?, ?, ?, NULL, ?, ?)`
        ).run(
          transferId,
          transferCode,
          originTenantId,
          destinationTenantId,
          flavor.id,
          flavor.name,
          flavor.category_name,
          lot.id,
          lot.expiry_date,
          qty,
          qtySent,
          status,
          reason,
          notes,
          req.auth!.user.id,
          now,
          now
        );

        db.prepare(
          `INSERT INTO transfer_events (id, transfer_id, actor_tenant_id, actor_user_id, event_type, qty, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          newId('TEV'),
          transferId,
          originTenantId,
          req.auth!.user.id,
          sendNow ? 'sent' : 'created',
          qty,
          notes || reason,
          now
        );

        createNotification(db, {
          tenantId: destinationTenantId,
          type: 'transfer_incoming',
          title: sendNow ? `Transferência em trânsito (${transferCode})` : `Nova transferência (${transferCode})`,
          message: `${req.auth!.activeTenant!.name} ${sendNow ? 'enviou' : 'preparou'} ${qty} un. de ${flavor.name} (validade ${lot.expiry_date}).`,
          relatedEntityId: transferId,
        });

        auditLog(db, {
          tenantId: originTenantId,
          actorUserId: req.auth!.user.id,
          action: sendNow ? 'transfer_sent' : 'transfer_created',
          resourceType: 'transfer',
          resourceId: transferCode,
          reason,
          metadata: { destinationTenantId, qty, lotId: lot.id },
        });

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Create transfer error:', err);
        return res.status(500).json({ error: 'Erro ao criar transferência inter-lojas.' });
      }

      res.status(201).json({
        transferId,
        transferCode,
        snapshot: getActiveStoreSnapshotOrThrow(db, originTenantId),
      });
    }
  );

  // Dispatch a pending/awaiting_confirmation transfer (origin store)
  router.post(
    '/transfers/:id/send',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager']),
    (req: Request, res: Response) => {
      const originTenantId = req.auth!.activeTenantId!;
      const transferId = String(req.params.id || '');
      const tr = db
        .prepare('SELECT * FROM inter_store_transfers WHERE id = ? AND origin_tenant_id = ?')
        .get(transferId, originTenantId) as
        | {
            id: string;
            transfer_code: string;
            destination_tenant_id: string;
            origin_flavor_id: string;
            flavor_name_snapshot: string;
            source_lot_id: string | null;
            expiry_date: string;
            qty_requested: number;
            status: string;
          }
        | undefined;

      if (!tr) {
        return res.status(404).json({ error: 'Transferência não encontrada.' });
      }
      if (!['pending', 'awaiting_confirmation'].includes(tr.status)) {
        return res.status(400).json({ error: 'Esta transferência não pode ser enviada neste estado.' });
      }
      if (!tr.source_lot_id) {
        return res.status(400).json({ error: 'Lote de origem não definido.' });
      }
      const storeTz = getStoreTimezone(db, originTenantId);
      const storeToday = todayIsoInTimezone(storeTz);
      runExpiryWriteOffForTenant(db, originTenantId, {
        actorUserId: req.auth!.user.id,
        trigger: 'pre_transfer_send',
      });
      const lot = assertLotBelongsToTenant(db, originTenantId, tr.source_lot_id);
      if (!lot || lot.expiry_date < storeToday) {
        return res.status(400).json({ error: 'Não é possível enviar um lote já vencido.' });
      }
      if (lot.qty_remaining < tr.qty_requested) {
        return res.status(400).json({ error: 'Estoque insuficiente no lote de origem para enviar.' });
      }
      const destStore = getStoreUnitById(db, tr.destination_tenant_id);
      const now = new Date().toISOString();

      db.exec('BEGIN');
      try {
        db.prepare(
          'UPDATE lots SET qty_remaining = qty_remaining - ? WHERE id = ? AND store_id = ?'
        ).run(tr.qty_requested, lot.id, originTenantId);

        db.prepare(
          `UPDATE inter_store_transfers
           SET status = 'in_transit', qty_sent = ?, updated_at = ?
           WHERE id = ?`
        ).run(tr.qty_requested, now, tr.id);

        db.prepare(
          `INSERT INTO operations_log (
            id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
            related_op_id, actor_user_id, notes, is_demo
          ) VALUES (?, ?, ?, 'transfer_out', ?, ?, ?, ?, ?, ?, ?, 0)`
        ).run(
          newId('OP'),
          originTenantId,
          now,
          tr.origin_flavor_id,
          lot.id,
          -tr.qty_requested,
          destStore?.name || 'Unidade Destino',
          tr.transfer_code,
          req.auth!.user.id,
          `Envio confirmado (${tr.transfer_code})`
        );

        createNotification(db, {
          tenantId: tr.destination_tenant_id,
          type: 'transfer_in_transit',
          title: `Transferência enviada (${tr.transfer_code})`,
          message: `${tr.qty_requested} un. de ${tr.flavor_name_snapshot} estão em trânsito para a sua unidade.`,
          relatedEntityId: tr.id,
        });

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Send transfer error:', err);
        return res.status(500).json({ error: 'Erro ao enviar transferência.' });
      }

      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, originTenantId) });
    }
  );

  // Receive transfer (destination store confirms full or partial receipt)
  router.post(
    '/transfers/:id/receive',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager']),
    (req: Request, res: Response) => {
      const destTenantId = req.auth!.activeTenantId!;
      const transferId = String(req.params.id || '');
      const qtyReceived = Number(req.body?.qtyReceived);
      const notes = String(req.body?.notes || '').trim().slice(0, 400);

      const tr = db
        .prepare('SELECT * FROM inter_store_transfers WHERE id = ? AND destination_tenant_id = ?')
        .get(transferId, destTenantId) as
        | {
            id: string;
            transfer_code: string;
            origin_tenant_id: string;
            flavor_name_snapshot: string;
            category_name_snapshot: string;
            expiry_date: string;
            qty_sent: number;
            status: string;
          }
        | undefined;

      if (!tr) {
        return res.status(404).json({ error: 'Transferência recebida não encontrada.' });
      }
      if (tr.status !== 'in_transit') {
        return res.status(400).json({ error: 'Apenas transferências em trânsito podem ser recebidas.' });
      }
      if (!Number.isInteger(qtyReceived) || qtyReceived <= 0 || qtyReceived > tr.qty_sent) {
        return res.status(400).json({
          error: `A quantidade recebida deve estar entre 1 e ${tr.qty_sent} un.`,
        });
      }

      const originStore = getStoreUnitById(db, tr.origin_tenant_id);
      const now = new Date().toISOString();
      const today = todayIsoInTimezone(getStoreTimezone(db, destTenantId));
      const nextStatus = qtyReceived < tr.qty_sent ? 'partially_received' : 'received';

      db.exec('BEGIN');
      try {
        // Match or safely create destination category + flavor so transfer works even if catalogs differ
        let destFlavor = db
          .prepare(
            'SELECT id FROM flavors WHERE tenant_id = ? AND LOWER(name) = LOWER(?) LIMIT 1'
          )
          .get(destTenantId, tr.flavor_name_snapshot) as { id: string } | undefined;

        if (!destFlavor) {
          let destCat = db
            .prepare(
              'SELECT id FROM categories WHERE tenant_id = ? AND LOWER(name) = LOWER(?) LIMIT 1'
            )
            .get(destTenantId, tr.category_name_snapshot) as { id: string } | undefined;
          if (!destCat) {
            const newCatId = newId('cat');
            db.prepare(
              'INSERT INTO categories (id, tenant_id, name, sort_order, active) VALUES (?, ?, ?, 99, 1)'
            ).run(newCatId, destTenantId, tr.category_name_snapshot);
            destCat = { id: newCatId };
          }
          const newFlId = newId('fl');
          db.prepare(
            'INSERT INTO flavors (id, tenant_id, category_id, name, selling_price, daily_capacity, active) VALUES (?, ?, ?, ?, NULL, 15, 1)'
          ).run(newFlId, destTenantId, destCat.id, tr.flavor_name_snapshot);
          destFlavor = { id: newFlId };
        }

        const newLotId = newId('LOT');
        db.prepare(
          `INSERT INTO lots (
            id, store_id, flavor_id, qty_initial, qty_remaining, entry_date, expiry_date,
            origin_type, origin_store_id, origin_transfer_id, total_cost, unit_cost,
            notes, created_by_user_id, is_demo, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'transfer_in', ?, ?, NULL, NULL, ?, ?, 0, ?)`
        ).run(
          newLotId,
          destTenantId,
          destFlavor.id,
          qtyReceived,
          qtyReceived,
          today,
          tr.expiry_date,
          tr.origin_tenant_id,
          tr.id,
          notes || `Transferência ${tr.transfer_code} de ${originStore?.name || 'outra unidade'}`,
          req.auth!.user.id,
          now
        );

        db.prepare(
          `INSERT INTO operations_log (
            id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
            related_op_id, actor_user_id, notes, is_demo
          ) VALUES (?, ?, ?, 'transfer_in', ?, ?, ?, ?, ?, ?, ?, 0)`
        ).run(
          newId('OP'),
          destTenantId,
          now,
          destFlavor.id,
          newLotId,
          qtyReceived,
          originStore?.name || 'Unidade Origem',
          tr.transfer_code,
          req.auth!.user.id,
          notes ||
            (qtyReceived < tr.qty_sent
              ? `Receção parcial: ${qtyReceived}/${tr.qty_sent} un.`
              : `Receção integral confirmada (${tr.transfer_code})`)
        );

        db.prepare(
          `UPDATE inter_store_transfers
           SET status = ?, qty_received = ?, destination_flavor_id = ?, destination_lot_id = ?,
               confirmed_by_user_id = ?, updated_at = ?
           WHERE id = ?`
        ).run(nextStatus, qtyReceived, destFlavor.id, newLotId, req.auth!.user.id, now, tr.id);

        db.prepare(
          `INSERT INTO transfer_events (id, transfer_id, actor_tenant_id, actor_user_id, event_type, qty, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(newId('TEV'), tr.id, destTenantId, req.auth!.user.id, nextStatus, qtyReceived, notes, now);

        createNotification(db, {
          tenantId: tr.origin_tenant_id,
          type: 'transfer_confirmed',
          title:
            nextStatus === 'received'
              ? `Transferência recebida (${tr.transfer_code})`
              : `Receção parcial (${tr.transfer_code})`,
          message: `${req.auth!.activeTenant!.name} confirmou ${qtyReceived} de ${tr.qty_sent} un. de ${tr.flavor_name_snapshot}.`,
          relatedEntityId: tr.id,
        });

        auditLog(db, {
          tenantId: destTenantId,
          actorUserId: req.auth!.user.id,
          action: nextStatus === 'received' ? 'transfer_received' : 'transfer_partially_received',
          resourceType: 'transfer',
          resourceId: tr.transfer_code,
          metadata: { qtyReceived, qtySent: tr.qty_sent },
        });

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Receive transfer error:', err);
        return res.status(500).json({ error: 'Erro ao confirmar receção da transferência.' });
      }

      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, destTenantId) });
    }
  );

  // Reject (destination) or Cancel (origin)
  router.post(
    '/transfers/:id/close',
    authGate,
    tenantGate,
    requireRole(['admin', 'manager']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const transferId = String(req.params.id || '');
      const action = req.body?.action === 'reject' ? 'reject' : 'cancel';
      const notes = String(req.body?.notes || '').trim().slice(0, 400);

      const tr = db
        .prepare(
          'SELECT * FROM inter_store_transfers WHERE id = ? AND (origin_tenant_id = ? OR destination_tenant_id = ?)'
        )
        .get(transferId, tenantId, tenantId) as
        | {
            id: string;
            transfer_code: string;
            origin_tenant_id: string;
            destination_tenant_id: string;
            origin_flavor_id: string;
            flavor_name_snapshot: string;
            source_lot_id: string | null;
            qty_sent: number;
            status: string;
          }
        | undefined;

      if (!tr) {
        return res.status(404).json({ error: 'Transferência não encontrada.' });
      }
      if (action === 'cancel' && tr.origin_tenant_id !== tenantId) {
        return res.status(403).json({ error: 'Apenas a loja de origem pode cancelar.' });
      }
      if (action === 'reject' && tr.destination_tenant_id !== tenantId) {
        return res.status(403).json({ error: 'Apenas a loja de destino pode recusar.' });
      }
      if (!['pending', 'awaiting_confirmation', 'in_transit'].includes(tr.status)) {
        return res.status(400).json({ error: 'Transferência já finalizada.' });
      }

      const nextStatus = action === 'reject' ? 'rejected' : 'cancelled';
      const now = new Date().toISOString();

      db.exec('BEGIN');
      try {
        // Restore deducted qty to origin lot if transfer was already in transit
        if (tr.status === 'in_transit' && tr.qty_sent > 0 && tr.source_lot_id) {
          db.prepare(
            'UPDATE lots SET qty_remaining = qty_remaining + ? WHERE id = ? AND store_id = ?'
          ).run(tr.qty_sent, tr.source_lot_id, tr.origin_tenant_id);

          db.prepare(
            `INSERT INTO operations_log (
              id, tenant_id, timestamp, type, flavor_id, lot_id, qty_delta, origin_or_dest,
              related_op_id, actor_user_id, notes, is_demo
            ) VALUES (?, ?, ?, 'transfer_reversal', ?, ?, ?, ?, ?, ?, ?, 0)`
          ).run(
            newId('OP'),
            tr.origin_tenant_id,
            now,
            tr.origin_flavor_id,
            tr.source_lot_id,
            tr.qty_sent,
            nextStatus === 'rejected' ? 'Transferência Recusada' : 'Transferência Cancelada',
            tr.transfer_code,
            req.auth!.user.id,
            notes || `Estorno automático (${tr.transfer_code})`
          );
        }

        db.prepare('UPDATE inter_store_transfers SET status = ?, updated_at = ? WHERE id = ?').run(
          nextStatus,
          now,
          tr.id
        );

        const notifyTenantId =
          tenantId === tr.origin_tenant_id ? tr.destination_tenant_id : tr.origin_tenant_id;
        createNotification(db, {
          tenantId: notifyTenantId,
          type: 'transfer_closed',
          title: `Transferência ${nextStatus === 'rejected' ? 'recusada' : 'cancelada'} (${tr.transfer_code})`,
          message: notes || `Estado atualizado para ${nextStatus} para ${tr.flavor_name_snapshot}.`,
          relatedEntityId: tr.id,
        });

        auditLog(db, {
          tenantId,
          actorUserId: req.auth!.user.id,
          action: nextStatus === 'rejected' ? 'transfer_rejected' : 'transfer_cancelled',
          resourceType: 'transfer',
          resourceId: tr.transfer_code,
          reason: notes,
        });

        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        console.error('Close transfer error:', err);
        return res.status(500).json({ error: 'Erro ao atualizar estado da transferência.' });
      }

      res.json({ ok: true, snapshot: getActiveStoreSnapshotOrThrow(db, tenantId) });
    }
  );

  // =========================================================================
  // 5. STORE USER MANAGEMENT & INVITES (Store Admin only)
  // =========================================================================

  router.get(
    '/users',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const userRows = db
        .prepare(
          `SELECT m.id as membership_id, m.user_id, m.role, m.status as membership_status,
                  m.created_at, m.updated_at,
                  u.email, u.display_name, u.status as user_status
           FROM store_memberships m
           JOIN users u ON u.id = m.user_id
           WHERE m.tenant_id = ?
           ORDER BY m.created_at ASC`
        )
        .all(tenantId) as Array<{
        membership_id: string;
        user_id: string;
        role: StoreRole;
        membership_status: MembershipStatus;
        created_at: string;
        updated_at: string;
        email: string;
        display_name: string;
        user_status: UserStatus;
      }>;

      const users: StoreUserRecord[] = userRows.map((r) => ({
        membershipId: r.membership_id,
        userId: r.user_id,
        email: r.email,
        displayName: r.display_name,
        role: r.role,
        membershipStatus: r.membership_status,
        userStatus: r.user_status,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      }));

      const inviteRows = db
        .prepare(
          `SELECT id, email, role, status, invited_by_user_id, expires_at, accepted_at, created_at
           FROM invitations WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100`
        )
        .all(tenantId) as Array<{
        id: string;
        email: string;
        role: StoreRole;
        status: InvitationStatus;
        invited_by_user_id: string;
        expires_at: string;
        accepted_at: string | null;
        created_at: string;
      }>;

      const now = Date.now();
      const invitations: StoreInvitationRecord[] = inviteRows.map((i) => ({
        id: i.id,
        email: i.email,
        role: i.role,
        status: i.status === 'pending' && Date.parse(i.expires_at) <= now ? 'expired' : i.status,
        invitedByUserId: i.invited_by_user_id,
        expiresAt: i.expires_at,
        acceptedAt: i.accepted_at,
        createdAt: i.created_at,
      }));

      res.json({ users, invitations });
    }
  );

  router.post(
    '/users/invite',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const email = String(req.body?.email || '').trim().toLowerCase();
      const role = req.body?.role;

      if (!isValidEmail(email)) {
        return res.status(400).json({ error: 'Introduza um email válido.' });
      }
      if (!isStoreRole(role)) {
        return res.status(400).json({ error: 'Nível de acesso inválido.' });
      }

      const rawToken = generateOpaqueToken();
      const tokenHash = sha256Hex(rawToken);
      const id = newId('INV');
      const now = Date.now();
      const expiresAt = new Date(now + INVITE_TTL_MS).toISOString();

      db.prepare(
        `INSERT INTO invitations (
          id, tenant_id, email, role, token_hash, status, invited_by_user_id, expires_at, accepted_at, created_at
        ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, NULL, ?)`
      ).run(id, tenantId, email, role, tokenHash, req.auth!.user.id, expiresAt, new Date(now).toISOString());

      auditLog(db, {
        tenantId,
        actorUserId: req.auth!.user.id,
        action: 'invitation_created',
        resourceType: 'invitation',
        resourceId: id,
        metadata: { role },
      });

      res.status(201).json({
        id,
        invitePath: `/?invite=${encodeURIComponent(rawToken)}`,
        expiresAt,
      });
    }
  );

  router.post(
    '/users/invitations/:id/revoke',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const id = String(req.params.id || '');
      const result = db
        .prepare(
          "UPDATE invitations SET status = 'revoked' WHERE id = ? AND tenant_id = ? AND status = 'pending'"
        )
        .run(id, tenantId);
      if (result.changes === 0) {
        return res.status(404).json({ error: 'Convite pendente não encontrado.' });
      }
      auditLog(db, {
        tenantId,
        actorUserId: req.auth!.user.id,
        action: 'invitation_revoked',
        resourceType: 'invitation',
        resourceId: id,
      });
      res.json({ ok: true });
    }
  );

  router.patch(
    '/users/:membershipId',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const membershipId = String(req.params.membershipId || '');
      const existing = db
        .prepare(
          'SELECT id, user_id, role, status FROM store_memberships WHERE id = ? AND tenant_id = ?'
        )
        .get(membershipId, tenantId) as
        | { id: string; user_id: string; role: StoreRole; status: MembershipStatus }
        | undefined;

      if (!existing) {
        return res.status(404).json({ error: 'Utilizador não encontrado nesta unidade.' });
      }

      const nextRole: StoreRole = req.body?.role && isStoreRole(req.body.role) ? req.body.role : existing.role;
      const validStatuses: MembershipStatus[] = ['active', 'suspended', 'revoked'];
      const nextStatus: MembershipStatus =
        req.body?.status && validStatuses.includes(req.body.status) ? req.body.status : existing.status;

      // Prevent locking out the store by removing/demoting the last active admin
      if (existing.role === 'admin' && existing.status === 'active' && (nextRole !== 'admin' || nextStatus !== 'active')) {
        const otherAdmins = (
          db
            .prepare(
              "SELECT COUNT(*) as c FROM store_memberships WHERE tenant_id = ? AND role = 'admin' AND status = 'active' AND id != ?"
            )
            .get(tenantId, membershipId) as { c: number }
        ).c;
        if (otherAdmins === 0) {
          return res.status(400).json({
            error: 'Não é possível remover ou suspender o único Administrador ativo da unidade.',
          });
        }
      }

      db.prepare(
        'UPDATE store_memberships SET role = ?, status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?'
      ).run(nextRole, nextStatus, new Date().toISOString(), membershipId, tenantId);

      if (nextStatus !== 'active') {
        revokeUserSessionsForTenant(db, existing.user_id, tenantId);
      }

      auditLog(db, {
        tenantId,
        actorUserId: req.auth!.user.id,
        action: 'membership_updated',
        resourceType: 'membership',
        resourceId: membershipId,
        metadata: { role: nextRole, status: nextStatus },
      });

      res.json({ ok: true });
    }
  );

  router.post(
    '/users/:userId/reset-link',
    authGate,
    tenantGate,
    requireRole(['admin']),
    (req: Request, res: Response) => {
      const tenantId = req.auth!.activeTenantId!;
      const userId = String(req.params.userId || '');
      const member = db
        .prepare('SELECT id FROM store_memberships WHERE tenant_id = ? AND user_id = ?')
        .get(tenantId, userId);
      if (!member) {
        return res.status(404).json({ error: 'Utilizador não pertence a esta unidade.' });
      }

      const rawToken = generateOpaqueToken();
      const id = newId('RST');
      const now = Date.now();
      const expiresAt = new Date(now + RESET_TOKEN_TTL_MS).toISOString();

      db.prepare(
        `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, used_at, created_by_user_id, created_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?)`
      ).run(id, userId, sha256Hex(rawToken), expiresAt, req.auth!.user.id, new Date(now).toISOString());

      auditLog(db, {
        tenantId,
        actorUserId: req.auth!.user.id,
        action: 'password_reset_link_generated',
        resourceType: 'user',
        resourceId: userId,
      });

      res.status(201).json({
        resetPath: `/?reset=${encodeURIComponent(rawToken)}`,
        expiresAt,
      });
    }
  );

  // =========================================================================
  // 6. CENTRAL PLATFORM ADMIN CONSOLE (Separate Scope, NO Auto Store Data)
  // =========================================================================

  const platformGate = requirePlatformAdmin();

  router.get('/platform/overview', authGate, platformGate, (_req: Request, res: Response) => {
    const storeRows = db
      .prepare(
        `SELECT s.*,
          (SELECT COUNT(*) FROM store_memberships m WHERE m.tenant_id = s.id AND m.status = 'active') as active_users_count,
          (SELECT COUNT(*) FROM invitations i WHERE i.tenant_id = s.id AND i.status = 'pending') as pending_invites_count
         FROM stores s
         ORDER BY s.name ASC`
      )
      .all() as Array<{
      id: string;
      slug: string | null;
      name: string;
      city: string;
      location: string;
      internal_code: string;
      contact_email: string;
      contact_phone: string;
      status: TenantStatus;
      is_demo: number;
      active: number;
      active_users_count: number;
      pending_invites_count: number;
      created_at: string;
      updated_at: string;
    }>;

    const stores = storeRows.map((r) => ({
      id: r.id,
      slug: r.slug || r.id,
      name: r.name,
      city: r.city || r.location || '',
      location: r.location || r.city || '',
      internalCode: r.internal_code || r.id.toUpperCase().slice(0, 10),
      contactEmail: r.contact_email || '',
      contactPhone: r.contact_phone || '',
      status: r.status === 'inactive' || !r.active ? ('inactive' as TenantStatus) : ('active' as TenantStatus),
      isDemo: Boolean(r.is_demo),
      activeUsersCount: r.active_users_count,
      pendingInvitesCount: r.pending_invites_count,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));

    const userRows = db
      .prepare(
        'SELECT id, email, display_name, is_platform_admin, status, created_at FROM users ORDER BY created_at DESC'
      )
      .all() as Array<{
      id: string;
      email: string;
      display_name: string;
      is_platform_admin: number;
      status: UserStatus;
      created_at: string;
    }>;

    const membershipStmt = db.prepare(
      `SELECT m.tenant_id, s.name as tenant_name, m.role, m.status
       FROM store_memberships m
       JOIN stores s ON s.id = m.tenant_id
       WHERE m.user_id = ?`
    );

    const users = userRows.map((u) => {
      const mRows = membershipStmt.all(u.id) as Array<{
        tenant_id: string;
        tenant_name: string;
        role: StoreRole;
        status: MembershipStatus;
      }>;
      return {
        id: u.id,
        email: u.email,
        displayName: u.display_name,
        isPlatformAdmin: Boolean(u.is_platform_admin),
        status: u.status,
        memberships: mRows.map((m) => ({
          tenantId: m.tenant_id,
          tenantName: m.tenant_name,
          role: m.role,
          status: m.status,
        })),
        createdAt: u.created_at,
      };
    });

    res.json({
      stores,
      users,
      auditLogs: listAuditLogs(db, null, 150),
    });
  });

  router.post('/platform/stores', authGate, platformGate, (req: Request, res: Response) => {
    const name = String(req.body?.name || '').trim().slice(0, 100);
    const location = String(req.body?.location || '').trim().slice(0, 100);
    const internalCode = String(req.body?.internalCode || '').trim().slice(0, 24);
    const contactEmail = String(req.body?.contactEmail || '').trim().slice(0, 120);
    const contactPhone = String(req.body?.contactPhone || '').trim().slice(0, 40);
    const isDemo = Boolean(req.body?.isDemo);

    if (!name) return res.status(400).json({ error: 'O nome da unidade é obrigatório.' });

    const baseSlug = normalizeSlug(name) || `unidade-${randomBytes(2).toString('hex')}`;
    let id = baseSlug;
    let attempt = 1;
    while (db.prepare('SELECT id FROM stores WHERE id = ? OR slug = ?').get(id, id)) {
      attempt++;
      id = `${baseSlug}-${attempt}`;
    }

    const now = new Date().toISOString();
    db.exec('BEGIN');
    try {
      db.prepare(
        `INSERT INTO stores (
          id, slug, name, city, location, internal_code, contact_email, contact_phone,
          is_primary, status, active, is_demo, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 'active', 1, ?, ?, ?)`
      ).run(
        id,
        id,
        name,
        location || 'Lisboa',
        location || 'Lisboa',
        internalCode || id.toUpperCase().slice(0, 10),
        contactEmail,
        contactPhone,
        isDemo ? 1 : 0,
        now,
        now
      );
      ensureBaseCatalogForTenant(db, id);

      auditLog(db, {
        tenantId: id,
        actorUserId: req.auth!.user.id,
        action: 'platform_store_created',
        resourceType: 'store',
        resourceId: id,
        metadata: { name, isDemo },
      });

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      console.error('Create store error:', err);
      return res.status(500).json({ error: 'Erro ao criar unidade.' });
    }

    if (isDemo) {
      try {
        seedDemoDataForTenant(db, id, false);
      } catch (err) {
        console.error('Seed demo store error:', err);
      }
    }

    res.status(201).json({ id, store: getStoreUnitById(db, id) });
  });

  router.patch('/platform/stores/:id', authGate, platformGate, (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const existing = getStoreUnitById(db, id);
    if (!existing) {
      return res.status(404).json({ error: 'Unidade não encontrada.' });
    }

    const nextStatus: TenantStatus =
      req.body?.status === 'inactive'
        ? 'inactive'
        : req.body?.status === 'active'
          ? 'active'
          : existing.status;
    const nextName =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim().slice(0, 100)
        : existing.name;
    const nextLocation =
      typeof req.body?.location === 'string' ? req.body.location.trim().slice(0, 100) : existing.location;

    db.prepare(
      `UPDATE stores SET name = ?, location = ?, city = ?, status = ?, active = ?, updated_at = ? WHERE id = ?`
    ).run(nextName, nextLocation, nextLocation, nextStatus, nextStatus === 'active' ? 1 : 0, new Date().toISOString(), id);

    auditLog(db, {
      tenantId: id,
      actorUserId: req.auth!.user.id,
      action: 'platform_store_updated',
      resourceType: 'store',
      resourceId: id,
      metadata: { status: nextStatus },
    });

    res.json({ ok: true, store: getStoreUnitById(db, id) });
  });

  router.post('/platform/memberships', authGate, platformGate, (req: Request, res: Response) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const tenantId = String(req.body?.tenantId || '').trim();
    const role = req.body?.role;

    if (!isValidEmail(email)) return res.status(400).json({ error: 'Email inválido.' });
    if (!isStoreRole(role)) return res.status(400).json({ error: 'Nível de acesso inválido.' });

    const store = getStoreUnitById(db, tenantId);
    if (!store) return res.status(404).json({ error: 'Unidade não encontrada.' });

    const user = db
      .prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE')
      .get(email) as { id: string } | undefined;
    if (!user) {
      return res.status(404).json({
        error: 'Utilizador não encontrado. Crie primeiro um convite para este email.',
      });
    }

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO store_memberships (id, user_id, tenant_id, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', ?, ?)
       ON CONFLICT(user_id, tenant_id) DO UPDATE SET role = excluded.role, status = 'active', updated_at = excluded.updated_at`
    ).run(newId('MEM'), user.id, tenantId, role, now, now);

    auditLog(db, {
      tenantId,
      actorUserId: req.auth!.user.id,
      action: 'platform_membership_assigned',
      resourceType: 'membership',
      resourceId: user.id,
      metadata: { role },
    });

    res.json({ ok: true });
  });

  router.post('/platform/stores/:id/invite', authGate, platformGate, (req: Request, res: Response) => {
    const tenantId = String(req.params.id || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = req.body?.role || 'admin';

    if (!getStoreUnitById(db, tenantId)) {
      return res.status(404).json({ error: 'Unidade não encontrada.' });
    }
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Email inválido.' });
    if (!isStoreRole(role)) return res.status(400).json({ error: 'Nível de acesso inválido.' });

    const rawToken = generateOpaqueToken();
    const id = newId('INV');
    const now = Date.now();
    const expiresAt = new Date(now + INVITE_TTL_MS).toISOString();

    db.prepare(
      `INSERT INTO invitations (
        id, tenant_id, email, role, token_hash, status, invited_by_user_id, expires_at, accepted_at, created_at
      ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, NULL, ?)`
    ).run(id, tenantId, email, role, sha256Hex(rawToken), req.auth!.user.id, expiresAt, new Date(now).toISOString());

    auditLog(db, {
      tenantId,
      actorUserId: req.auth!.user.id,
      action: 'platform_invitation_created',
      resourceType: 'invitation',
      resourceId: id,
      metadata: { role },
    });

    res.status(201).json({
      id,
      invitePath: `/?invite=${encodeURIComponent(rawToken)}`,
      expiresAt,
    });
  });

  router.post('/platform/users/:userId/reset-link', authGate, platformGate, (req: Request, res: Response) => {
    const userId = String(req.params.userId || '');
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!user) return res.status(404).json({ error: 'Utilizador não encontrado.' });

    const rawToken = generateOpaqueToken();
    const id = newId('RST');
    const now = Date.now();
    const expiresAt = new Date(now + RESET_TOKEN_TTL_MS).toISOString();

    db.prepare(
      `INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at, used_at, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    ).run(id, userId, sha256Hex(rawToken), expiresAt, req.auth!.user.id, new Date(now).toISOString());

    auditLog(db, {
      tenantId: null,
      actorUserId: req.auth!.user.id,
      action: 'platform_password_reset_generated',
      resourceType: 'user',
      resourceId: userId,
    });

    res.status(201).json({
      resetPath: `/?reset=${encodeURIComponent(rawToken)}`,
      expiresAt,
    });
  });

  // Explicit, justified, audited, read-only, 30-minute support inspection
  router.post(
    '/platform/stores/:id/support-access',
    authGate,
    platformGate,
    (req: Request, res: Response) => {
      const tenantId = String(req.params.id || '').trim();
      const reason = String(req.body?.reason || '').trim();

      if (!getStoreUnitById(db, tenantId)) {
        return res.status(404).json({ error: 'Unidade não encontrada.' });
      }
      if (reason.length < 8) {
        return res.status(400).json({
          error: 'Justificação obrigatória (mín. 8 caracteres) para acesso excecional de suporte.',
        });
      }

      const expiresAt = new Date(Date.now() + SUPPORT_SESSION_TTL_MS).toISOString();
      db.prepare(
        `UPDATE sessions
         SET support_tenant_id = ?, support_reason = ?, support_expires_at = ?
         WHERE token_hash = ?`
      ).run(tenantId, reason, expiresAt, req.auth!.sessionTokenHash);

      auditLog(db, {
        tenantId,
        actorUserId: req.auth!.user.id,
        action: 'platform_support_access',
        resourceType: 'store',
        resourceId: tenantId,
        reason,
        metadata: { mode: 'readonly', expiresAt },
      });

      createNotification(db, {
        tenantId,
        type: 'support_access',
        title: 'Acesso de suporte registado',
        message: `O Administrador da Plataforma iniciou uma inspeção temporária em modo leitura. Motivo: ${reason}`,
      });

      const updated = resolveSession(db, extractSessionToken(req));
      res.json({ session: updated ? toPublicSessionContext(updated) : null });
    }
  );

  return router;
}
