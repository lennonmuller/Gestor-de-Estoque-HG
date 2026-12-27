# Gestor de Estoque de Sumos — Aplicação Desktop Windows (Honest Greens · Bairro Azul)

Aplicação desktop **100% offline** para Windows 10 e Windows 11 (x64), criada para apresentar e operar a gestão diária de estoque de sumos (**Cold Pressed**, **Kombucha** e **Shots**) na loja **Honest Greens - Bairro Azul** (Lisboa), sem internet, sem servidores externos, sem terminal e sem custos mensais.

> **Aviso de independência:** Esta ferramenta é uma iniciativa operacional independente e **não** é um produto corporativo oficial da marca Honest Greens. O nome da loja é configurável nas Definições.

---

## O Que Está Incluído

- **Aplicação Desktop (Electron 37 + Node.js 22 nativo + `node:sqlite`):** abre com dois cliques numa janela própria, inicia o backend local exclusivamente em `127.0.0.1` e encerra tudo corretamente ao fechar.
- **Instalador Windows NSIS (`GestorEstoque-HonestGreens-Setup.exe`):** assistente simples, sem exigir privilégios de administrador, cria atalhos no Ambiente de Trabalho e no Menu Iniciar, e **nunca apaga os dados ao desinstalar ou atualizar**.
- **Persistência Segura:** todos os dados ficam em `%APPDATA%\GestorEstoqueHonestGreens\` (base SQLite, backups automáticos + SHA-256, configurações e logs técnicos).
- **100% Offline:** sem Google Fonts externas, sem contas cloud, sem SMTP, sem Docker e sem Node.js instalado manualmente no PC da loja.
- **Funcionalidades Preservadas:** Dashboard, categorias e produtos, lotes e validades FEFO, compras/entradas, vendas diárias por turno, metas inteligentes, empréstimos manuais entre lojas, baixa automática de vencidos, relatório de perdas com estorno auditável, exportação CSV/PDF, histórico e alertas.
- **Modo Demonstração (Bairro Azul):** inclui produtos, lotes, vendas, metas, itens próximos do vencimento e uma perda automática por vencimento claramente marcados como `[Demo]`, com botão seguro (com confirmação) para limpar os dados de demonstração antes da operação real.

---

## Documentação

- **[MANUAL_FUNCIONARIOS.md](./MANUAL_FUNCIONARIOS.md)** — Guia simples em português para instalar, abrir e utilizar no dia a dia (sem termos técnicos).
- **[MANUAL_TECNICO_DESKTOP.md](./MANUAL_TECNICO_DESKTOP.md)** — Arquitetura Electron + `node:sqlite`, geração do `.exe` (via Windows ou GitHub Actions), backups em `%APPDATA%`, restauro e atualizações.

---

## Comandos de Desenvolvimento

| Comando | Descrição |
| --- | --- |
| `npm run dev` | Executa a versão de desenvolvimento (Vite + Express na porta 3000) |
| `npm run lint` | Verificação TypeScript (`tsc --noEmit`) |
| `npm test` | Suite completa de testes (`node:test`) |
| `npm run desktop:icon` | Gera `build/icon.png` e `build/icon.ico` |
| `npm run desktop:build` | Compila frontend (`dist/`) e bundles Electron (`dist-desktop/`) |
| `npm run desktop:start` | Constrói e abre a janela desktop Electron localmente |
| `npm run desktop:pack:win` | Gera `release/GestorEstoque-HonestGreens-Setup.exe` *(executar em Windows x64 ou via GitHub Actions)* |

> **Nota sobre geração do `.exe`:** este repositório foi preparado num ambiente Linux sem Wine/NSIS. O workflow automático **`.github/workflows/build-windows.yml`** compila o instalador real num runner Windows (`windows-latest`) e disponibiliza `GestorEstoque-HonestGreens-Setup.exe` para download.
