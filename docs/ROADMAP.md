# Roadmap

O sistema passou a se chamar **SGI Matias Brasil**, com um módulo por setor. Frota é o primeiro.

## Fase 1 — Base (esta entrega)
- [x] Regras do artefato portadas para `@sgi/core`, com teste de paridade
- [x] Banco PostgreSQL com histórico, auditoria e multiempresa
- [x] API com login, perfis e todas as telas do artefato
- [x] Importação das planilhas do Comando de Bordo e do Chronos
- [x] Implantação na Vercel (front + API serverless + Neon) e alternativa com Docker

## Fase 2 — Colocar no ar
- [ ] Criar o projeto na Vercel, conectar o Neon e publicar (docs/DEPLOY.md)
- [ ] Criar usuários dos gestores; trocar a senha do admin
- [ ] Resolver as pendências herdadas (datas reais dos documentos, CNH, revisão da Saveiro 55…)
- [x] Tela de parâmetros (Gestão → Parâmetros; só o ADMIN altera) e de troca de senha (Minha conta)

## Fase 3 — Automação dos dados
- [x] Sincronização automática com a planilha do Google Drive: um Apps Script na planilha envia o .xlsx ao SGI
      a cada hora (Importações → Sincronização automática). Ver ARQUITETURA.md.
- [ ] Importação do Chronos pela API do rastreador, se disponível
- [ ] Reprocessar registros quando um apelido de placa/motorista for cadastrado

## Fora dos planos
- App do motorista no celular: **não será feito** (decisão do usuário). Os motoristas continuam usando o
  formulário do Comando de Bordo, que chega ao SGI pela sincronização automática.

## Fase 4 — Gestão
- [x] Checklist periódico (quinzenal) dos veículos com fotos, feito pela administração; problema vira pendência
- [x] Custos da frota importados do Mais Controle (relatório Pagamentos)
- [ ] Integração automática com o Mais Controle (se tiverem API)
- [x] Alertas das próximas revisões na tela de Manutenção, no Calendário (🔧) e no Início
- [ ] Alertas por e-mail/WhatsApp (manutenção, documentos, CNH, excesso de velocidade)
- [x] Links dos PDFs dos documentos (CRLV 2026 dos 4 veículos já ligados ao Google Drive) e vencimentos dos CRLVs 2026 (tela Veículos)
- [ ] Anexos (NF, CRLV, apólice) guardados no próprio SGI (hoje ficam no Drive)
- [ ] Relatórios em PDF/Excel por período, veículo e motorista
- [ ] Recuperação de senha por e-mail; autenticação em dois fatores para administradores

## Outros setores (módulos do SGI Matias Brasil)
- [x] Nome SGI Matias Brasil, tela de Início com os setores e Frota como setor (telas em `/frota/...`)
- [x] RH aparece como "em breve"
- [x] Minhas tarefas (fora dos setores): caderno pessoal com Em andamento / A fazer / Aguardando / Feitas, pesquisa, pessoa, prazo e rotina diária; colar uma lista inteira de uma vez
- [x] Calendário (fora dos setores): feriados nacionais calculados, aniversários da equipe (importa .xlsx), compromissos (clicar no dia; pessoais ou da equipe) e lembretes no Início
- [x] Administrativo: Certidões (CNDs) da Matias 26 e da Matias 44, com quadro, alertas antes de vencer (menu, Início) e links dos PDFs no Drive
- [x] Administrativo: leitura automática das CNDs na pasta do Drive (Apps Script diário, chave própria)
- [x] Frota: Multas (DETRAN SC) com prazos de defesa e boleto, andamento, condutor, PDFs no Drive e leitura automática da planilha de controle
- [ ] Frota: lançar a multa paga em Custos (categoria Multa) a partir da tela de Multas
- [ ] Administrativo: alerta das CNDs por e-mail; outros controles do setor (levantar com o usuário)
- [ ] RH: levantar com o usuário o que o setor precisa
- [x] Financeiro (só ADMIN): painel com a pagar (agenda de terças e quintas, mês a mês, fornecedores vencidos), a receber,
      fluxo de caixa de 12 meses, pago × recebido de 24 meses, saúde das obras e propostas; filtro por empresa
- [x] Financeiro: envio automático da planilha "Mais Controle - Modelo API" (Apps Script, dias úteis 7h/10h/16h)
- [x] Financeiro: tela Contas × Empresa (definir a empresa das contas "A identificar")
- [x] Financeiro: importação manual (planilha .xlsx ou relatório "Financeiro - Pagamentos"), parcelas guardadas no banco sem duplicar
- [x] Financeiro: painel com os indicadores do Resumo Executivo da planilha e filtro de período com calendário
- [ ] Financeiro: contratar o plano horário da API do Mais Controle e ligar `SGI_ATUALIZAR_DO_MAIS_CONTROLE` no script
- [ ] Financeiro: alertas (vencido novo, obra acima do orçado, cliente atrasado); comparação entre dias (Mudanças)
- [ ] Financeiro v2: ciclo medição → faturamento → recebimento; previsão de entradas com o "a faturar"; resultado por empresa
- [ ] Permissões por módulo (quem vê cada setor)
