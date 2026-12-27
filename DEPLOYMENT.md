# Guia Completo de Publicação Gratuita (€0) — Gestor de Estoque de Sumos

Este documento apresenta a **análise real da arquitetura atual**, a **comparação atualizada dos planos gratuitos (2026)**, as **armadilhas de faturação/expiração a evitar**, a **arquitetura recomendada com objetivo de €0/mês**, e o **passo a passo completo** para publicar, agendar baixas automáticas, fazer backups e atualizar via GitHub.

> **Transparência sobre a publicação:** A partir deste ambiente não é possível aceder diretamente às suas contas externas (GitHub, Cloudflare, Oracle, Render, Neon, Supabase). Nenhuma publicação externa foi simulada — todos os ficheiros de produção, scripts de backup/restauro, endpoints seguros e workflows de CI/Cron já foram preparados no repositório para que possa publicar em minutos com total controlo e risco zero de cobrança.

> **Aviso de independência:** Esta ferramenta é uma iniciativa operacional independente e **não** é um produto corporativo oficial da marca Honest Greens.

---

## 1. Análise da Arquitetura Atual

| Aspeto | Estado Atual no Repositório | Impacto para Publicação Gratuita |
| --- | --- | --- |
| **Frontend** | React 19 + Vite 8 + Tailwind CSS v4 (estático em `dist/`) | Pode ser servido pelo próprio Express ou em CDN gratuita. |
| **Backend** | Express 5 em Node.js 22+ (`server.ts`, ~3.500 linhas de rotas/regras em `server/`) | Precisa de runtime Node.js 22+ persistente ou serverless compatível. |
| **Base de Dados** | **`node:sqlite` local** (`./data/sumos.db` com WAL, transações `BEGIN IMMEDIATE` e migrações automáticas) | **Ponto crítico:** plataformas serverless (Vercel, Netlify, Workers) e o Render Free **não têm disco persistente permanente** para SQLite. |
| **Autenticação** | Email/palavra-passe próprios (`crypto.scryptSync` + `timingSafeEqual`), cookies `HttpOnly`, sessões SHA-256 na BD, bloqueio de tentativas e links copiáveis (sem SMTP) | **€0/mês**, sem limites de MAU e sem depender de fornecedores externos pagos. |
| **Dependências Externas / Pagas** | **Nenhuma** (o pacote `@google/genai` existe apenas no template `package.json`, mas não é chamado em nenhum ficheiro) | Zero chaves de API obrigatórias e zero custos variáveis de terceiros. |
| **Automação de Vencimentos** | `startExpiryScheduler(db)` (no arranque + de hora a hora) **+** novo endpoint `POST /api/internal/expiry-check` protegido por `CRON_SECRET` | Funciona 24/7 num servidor ligado e também pode ser disparado por cron externo se o serviço adormecer. |
| **Prontidão de Produção** | `.gitignore`, `.env.example`, `Dockerfile`, `docker-compose.yml`, `Caddyfile`, `GET /api/health`, `COOKIE_SAME_SITE=lax`, `TRUST_PROXY`, encerramento gracioso (`SIGTERM`/`SIGINT`), scripts de backup/restauro e workflows GitHub Actions | Pronto para Docker / VPS / Mini-PC + Cloudflare Tunnel imediatamente, ou como base para futura migração de BD para PostgreSQL (Neon/Supabase) / D1. |

---

## 2. Comparação de Serviços Gratuitos (Verificado em Documentação Oficial — 2026)

### Categoria A — Totalmente Gratuitos / Planos Gratuitos **Sem Cartão Bancário** (Risco €0 de Cobrança Acidental)

| Serviço | Função | Plano Gratuito | Armazenamento | Utilização / Tráfego | Utilizadores | Cartão / Faturação | Suspensão / Expiração | Backups no Free | Restrições Importantes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Cloudflare Pages** | Frontend estático | Sim (€0) | N/A | Tráfego estático ilimitado; 500 builds/mês | N/A | **Não exige** | Não adormece | Via GitHub | Apenas frontend estático (backend à parte). |
| **Cloudflare Workers + D1 + Cron** | Backend + SQLite cloud + Cron | Sim (€0) | D1: 5 GB total (máx. 500 MB/BD) | 100k req/dia; 5M leituras e 100k escritas/dia; **10 ms CPU/req** | N/A | **Não exige** | Não adormece | Time Travel 7 dias | Exige reescrever backend Express + `node:sqlite` para Workers/D1; limite de 10 ms CPU pode apertar para `scrypt`. |
| **Vercel (Hobby)** | Frontend + Serverless | Sim (€0) | Sem BD persistente | 100 GB transferência; 1M invocações; 4 h CPU ativa | N/A | **Não exige** | Pausa ao atingir limite | Não | **PROIBIDO uso comercial** pelos Termos de Serviço — inadequado para operação real de lojas. |
| **Netlify (Free)** | Frontend + Functions | Sim (€0) | Sem BD persistente | 300 créditos/mês (ex.: ~15 GB banda ou 20 deploys prod) | N/A | **Não exige** | Pausa ao esgotar créditos | Não | Limite rígido mensal; não serve SQLite persistente. |
| **Render (Free Web Service)** | Backend Node/Docker | Sim (€0) | **Disco efémero** (apaga a cada deploy/reinício) | 512 MB RAM, 0.1 CPU; 750 h/mês; 5 GB banda | N/A | **Não exige** (se não adicionar cartão, suspende em vez de cobrar) | **Adormece após 15 min sem tráfego** (~1 min a acordar) | Não | **NÃO serve SQLite local.** Bom apenas se ligado a uma BD externa persistente (ex.: Neon/Supabase). |
| **Render (Free Postgres)** | Base PostgreSQL | Temporário | 1 GB | 100 ligações | N/A | Não exige | **ELIMINADA definitivamente após 30 dias (+14 dias carência)** | Não | **PERIGO:** inutilizável como BD definitiva. Nunca usar para dados reais das lojas. |
| **Neon (Free Postgres)** | Base PostgreSQL | Sim (€0) | **1 GB por projeto** (até 20 GB na conta; 100 projetos) | 100 CU-horas/mês; 5 GB tráfego | N/A | **Não exige** | Scale-to-zero após **5 min** (acorda em milissegundos, **não apaga dados**) | Branches/PITR limitado | Excelente BD gratuita permanente; exige adaptar `server/db.ts` de SQLite para `pg`. |
| **Supabase (Free)** | PostgreSQL + Auth + Storage | Sim (€0) | 500 MB BD + 1 GB ficheiros | 5 GB tráfego; 500k Edge Functions; 2 projetos ativos | 50.000 MAU | **Não exige** | **Pausa após 7 dias de inatividade** (reativável no painel) | **Sem backups automáticos** | Exige migração para Postgres; pode pausar em semanas paradas sem tráfego/cron. |
| **Turso (Free Starter)** | libSQL (compatível SQLite) | Sim (€0) | 5 GB total | 500M leituras/mês; 10M escritas/mês | N/A | **Não exige** | Não apaga por inatividade | PITR avançado só pago | Muito próximo de SQLite; exige trocar `node:sqlite` por `@libsql/client` e fazer backups próprios. |
| **Firebase (Spark)** | Firestore (NoSQL) + Auth | Sim (€0) | 1 GiB Firestore | 50k leituras/dia; 20k escritas/dia; 10 GiB/mês egress | 50.000 MAU (SMS só pago) | **Não exige** | Limites diários pausam até meia-noite PT | **Sem backups/PITR no Spark** | Exige reescrever toda a app relacional SQLite para NoSQL Firestore. |
| **GitHub Actions (Free)** | CI/CD + Cron | Sim (€0) | Artifacts temporários | **Ilimitado em repos públicos**; **2.000 min/mês em repos privados** | N/A | **Não exige** | Repos públicos desativam cron após 60 dias sem commits | N/A | Excelente para CI e disparo diário de `POST /api/internal/expiry-check`. |

### Categoria B — Planos Gratuitos que **EXIGEM Cartão Bancário / Conta de Faturação** (Risco de Cobrança se Ultrapassar Limites)

| Serviço | Função | Limite Gratuito | Risco de Custo / Armadilha |
| --- | --- | --- | --- |
| **Oracle Cloud (Always Free)** | VM ARM Ampere (até **2 OCPUs / 12 GB RAM**, disco SSD persistente) | Sempre grátis dentro do Always Free | **Exige cartão para verificação** (autorização ~$1 devolvida). Política de **reclamação de VMs ociosas** (<15% CPU/rede/memória em 7 dias). Frequente *"Out of host capacity"*. |
| **Google Cloud Run** | Contentores serverless | 2M req, 180k vCPU-s, 360k GiB-s/mês | **Exige conta de faturação + cartão.** Ultrapassar o limite gera cobrança automática. Sem disco persistente para SQLite. |

### Categoria C — Open-Source / Auto-Alojamento (Sem Subscrição Cloud)

| Solução | Custo Mensal | Cartão | Persistência & Backups | Disponibilidade |
| --- | --- | --- | --- | --- |
| **Mini-PC / Raspberry Pi / Servidor local + Docker + Cloudflare Tunnel** | **€0 de subscrição** (apenas energia doméstica/loja) | **Não exige** para o túnel HTTPS | Disco SSD local + `scripts/backup-sqlite.mjs` + cópia externa gratuita (ex.: Google Drive) | Online 24/7 enquanto o equipamento estiver ligado e com internet |

---

## 3. Arquitetura Recomendada (€0/mês, Segura e Sem Surpresas)

Como a aplicação já está **100% pronta com Node.js 22 + Express 5 + SQLite (`node:sqlite`) + autenticação própria**, existem **duas opções reais e honestas a €0**:

### Opção 1 — Recomendada para colocar online **HOJE, sem reescrever código e sem cartão**:
**Docker (este repositório exato) em equipamento dedicado (Mini-PC/Raspberry Pi na loja ou escritório) + Cloudflare Tunnel (HTTPS gratuito)**

- **Custo mensal:** **€0** (sem subscrição de servidor, BD ou autenticação).
- **Cartão bancário:** **Não necessário.**
- **Alterações de código:** **Zero.** Preserva 100% das funcionalidades (multi-loja, FEFO, transferências, baixas automáticas, relatórios CSV/PDF, backups SQLite).
- **Acesso público privado:** URL HTTPS automática via Cloudflare Tunnel (ex.: `https://sumos.seudominio.pt` ou túnel rápido para testes), sem abrir portas no router.
- **Baixa automática:** `startExpiryScheduler(db)` corre 24/7 de hora a hora + pode usar `POST /api/internal/expiry-check` como redundância.
- **Backups:** `npm run backup` diário via cron (`VACUUM INTO` + SHA-256 + `PRAGMA integrity_check`) + exportação JSON na UI + cópia externa.

> **Atenção:** Esta opção depende de manter o Mini-PC/servidor ligado. Se precisar que fique online mesmo com todos os computadores das lojas desligados **sem ter um equipamento ligado em casa/loja**, escolha a **Opção 2** ou **Opção 3** abaixo.

### Opção 2 — 100% Cloud, €0 **sem cartão bancário** (exige fase adicional de migração da BD):
**Render Free Web Service (Docker/Express, 512 MB RAM) + Neon Free PostgreSQL (1 GB, permanente, sem expiração) + GitHub Actions / cron-job.org (`POST /api/internal/expiry-check`)**

- **Custo mensal:** **€0**, sem cartão em nenhum dos serviços.
- **Risco de cobrança inesperada:** **Zero** (Render suspende se atingir limite; Neon não cobra sem cartão).
- **Vantagens:** Nunca depende de computador ligado; Neon **não expira em 30 dias** (ao contrário do Render Postgres!) e acorda em milissegundos.
- **Desvantagens / Trabalho necessário:**
  1. Exige migrar a camada `server/db.ts` + queries de `node:sqlite` síncrono para **PostgreSQL assíncrono (`pg`)** (mantendo todo o frontend e regras de negócio intactos).
  2. Render Free adormece após 15 min sem tráfego (primeiro acesso após pausa demora ~1 minuto).
  3. **Backups obrigatórios próprios:** Neon Free não tem backup automático longo — usar `pg_dump` diário via GitHub Actions para armazenamento externo/artefactos privados encriptados.

### Opção 3 — 100% Cloud, €0, **sem reescrever código** (exige verificação com cartão):
**Oracle Cloud Always Free VM (ARM Ampere) + Docker Compose + Caddy (HTTPS automático)**

- **Custo mensal:** **€0** dentro dos limites Always Free (2 OCPUs / 12 GB RAM).
- **Vantagens:** Executa este repositório exato (`Dockerfile` + `docker-compose.yml` + `Caddyfile`) 24/7 com disco SSD persistente e sem cold start.
- **Riscos reais:** Exige cartão para verificação de identidade e pode sofrer reclamação de instância se a utilização média de CPU/RAM/rede ficar abaixo de 15% por 7 dias seguidos.

---

## 4. Variáveis de Ambiente e Gestão de Segredos

Copie `.env.example` para `.env` (nunca faça commit de `.env` — já bloqueado pelo `.gitignore`):

| Variável | Descrição | Exemplo em Produção |
| --- | --- | --- |
| `PORT` | Porta HTTP interna | `3000` |
| `NODE_ENV` | Modo de execução | `production` |
| `DB_PATH` | Caminho persistente da base SQLite | `/app/data/sumos.db` |
| `BACKUP_DIR` | Diretório de backups | `/app/data/backups` |
| `BACKUP_RETENTION_DAYS` | Dias de retenção automática | `14` |
| `TRUST_PROXY` | Proxy reverso confiável | `1` (atrás de Caddy/Cloudflare/Render) |
| `COOKIE_SECURE` | Exige HTTPS para cookies | `true` |
| `COOKIE_SAME_SITE` | Proteção CSRF (`lax` em domínio próprio; `none` só em iframe) | `lax` |
| `CRON_SECRET` | Segredo Bearer para `POST /api/internal/expiry-check` | Gerar com `openssl rand -hex 32` |
| `BOOTSTRAP_ADMIN_EMAIL` | *(Opcional)* Email do 1.º Admin no 1.º arranque | Remover após login |
| `BOOTSTRAP_ADMIN_PASSWORD` | *(Opcional)* Palavra-passe (mín. 10 car.) | Remover após login |

> **Como gerar `CRON_SECRET`:**
> ```bash
> openssl rand -hex 32
> ```

---

## 5. Passo a Passo de Publicação

### A. Preparar o Repositório GitHub (com CI seguro)
1. Crie um repositório **privado** no GitHub (ex.: `gestor-estoque-sumos`).
2. Confirme que `.env` e `data/` **não** estão no commit (`git status`).
3. Envie o código:
   ```bash
   git init
   git add .
   git commit -m "chore: preparar plataforma multi-loja para produção"
   git branch -M main
   git remote add origin https://github.com/SEU-UTILIZADOR/gestor-estoque-sumos.git
   git push -u origin main
   ```
4. O workflow `.github/workflows/ci.yml` executará automaticamente **lint + testes + build** em cada push/PR. Proteja o branch `main` (Settings → Branches → Branch protection rules → Require status checks `verify`) para impedir publicar código não testado.

### B. Publicar com Docker Compose (Opção 1 — Mini-PC ou Opção 3 — Oracle Always Free)
```bash
cp .env.example .env
# Edite .env: defina NODE_ENV=production, COOKIE_SECURE=true, COOKIE_SAME_SITE=lax e CRON_SECRET
docker compose up -d --build
docker compose ps
curl http://localhost:3000/api/health
```
Deve retornar: `{"status":"ok","database":"ok","timestamp":"..."}`.

### C. Expor com HTTPS Gratuito (Cloudflare Tunnel — sem abrir portas)
1. Crie uma conta gratuita na Cloudflare (sem cartão).
2. Instale `cloudflared` no servidor/Mini-PC e autentique: `cloudflared tunnel login`.
3. Crie o túnel e aponte para `http://localhost:3000` seguindo os 3 comandos indicados no painel **Zero Trust → Networks → Tunnels**.
4. Para domínio próprio futuro: basta apontar o hostname (ex.: `sumos.seudominio.pt`) ao túnel ou usar o ficheiro `Caddyfile` incluído.

### D. Primeiro Acesso Seguro
1. Abra a URL pública numa janela anónima.
2. Confirme que aparece a página inicial pública (nenhum dado operacional é exposto).
3. Clique em **Configurar primeira unidade** e crie o primeiro **Administrador da Plataforma** (mín. 10 caracteres).
4. Para adicionar novas lojas: entre na **Consola da Plataforma**, crie a loja e gere um **link de convite copiável** (72 h) para o Administrador daquela unidade. Não existe registo público automático.

---

## 6. Automações em Produção (Baixas Automáticas de Vencidos)

1. **Automático interno (always-on):** `server.ts` inicia `startExpiryScheduler(db)` automaticamente (arranque + a cada 1 hora), respeitando o fuso horário de cada loja (`Europe/Lisbon` por defeito).
2. **Automático externo (redundância ou hosts que adormecem):**
   - Endpoint disponível: `POST https://SUA-URL/api/internal/expiry-check`
   - Header obrigatório: `Authorization: Bearer <CRON_SECRET>`
   - Sem `CRON_SECRET` definido, o endpoint devolve `503` (desativado por segurança). Com token inválido, devolve `401`.
   - **GitHub Actions (incluído):** configure os secrets `APP_URL` e `CRON_SECRET` em *Settings → Secrets and variables → Actions*. O ficheiro `.github/workflows/scheduled-expiry-check.yml` corre todos os dias às `00:15 UTC`. *(Nota: em repos públicos o GitHub desativa schedules após 60 dias sem commits.)*
   - **Alternativa gratuita fiável (cron-job.org):** crie uma tarefa diária POST para `/api/internal/expiry-check` com o mesmo header `Authorization: Bearer ...` (não requer cartão e também acorda serviços Render Free se optar pela Opção 2).

---

## 7. Backups e Recuperação (Obrigatório)

Nunca copie diretamente o ficheiro `.db` com o servidor a escrever em modo WAL. Use os scripts incluídos:

### Backup online seguro + SHA-256 + rotação (14 dias)
```bash
npm run backup
# Ou dentro do Docker:
docker exec gestor-estoque-sumos node scripts/backup-sqlite.mjs
```
Agende no `crontab -e` do servidor (ex.: diariamente às 03:00):
```cron
0 3 * * * docker exec gestor-estoque-sumos node scripts/backup-sqlite.mjs >> /var/log/sumos-backup.log 2>&1
```
Copie periodicamente a pasta `./data/backups/` para armazenamento externo gratuito (ex.: Google Drive, Backblaze B2 free 10 GB ou cópia noutro computador) — não confie apenas no mesmo disco!

### Exportação manual por loja (UI)
- Cada Administrador de Loja pode descarregar e restaurar o backup JSON **isolado apenas da própria unidade** em **Definições**.

### Restauro verificado (parar servidor antes!)
```bash
docker compose stop gestor-sumos
node scripts/restore-sqlite.mjs ./data/backups/sumos-backup-DATA.db.bak --target ./data/sumos.db
docker compose start gestor-sumos
```
O script valida automaticamente o checksum `.sha256`, corre `PRAGMA integrity_check`, guarda uma cópia de segurança da base anterior (`*.pre-restore-*.bak`), limpa ficheiros `-wal`/`-shm` antigos e confirma a integridade da base restaurada.

---

## 8. Fluxo de Atualizações Futuras (Sem Publicar Código Não Testado)

1. Faça alterações num branch de desenvolvimento (`git checkout -b feat/nova-funcionalidade`).
2. Abra um Pull Request para `main` — o GitHub Actions (`ci.yml`) corre `npm run lint`, `npm test` e `npm run build`.
3. Só faça merge após os checks passarem a verde.
4. No servidor, atualize após backup:
   ```bash
   npm run backup
   git pull origin main
   docker compose up -d --build
   ```

---

## 9. Checklist dos 7 Testes Obrigatórios Antes de Abrir às Lojas

- [ ] **Teste 1 — Acesso:** Abrir URL em janela anónima → mostra página inicial/login; `GET /api/bootstrap` devolve `401` sem sessão.
- [ ] **Teste 2 — Multi-loja:** Criar 2 lojas fictícias e utilizadores distintos → confirmar isolamento total de lotes, vendas, perdas e relatórios.
- [ ] **Teste 3 — Persistência:** Registar lotes, fechar navegador e/ou reiniciar contentor (`docker compose restart`) → dados permanecem intactos.
- [ ] **Teste 4 — Operações:** Registar vendas FEFO, transferências bilaterais e devoluções → saldos atualizados sem dupla contagem.
- [ ] **Teste 5 — Baixa automática:** Testar lote vencido via `POST /api/internal/expiry-check` (ou botão em Relatórios → Perdas) → baixa executada uma única vez e listada no relatório de perdas.
- [ ] **Teste 6 — Segurança:** Tentar forjar `tenant_id` ou `x-tenant-id` de outra loja → bloqueado com `403` e registado em `audit_logs`.
- [ ] **Teste 7 — Backup:** Correr `npm run backup` e restaurar num ficheiro temporário com `npm run restore -- <ficheiro> --target /tmp/teste.db` → `integrity_check === "ok"` e dados idênticos.

> **Estado automatizado neste repositório:** Os testes 1–7 acima (incluindo `/api/health`, `CRON_SECRET`, `SameSite=Lax`, isolamento, RBAC, cenários A–F de vencimento e ciclo completo backup/restore com deteção de adulteração SHA-256) são verificados automaticamente por `npm test`.
