# SGI Matias Brasil — guia para o Claude

Sistema de Gestão Interno da Matias Brasil Engenharia, organizado em **módulos por setor**.
Hoje existem os módulos **Frota** (5 veículos, sendo o Virtus da diretoria sem controle de uso: no painel só com os documentos; ~8 motoristas; inclui o Checklist periódico quinzenal com fotos, `pages/Checklist.tsx`, e as Multas do DETRAN SC, `pages/Multas.tsx`) **Administrativo** (Certidões/CNDs da Matias 26 e Matias 44, `pages/Certidoes.tsx`) e **Financeiro** (só ADMIN; contas a pagar/receber,
fluxo de caixa e obras a partir da planilha "Mais Controle - Modelo API", `pages/Financeiro.tsx`); virão RH e outros.
O repositório e o projeto Vercel ainda se chamam `sgi-frota` (nome antigo).
Nasceu do artefato "SGI Frota Matias" (página única no Claude); `legacy/` guarda o original e o snapshot de dados.
Produção: https://sgi-frota.vercel.app (projeto Vercel `sgi-frota`, conta `adm-mbcommit`).

O usuário não é programador: explique em português simples, passo a passo, e diga onde clicar.
Interface, mensagens, documentação e commits em **português**; identificadores de código em inglês.

## Estrutura

- `packages/core` — regras de negócio puras (sem I/O). Toda regra de cálculo fica aqui.
  `test/parity.test.ts` compara com o `compute()` do artefato original: não quebre sem documentar.
- `apps/api` — Fastify 5 + PostgreSQL (Drizzle ORM), JWT, rotas em `src/modules/`, importadores em `src/importers/`.
  `src/vercel.ts` adapta a API para Função Serverless; `api/index.mjs` (raiz) aponta para o build.
- `apps/web` — React 18 + Vite + TanStack Query. Telas em `src/pages/`, componentes em `src/components/ui.tsx`.
  Módulos (setores) e seus menus em `src/modules.ts`; rotas de cada módulo em `/<módulo>/...` (`main.tsx`).
  Usuários, Minha conta, Minhas tarefas (`pages/Tarefas.tsx`, pessoal de cada usuário) e Calendário
  (`pages/Calendario.tsx`: feriados de `@sgi/core` + tabelas `birthdays` e `appointments`) ficam fora dos módulos.
  O visual segue a identidade da Matias (vermelho e cinza do logo, grafite; fontes Barlow), com tema claro/escuro: tokens em `src/styles.css`.
- `docs/` — ARQUITETURA, REGRAS-DE-NEGOCIO (parâmetros e paridade), DEPLOY, API, ROADMAP. Atualize junto com o código.
- `infra/` — alternativa Docker + Caddy (não usada em produção).

## Comandos

```bash
npm install
npm run build -w @sgi/core        # a API e os testes importam o core compilado
npm run typecheck
npm test                          # testes da API só rodam com TEST_DATABASE_URL
TEST_DATABASE_URL=postgres://sgi:sgi@localhost:5432/sgi_frota_test npm test
npm run dev                       # API :3333 + web :5173 (precisa de apps/api/.env, ver .env.example)
npm run db:migrate && npm run db:seed
```

Neste ambiente de nuvem há PostgreSQL 16 local, mas ele pode parar entre comandos:
`service postgresql start` antes de usar. Usuário/senha locais `sgi`/`sgi`; bancos `sgi_frota` e `sgi_frota_test`
(recrie com `su postgres -c "psql -c 'CREATE DATABASE ... OWNER sgi'"` se não existirem).

## Banco e migrações

- Mudou `apps/api/src/db/schema.ts`? Gere a migração: `cd apps/api && npx drizzle-kit generate --name <nome>` e commite `drizzle/`.
- Toda tabela de negócio tem `organization_id`; toda consulta filtra por `req.user.org`.
- Dados importados guardam o texto original (`*_raw`) e o valor normalizado; reimportação é idempotente por `external_key`.
- Instantes em `timestamptz` (UTC); datas de calendário em `date` (string `YYYY-MM-DD`). Hora sem fuso das planilhas = America/Sao_Paulo.
- Alterações via API gravam em `audit_log` (`services/audit.ts`). Mantenha isso em rotas novas.

## Publicação (Vercel)

- Push na `main` → deploy de produção automático. Branches/PRs → deploy de preview (não mexe no banco).
- `scripts/vercel-build.mjs`: compila tudo; em produção aplica migrações e roda o seed usando `DATABASE_URL_UNPOOLED`.
- Variáveis no projeto: `DATABASE_URL*` (Neon), `JWT_SECRET`, `SEED_ADMIN_EMAIL`.
- **Cuidado:** se `SEED_ADMIN_PASSWORD` estiver definida, *todo* deploy redefine a senha do administrador para esse valor.
  Ela deve ficar **removida**; só use temporariamente para recuperar acesso, e apague depois.
- Mudanças grandes: branch + pull request, para o usuário testar no link de preview antes.
- Previews não aplicam migrações: telas que dependem de tabela nova só funcionam depois de publicar.
- Esta sessão não acessa `*.vercel.app`; para verificar um deploy use a API da Vercel (estado e logs) e peça print ao usuário.

## Perfis

ADMIN (tudo, usuários, parâmetros, auditoria) · GESTOR (cadastros, manutenção, custos, importações, correções) ·
MOTORISTA (só as próprias viagens/abastecimentos) · LEITOR (consulta). Use `app.requireRole(...)` nas rotas
e `can(...)` no front.

## Fontes de dados

- O **SGI é o sistema oficial** da frota. A planilha "Gestão Frota MATIAS" deixou de ser usada (17/11/2026); os dados úteis
  dela foram gravados pela migração `0006_dados_planilha_gestao` (base das revisões, histórico, modelos).
- Continua entrando sozinho: Comando de Bordo (sincronização) e Multas (planilha "Controle de Multas - Frota Matias", atualizada pela consulta semanal ao DETRAN). Importação manual: Chronos e **Mais Controle**
  (relatório Pagamentos → Custos da Frota, sem combustível; ver REGRAS-DE-NEGOCIO).

## Próximos passos (docs/ROADMAP.md)

Não proponha app do motorista: o usuário decidiu manter o formulário do Comando de Bordo.

1. ~~Telas de troca de senha (própria) e de parâmetros~~ (feito: Minha conta e Gestão → Parâmetros).
2. ~~Sincronização automática com a planilha do Google Drive~~ (feito: Importações → Sincronização automática).
3. Alertas por e-mail/WhatsApp; anexos (NF, CRLV); relatórios PDF/Excel.
