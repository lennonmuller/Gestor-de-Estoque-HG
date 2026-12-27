import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('desktopApp', {
  isDesktop: true,
  getInfo: () => ipcRenderer.invoke('desktop:get-info'),
  openBackupsFolder: () => ipcRenderer.invoke('desktop:open-backups-folder'),
  backupNow: () => ipcRenderer.invoke('desktop:backup-now'),
  checkIntegrity: () => ipcRenderer.invoke('desktop:check-integrity'),
});
