import express from 'express';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import type { Server } from 'node:http';
import { basename, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './db';
import { startExpiryScheduler } from './expiry';
import { createApiRouter } from './routes';

export interface DesktopDirs {
  dataRoot: string;
  dbDir: string;
  dbPath: string;
  backupDir: string;
  configDir: string;
  logsDir: string;
}

export function resolveDesktopDirs(dataRoot: string): DesktopDirs {
  const root = resolve(dataRoot);
  const dbDir = join(root, 'database');
  const backupDir = join(root, 'backups');
  const configDir = join(root, 'config');
  const logsDir = join(root, 'logs');
  return {
    dataRoot: root,
    dbDir,
    dbPath: join(dbDir, 'sumos.db'),
    backupDir,
    configDir,
    logsDir,
  };
}

export function ensureDesktopDirs(dirs: DesktopDirs): void {
  mkdirSync(dirs.dataRoot, { recursive: true });
  mkdirSync(dirs.dbDir, { recursive: true });
  mkdirSync(dirs.backupDir, { recursive: true });
  mkdirSync(dirs.configDir, { recursive: true });
  mkdirSync(dirs.logsDir, { recursive: true });
}

export function appendDesktopLog(
  logsDir: string,
  level: 'INFO' | 'WARN' | 'ERROR',
  message: string
): void {
  try {
    mkdirSync(logsDir, { recursive: true });
    const logFile = join(logsDir, 'desktop.log');
    const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
    appendFileSync(logFile, line, 'utf8');
  } catch {
    // Logging must never crash desktop startup or shutdown
  }
}

export function checkSqliteIntegrity(dbPath: string): { ok: boolean; detail: string } {
  if (!existsSync(dbPath)) {
    return { ok: true, detail: 'Base de dados ainda não criada.' };
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare('PRAGMA integrity_check').get() as
      | { integrity_check?: string }
      | undefined;
    const status = row?.integrity_check ?? 'error';
    return { ok: status === 'ok', detail: status };
  } catch (err) {
    return { ok: false, detail: err instanceof Error ? err.message : String(err) };
  } finally {
    db.close();
  }
}

export interface DesktopBackupResult {
  ok: true;
  backupFile: string;
  fileName: string;
  sha256: string;
  integrity: string;
  createdAt: string;
  removedOld: number;
}

export function createDesktopBackup(params: {
  dbPath: string;
  backupDir: string;
  retentionDays?: number;
  label?: string;
}): DesktopBackupResult {
  const { dbPath, backupDir, retentionDays = 30, label = 'auto' } = params;
  if (!existsSync(dbPath)) {
    throw new Error('Base de dados não encontrada para backup.');
  }
  mkdirSync(backupDir, { recursive: true });

  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '');
  const fileName = `sumos-${safeLabel}-${stamp}.db.bak`;
  const backupFile = join(backupDir, fileName);
  const escapedPath = backupFile.replace(/'/g, "''");

  const src = new DatabaseSync(dbPath, { readOnly: true });
  try {
    src.exec(`VACUUM INTO '${escapedPath}'`);
  } finally {
    src.close();
  }

  const check = checkSqliteIntegrity(backupFile);
  if (!check.ok) {
    rmSync(backupFile, { force: true });
    throw new Error(`Backup falhou na verificação de integridade: ${check.detail}`);
  }

  const sha256 = createHash('sha256').update(readFileSync(backupFile)).digest('hex');
  writeFileSync(`${backupFile}.sha256`, `${sha256}  ${basename(backupFile)}\n`, 'utf8');

  let removedOld = 0;
  if (Number.isFinite(retentionDays) && retentionDays > 0) {
    const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    for (const file of readdirSync(backupDir)) {
      if (!file.startsWith('sumos-') || !file.endsWith('.db.bak')) continue;
      const fullPath = join(backupDir, file);
      if (fullPath === backupFile) continue;
      if (statSync(fullPath).mtimeMs < cutoffMs) {
        rmSync(fullPath, { force: true });
        rmSync(`${fullPath}.sha256`, { force: true });
        removedOld += 1;
      }
    }
  }

  return {
    ok: true,
    backupFile,
    fileName,
    sha256,
    integrity: check.detail,
    createdAt: now.toISOString(),
    removedOld,
  };
}

export function hasRecentBackup(backupDir: string, maxAgeHours = 12): string | null {
  if (!existsSync(backupDir)) return null;
  const cutoffMs = Date.now() - maxAgeHours * 60 * 60 * 1000;
  const files = readdirSync(backupDir)
    .filter((f) => f.startsWith('sumos-') && f.endsWith('.db.bak'))
    .map((f) => ({ name: f, full: join(backupDir, f), mtime: statSync(join(backupDir, f)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);

  const latest = files[0];
  if (latest && latest.mtime >= cutoffMs) {
    return latest.full;
  }
  return null;
}

export interface EmbeddedDesktopServer {
  url: string;
  port: number;
  db: DatabaseSync;
  dirs: DesktopDirs;
  lastBackupFile: string | null;
  integrityStatus: string;
  close: () => Promise<void>;
}

/**
 * Starts the existing Express + SQLite backend strictly on loopback 127.0.0.1:0
 * for Electron desktop execution. Never exposes the database or HTTP server on the LAN.
 */
export async function startEmbeddedDesktopServer(params: {
  dataRoot: string;
  staticDir: string;
  port?: number;
}): Promise<EmbeddedDesktopServer> {
  const dirs = resolveDesktopDirs(params.dataRoot);
  ensureDesktopDirs(dirs);

  // Configure local loopback environment before initializing routes/cookies
  process.env.NODE_ENV = 'production';
  process.env.DB_PATH = dirs.dbPath;
  process.env.BACKUP_DIR = dirs.backupDir;
  process.env.COOKIE_SECURE = 'false'; // Loopback HTTP (127.0.0.1) is local-only
  process.env.COOKIE_SAME_SITE = 'lax';
  process.env.TRUST_PROXY = 'false';
  process.env.DESKTOP_MODE = 'true';

  const dbExisted = existsSync(dirs.dbPath);
  const integrityBefore = checkSqliteIntegrity(dirs.dbPath);
  if (!integrityBefore.ok) {
    appendDesktopLog(dirs.logsDir, 'ERROR', `Integridade inicial falhou: ${integrityBefore.detail}`);
    throw new Error(`A base de dados local parece estar corrompida (${integrityBefore.detail}).`);
  }

  let lastBackupFile: string | null = hasRecentBackup(dirs.backupDir, 12);
  if (dbExisted && !lastBackupFile) {
    try {
      const bk = createDesktopBackup({
        dbPath: dirs.dbPath,
        backupDir: dirs.backupDir,
        retentionDays: 30,
        label: 'auto-startup',
      });
      lastBackupFile = bk.backupFile;
      appendDesktopLog(dirs.logsDir, 'INFO', `Backup automático criado: ${bk.fileName}`);
    } catch (err) {
      appendDesktopLog(
        dirs.logsDir,
        'WARN',
        `Não foi possível criar backup automático inicial: ${err instanceof Error ? err.message : err}`
      );
    }
  }

  const db = openDatabase(dirs.dbPath);
  const stopExpiryScheduler = startExpiryScheduler(db);

  // Periodic automatic backup every 6 hours while desktop app stays open
  const backupTimer = setInterval(() => {
    try {
      const bk = createDesktopBackup({
        dbPath: dirs.dbPath,
        backupDir: dirs.backupDir,
        retentionDays: 30,
        label: 'auto',
      });
      lastBackupFile = bk.backupFile;
      appendDesktopLog(dirs.logsDir, 'INFO', `Backup periódico criado: ${bk.fileName}`);
    } catch (err) {
      appendDesktopLog(
        dirs.logsDir,
        'WARN',
        `Falha no backup periódico: ${err instanceof Error ? err.message : err}`
      );
    }
  }, 6 * 60 * 60 * 1000);
  if (typeof backupTimer.unref === 'function') {
    backupTimer.unref();
  }

  const app = express();
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  app.use(express.json({ limit: '5mb' }));
  app.use('/api', createApiRouter(db));

  if (existsSync(params.staticDir)) {
    app.use(express.static(params.staticDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api')) {
        return next();
      }
      res.sendFile(join(params.staticDir, 'index.html'));
    });
  }

  const requestedPort = params.port ?? 0;
  const server: Server = await new Promise((resolvePromise, rejectPromise) => {
    const s = app.listen(requestedPort, '127.0.0.1', () => resolvePromise(s));
    s.on('error', rejectPromise);
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : requestedPort;
  const url = `http://127.0.0.1:${port}`;
  appendDesktopLog(dirs.logsDir, 'INFO', `Servidor local iniciado em ${url} (DB: ${dirs.dbPath})`);

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    clearInterval(backupTimer);
    stopExpiryScheduler();
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
    await new Promise<void>((r) => {
      const fallback = setTimeout(r, 2000);
      if (typeof fallback.unref === 'function') fallback.unref();
      server.close(() => {
        clearTimeout(fallback);
        r();
      });
    });
    try {
      db.close();
    } catch {
      // ignore already-closed handle
    }
    appendDesktopLog(dirs.logsDir, 'INFO', 'Servidor local e base SQLite encerrados com segurança.');
  };

  return {
    url,
    port,
    db,
    dirs,
    lastBackupFile,
    integrityStatus: integrityBefore.detail,
    close,
  };
}
