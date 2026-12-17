# Arquitetura

Na Vercel (produção):

```
 navegador ──HTTPS──▶ Vercel ──▶ arquivos estáticos (apps/web/dist)
                         └─/api/*──▶ Função Serverless (Fastify) ──▶ PostgreSQL (Neon)
                                          └─ @sgi/core (regras)
```

Em servidor próprio (alternativa): Caddy (HTTPS) → nginx (web) → API Fastify → PostgreSQL.

## Módulos (setores)

O SGI Matias Brasil é dividido em módulos, um por setor (Frota, e depois Administrativo, RH…).
No front, cada módulo é declarado em `apps/web/src/modules.ts` (nome, caminho e menu) e tem as rotas em
`/<módulo>/...`. O menu lateral mostra Início e os setores; o setor aberto mostra as suas telas recuadas, e setores com `soon: true` aparecem como "em breve". A tela de Início (`pages/Inicio.tsx`) tem um cartão por setor.
Usuários, Minha conta, **Minhas tarefas** e **Calendário** ficam fora dos módulos. As tarefas são pessoais: tabelas `personal_tasks`, `routine_items` e `routine_checks`, sempre filtradas por organização **e** usuário. A Frota tem as **Multas** (`pages/Multas.tsx`, API `src/modules/fines.ts`, tabela `traffic_fines`) e o **Checklist periódico** (`pages/Checklist.tsx`, API `src/modules/inspections.ts`, tabelas `inspections` e `inspection_photos`, com as fotos guardadas no próprio banco). O Administrativo tem a tela de Certidões (`pages/Certidoes.tsx`, API `src/modules/certificates.ts`, tabelas `companies` e `certificates`). O **Financeiro** (`pages/Financeiro.tsx`, API `src/modules/finance.ts`, regras em `packages/core/src/financeiro.ts`, tabelas `finance_data`, `finance_accounts` e `finance_daily`) só aparece para o ADMIN (`roles` no `modules.ts`). Na API, cada setor terá os seus arquivos em `src/modules/`
e as suas tabelas, sempre com `organization_id`.

## Decisões

| Tema | Escolha | Por quê |
|---|---|---|
| Linguagem | TypeScript em tudo | Um só idioma no front, na API e nas regras; tipos compartilhados |
| Regras de negócio | Pacote `@sgi/core` puro | Testável sem banco; a mesma lógica pode rodar no navegador ou em um job |
| API | Fastify 5 | Rápido, com plugins maduros (JWT, CORS, rate limit, multipart, helmet) |
| Banco | PostgreSQL 16 + Drizzle ORM | Relacional, transações, migrações SQL versionadas, sem binários externos |
| Front | React + Vite + TanStack Query | Cache e revalidação automática; build estático servido por nginx |
| Autenticação | JWT (Bearer), senha com bcrypt (custo 12) | Simples e suficiente para o sistema web |
| Implantação | Vercel + Neon (Postgres) | Sem servidor para manter; HTTPS, domínio e deploy a cada push. Docker + Caddy como alternativa |

## Multiempresa

Toda tabela de negócio tem `organization_id`, e toda consulta filtra pelo `org` do token.
Hoje existe uma empresa; atender outra é cadastrar uma nova `organization` e seus usuários.

## Perfis de acesso

| Perfil | Pode |
|---|---|
| ADMIN | Tudo, inclusive usuários, parâmetros e auditoria |
| GESTOR | Cadastros, manutenção, documentos, custos, pendências, importações e correção de registros |
| MOTORISTA | Consultar e registrar/encerrar as **próprias** viagens e abastecimentos |
| LEITOR | Somente consulta |

## Dados importados

Cada viagem, abastecimento e checklist guarda o texto original (`plate_raw`, `driver_raw`,
`km_start_raw`…) e o valor normalizado (`vehicle_id`, `driver_id`, `km_start`). Assim:

- uma grafia nova de placa ou motorista pode ser cadastrada como apelido e reprocessada;
- a reimportação é idempotente: a chave `external_key` (hash de saída + placa + motorista)
  atualiza a mesma linha quando a viagem é encerrada depois.

## Fluxo de cálculo

`services/fleet.ts` carrega os dados da empresa, converte para as entradas de `@sgi/core` e chama
`analyzeFleet(dados, parâmetros, período)`. Para o volume atual (centenas a poucos milhares de linhas)
o cálculo completo por requisição leva milissegundos. Se crescer muito, o próximo passo é
filtrar por janela de datas na consulta e/ou guardar o resultado em cache por empresa.

## Auditoria

Toda alteração feita pela API grava em `audit_log` (quem, quando, o quê). Consulta em `GET /api/v1/audit` (ADMIN).

## Fuso horário

Instantes em `timestamptz` (UTC). Horários sem fuso vindos das planilhas são interpretados como
America/Sao_Paulo. Vencimentos e datas de serviço são `date` (sem fuso). "Hoje" e os filtros de período
usam o calendário de São Paulo.

## Leitura automática das CNDs no Drive

Mesmo modelo da sincronização da planilha, com chave própria (`settings.certSyncTokenHash`, gerada em
Administrativo → Certidões → Leitura automática). O script (`apps/web/src/lib/cert-sync-script.ts`) roda todo dia às 7h:
pede as pastas (`GET /certificates/sync/folders`), lista os PDFs e envia nome e link; se a API responder `need`, envia esses
PDFs em base64 e a API lê o texto com `unpdf` (carregado só nessa hora). Só lê o Drive. Gravações entram no `audit_log` sem usuário.

## Leitura automática das multas

Mesmo modelo, chave própria (`settings.finesSyncTokenHash`, gerada em Frota → Multas). O script
(`apps/web/src/lib/fines-sync-script.ts`) roda todo dia às 9h, lê a planilha "Controle de Multas - Frota Matias" e lista os PDFs
da pasta FROTA → MULTAS, e envia tudo em `POST /fines/sync`. A consulta ao DETRAN em si (sexta, 7h40) é uma tarefa agendada
do Claude que usa o Chrome do escritório e escreve na planilha; o SGI não acessa o DETRAN.

## Sincronização automática com a planilha do Google

Em vez de uma conta de serviço do Google, um Apps Script do próprio dono da planilha
**Comando de Bordo - Veículos** empurra os dados.

> **Atenção:** o projeto Apps Script *da planilha* (Extensões → Apps Script) é o sistema do QR Code dos
> veículos e do ponto (`doGet`, `index.html`, gatilhos próprios). Não mexa nele. O script do SGI fica num
> **projeto separado** (script.google.com → Novo projeto) e lê a planilha pelo ID.

1. O ADMIN clica em *Importações → Sincronização automática → Ligar*. A API gera uma chave aleatória
   (`POST /imports/sync/token`) e guarda só o hash sha256 em `organizations.settings.syncTokenHash`.
   A tela monta o script (`apps/web/src/lib/sync-script.ts`) com o endereço da API e a chave.
2. O script é colado num projeto novo e a função `instalarSGI` cria um gatilho a cada hora
   (só remove gatilhos da própria função `enviarParaSGI`). Os registros chegam pelo app do QR Code, que grava
   por script e não dispara onEdit/onChange; por isso o envio é por tempo.
3. A cada gatilho o script exporta a planilha como .xlsx e envia para `POST /imports/comando-bordo/sync`
   com o cabeçalho `X-Sync-Token`. A API usa o mesmo importador do upload manual (idempotente por `external_key`).
4. Se o conteúdo das abas for igual ao último envio (hash em `settings.syncLastHash`), nada é gravado;
   só `syncLastCheckAt` é atualizado. Importações com novidade entram no histórico e no `audit_log` (sem usuário).

As chaves `sync*` de `settings` são internas e não aparecem em `GET /settings`.
Gerar nova chave invalida a anterior; *Desligar* apaga o hash.

## Financeiro: envio da planilha do Mais Controle

A planilha "Mais Controle - Modelo API" (Google Planilhas) é carregada pela API para Relatórios do Mais Controle
(script "carregamento_dados", função `fetchDataFromAPI`). Um segundo arquivo de Apps Script na própria planilha
(`SGI.gs`, gerado em Financeiro → Sincronização, `apps/web/src/lib/fin-sync-script.ts`) lê as 8 abas e envia ao SGI
um JSON comprimido (gzip) em `POST /api/v1/finance/sync`, com a chave no cabeçalho `X-Sync-Token`
(hash em `settings.finSyncTokenHash`). Gatilhos: dias úteis às 7h, 10h e 16h (Brasília).
Com `SGI_ATUALIZAR_DO_MAIS_CONTROLE = true` (só depois de contratar o plano horário da API), o script roda
`fetchDataFromAPI` antes de enviar.

**Importação manual** (Financeiro → Importação, `POST /finance/import`, vários arquivos de uma vez): a mesma planilha
baixada em .xlsx ou os relatórios "Financeiro - Pagamentos" e "Financeiro - Recebimentos" do Mais Controle. O de
Recebimentos vem com prefixo nas marcas do XML (`<x:workbook>`), que o ExcelJS não lê: o navegador reescreve o arquivo
sem o prefixo (JSZip, `normalizeXlsx`) e tenta de novo. O navegador lê o .xlsx (ExcelJS, carregado só nessa hora,
`apps/web/src/lib/fin-import.ts`) e envia as linhas em JSON comprimido: o .xlsx completo pode passar do limite da Vercel.

**Banco** (`services/finance-store.ts`): cada parcela é uma linha de `finance_records` (tipo PAGAR/RECEBER, chave única
por organização). Importar de novo insere o que é novo, atualiza o que mudou (hash) e não regrava o que é igual.
A planilha completa (envio automático ou importação) marca `removed_at` no que não veio mais (fica guardado, fora dos
cálculos); o relatório só acrescenta e atualiza. Abas de referência (Obras, Itens Orçamento, Cronograma, Propostas)
ficam em `finance_tabs`. O histórico das importações fica em `imports` (tipos `FIN_SYNC`, `FIN_PLANILHA`, `FIN_RELATORIO`, `FIN_RECEBIMENTOS`).
`finance_data` guarda o painel calculado (`result`), recalculado quando muda o dia, a tabela Contas × Empresa
(`finance_accounts`) ou os dados. Cada cálculo grava o resumo do dia em `finance_daily` (cópia datada dos indicadores).
Envios antigos guardados inteiros em `finance_data.raw` são convertidos em registros na primeira abertura.
Limite do corpo: 10 MB na API e 4,5 MB na Vercel; o envio comprimido fica bem abaixo disso.
