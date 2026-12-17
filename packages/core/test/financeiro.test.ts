import { describe, expect, it } from 'vitest';
import { accountGroup, companySummary, groupColumns, keyIndicators, monthlyByAccount, weeklyAgenda, apiTabsToInput, brDate, brNumber, cashFlow, companyOf, computeFinance, isPaymentsReport, isReceiptsReport, parsePaymentsReport, parseReceiptsReport, recKeyBase, financeSummary, monthlyPivot, overdueSuppliers, payDay, paymentAgenda, supplierKind, type FinTabs } from '../src/financeiro.js';

const BASE = '2026-12-03'; // quinta-feira

const tabs: FinTabs = {
  'Obras': [['id', 'nome', 'status_obra'], ['1', 'Escola A', 'Em Andamento'], [2, 'Casa B', 'Concluída'], ['9', '[Obra Modelo] Casa', 'A Iniciar']],
  'Lançamentos': [
    ['id_lancamento', 'id_obra', 'fornecedor', 'descricao', 'data_competencia', 'conta_bancaria', 'categoria', 'numero_parcela', 'valor_parcela', 'data_vencimento'],
    ['10', '1', 'Madeireira', 'tábuas', '01/11/2026', 'Banco Unicred', 'Materiais', '1', '1500', '01/12/2026'], // paga
    ['10', '1', 'Madeireira', 'tábuas', '01/11/2026', 'Banco Unicred', 'Materiais', '2', '1.500,50', '01/12/2026'], // vencida
    [11, '', 'João Empreiteiro', 'medição 3', '01/11/2026', 'Banco Sicoob Empreendimentos', 'Mão de Obra Terceirizada', 1, 5000, '2026-12-03'], // vence hoje
    ['12', '1', 'Loja X', 'rateio obra', '01/11/2026', 'Banco Inter', 'Materiais', '1', '100', '06/12/2026'], // domingo → quinta 03
    ['12', '2', 'Loja X', 'rateio obra', '01/11/2026', 'Banco Inter', 'Materiais', '1', '50', '06/12/2026'], // rateio: outra linha
    ['13', '', 'Contador', 'honorários', '01/12/2026', 'Cartão Matias 44', 'Contabilidade', '1', '800,00', '14/01/2027'],
  ],
  'Pagamentos': [
    ['id_lancamento', 'data_pagamento', 'numero_parcela', 'valor_pago', 'valor_juros_e_multa', 'forma_pagamento', 'conta_bancaria', 'id_obra'],
    ['10', '01/12/2026', '1', '1500', '10', 'Boleto', 'Banco Unicred', '1'],
    ['99', '15/11/2026', '1', '200', '0', 'Pix', 'Banco Inter', '2'],
  ],
  'Faturamentos': [
    ['id_faturamento', 'id_obra', 'cliente', 'descricao', 'numero_parcela', 'valor_parcela', 'data_vencimento', 'conta_bancaria', 'numero_documento'],
    ['500', '1', 'Prefeitura', 'medição 1', '1', '10000', '01/11/2026', 'Conta Principal', '338'], // recebida
    ['501', '1', 'Prefeitura', 'medição 2', '1', '20000', '01/12/2026', 'Conta Principal', '339'], // vencida
    ['502', '1', 'Prefeitura', 'medição 3', '1', '30000', '10/01/2027', 'Banco Unicred', '340'],
  ],
  'Recebimentos': [['id_faturamento', 'numero_parcela', 'data_recebimento', 'valor_recebido', 'conta_bancaria', 'id_obra'], ['500', '1', '05/11/2026', '10000', 'Conta Principal', '1']],
  'Itens Orçamento': [['id_obra', 'indice', 'etapa_item', 'custo_total_item', 'preco_total_item'], ['1', '1', 'Etapa', '2000', '100000'], ['1', '1.1', 'Item', '2000', '100000']],
  'Cronograma': [['id_obra', 'etapa_item', 'data_fim_planejado', 'data_fim_realizado'], ['1', 'Etapa', '01/11/2026', ''], ['1', 'Etapa', '01/03/2027', '']],
  'Propostas': [['obra', 'cliente', 'status_proposta', 'responsavel', 'data_criacao', 'data_venda', 'preco_total_com_desconto'],
    ['Galpão', 'Cliente C', 'Entregue ao Cliente', 'Diego', '01/11/2026', '', '50000,5'], ['[Obra Modelo] X', '', 'Em Elaboração', 'Diego', '', '', '1']],
};

describe('Financeiro', () => {
  it('lê números e datas da planilha', () => {
    expect(brNumber('167591,23')).toBe(167591.23);
    expect(brNumber('1.234,56')).toBe(1234.56);
    expect(brNumber(1500)).toBe(1500);
    expect(brNumber('')).toBeNull();
    expect(brDate('05/03/2024')).toBe('2024-03-05');
    expect(brDate('2024-03-05')).toBe('2024-03-05');
    expect(brDate('')).toBeNull();
  });

  it('empresa pela conta, com definição da usuária por cima da regra', () => {
    expect(companyOf('Banco Unicred')).toBe('Matias 26');
    expect(companyOf('Cartão Matias 44')).toBe('Matias 44');
    expect(companyOf('Conta Diego')).toBe('Diego Rafael Brasil');
    expect(companyOf('Banco Inter')).toBe('A identificar');
    expect(companyOf('Banco Inter', { 'Banco Inter': 'Matias 26' })).toBe('Matias 26');
  });

  it('tipo de fornecedor', () => {
    expect(supplierKind('Mão de Obra Terceirizada', 200)).toBe('Empreiteiro');
    expect(supplierKind('Mão de Obra Terceirizada', 199.99)).toBe('Outros');
    expect(supplierKind('Funcionários Obra', 500)).toBe('Empreiteiro');
    expect(supplierKind('Materiais', 10)).toBe('Material');
  });

  it('pagamento na terça ou quinta anterior, nunca antes da data-base', () => {
    expect(payDay('2026-12-06', BASE)).toBe('2026-12-03'); // domingo → quinta
    expect(payDay('2026-12-07', '2026-11-30')).toBe('2026-12-03'); // segunda → quinta anterior
    expect(payDay('2026-12-09', BASE)).toBe('2026-12-08'); // quarta → terça
    expect(payDay('2026-12-08', BASE)).toBe('2026-12-08'); // terça
    expect(payDay('2026-12-12', BASE)).toBe('2026-12-10'); // sábado → quinta
    expect(payDay('2026-11-20', BASE)).toBe(BASE); // vencido → data-base
  });

  const d = computeFinance(apiTabsToInput(tabs), BASE);

  it('a pagar: parcelas sem baixa, com rateio', () => {
    expect(d.payables.map((p) => p.value)).toEqual([1500.5, 5000, 100, 50, 800]);
    expect(d.payables.map((p) => p.status)).toEqual(['Vencido', 'Vence hoje', 'A vencer', 'A vencer', 'A vencer']);
    expect(d.payables[0]).toMatchObject({ daysLate: 2, job: 'Escola A', company: 'Matias 26', method: 'Boleto', kind: 'Material' });
    expect(d.payables[1]).toMatchObject({ job: 'Sem obra (administrativo)', company: 'Matias 44', kind: 'Empreiteiro', method: 'Não informada' });
    expect(d.payables[4]).toMatchObject({ company: 'Matias 44', method: 'Cartão de crédito' });
  });

  it('a receber: faturas sem recebimento', () => {
    expect(d.receivables.map((r) => [r.invoice, r.status, r.company])).toEqual([['339', 'Vencido', 'A identificar'], ['340', 'A vencer', 'Matias 26']]);
  });

  it('resumo, fluxo, agenda e tabelas mês a mês', () => {
    const s = financeSummary(d.payables, d.receivables, BASE);
    expect(s).toMatchObject({ payable: 7450.5, payableN: 5, overdue: 6500.5, overdueN: 2, next7: 150, thisMonth: 5150, receivable: 50000, receivableOverdue: 20000, receivableOverdueN: 1 });
    const f = cashFlow(d.payables, d.receivables, BASE);
    expect(f[0]).toMatchObject({ month: 'atrasado', inflow: 0, outflow: 0 });
    expect(f[1]).toMatchObject({ month: '2026-12', inflow: 20000, outflow: 6650.5 });
    expect(f[2]).toMatchObject({ month: '2027-01', inflow: 30000, outflow: 800 });
    expect(f).toHaveLength(13);
    expect(s.balance12m).toBe(42549.5);
    expect(paymentAgenda(d.payables)).toEqual([
      { day: '2026-12-03', count: 4, value: 6650.5, overdue: 6500.5 },
      { day: '2027-01-14', count: 1, value: 800, overdue: 0 },
    ]);
    const pv = monthlyPivot(d.payables, (p) => p.category, BASE, 1);
    expect(pv.months).toEqual(['Vencido', '2026-12', 'Depois']);
    expect(pv.rows[0]).toMatchObject({ key: 'Mão de Obra Terceirizada', total: 5000, byMonth: { Vencido: 5000 } });
    expect(pv.totals).toEqual({ Vencido: 1500.5 + 5000, '2026-12': 150, Depois: 800 });
    expect(overdueSuppliers(d.payables).map((x) => x.supplier)).toEqual(['João Empreiteiro', 'Madeireira']);
  });

  it('obras, propostas, histórico e contas', () => {
    expect(d.jobs.map((j) => j.job)).toEqual(['Escola A', 'Casa B']); // concluída, mas com conta em aberto
    expect(d.jobs[0]).toMatchObject({ job: 'Escola A', budgetCost: 2000, paid: 1500, payable: 1600.5, committed: 3100.5, budgetPrice: 100000, invoiced: 60000, received: 10000, receivable: 50000, toInvoice: 40000, lateStages: 1, plannedEnd: '2027-03-01' });
    expect(d.global).toMatchObject({ jobsOverBudget: 1, toInvoice: 40000, jobsInProgress: 1, proposalsDelivered: 50000.5, proposalsDeliveredN: 1, interest12m: 10 });
    expect(d.proposals).toHaveLength(1);
    expect(d.history.map((h) => [h.month, h.paid, h.received])).toEqual([['2026-11', 200, 10000], ['2026-12', 1500, 0]]);
    expect(d.history[0].byCompany).toEqual({ 'A identificar': { paid: 200, received: 10000, interest: 0 } });
    expect(d.accounts[0].company).toBe('A identificar');
    expect(d.accounts.find((a) => a.account === 'Banco Inter')).toMatchObject({ payable: 150, paid12m: 200, lastMove: '2026-11-15' });
  });

  it('relatório "Financeiro - Pagamentos": mesma chave da planilha da API (importar os dois não duplica)', () => {
    const H = ['Índice', 'Data de Competência', 'Data de Vencimento', 'Data de Pagamento', 'Valor da Parcela', 'Valor em Aberto', 'Valor Pago da Parcela', 'Juros / Multas', 'Descontos', 'Valor Total Pago',
      'Fornecedor', 'Descrição', 'Número do Documento', 'Categoria', 'Condição de Pagamento', 'Forma de Pagamento', 'Conta Bancária', 'Obra'];
    expect(isPaymentsReport(H)).toBe(true);
    expect(isPaymentsReport(['id_lancamento', 'fornecedor'])).toBe(false);
    const rows = [H,
      ['1', '01/11/2026', '01/12/2026', '', 1500.5, 1500.5, 0, 0, 0, 0, 'Madeireira', 'tábuas', '', 'Materiais', '2/2 parcelas', 'Boleto', 'Banco Unicred', 'Escola A'],
      ['2', '01/11/2026', '03/12/2026', '03/12/2026', 5000, 0, 5000, 20, 0, 5020, 'João Empreiteiro', 'medição 3', '', 'Mão de Obra Terceirizada', 'À Vista', 'Pix', 'Banco Sicoob Empreendimentos', '-'],
      ['3', '01/11/2026', '20/12/2026', '', '300,00', '300,00', 0, 0, 0, 0, 'Loja Nova', 'parafusos', 'NF 9', 'Materiais', 'À Vista', '', 'Banco Inter', '-'],
    ];
    const rep = parsePaymentsReport(rows);
    expect(rep).toHaveLength(3);
    expect(rep[1]).toMatchObject({ paidAt: '2026-12-03', paid: 5020, interest: 20, job: '' });
    const api = apiTabsToInput(tabs).pay;
    // as duas primeiras linhas do relatório são parcelas que já vieram da planilha da API
    expect(api.map((p) => p.key)).toContain(rep[0].key);
    expect(api.map((p) => p.key)).toContain(rep[1].key);
    expect(api.map((p) => p.key)).not.toContain(rep[2].key);
    expect(() => parsePaymentsReport([['a', 'b']])).toThrow(/Financeiro - Pagamentos/);
  });

  it('rateio igual na mesma parcela ganha chaves diferentes', () => {
    const t: FinTabs = { ...tabs, 'Lançamentos': [tabs['Lançamentos'][0], ['20', '1', 'X', 'y', '', 'Banco Inter', 'Materiais', '1', '10', '01/12/2026'], ['20', '1', 'X', 'y', '', 'Banco Inter', 'Materiais', '1', '10', '01/12/2026']] };
    const k = apiTabsToInput(t).pay.map((p) => p.key);
    expect(new Set(k).size).toBe(k.length);
    expect(k[1]).toBe(k[0] + '#2');
  });

  it('Resumo Executivo: números-chave, calendário por conta, agenda semanal e resumo por empresa', () => {
    const P = { from: '2026-11-01', to: '2027-01-31' };
    const k = keyIndicators(d.payables, d.receivables, d.history, BASE, P);
    // vencido 01/12 (1.500,50); hoje 03/12 (5.000); 06/12 (100 + 50); 14/01 (800)
    expect(k).toMatchObject({ total: 7450.5, totalN: 5, overdue: 1500.5, overdueN: 1, today: 5000, todayN: 1, next7: 150, next30: 150, receivable: 50000, receivableOverdue: 20000, interest: 10, paidInPeriod: 1700 });
    expect(keyIndicators(d.payables, d.receivables, d.history, BASE, { from: '2026-12-02', to: '2026-12-31' })).toMatchObject({ total: 5150, overdue: 0 });
    expect(accountGroup('Cartão Matias 44')).toBe('Cartões');
    const cols = groupColumns(d.payables, 2);
    expect(cols).toEqual(['Banco Sicoob Empreendimentos', 'Banco Unicred', 'Outras']);
    const m = monthlyByAccount(d.payables, BASE, P, cols, 1000);
    expect(m.map((r) => [r.label, r.total, r.cumulative])).toEqual([['Vencido', 1500.5, 1500.5], ['2026-12', 5150, 6650.5], ['2027-01', 800, 7450.5]]);
    expect(m[2].byGroup).toEqual({ Outras: 800 });
    expect(m[1].pctAvg).toBeCloseTo(5.15);
    const a = weeklyAgenda(d.payables, BASE, P, cols);
    expect(a.map((r) => [r.day, r.total, r.urgent, r.weekTotal])).toEqual([['2026-12-03', 5150, true, 5150], ['2027-01-14', 800, false, 800]]);
    const c = companySummary(d.payables, d.receivables, BASE, P);
    expect(c.find((r) => r.company === 'Matias 26')).toMatchObject({ total: 1500.5, overdue: 1500.5, receivable: 30000 });
  });
});


describe('Relatório "Financeiro - Recebimentos"', () => {
  const H = ['Data de Vencimento', 'Data de Recebimento', 'Data do Lançamento', 'Total da Parcela', 'Total Recebido', 'Total em Aberto', 'Recebido', 'Descrição', 'Nº Documento', 'Cliente', 'Obra', 'Conta Bancária'];
  it('reconhece e lê as parcelas, recebidas ou não', () => {
    expect(isReceiptsReport(H)).toBe(true);
    expect(isPaymentsReport(H)).toBe(false);
    const r = parseReceiptsReport([H,
      ['30/12/2026', '2026-12-15', '30/11/2026', 11710.79, 11710.79, 0, 'Sim', 'NF reajuste', '860', 'IFSC', 'TUBARÃO - IFSC ', 'Banco Unicred'],
      ['11/01/2027', null, '11/12/2026', '70.365,66', 0, 70365.66, 'Não', '6ª medição', '09', 'Prefeitura', '-', 'Banco Sicoob'],
      [null, null, null, null, null, null, null, null, null, null, null, null],
    ]);
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ client: 'IFSC', invoice: '860', job: 'TUBARÃO - IFSC', due: '2026-12-30', value: 11710.79, receivedAt: '2026-12-15', received: 11710.79 });
    expect(r[1]).toMatchObject({ job: '', due: '2027-01-11', value: 70365.66, receivedAt: null, received: 0 });
    // documento com zero à esquerda tem a mesma chave que o número da planilha
    expect(r[1].key).toBe(recKeyBase({ ...r[1], invoice: '9' }));
    expect(() => parseReceiptsReport([['a']])).toThrow(/Recebimentos/);
  });
});
