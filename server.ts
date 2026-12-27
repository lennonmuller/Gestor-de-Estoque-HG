import express from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { countUsers, hashPassword } from './server/auth';
import { getDb } from './server/db';
import { startExpiryScheduler } from './server/expiry';
import { newId } from './server/repositories';
import { createApiRouter } from './server/routes';
import { ensureBaseCatalogForTenant } from './server/seed';

function maybeBootstrapFromEnv(db: ReturnType<typeof getDb>) {
  if (countUsers(db) > 0) return;
  const email = (process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || '';
  if (!email || password.length < 10) return;

  const now = new Date().toISOString();
  const existingStore =
    (db.prepare('SELECT id FROM stores WHERE is_primary = 1 ORDER BY id ASC LIMIT 1').get() as
      | { id: string }
      | undefined) ||
    (db.prepare('SELECT id FROM stores ORDER BY id ASC LIMIT 1').get() as { id: string } | undefined);

  if (!existingStore) return;
  ensureBaseCatalogForTenant(db, existingStore.id);
  const userId = newId('USR');
  db.prepare(
    `INSERT INTO users (
      id, email, password_hash, display_name, is_platform_admin, status,
      failed_login_attempts, locked_until, created_at, updated_at
    ) VALUES (?, ?, ?, 'Administrador Plataforma', 1, 'active', 0, NULL, ?, ?)`
  ).run(userId, email, hashPassword(password), now, now);
  db.prepare(
    `INSERT INTO store_memberships (id, user_id, tenant_id, role, status, created_at, updated_at)
     VALUES (?, ?, ?, 'admin', 'active', ?, ?)`
  ).run(newId('MEM'), userId, existingStore.id, now, now);
}

async function startServer() {
  const db = getDb();
  maybeBootstrapFromEnv(db);
  const stopExpiryScheduler = startExpiryScheduler(db);

  const app = express();
  const trustProxyRaw = (process.env.TRUST_PROXY ?? '1').trim().toLowerCase();
  if (trustProxyRaw === 'false' || trustProxyRaw === '0') {
    app.set('trust proxy', false);
  } else if (trustProxyRaw === 'true') {
    app.set('trust proxy', true);
  } else {
    const parsed = Number(trustProxyRaw);
    app.set('trust proxy', Number.isInteger(parsed) && parsed >= 0 ? parsed : 1);
  }

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter(db));

  const distDir = resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) {
        return next();
      }
      res.sendFile(resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT || 3000);
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Gestor de Estoque de Sumos (Multi-Tenant) ativo em http://localhost:${port}`);
  });

  const shutdown = (signal: string) => {
    console.log(`[Shutdown] Recebido ${signal}. A encerrar servidor e base de dados...`);
    stopExpiryScheduler();
    server.close(() => {
      try {
        db.close();
      } catch {
        // ignore close error on already-closed handle
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Erro ao iniciar servidor:', err);
  process.exit(1);
});
