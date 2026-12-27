# Manual Técnico — Versão Desktop Windows (Electron + SQLite)

## 1. Auditoria & Arquitetura Implementada

| Componente | Escolha Técnica | Justificação |
| --- | --- | --- |
| **Shell Desktop** | Electron **37.10.3** (Node.js 22.16+ embutido) | Suporta `node:sqlite` **nativamente**, eliminando `better-sqlite3`, `node-gyp` e `electron-rebuild`. |
| **Frontend** | React 19 + Vite 8 + Tailwind CSS v4 (estático em `dist/`) | Zero pedidos externos (fontes Google removidas de `index.html`; fallback para fontes do sistema). |
| **Backend Local** | Express 5 embutido no processo principal (`server/desktop-runtime.ts`) | Escuta **exclusivamente** em `127.0.0.1:0` (porta livre dinâmica) — nunca exposto na rede local. |
| **Base de Dados** | SQLite nativo (`node:sqlite`, WAL, chaves estrangeiras) | Persistente fora da pasta de instalação, migrações automáticas com backup prévio. |
| **Bundling** | `esbuild` → `dist-desktop/main.cjs` e `dist-desktop/preload.cjs` | Não exige `tsx` nem compilação TypeScript no PC do funcionário. |
| **Instalador** | `electron-builder` **NSIS** Windows x64 | `GestorEstoque-HonestGreens-Setup.exe`, sem exigir privilégios de admin (`perMachine: false`). |

### Segurança Electron
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- `preload.cjs` expõe apenas 4 métodos explícitos (`getInfo`, `openBackupsFolder`, `backupNow`, `checkIntegrity`).
- `Menu.setApplicationMenu(null)` e `devTools: !app.isPackaged`.
- Bloqueio de popups (`setWindowOpenHandler`) e navegação externa (`will-navigate` restrito à origem `http://127.0.0.1:<porta>`).
- Cookies locais configurados com `HttpOnly`, `SameSite=Lax` (e `COOKIE_SECURE=false` exclusivamente em loopback `127.0.0.1`).
- Instância única (`app.requestSingleInstanceLock()`) para impedir corrupção concorrente do SQLite.

---

## 2. Localização Persistente dos Dados (Windows)

```text
%APPDATA%\GestorEstoqueHonestGreens\
├── database\
│   ├── sumos.db           # Base de dados SQLite principal (WAL)
│   ├── sumos.db-wal
│   └── sumos.db-shm
├── backups\
│   ├── sumos-auto-*.db.bak
│   ├── sumos-auto-*.db.bak.sha256
│   └── sumos-manual-*.db.bak
├── config\
└── logs\
    └── desktop.log        # Logs técnicos (nunca abrem terminal ao funcionário)
```

> **Atualizações e desinstalação:** `electron-builder.yml` define `deleteAppDataOnUninstall: false`. Os dados em `%APPDATA%` **nunca** são apagados nem substituídos durante atualizações ou desinstalação.

---

## 3. Como Gerar o Instalador `.exe`

> **Estado deste ambiente:** este contentor corre Linux x86_64 sem Wine/NSIS, pelo que **o ficheiro `.exe` não foi gerado diretamente aqui**. Use uma das duas opções abaixo para gerar o instalador real:

### Opção A — GitHub Actions (Automático em Windows — Recomendado)
1. Envie o projeto para um repositório GitHub.
2. Abra o separador **Actions → Build Windows Installer (.exe) → Run workflow** (ou crie uma tag `git tag v1.0.0 && git push --tags`).
3. O runner `windows-latest` executa `npm run lint`, `npm test`, `npm run desktop:build` e `electron-builder --win nsis --x64 --publish never`.
4. No final, descarregue o artefacto **`GestorEstoque-HonestGreens-Setup-Windows-x64`** contendo **`GestorEstoque-HonestGreens-Setup.exe`**.

### Opção B — Diretamente num PC Windows com Node.js 22+
```powershell
npm install
npm run desktop:pack:win
```
O instalador será criado em `release\GestorEstoque-HonestGreens-Setup.exe`.

---

## 4. Baixas Automáticas em Ambiente Desktop

Sem cron externo nem GitHub Actions:
- Ao **abrir** a aplicação (`startEmbeddedDesktopServer`), `startExpiryScheduler(db)` verifica imediatamente todos os lotes vencidos enquanto o computador esteve desligado.
- Continua a verificar **a cada 1 hora** com a aplicação aberta.
- Verifica novamente **antes de cada venda, saída ou transferência**.
- Índice único parcial e transações atómicas impedem duplicação de baixas.

---

## 5. Backups, Integridade e Restauro

- **Automáticos:** criados no arranque (se o último tiver mais de 12 h) e a cada 6 horas usando `VACUUM INTO`, `PRAGMA integrity_check` e checksum `.sha256` (retenção de 30 dias).
- **Manuais (UI):** **Definições → Cópia de Segurança Local → Criar Backup Agora / Abrir Pasta de Backups / Verificar Integridade**.
- **Restauro completo de um ficheiro `.db.bak`:**
  1. **Feche completamente** a aplicação desktop.
  2. Guarde uma cópia de `%APPDATA%\GestorEstoqueHonestGreens\database\`.
  3. Apague `sumos.db-wal` e `sumos.db-shm`.
  4. Copie o `.db.bak` escolhido para `%APPDATA%\GestorEstoqueHonestGreens\database\sumos.db` (ou use `node scripts/restore-sqlite.mjs <ficheiro.db.bak> --target <destino>`).
  5. Reabra a aplicação.

---

## 6. Nota Sobre Empréstimos Entre Lojas e Modo Demonstração

- Todos os módulos existentes foram preservados.
- Os empréstimos manuais continuam a funcionar localmente sem depender de outras lojas estarem ligadas.
- Os registos demo usam `is_demo = 1` em todas as tabelas (`lots`, `daily_sales_logs`, `loans`, `operations_log`, `inventory_losses`). Limpar a demo apaga apenas registos `is_demo = 1`, preservando registos reais.
