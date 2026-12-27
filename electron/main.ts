import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import path from 'node:path';
import {
  appendDesktopLog,
  checkSqliteIntegrity,
  createDesktopBackup,
  startEmbeddedDesktopServer,
  type EmbeddedDesktopServer,
} from '../server/desktop-runtime';

const APP_DATA_FOLDER_NAME = 'GestorEstoqueHonestGreens';

let mainWindow: BrowserWindow | null = null;
let embeddedServer: EmbeddedDesktopServer | null = null;
let isQuitting = false;

// Ensure single running instance so two windows never fight over SQLite
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

function getPersistentDataRoot(): string {
  // Windows: %APPDATA%\GestorEstoqueHonestGreens
  // Linux/macOS dev fallback: ~/.config/GestorEstoqueHonestGreens or ~/Library/Application Support/...
  return path.join(app.getPath('appData'), APP_DATA_FOLDER_NAME);
}

function getStaticFrontendDir(): string {
  if (app.isPackaged) {
    return path.join(app.getAppPath(), 'dist');
  }
  return path.join(__dirname, '..', 'dist');
}

function registerIpcHandlers(dataRoot: string) {
  ipcMain.handle('desktop:get-info', () => ({
    isDesktop: true,
    version: app.getVersion(),
    dataRoot,
    backupDir: embeddedServer?.dirs.backupDir ?? path.join(dataRoot, 'backups'),
    integrityStatus: embeddedServer?.integrityStatus ?? 'ok',
    lastBackupFile: embeddedServer?.lastBackupFile ?? null,
  }));

  ipcMain.handle('desktop:open-backups-folder', async () => {
    const dir = embeddedServer?.dirs.backupDir ?? path.join(dataRoot, 'backups');
    await shell.openPath(dir);
    return { ok: true };
  });

  ipcMain.handle('desktop:backup-now', () => {
    if (!embeddedServer) {
      throw new Error('Servidor local ainda não está ativo.');
    }
    const res = createDesktopBackup({
      dbPath: embeddedServer.dirs.dbPath,
      backupDir: embeddedServer.dirs.backupDir,
      retentionDays: 30,
      label: 'manual',
    });
    embeddedServer.lastBackupFile = res.backupFile;
    appendDesktopLog(
      embeddedServer.dirs.logsDir,
      'INFO',
      `Backup manual solicitado na interface: ${res.fileName}`
    );
    return {
      ok: true,
      fileName: res.fileName,
      sha256: res.sha256,
      integrity: res.integrity,
      createdAt: res.createdAt,
    };
  });

  ipcMain.handle('desktop:check-integrity', () => {
    if (!embeddedServer) {
      return { ok: false, detail: 'Servidor local inativo.' };
    }
    return checkSqliteIntegrity(embeddedServer.dirs.dbPath);
  });
}

function createWindow(serverUrl: string) {
  Menu.setApplicationMenu(null);

  const allowedOrigin = new URL(serverUrl).origin;

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    title: 'Gestor de Estoque de Sumos — Honest Greens Bairro Azul',
    backgroundColor: '#F6F5F0',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  // Security: disallow external popups and navigation away from loopback server
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    try {
      const parsed = new URL(targetUrl);
      if (parsed.origin !== allowedOrigin) {
        event.preventDefault();
      }
    } catch {
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  void mainWindow.loadURL(serverUrl);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  const dataRoot = getPersistentDataRoot();
  registerIpcHandlers(dataRoot);

  try {
    embeddedServer = await startEmbeddedDesktopServer({
      dataRoot,
      staticDir: getStaticFrontendDir(),
      port: 0,
    });
    createWindow(embeddedServer.url);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    appendDesktopLog(path.join(dataRoot, 'logs'), 'ERROR', `Erro ao iniciar app desktop: ${msg}`);
    dialog.showErrorBox(
      'Erro ao iniciar o Gestor de Estoque de Sumos',
      `Não foi possível iniciar a base de dados local.\n\nDetalhe: ${msg}\n\nOs seus dados anteriores permanecem guardados em:\n${dataRoot}`
    );
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (isQuitting || !embeddedServer) return;
  event.preventDefault();
  isQuitting = true;
  embeddedServer
    .close()
    .catch(() => {})
    .finally(() => {
      embeddedServer = null;
      app.quit();
    });
});

app.on('window-all-closed', () => {
  app.quit();
});
