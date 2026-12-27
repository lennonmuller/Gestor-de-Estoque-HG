/// <reference types="vite/client" />

interface DesktopAppBridge {
  isDesktop: boolean;
  getInfo: () => Promise<{
    isDesktop: boolean;
    version: string;
    dataRoot: string;
    backupDir: string;
    integrityStatus: string;
    lastBackupFile: string | null;
  }>;
  openBackupsFolder: () => Promise<{ ok: boolean }>;
  backupNow: () => Promise<{
    ok: boolean;
    fileName: string;
    sha256: string;
    integrity: string;
    createdAt: string;
  }>;
  checkIntegrity: () => Promise<{ ok: boolean; detail: string }>;
}

declare global {
  interface Window {
    desktopApp?: DesktopAppBridge;
  }
}

export {};
