# Regras de negócio

Implementadas em `packages/core`. Os parâmetros (tabela abaixo) ficam em `organizations.settings`
e podem ser alterados pelo administrador em `PUT /api/v1/settings`.

| Parâmetro | Padrão | Uso |
|---|---|---|
| `empresa` | Matias Brasil | Só registros com esta empresa entram nos cálculos |
| `win` | 15.000 km | Faixa aceita em torno do km de referência do veículo |
| `maxTrip` | 2.500 km | Km máximo plausível em uma viagem |
| `tripH` | 24 h | Duração máxima plausível de uma viagem |
| `jump` | 5 km | Salto máximo entre o km final de uma viagem e o inicial da próxima |
| `maxL` | 80 L | Litros máximos em um abastecimento |
| `pMin`–`pMax` | R$ 4–10 | Faixa plausível de preço por litro |
| `kmlMin`–`kmlMax` | 5–20 km/L | Faixa plausível de consumo |
| `speed` | 100 km/h | Limite para contar excesso de velocidade |
| `kmAlert` | 1.500 km | Manutenção entra em ATENÇÃO (1º aviso: 🟡 agendar) |
| `kmAlert2` | 1.000 km | 2º aviso: 🟠 confirmar agendamento |
| `kmAlert3` | 500 km | 3º aviso: 🔴 urgente |
| `dayAlert` | 30 dias | Manutenção entra em ATENÇÃO (por data ou pela previsão de uso) |
| `docDays` | 60 dias | Documentos e CNH entram em PRÓXIMO |
| `paceDays` | 60 dias | Janela do ritmo de uso (km/dia) |

## Viagens

Processadas em ordem cronológica.

- **Início válido**: empresa própria, km inicial > 0 e a até `win` do km de referência.
- **Viagem válida** (entra nos km): início válido, km final presente, 0 ≤ km rodados ≤ `maxTrip`, km final na faixa.
- **Salto de odômetro**: km inicial − maior km final válido anterior do veículo; alerta se |salto| > `jump`.
- **Km atual do veículo**: maior entre os km finais válidos e os km iniciais com início válido.
- **Ritmo de uso**: soma dos km válidos nos últimos `paceDays` dias ÷ `paceDays`.
- **Km rodados por mês** (Painel, `monthlyKm`): soma dos km das viagens válidas da empresa pelo mês do início da
  viagem (horário de Brasília), por veículo; do primeiro mês com viagem válida até o mês atual, no máximo 12 meses.
- **Problemas** sinalizados: outra empresa, placa desconhecida, km inicial inválido/zerado/fora da faixa,
  viagem não encerrada, km final inválido/menor/fora da faixa, km acima do plausível, duração acima do limite, salto.

## Abastecimentos

- **Preço/L** = valor total ÷ litros.
- **Válido**: empresa própria, placa conhecida, litros em (0, `maxL`], preço/L na faixa, km na faixa.
- **Consumo**: km desde o abastecimento válido anterior ÷ litros, só quando o tanque foi completado.
- Consumo do veículo no período = Σ km ÷ Σ litros dos abastecimentos com consumo calculado.

## Velocidade

Eventos do Chronos com velocidade máxima > `speed`. O motorista é o da viagem da empresa em andamento
naquele horário (saída ≤ evento ≤ chegada; viagem sem chegada vale por 24 h).

## Uso dos veículos (rastreador)

Tela Frota → Uso dos veículos (`analyzeUsage` em `packages/core/src/usage.ts`), a partir do relatório
"Períodos de utilização (BDV)" do Chronos. Cada linha = um período de motor ligado ("viagem do rastreador").
A importação guarda também a coluna de distância (`distance_km`); reimportar o mesmo arquivo completa o km
de linhas antigas, sem duplicar.

- **Fora do expediente**: viagem iniciada antes de `workStart` (6,5 = 06h30), a partir de `workEnd`
  (19,5 = 19h30) ou no sábado/domingo. Horários em Gestão → Parâmetros.
- **Velocidade**: conta acima de `speed` (parâmetro), de 120 e de 140 km/h.
- **Parada**: intervalo entre o fim de uma viagem e o início da próxima no **mesmo dia**, no endereço final
  da viagem; dividida em horas dentro e fora do expediente. Parada longa = 3 h ou mais fora da base.
- **Pernoite**: a última viagem do dia termina fora da base e a próxima começa em outro dia; conta uma noite
  por dia de calendário. Base = endereço que contém "Brasília, 201" ou "Rua Brasília, São Cristóvão" (sem acento/maiúsculas; `USAGE_BASE`).
- **Dias úteis parado**: segunda a sexta do período sem nenhuma viagem (feriados não são descontados).
- O relatório não identifica o motorista.

## Manutenção

Para cada item do plano: próxima = último km + intervalo km; vencimento = última data + intervalo em meses.

| Status | Quando |
|---|---|
| CONFIRMAR | O último serviço ainda não foi confirmado |
| SEM DADO | Não há intervalo/último serviço suficiente para calcular |
| VENCIDO | Km restante < 0 ou vencimento passou |
| ATENÇÃO | Km restante ≤ `kmAlert`, ou faltam ≤ `dayAlert` dias, ou a previsão pelo ritmo de uso é ≤ `dayAlert` dias |
| OK | Nenhum dos anteriores |

Registrar um serviço (`POST /maintenance/plan/:id/records`) grava o histórico, atualiza último km/data,
tira o CONFIRMAR e, se houver valor, lança o custo em Custos.

### Agenda das revisões (alertas)

`@sgi/core` → `maintenance.ts`:
- **Data esperada** de cada item = a mais cedo entre a data limite (última data + meses) e a data em que o veículo
  deve chegar ao km da próxima pelo ritmo de uso (`forecastDays`). Km já ultrapassado = hoje.
- Itens do mesmo veículo com a mesma situação, km e data vencem juntos e aparecem num só alerta (`groupDue`). Na tela,
  itens com a mesma situação e o mesmo km da próxima também se juntam, mesmo que só alguns vençam por data (vale a mais cedo).
- Itens sem km/data da última vez (SEM DADO) não geram alerta; a tela de Manutenção lista esses itens e permite
  informar a última revisão de vários de uma vez. Também é possível copiar o plano de outro veículo
  (`POST /maintenance/plan/copy`).
- **Serviços já feitos** (`GET /maintenance/hints`): custos da categoria Manutenção (tela Custos) e observações do
  checklist dos motoristas que citam serviço, ainda sem registro no histórico. Custos do mesmo veículo e dia viram uma
  sugestão; o km é estimado pelas viagens do dia (`kmOnDate`). "Lançar no plano" grava no histórico ligado ao custo
  (sem duplicar o valor); "Não é revisão" tira da lista.
- Um serviço lançado só recomeça o prazo do item se for **mais recente** que o último registrado; senão fica só no histórico.
- **Planilha Gestão Frota** — deixou de ser usada em 17/11/2026; os dados dela já foram gravados (migração 0006). O botão
  de importação continua disponível (`POST /imports/gestao-frota`, em Manutenção): a aba *Manutencoes* traz o km da
  **próxima revisão** de cada veículo, que vira a base dos itens de revisão do plano (Revisão geral, Troca do óleo,
  Filtro do óleo: último km = próxima − intervalo; data = a da linha ou a revisão mais recente da aba *Custos*).
  A aba *Custos* entra em Custos sem duplicar (veículo, data e descrição) e as revisões viram registros no histórico.
- **Avisos por km em degraus** (`kmAlertLevel`): faltando ≤ `kmAlert`, ≤ `kmAlert2` e ≤ `kmAlert3` km o alerta muda de
  nível (🟡 → 🟠 → 🔴); os três valores são ajustáveis em Parâmetros e precisam ir diminuindo.
- Na tela, os itens CONFIRMAR ficam num cartão por veículo ("Para conferir"), separados dos alertas; o histórico
  mostra uma linha por visita à oficina (veículo + dia), com os itens feitos.
- As revisões previstas aparecem no Calendário (🔧; vencidas no dia de hoje) e o Início mostra vencidas, perto de
  vencer e para conferir.

## Custos vindos do Mais Controle

`@sgi/core` → `maiscontrole.ts` + `importers/maiscontrole.ts` (Importações → Mais Controle):
- Relatório **Pagamentos** (Excel). Só a categoria Frota; **combustível fica de fora** (já vem do Comando de Bordo).
- Uma linha de custo por **parcela**, na data de competência; reimportar não duplica (`costs.external_key`).
- Veículo pela placa (inclusive erros como QIX9C75/MFS7392) ou pelo nome ("Saveiro 21", "Uno", "saveiro obras" = 55,
  "saveiro escritório" = 75). Sem veículo identificado (pedágio, seguro de mais de um carro) = custo da frota.
- Categoria pelo texto (revisão → Manutenção; conserto/vidro/lâmpada → Conserto; seguro, IPVA, pedágio, lavação…).
- Custos de outra fonte que são o **mesmo serviço** (mesmo veículo, até 3 dias, mesmo total ou ambos de manutenção)
  são substituídos; o histórico de manutenção passa a apontar para o custo do Mais Controle.
- Revisões com número na descrição ("2ª revisão") sugerem km = número × 10.000 ao lançar no plano.

## Documentos e CNH

Próximo vencimento = menor data entre CRLV, IPVA, licenciamento e seguro.
ATRASADO se já passou; PRÓXIMO se faltam ≤ `docDays` dias; OK caso contrário. A CNH segue a mesma regra.
Cada documento também tem a sua situação própria (mostrada em Frota → Veículos → Documentos, com 📄 para o PDF no Drive).

**Vencimento do CRLV (SC):** o CRLV não traz data de vencimento impressa; vale até o prazo do licenciamento do ano
seguinte, que segue o final da placa: IPVA (cota única) no último dia do mês do final da placa (final 1 = janeiro…
final 0 = outubro) e licenciamento dois meses depois (final 1 = 31/03, final 2 = 30/04, final 5 = 31/07).
A migração `0016_crlvs_2026` gravou assim as datas dos CRLVs 2026 (pasta dos CRLVs no Drive). Confira quando o
Detran-SC publicar o calendário oficial e marque "Datas conferidas".

**Seguro:** a data é o fim da vigência da apólice; seguradora e número da apólice aparecem no cartão do veículo.
Documentos sem vencimento (contrato de alienação/financiamento) guardam só o link do PDF (`links.alienation`).

**Veículo só de documentos (sem controle de uso):** no cadastro, "Controle de uso" desmarcado (`vehicles.usage_control`
= false). O veículo continua no painel (cartão só com a situação dos documentos), em Documentos e em Multas,
mas fica fora de km, consumo, revisões por km, gráficos, quadro comparativo e checklist periódico.
Os documentos vencidos ou a vencer de **todos** os veículos aparecem em "Ações necessárias" no painel. É o caso do **Virtus (TPQ6B05)**, que fica com o diretor e não usa o Comando de Bordo;
a migração `0024_virtus_documentos` o cadastrou com CRLV 2026, apólice Zurich 1399331 (vigência até 15/07/2027)
e contrato de alienação fiduciária (Porto Seguro Consórcios), todos com link para o PDF no Drive.

## Checklist periódico (vistoria com fotos)

Feito pela administração no SGI (Frota → Checklist periódico); **não** é o checklist diário dos motoristas,
que continua vindo do Comando de Bordo (tabela `checklists`). Tabelas `inspections` e `inspection_photos`.
Regra em `packages/core/src/inspections.ts`:

- Prazo: a cada `inspectionDays` dias (padrão **15**, quinzenal) contados da data da última vistoria do veículo;
  aviso `inspectionAlertDays` dias antes (padrão **3**). Situação: `EM_DIA`, `VENCENDO`, `ATRASADO` ou `NUNCA`.
  Os dois parâmetros ficam em Gestão → Parâmetros. Veículos com status INATIVO não entram no quadro.
- Itens padrão (`INSPECTION_ITEMS`; sem o grupo Motor, que o usuário não confere), cada um com OK / Atenção / Problema / Não tem. Problema exige descrição
  e abre uma **Pendência** do veículo (`tasks`); editar o checklist só abre pendência para problema novo.
- Fotos pedidas (`INSPECTION_PHOTOS`): frente, traseira, laterais, painel e os 4 pneus (obrigatórias, mas a tela deixa salvar
  sem, avisando), interior e outras (opcionais). O navegador reduz cada foto (lado maior 1600 px, JPEG 80%,
  ~200–400 KB) e envia uma por vez; ficam no banco (`bytea`). Estimativa: 4 veículos × 2 por mês × 6 fotos
  ≈ 25 MB/mês no Neon.
- Perfis: ADMIN e GESTOR fazem, editam e excluem; LEITOR consulta; MOTORISTA não vê.

## Multas de trânsito (Frota → Multas)

Tabela `traffic_fines`, uma linha por **número do auto**. Regras em `packages/core/src/fines.ts`.

- Origem: uma tarefa agendada do Claude consulta o DETRAN SC **toda sexta às 7h40** (no Chrome do computador do escritório),
  atualiza a planilha **Controle de Multas - Frota Matias** (Drive, FROTA → MULTAS) e salva os PDFs na mesma pasta,
  com o nome `PLACA - Nº AUTO - auto.pdf` / `boleto.pdf`. Um Apps Script (gerado na tela, chave `settings.finesSyncTokenHash`)
  manda a planilha e a lista de PDFs ao SGI todo dia às 9h. Primeira carga (consulta de 08/12/2026) na migração `0022_multas_detran_08_12`.
- Campos do DETRAN (descrição, local, data, valores, situação no DETRAN, prazos, boleto) **seguem a planilha**. O andamento
  (`status`: Em aberto, Condutor indicado, Em recurso, A pagar, Paga, Cancelada), o condutor e as observações são do SGI e
  não são sobrescritos, com duas exceções: boleto novo numa multa "Em aberto" → **A pagar**; planilha diz "Baixada/paga"
  (a multa sumiu do DETRAN) → **Paga**. Multa nova entra com o andamento tirado do "Status interno" da planilha.
- Situação (`fineSituation`): encerrada (Paga/Cancelada) = OK. Com boleto, conta o **vencimento do boleto**; sem boleto, o
  **limite para defesa/indicação do condutor**. Prazo passou = VENCIDO (exceto sem boleto com condutor indicado ou recurso:
  "Aguardando o DETRAN"); até **15 dias** = ATENCAO; sem prazo = "Aguardando boleto".
- O vencimento do boleto é o **do boleto atual**: quando o DETRAN reemite um boleto vencido, vale a nova data (o "Venc. Original"
  impresso no boleto não conta). Ex.: Uno 55240047N, reemitido em 08/12/2026 para 04/01/2027 (migração `0023_boleto_uno_reemitido`).
- "Valor em aberto" soma o valor do boleto, ou o da multa quando ainda não há boleto.
- Perfis: ADMIN e GESTOR alteram; LEITOR consulta; MOTORISTA não vê. A leitura automática só o ADMIN liga.

## Certidões (CNDs) — Administrativo

Uma certidão vigente por tipo e empresa (tabela `certificates`; renovar = atualizar a linha, o histórico fica em `audit_log`).
Regra em `packages/core/src/certificates.ts` (`certificateStatus`):
VENCIDO se o vencimento já passou; ATENÇÃO se faltam ≤ dias de alerta; OK caso contrário; SEM DADO sem vencimento.

| Tipo | Órgão | Validade habitual | Alerta padrão |
|---|---|---|---|
| Federal | Receita Federal / PGFN | 180 dias | 30 dias antes |
| Estadual | SEF/SC | 180 dias | 30 dias antes |
| Municipal | Prefeitura de Lages | 30 dias | 10 dias antes |
| FGTS | Caixa (CRF) | 30 dias | 7 dias antes |
| Trabalhista | TST (CNDT) | 180 dias | 30 dias antes |
| Falência | TJSC | 90 dias (sem data impressa) | 15 dias antes |

O alerta de cada certidão pode ser mudado na tela (campo "Avisar quantos dias antes"). Sem vencimento informado,
o vencimento é a emissão + validade habitual e aparece como "(estimado)" — caso da falência do TJSC, que só informa
90 dias de autenticidade. A carga inicial (migração `0010_certidoes`) veio da pasta do Drive "DOCUMENTOS P/ LICITAÇÕES"
(subpastas Matias 26 e Matias 44), lida em 19/11/2026. As empresas Santos (Santos 47 e Santos 50) não entram no controle,
por decisão do usuário; se um dia precisar, cadastre-as em "Nova empresa".

**Leitura automática do Drive** (`parseCertificateName` e `parseCertificateText` no core): todo dia às 7h um Apps Script
lista os PDFs da pasta de cada empresa. Tipo e validade vêm do nome do arquivo (`CND FGTS - VAL 22.11.26.pdf`;
ano com 2 dígitos = 20xx). Sem data no nome (falência), a API lê o texto do PDF: "Válida até", "Validade: x a y" (FGTS),
"Número Validade N data" (Lages); emissão em "emitida às … de", "Emissão", "Data:". Entre vários arquivos do mesmo tipo
vale o de vencimento mais tarde, e só substitui o SGI se vencer **depois** do que já está gravado (um arquivo antigo
esquecido na pasta não desfaz uma renovação). Arquivos que não são CND (balanço, cartão CNPJ) são ignorados.

## Financeiro (planilha do Mais Controle)

Regras em `packages/core/src/financeiro.ts`, portadas do `painel_data.py` validado com a usuária em dez/2026
(teste `packages/core/test/financeiro.test.ts`). Data-base = hoje (São Paulo).

- **A pagar em aberto**: linhas de Lançamentos cuja chave (`id_lancamento`, `numero_parcela`) não está em Pagamentos.
  Há rateio: o mesmo lançamento aparece em várias linhas (uma por obra/item) e todas contam.
- **A receber em aberto**: Faturamentos cuja chave (`id_faturamento`, `numero_parcela`) não está em Recebimentos.
- **Situação**: Vencido (vencimento antes da data-base), Vence hoje, A vencer. "Vencido" nos totais e na coluna
  "Vencido" das tabelas mês a mês inclui o que vence hoje.
- **Agenda (pagamentos às terças e quintas)**: cada parcela vai para a terça ou quinta anterior ao vencimento
  (recuo dom 3, seg 4, ter 0, qua 1, qui 0, sex 1, sáb 2); o que cairia antes da data-base vai para a data-base.
- **Empresa pela conta bancária**: Banco Unicred e contas com "Matias 26" → Matias 26; Banco Sicoob Empreendimentos e
  contas com "Matias 44" → Matias 44; contas com "Diego" → Diego Rafael Brasil; demais → **A identificar**.
  A tela Contas × Empresa grava outra empresa para a conta (`finance_accounts`), que vence a regra.
- **Tipo de fornecedor**: Empreiteiro = categoria com "Mão de Obra" ou "Funcionários Obra" e parcela ≥ R$ 200;
  Material = categoria de materiais; Outros.
- **Forma de pagamento** da parcela em aberto: a do último pagamento do mesmo lançamento; sem nenhum, "Cartão de
  crédito" se a conta é de cartão, senão "Não informada".
- **Fluxo de caixa**: a receber (entradas) e a pagar (saídas) em aberto por mês de vencimento, "Em atraso" (antes do
  mês corrente) + 12 meses. Só o que já está lançado: o "a faturar" das obras não entra.
- **Obras**: orçado = soma das linhas "Etapa" de Itens Orçamento (custo e preço); comprometido = pago + a pagar da obra;
  a faturar = preço − faturado; etapas atrasadas = etapas do Cronograma com fim planejado antes da data-base e sem fim
  realizado. Lista as obras em andamento ou a iniciar e as demais com contas em aberto; obras "[Obra Modelo]" ficam fora.
- **Parcelas guardadas sem duplicar**: cada linha de Lançamentos vira uma parcela, com a baixa da linha de Pagamentos do
  mesmo (lançamento, parcela), de preferência da mesma obra; pagamentos sem linha em Lançamentos entram como parcelas
  pagas. A chave da parcela a pagar é o conteúdo (fornecedor, descrição, documento, vencimento, valor e obra), igual
  na planilha da API e no relatório "Financeiro - Pagamentos" (que não traz o id do lançamento): importar os dois não
  duplica. Linhas idênticas (rateio igual) recebem #2, #3… A receber: chave = id do faturamento + parcela.
  Se o vencimento ou o valor de uma parcela mudar, a chave muda: a parcela antiga sai no próximo envio completo da
  planilha (o relatório sozinho não remove nada).
- **Relatório "Financeiro - Pagamentos"**: com Data de Pagamento → paga (valor pago = Valor Total Pago); obra "-" = sem obra.
- **Relatório "Financeiro - Recebimentos"**: com Data de Recebimento (ou Recebido = Sim) → recebida (valor = Total Recebido);
  obra "-" = sem obra. Não traz o id do faturamento: a chave é cliente + documento (sem zeros à esquerda) + vencimento +
  valor + obra (`recKeyBase`), e a parcela que já veio da planilha da API com a mesma chave é atualizada, sem duplicar.
  Como o de Pagamentos, só acrescenta e atualiza.
- **Datas e números da planilha**: aceita `AAAA-MM-DD` e `DD/MM/AAAA`; números `1500`, `167591,23` ou `1.234,56`.

Números de referência do relatório de 03/12/2026 (para conferir o primeiro envio): a pagar em aberto R$ 6.088.956,88
(1.484 parcelas); vencido R$ 269.399,15 (203 parcelas); a receber R$ 1.211.937,88 (R$ 230.758,01 vencido);
6 obras com custo acima do orçado.

### Painel (Resumo Executivo)

Mesmos quadros da aba "Resumo Executivo" da planilha de análise, filtrados por **empresa** e **período de vencimento**
(barra flutuante no topo; o período fica guardado no navegador). Período padrão: da parcela vencida mais antiga até o fim
do 6º mês seguinte. Parcela sem vencimento conta como vencendo hoje.

- **Números-chave** (`keyIndicators`): total em aberto no período; vencido (antes de hoje), dos quais em conta de cartão;
  vence hoje; próximos 7 e 30 dias (sem hoje); média mensal paga (3 últimos meses fechados); pago e juros/multas pagos nos
  meses do período; a receber no período (e vencido).
- **Calendário mensal por conta** (`monthlyByAccount`): linha "Vencido" + um mês por linha; colunas = as 5 contas de maior
  valor no período (contas com "cartão" somam em "Cartões"), "Outras", total, acumulado e % da média mensal paga.
- **Agenda semanal** (`weeklyAgenda`): dia de pagamento (terça/quinta, `payDay`) das parcelas a vencer; total do dia, da semana
  (na última linha da semana) e acumulado. Vencidos ficam fora (estão no calendário). Hoje aparece destacado.
- **Resumo por empresa** (`companySummary`), **Mês a mês** por categoria/obra/conta/forma e **Fornecedores vencidos**.
- Fluxo de caixa projetado e pago × recebido não seguem o período.
- Telas A pagar e A receber também seguem o período.

## Conferência com o artefato original

O teste de paridade rodou o `compute()` do artefato e o `@sgi/core` sobre o mesmo snapshot
(11/11/2026 10:49, período 01/09 a 11/11/2026). Resultado:

- **Idênticos**: km rodados (20.313), combustível (R$ 11.271,64), outros custos (R$ 9.799,24),
  custo/km, excessos (235), km atual, km no período, consumo, gasto e ritmo de cada veículo,
  status de todos os 44 itens do plano, documentos, atividade por motorista e 15 das 16 linhas da
  verificação de dados.
- **Correção de defeito**: "Observação cita desconto" dava 4 no original porque a busca pela palavra
  "desconto" também casava com o texto do problema "Preço/L fora da faixa (valor líquido de
  desconto…)". O novo código checa só a observação: 3.
- **Diferença intencional**: "viagens abertas" conta as viagens sem chegada (4), e não só as com
  status "Em uso" (3); inclui a viagem de 17/07 que nunca foi encerrada.
