/**
 * Financeiro: painel de contas a pagar, a receber, fluxo de caixa, obras e propostas, a partir da planilha
 * "Mais Controle - Modelo API" (Google Planilhas, carregada pela API para Relatórios do Mais Controle).
 * Porte das regras do painel_data.py validadas com a usuária (dez/2026):
 * - A pagar em aberto = parcelas de Lançamentos cuja chave (id_lancamento, numero_parcela) não está em Pagamentos.
 *   Há rateio: o mesmo lançamento aparece em várias linhas (uma por obra/item); cada linha conta.
 * - A receber em aberto = Faturamentos cuja chave (id_faturamento, numero_parcela) não está em Recebimentos.
 * - Empresa pela conta bancária (regra padrão abaixo; a tela Contas × Empresa pode definir outra).
 * - Pagamentos só às terças e quintas: cada parcela vai para a terça ou quinta anterior ao vencimento;
 *   o que já venceu vai para a data-base.
 * O SGI guarda cada parcela como um registro (PayRecord / RecRecord) com chave própria, para importar várias vezes
 * (planilha da API ou relatório "Financeiro - Pagamentos") sem duplicar. Sem I/O.
 */
import { addDays, addMonths, dayNumber } from './dates.js';

export type FinCell = string | number | boolean | null;
export type FinTabs = Record<string, FinCell[][]>;

export const FIN_TABS = ['Lançamentos', 'Pagamentos', 'Faturamentos', 'Recebimentos', 'Obras', 'Itens Orçamento', 'Cronograma', 'Propostas'] as const;
/** Abas sem as quais o painel não faz sentido. */
export const FIN_REQUIRED_TABS = ['Lançamentos', 'Pagamentos', 'Faturamentos', 'Recebimentos', 'Obras'] as const;

export const UNKNOWN_COMPANY = 'A identificar';
export const NO_JOB = 'Sem obra (administrativo)';

/* ---------- leitura dos valores da planilha ---------- */

/** Número no formato da planilha: 1500 · "167591,23" · "1.234,56" · "1234.5". Vazio → null. */
export function brNumber(v: FinCell | undefined): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (v == null || typeof v === 'boolean') return null;
  let s = String(v).trim().replace(/^R\$\s*/, '').replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Data da planilha: 'AAAA-MM-DD' ou 'DD/MM/AAAA' (com ou sem hora). Vazio ou inválido → null. */
export function brDate(v: FinCell | undefined): string | null {
  if (v == null || typeof v !== 'string') return null;
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

/** Identificador como texto estável (3939761 e "3939761" e "3939761.0" são o mesmo). */
const idOf = (v: FinCell | undefined) => {
  if (v == null || v === '') return '';
  const n = brNumber(v);
  return n != null && Number.isInteger(n) ? String(n) : String(v).trim();
};
const txt = (v: FinCell | undefined) => (v == null ? '' : String(v).trim());
const r2 = (v: number) => Math.round(v * 100) / 100;

type Row = Record<string, FinCell>;
/** Linhas da aba como objetos pelo cabeçalho (linhas totalmente vazias são ignoradas). */
export function tabRows(tabs: FinTabs, name: string): Row[] {
  const t = tabs[name];
  if (!t?.length) return [];
  const head = t[0].map((h) => txt(h));
  const out: Row[] = [];
  for (let i = 1; i < t.length; i++) {
    const r = t[i];
    if (!r || r.every((c) => c == null || c === '')) continue;
    const o: Row = {};
    head.forEach((h, j) => { if (h) o[h] = r[j] ?? null; });
    out.push(o);
  }
  return out;
}

/* ---------- regras ---------- */

/** Empresa pela conta bancária (regra padrão, validada com a usuária). */
export function defaultCompany(account: string): string {
  const c = account.trim(); const cl = c.toLowerCase();
  if (cl.includes('diego')) return 'Diego Rafael Brasil';
  if (cl.includes('matias 26') || c === 'Banco Unicred') return 'Matias 26';
  if (cl.includes('matias 44') || c === 'Banco Sicoob Empreendimentos') return 'Matias 44';
  return UNKNOWN_COMPANY;
}

/** Empresa da conta: a definida na tela Contas × Empresa ou, sem definição, a regra padrão. */
export const companyOf = (account: string, overrides: Record<string, string> = {}) =>
  overrides[account.trim()] || defaultCompany(account);

export type SupplierKind = 'Empreiteiro' | 'Material' | 'Outros';
/** Empreiteiro: categoria de mão de obra (ou "Funcionários Obra") e parcela de R$ 200 ou mais. */
export function supplierKind(category: string, value: number): SupplierKind {
  if ((category.includes('Mão de Obra') || category === 'Funcionários Obra') && value >= 200) return 'Empreiteiro';
  if (category.includes('Materia')) return 'Material';
  return 'Outros';
}

export type FinDueStatus = 'Vencido' | 'Vence hoje' | 'A vencer';
export function dueStatus(due: string | null, base: string): FinDueStatus {
  if (!due || due > base) return 'A vencer';
  return due === base ? 'Vence hoje' : 'Vencido';
}

/** Dias a recuar do vencimento até a terça ou quinta anterior (dom..sáb). */
const PAYDAY_SHIFT = [3, 4, 0, 1, 0, 1, 2];
/** Dia do pagamento: terça ou quinta anterior ao vencimento; nunca antes da data-base. */
export function payDay(due: string | null, base: string): string {
  if (!due) return base;
  const wd = new Date(dayNumber(due) * 86_400_000).getUTCDay();
  const d = addDays(due, -PAYDAY_SHIFT[wd]);
  return d < base ? base : d;
}

/* ---------- tipos do resultado ---------- */

export interface Payable {
  id: string; due: string | null; payDay: string; status: FinDueStatus; daysLate: number;
  supplier: string; description: string; category: string; kind: SupplierKind;
  job: string; account: string; company: string; method: string; value: number;
}
export interface Receivable {
  id: string; due: string | null; status: FinDueStatus; daysLate: number;
  client: string; description: string; job: string; invoice: string; account: string; company: string; value: number;
}
export interface MonthHistory { month: string; paid: number; received: number; balance: number; interest: number; byCompany: Record<string, { paid: number; received: number; interest?: number }> }
export interface JobHealth {
  job: string; status: string; budgetCost: number; paid: number; payable: number; committed: number; pctBudget: number | null;
  budgetPrice: number; invoiced: number; received: number; receivable: number; toInvoice: number | null; cashResult: number;
  plannedEnd: string | null; lateStages: number;
}
export interface Proposal { proposal: string; client: string | null; status: string; owner: string; created: string | null; sold: string | null; value: number }
export interface AccountInfo { account: string; company: string; defined: boolean; payable: number; receivable: number; paid12m: number; received12m: number; lastMove: string | null }

export interface FinanceData {
  base: string;
  payables: Payable[]; receivables: Receivable[]; history: MonthHistory[]; jobs: JobHealth[]; proposals: Proposal[];
  accounts: AccountInfo[];
  /** Indicadores que não dependem do filtro de empresa. */
  global: {
    toInvoice: number; jobsOverBudget: number; avgPaid3m: number; interest12m: number; jobsInProgress: number;
    proposalsDelivered: number; proposalsDeliveredN: number;
  };
  counts: Record<string, number>;
}

/* ---------- registros (o que o SGI guarda no banco, um por linha de parcela) ---------- */

/** Parcela a pagar (linha de Lançamentos, já com a baixa de Pagamentos, ou linha do relatório "Financeiro - Pagamentos"). */
export interface PayRecord {
  key: string; supplier: string; description: string; document: string; category: string;
  competence: string | null; due: string | null; value: number;
  /** Nome da obra ('' = sem obra). */
  job: string; account: string; method: string; condition: string;
  paidAt: string | null; paid: number; interest: number; discount: number;
}
/** Parcela a receber (Faturamentos, com a baixa de Recebimentos). */
export interface RecRecord {
  key: string; client: string; description: string; invoice: string; job: string; account: string;
  due: string | null; value: number; receivedAt: string | null; received: number;
}
/** O que o cálculo do painel recebe: parcelas guardadas + abas de referência (Obras, Itens Orçamento, Cronograma, Propostas). */
export interface FinInput { pay: PayRecord[]; rec: RecRecord[]; ref: FinTabs }
export const FIN_REF_TABS = ['Obras', 'Itens Orçamento', 'Cronograma', 'Propostas'] as const;

const normKey = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
/**
 * Chave de uma parcela a pagar pelo conteúdo: fornecedor, descrição, documento, vencimento, valor e obra.
 * É a mesma vinda da planilha da API ou do relatório "Financeiro - Pagamentos" (o relatório não traz o id do
 * lançamento), então importar os dois não duplica. Linhas idênticas (rateio igual) ganham #2, #3…
 */
export const payKeyBase = (p: Omit<PayRecord, 'key'>) =>
  [normKey(p.supplier), normKey(p.description), normKey(p.document), p.due ?? '', p.value.toFixed(2), normKey(p.job)].join('|');

/** Dá a chave final a cada registro, numerando as repetições da mesma chave-base na mesma importação. */
export function withKeys<T extends { key: string }>(list: Omit<T, 'key'>[], base: (x: Omit<T, 'key'>) => string): T[] {
  const n = new Map<string, number>();
  return list.map((x) => {
    const b = base(x); const i = (n.get(b) ?? 0) + 1; n.set(b, i);
    return { ...x, key: i === 1 ? b : `${b}#${i}` } as T;
  });
}

/** Converte as abas da planilha da API em registros (parcela + baixa) e abas de referência. */
export function apiTabsToInput(tabs: FinTabs): FinInput {
  const L = tabRows(tabs, 'Lançamentos'), P = tabRows(tabs, 'Pagamentos'), F = tabRows(tabs, 'Faturamentos'), R = tabRows(tabs, 'Recebimentos');
  const jobName = new Map<string, string>();
  for (const o of tabRows(tabs, 'Obras')) jobName.set(idOf(o.id), txt(o.nome));
  const job = (id: FinCell) => { const k = idOf(id); return k ? jobName.get(k) ?? '' : ''; };
  const val = (r: Row, k: string) => brNumber(r[k]) ?? 0;

  // ---- a pagar: cada linha de Lançamentos casa com uma linha de Pagamentos do mesmo (lançamento, parcela), de preferência da mesma obra
  const pk = (r: Row) => idOf(r.id_lancamento) + '|' + idOf(r.numero_parcela);
  const payGroups = new Map<string, Row[]>();
  for (const p of P) { const k = pk(p); (payGroups.get(k) ?? payGroups.set(k, []).get(k)!).push(p); }
  const lastMethod = new Map<string, { at: string; m: string }>();
  for (const p of P) {
    const id = idOf(p.id_lancamento), at = brDate(p.data_pagamento) ?? '', m = txt(p.forma_pagamento);
    const cur = lastMethod.get(id);
    if (m && (!cur || at >= cur.at)) lastMethod.set(id, { at, m });
  }
  const used = new Set<Row>();
  const pay: Omit<PayRecord, 'key'>[] = [];
  const fromPayment = (p: Row | undefined) => p
    ? { paidAt: brDate(p.data_pagamento), paid: val(p, 'valor_pago'), interest: val(p, 'valor_juros_e_multa'), discount: val(p, 'valor_desconto'), method: txt(p.forma_pagamento) }
    : null;
  for (const l of L) {
    const g = payGroups.get(pk(l));
    let match: Row | undefined;
    if (g) {
      match = g.find((p) => !used.has(p) && idOf(p.id_obra) === idOf(l.id_obra)) ?? g.find((p) => !used.has(p));
      if (match) used.add(match);
    }
    const b = fromPayment(match);
    const groupPaidAt = g ? g.map((p) => brDate(p.data_pagamento)).filter(Boolean).sort().pop() ?? null : null;
    pay.push({
      supplier: txt(l.fornecedor), description: txt(l.descricao), document: txt(l.numero_documento), category: txt(l.categoria),
      competence: brDate(l.data_competencia), due: brDate(l.data_vencimento), value: val(l, 'valor_parcela'), job: job(l.id_obra),
      account: txt(l.conta_bancaria), condition: txt(l.condicao_pagamento),
      method: b?.method || lastMethod.get(idOf(l.id_lancamento))?.m || '',
      // parcela com baixa no grupo, mas sem linha de pagamento própria (rateio diferente): paga, sem valor (o valor está na outra linha)
      paidAt: b?.paidAt ?? (g ? groupPaidAt ?? brDate(l.data_vencimento) : null),
      paid: b?.paid ?? 0, interest: b?.interest ?? 0, discount: b?.discount ?? 0,
    });
  }
  // pagamentos sem linha em Lançamentos: entram como parcelas pagas (para o histórico e as obras)
  for (const p of P) {
    if (used.has(p)) continue;
    pay.push({
      supplier: txt(p.fornecedor), description: txt(p.descricao), document: txt(p.numero_documento), category: txt(p.categoria),
      competence: brDate(p.data_competencia), due: brDate(p.data_vencimento), value: val(p, 'valor_parcela'), job: job(p.id_obra),
      account: txt(p.conta_bancaria), condition: txt(p.condicao_pagamento), method: txt(p.forma_pagamento),
      paidAt: brDate(p.data_pagamento), paid: val(p, 'valor_pago'), interest: val(p, 'valor_juros_e_multa'), discount: val(p, 'valor_desconto'),
    });
  }

  // ---- a receber
  const rk = (r: Row) => idOf(r.id_faturamento) + '|' + idOf(r.numero_parcela);
  const recGroups = new Map<string, Row[]>();
  for (const r of R) { const k = rk(r); (recGroups.get(k) ?? recGroups.set(k, []).get(k)!).push(r); }
  const usedR = new Set<Row>();
  const rec: Omit<RecRecord, 'key'>[] = [];
  const recIds: string[] = [];
  for (const f of F) {
    const g = recGroups.get(rk(f));
    const m = g?.find((r) => !usedR.has(r));
    if (m) usedR.add(m);
    recIds.push(rk(f));
    rec.push({
      client: txt(f.cliente), description: txt(f.descricao), invoice: txt(f.numero_documento), job: job(f.id_obra), account: txt(f.conta_bancaria),
      due: brDate(f.data_vencimento), value: val(f, 'valor_parcela'),
      receivedAt: m ? brDate(m.data_recebimento) : g ? g.map((r) => brDate(r.data_recebimento)).filter(Boolean).sort().pop() ?? null : null,
      received: m ? val(m, 'valor_recebido') : 0,
    });
  }
  for (const r of R) {
    if (usedR.has(r)) continue;
    recIds.push(rk(r));
    rec.push({
      client: txt(r.cliente), description: txt(r.descricao), invoice: txt(r.numero_documento), job: job(r.id_obra), account: txt(r.conta_bancaria),
      due: brDate(r.data_vencimento), value: 0, receivedAt: brDate(r.data_recebimento), received: val(r, 'valor_recebido'),
    });
  }
  // chave pelo id do faturamento e da parcela (as faturas só vêm da planilha da API)
  const n = new Map<string, number>();
  const recKeyed: RecRecord[] = rec.map((x, i) => {
    const b = 'F' + recIds[i]; const k = (n.get(b) ?? 0) + 1; n.set(b, k);
    return { ...x, key: k === 1 ? b : `${b}#${k}` };
  });

  const ref: FinTabs = {};
  for (const t of FIN_REF_TABS) if (tabs[t]) ref[t] = tabs[t];
  return { pay: withKeys<PayRecord>(pay, payKeyBase), rec: recKeyed, ref };
}

/** Cabeçalho normalizado (sem acento, maiúsculas, sem espaços extras). */
const normHead = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const REPORT_COLS = { due: 'DATA DE VENCIMENTO', value: 'VALOR DA PARCELA', supplier: 'FORNECEDOR', description: 'DESCRICAO' };

/** O arquivo é o relatório "Financeiro - Pagamentos" do Mais Controle? (pela 1ª linha) */
export const isPaymentsReport = (head: unknown[]) => { const h = head.map(normHead); return Object.values(REPORT_COLS).every((c) => h.includes(c)); };

/**
 * Lê o relatório "Financeiro - Pagamentos" exportado do Mais Controle (1ª linha = cabeçalho).
 * Com "Data de Pagamento" preenchida, a parcela entra como paga. A obra "-" vira "sem obra".
 */
export function parsePaymentsReport(rows: unknown[][]): PayRecord[] {
  const h = (rows[0] ?? []).map(normHead);
  if (!isPaymentsReport(rows[0] ?? [])) throw new Error('Não parece o relatório "Financeiro - Pagamentos" do Mais Controle (faltam as colunas Data de Vencimento, Valor da Parcela, Fornecedor e Descrição).');
  const col = (n: string) => h.indexOf(normHead(n));
  const c = {
    comp: col('Data de Competência'), due: col('Data de Vencimento'), paidAt: col('Data de Pagamento'), value: col('Valor da Parcela'),
    paidParcel: col('Valor Pago da Parcela'), paidTotal: col('Valor Total Pago'), interest: col('Juros / Multas'), discount: col('Descontos'),
    supplier: col('Fornecedor'), description: col('Descrição'), document: col('Número do Documento'), category: col('Categoria'),
    condition: col('Condição de Pagamento'), method: col('Forma de Pagamento'), account: col('Conta Bancária'), job: col('Obra'),
  };
  const get = (r: unknown[], i: number) => (i < 0 ? null : (r[i] ?? null) as FinCell);
  const out: Omit<PayRecord, 'key'>[] = [];
  for (const r of rows.slice(1)) {
    if (!r || r.every((x) => x == null || x === '')) continue;
    const value = brNumber(get(r, c.value));
    if (value == null) continue;
    const paidAt = brDate(get(r, c.paidAt));
    const jobRaw = txt(get(r, c.job));
    out.push({
      supplier: txt(get(r, c.supplier)), description: txt(get(r, c.description)), document: txt(get(r, c.document)), category: txt(get(r, c.category)),
      competence: brDate(get(r, c.comp)), due: brDate(get(r, c.due)), value, job: jobRaw === '-' ? '' : jobRaw,
      account: txt(get(r, c.account)), condition: txt(get(r, c.condition)), method: txt(get(r, c.method)),
      paidAt, paid: paidAt ? brNumber(get(r, c.paidTotal)) ?? brNumber(get(r, c.paidParcel)) ?? value : 0,
      interest: brNumber(get(r, c.interest)) ?? 0, discount: brNumber(get(r, c.discount)) ?? 0,
    });
  }
  return withKeys<PayRecord>(out, payKeyBase);
}

const RECEIPT_COLS = ['DATA DE VENCIMENTO', 'DATA DE RECEBIMENTO', 'TOTAL DA PARCELA', 'TOTAL RECEBIDO', 'CLIENTE'];

/** O arquivo é o relatório "Financeiro - Recebimentos" do Mais Controle? (pela 1ª linha) */
export const isReceiptsReport = (head: unknown[]) => { const h = head.map(normHead); return RECEIPT_COLS.every((c) => h.includes(c)); };

/**
 * Chave de uma parcela a receber pelo conteúdo: cliente, documento (sem zeros à esquerda), vencimento, valor e obra.
 * O relatório "Financeiro - Recebimentos" não traz o id do faturamento; na importação, a parcela que já veio da
 * planilha da API (chave "F<id>") é reconhecida por esta chave e atualizada, sem duplicar.
 */
export const recKeyBase = (r: Omit<RecRecord, 'key'>) =>
  ['R', normKey(r.client), normKey(r.invoice).replace(/^0+(?=\d)/, ''), r.due ?? '', r.value.toFixed(2), normKey(r.job)].join('|');

/**
 * Lê o relatório "Financeiro - Recebimentos" exportado do Mais Controle (1ª linha = cabeçalho).
 * Com "Data de Recebimento" (ou Recebido = Sim), a parcela entra como recebida. A obra "-" vira "sem obra".
 */
export function parseReceiptsReport(rows: unknown[][]): RecRecord[] {
  const h = (rows[0] ?? []).map(normHead);
  if (!isReceiptsReport(rows[0] ?? [])) throw new Error('Não parece o relatório "Financeiro - Recebimentos" do Mais Controle (faltam as colunas Data de Vencimento, Data de Recebimento, Total da Parcela, Total Recebido e Cliente).');
  const col = (n: string) => h.indexOf(normHead(n));
  const c = {
    due: col('Data de Vencimento'), receivedAt: col('Data de Recebimento'), value: col('Total da Parcela'), received: col('Total Recebido'),
    done: col('Recebido'), description: col('Descrição'), invoice: col('Nº Documento'), client: col('Cliente'), job: col('Obra'), account: col('Conta Bancária'),
  };
  const get = (r: unknown[], i: number) => (i < 0 ? null : (r[i] ?? null) as FinCell);
  const out: Omit<RecRecord, 'key'>[] = [];
  for (const r of rows.slice(1)) {
    if (!r || r.every((x) => x == null || x === '')) continue;
    const value = brNumber(get(r, c.value));
    if (value == null) continue;
    const due = brDate(get(r, c.due));
    const received = brNumber(get(r, c.received)) ?? 0;
    const done = normHead(get(r, c.done)) === 'SIM';
    const receivedAt = brDate(get(r, c.receivedAt)) ?? (done ? due : null);
    const jobRaw = txt(get(r, c.job));
    out.push({
      client: txt(get(r, c.client)), description: txt(get(r, c.description)), invoice: txt(get(r, c.invoice)),
      job: jobRaw === '-' ? '' : jobRaw, account: txt(get(r, c.account)), due, value,
      receivedAt: received > 0 || done ? receivedAt : null, received: received > 0 || done ? received : 0,
    });
  }
  return withKeys<RecRecord>(out, recKeyBase);
}

/* ---------- cálculo ---------- */

const isModel = (name: string) => name.startsWith('[Obra Modelo]');
const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);

export function computeFinance(input: FinInput, base: string, overrides: Record<string, string> = {}): FinanceData {
  const { pay: PAY, rec: REC, ref } = input;
  const O = tabRows(ref, 'Obras'), I = tabRows(ref, 'Itens Orçamento'), C = tabRows(ref, 'Cronograma'), PR = tabRows(ref, 'Propostas');
  const company = (a: string) => companyOf(a, overrides);
  const val = (r: Row, k: string) => brNumber(r[k]) ?? 0;
  const late = (due: string | null) => (due && due < base ? dayNumber(base) - dayNumber(due) : 0);
  const jobLabel = (j: string) => j || NO_JOB;
  const byDue = <T extends { due: string | null }>(a: T, b: T) => (a.due ?? '9999').localeCompare(b.due ?? '9999');

  const jobId = new Map<string, string>(); const jobStatus = new Map<string, string>();
  for (const o of O) { jobId.set(idOf(o.id), txt(o.nome)); jobStatus.set(txt(o.nome), txt(o.status_obra)); }

  // ---- a pagar / a receber em aberto
  const openP = PAY.filter((p) => !p.paidAt).sort((a, b) => byDue(a, b) || a.supplier.localeCompare(b.supplier));
  const payables: Payable[] = openP.map((a) => ({
    id: a.key, due: a.due, payDay: payDay(a.due, base), status: dueStatus(a.due, base), daysLate: late(a.due),
    supplier: a.supplier, description: a.description.slice(0, 80), category: a.category, kind: supplierKind(a.category, a.value),
    job: jobLabel(a.job), account: a.account, company: company(a.account),
    method: a.method || (a.account.includes('Cartão') ? 'Cartão de crédito' : 'Não informada'), value: r2(a.value),
  }));
  const openR = REC.filter((r) => !r.receivedAt && r.value).sort(byDue);
  const receivables: Receivable[] = openR.map((f) => ({
    id: f.key, due: f.due, status: dueStatus(f.due, base), daysLate: late(f.due), client: f.client, description: f.description.slice(0, 80),
    job: jobLabel(f.job), invoice: f.invoice, account: f.account, company: company(f.account), value: r2(f.value),
  }));

  // ---- histórico mensal (realizado), últimos 24 meses
  const firstMonth = addMonths(base.slice(0, 8) + '01', -24).slice(0, 7), lastMonth = base.slice(0, 7);
  const hist = new Map<string, MonthHistory>();
  const month = (m: string) => {
    let h = hist.get(m);
    if (!h) hist.set(m, (h = { month: m, paid: 0, received: 0, balance: 0, interest: 0, byCompany: {} }));
    return h;
  };
  const byCo = (h: MonthHistory, co: string) => (h.byCompany[co] ??= { paid: 0, received: 0, interest: 0 });
  for (const p of PAY) {
    if (!p.paidAt) continue;
    const m = p.paidAt.slice(0, 7); if (m < firstMonth || m > lastMonth) continue;
    const h = month(m);
    h.paid += p.paid; h.interest += p.interest;
    const bc = byCo(h, company(p.account)); bc.paid += p.paid; bc.interest = (bc.interest ?? 0) + p.interest;
  }
  for (const r of REC) {
    if (!r.receivedAt) continue;
    const m = r.receivedAt.slice(0, 7); if (m < firstMonth || m > lastMonth) continue;
    const h = month(m);
    h.received += r.received; byCo(h, company(r.account)).received += r.received;
  }
  const history = [...hist.values()].sort((a, b) => a.month.localeCompare(b.month)).map((h) => ({
    ...h, paid: r2(h.paid), received: r2(h.received), balance: r2(h.received - h.paid), interest: r2(h.interest),
    byCompany: Object.fromEntries(Object.entries(h.byCompany).map(([k, v]) => [k, { paid: r2(v.paid), received: r2(v.received), interest: r2(v.interest ?? 0) }])),
  }));

  // ---- obras (pelo nome)
  const budCost = new Map<string, number>(), budPrice = new Map<string, number>();
  for (const it of I) {
    if (txt(it.etapa_item).toLowerCase() !== 'etapa') continue;
    const k = jobId.get(idOf(it.id_obra)) ?? txt(it.obra); add(budCost, k, val(it, 'custo_total_item')); add(budPrice, k, val(it, 'preco_total_item'));
  }
  const paidBy = new Map<string, number>(), payBy = new Map<string, number>(), invBy = new Map<string, number>(), recBy = new Map<string, number>(), arBy = new Map<string, number>();
  for (const p of PAY) { if (p.paidAt) add(paidBy, p.job, p.paid); else add(payBy, p.job, p.value); }
  for (const f of REC) { add(invBy, f.job, f.value); add(recBy, f.job, f.received); if (!f.receivedAt) add(arBy, f.job, f.value); }
  const plannedEnd = new Map<string, string>(), lateStages = new Map<string, number>();
  for (const c of C) {
    if (txt(c.etapa_item).toLowerCase() !== 'etapa') continue;
    const k = jobId.get(idOf(c.id_obra)) ?? txt(c.obra), end = brDate(c.data_fim_planejado);
    if (end && (!plannedEnd.has(k) || end > plannedEnd.get(k)!)) plannedEnd.set(k, end);
    if (end && end < base && !brDate(c.data_fim_realizado)) add(lateStages, k, 1);
  }
  const jobs: JobHealth[] = [];
  for (const name of new Set([...jobStatus.keys(), ...payBy.keys(), ...arBy.keys()])) {
    if (!name || isModel(name)) continue;
    const st = jobStatus.get(name) ?? '', g = paidBy.get(name) ?? 0, pa = payBy.get(name) ?? 0, ar = arBy.get(name) ?? 0;
    if (st !== 'Em Andamento' && st !== 'A Iniciar' && !pa && !ar) continue;
    const oc = budCost.get(name) ?? 0, op = budPrice.get(name) ?? 0, inv = invBy.get(name) ?? 0, rec = recBy.get(name) ?? 0;
    jobs.push({
      job: name, status: st, budgetCost: r2(oc), paid: r2(g), payable: r2(pa), committed: r2(g + pa), pctBudget: oc ? r2((g + pa) / oc) : null,
      budgetPrice: r2(op), invoiced: r2(inv), received: r2(rec), receivable: r2(ar), toInvoice: op ? r2(Math.max(op - inv, 0)) : null,
      cashResult: r2(rec - g), plannedEnd: plannedEnd.get(name) ?? null, lateStages: lateStages.get(name) ?? 0,
    });
  }
  jobs.sort((a, b) => b.committed - a.committed);

  // ---- propostas
  const proposals: Proposal[] = PR.filter((p) => !isModel(txt(p.obra))).map((p) => ({
    proposal: txt(p.obra), client: txt(p.cliente) || null, status: txt(p.status_proposta), owner: txt(p.responsavel),
    created: brDate(p.data_criacao), sold: brDate(p.data_venda), value: r2(val(p, 'preco_total_com_desconto')),
  }));

  // ---- contas bancárias (para a tela Contas × Empresa)
  const from12 = addMonths(base, -12);
  const acc = new Map<string, AccountInfo>();
  const accOf = (a: string) => {
    let x = acc.get(a);
    if (!x) acc.set(a, (x = { account: a, company: company(a), defined: !!overrides[a], payable: 0, receivable: 0, paid12m: 0, received12m: 0, lastMove: null }));
    return x;
  };
  const touch = (x: AccountInfo, d: string | null) => { if (d && d <= base && (!x.lastMove || d > x.lastMove)) x.lastMove = d; };
  for (const p of PAY) {
    if (!p.account) continue;
    const x = accOf(p.account);
    if (!p.paidAt) { x.payable += p.value; touch(x, p.competence); continue; }
    touch(x, p.paidAt); if (p.paidAt >= from12 && p.paidAt <= base) x.paid12m += p.paid;
  }
  for (const r of REC) {
    if (!r.account) continue;
    const x = accOf(r.account);
    if (!r.receivedAt) { x.receivable += r.value; continue; }
    touch(x, r.receivedAt); if (r.receivedAt >= from12 && r.receivedAt <= base) x.received12m += r.received;
  }
  const accounts = [...acc.values()].map((x) => ({ ...x, payable: r2(x.payable), receivable: r2(x.receivable), paid12m: r2(x.paid12m), received12m: r2(x.received12m) }))
    .sort((a, b) => (a.company === UNKNOWN_COMPANY ? 0 : 1) - (b.company === UNKNOWN_COMPANY ? 0 : 1) || b.payable + b.paid12m - (a.payable + a.paid12m));

  // ---- indicadores gerais
  const closed = history.filter((h) => h.month < lastMonth).slice(-3).map((h) => h.paid);
  const delivered = proposals.filter((p) => p.status === 'Entregue ao Cliente');
  return {
    base, payables, receivables, history, jobs, proposals, accounts,
    global: {
      toInvoice: r2(jobs.filter((j) => j.status === 'Em Andamento').reduce((s, j) => s + (j.toInvoice ?? 0), 0)),
      jobsOverBudget: jobs.filter((j) => (j.pctBudget ?? 0) > 1).length,
      avgPaid3m: closed.length ? r2(closed.reduce((s, v) => s + v, 0) / closed.length) : 0,
      interest12m: r2(history.slice(-12).reduce((s, h) => s + h.interest, 0)),
      jobsInProgress: O.filter((o) => txt(o.status_obra) === 'Em Andamento' && !isModel(txt(o.nome))).length,
      proposalsDelivered: r2(delivered.reduce((s, p) => s + p.value, 0)), proposalsDeliveredN: delivered.length,
    },
    counts: { pagar: PAY.length, receber: REC.length, obras: O.length, itensOrcamento: I.length, cronograma: C.length, propostas: PR.length },
  };
}

/* ---------- agregações usadas pela tela (seguem o filtro de empresa) ---------- */

export interface FinanceSummary {
  payable: number; payableN: number; overdue: number; overdueN: number; next7: number; thisMonth: number;
  receivable: number; receivableOverdue: number; receivableOverdueN: number; balance12m: number;
}

/** Totais de a pagar e a receber. "Vencido" inclui o que vence hoje (como no painel original). */
export function financeSummary(pay: Payable[], rec: Receivable[], base: string): FinanceSummary {
  const sum = (l: { value: number }[]) => r2(l.reduce((s, x) => s + x.value, 0));
  const over = pay.filter((p) => p.status !== 'A vencer');
  const week = addDays(base, 7);
  const recOver = rec.filter((r) => r.status === 'Vencido');
  const flow = cashFlow(pay, rec, base);
  return {
    payable: sum(pay), payableN: pay.length, overdue: sum(over), overdueN: over.length,
    next7: sum(pay.filter((p) => p.due && p.due > base && p.due <= week)),
    thisMonth: sum(pay.filter((p) => p.due && p.due >= base && p.due.slice(0, 7) === base.slice(0, 7))),
    receivable: sum(rec), receivableOverdue: sum(recOver), receivableOverdueN: recOver.length,
    balance12m: flow[flow.length - 1]?.cumulative ?? 0,
  };
}

export interface FlowMonth { month: string; label: string; inflow: number; outflow: number; balance: number; cumulative: number }
/** Fluxo de caixa projetado: em atraso + 12 meses a partir do mês da data-base (contas já lançadas). */
export function cashFlow(pay: Payable[], rec: Receivable[], base: string): FlowMonth[] {
  const first = base.slice(0, 7);
  const months = ['atrasado', ...Array.from({ length: 12 }, (_, i) => addMonths(first + '-01', i).slice(0, 7))];
  const key = (due: string | null) => (!due ? first : due.slice(0, 7) < first ? 'atrasado' : due.slice(0, 7));
  const out = new Map<string, number>(), inn = new Map<string, number>();
  for (const p of pay) add(out, key(p.due), p.value);
  for (const r of rec) add(inn, key(r.due), r.value);
  let cum = 0;
  return months.map((m) => {
    const i = inn.get(m) ?? 0, o = out.get(m) ?? 0;
    cum += i - o;
    return { month: m, label: m === 'atrasado' ? 'Em atraso' : `${m.slice(5)}/${m.slice(0, 4)}`, inflow: r2(i), outflow: r2(o), balance: r2(i - o), cumulative: r2(cum) };
  });
}

export interface PayDaySlot { day: string; count: number; value: number; overdue: number }
/** Agenda de pagamentos (terças e quintas): os próximos `n` dias de pagamento com parcelas. */
export function paymentAgenda(pay: Payable[], n = 12): PayDaySlot[] {
  const m = new Map<string, PayDaySlot>();
  for (const p of pay) {
    const s = m.get(p.payDay) ?? { day: p.payDay, count: 0, value: 0, overdue: 0 };
    s.count++; s.value += p.value; if (p.status !== 'A vencer') s.overdue += p.value;
    m.set(p.payDay, s);
  }
  return [...m.values()].sort((a, b) => a.day.localeCompare(b.day)).slice(0, n).map((s) => ({ ...s, value: r2(s.value), overdue: r2(s.overdue) }));
}

export interface Pivot { months: string[]; rows: { key: string; byMonth: Record<string, number>; total: number }[]; totals: Record<string, number>; total: number }
/**
 * Tabela mês a mês (a pagar): uma linha por chave (categoria, obra, conta…), colunas "Vencido" (inclui o que vence
 * hoje, como o indicador) + `months` meses
 * a partir da data-base e "Depois". As linhas vêm da maior para a menor.
 */
export function monthlyPivot<T extends { due: string | null; value: number }>(list: T[], keyOf: (x: T) => string, base: string, months = 6): Pivot {
  const first = base.slice(0, 7);
  const cols = ['Vencido', ...Array.from({ length: months }, (_, i) => addMonths(first + '-01', i).slice(0, 7)), 'Depois'];
  const last = cols[cols.length - 2];
  const col = (x: T) => (!x.due ? first : x.due <= base ? 'Vencido' : x.due.slice(0, 7) > last ? 'Depois' : x.due.slice(0, 7));
  const rows = new Map<string, { key: string; byMonth: Record<string, number>; total: number }>();
  const totals: Record<string, number> = {};
  let total = 0;
  for (const x of list) {
    const k = keyOf(x) || '(sem informação)', c = col(x);
    const r = rows.get(k) ?? { key: k, byMonth: {}, total: 0 };
    r.byMonth[c] = (r.byMonth[c] ?? 0) + x.value; r.total += x.value; rows.set(k, r);
    totals[c] = (totals[c] ?? 0) + x.value; total += x.value;
  }
  const round = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r2(v)]));
  return {
    months: cols,
    rows: [...rows.values()].map((r) => ({ ...r, byMonth: round(r.byMonth), total: r2(r.total) })).sort((a, b) => b.total - a.total),
    totals: round(totals), total: r2(total),
  };
}

export interface OverdueSupplier { supplier: string; count: number; value: number; oldest: string | null; maxDaysLate: number; kind: SupplierKind }
/** Fornecedores com parcelas vencidas (inclui as que vencem hoje), do maior valor para o menor. */
export function overdueSuppliers(pay: Payable[]): OverdueSupplier[] {
  const m = new Map<string, OverdueSupplier>();
  for (const p of pay) {
    if (p.status === 'A vencer') continue;
    const s = m.get(p.supplier) ?? { supplier: p.supplier, count: 0, value: 0, oldest: null, maxDaysLate: 0, kind: p.kind };
    s.count++; s.value += p.value; s.maxDaysLate = Math.max(s.maxDaysLate, p.daysLate);
    if (p.due && (!s.oldest || p.due < s.oldest)) s.oldest = p.due;
    if (p.kind === 'Empreiteiro') s.kind = 'Empreiteiro';
    m.set(p.supplier, s);
  }
  return [...m.values()].map((s) => ({ ...s, value: r2(s.value) })).sort((a, b) => b.value - a.value);
}

/* ---------- Resumo Executivo (mesmos quadros da planilha de análise de contas a pagar) ---------- */

export interface FinPeriod { from: string; to: string }
/** Vencimento dentro do período (sem vencimento conta como hoje). */
export const dueIn = (due: string | null, p: FinPeriod, base: string) => { const d = due ?? base; return d >= p.from && d <= p.to; };

/** Grupo da conta nos quadros por banco: todos os cartões juntos. */
export const accountGroup = (account: string) => (/cart[aã]o/i.test(account) ? 'Cartões' : account || '(sem conta)');
/** Colunas dos quadros por banco: os `n` grupos de maior valor e "Outras". */
export function groupColumns(pay: Payable[], n = 5): string[] {
  const m = new Map<string, number>();
  for (const p of pay) add(m, accountGroup(p.account), p.value);
  const top = [...m].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  return top.length > n ? [...top.slice(0, n), 'Outras'] : top;
}
const colOf = (cols: string[], account: string) => { const g = accountGroup(account); return cols.includes(g) ? g : 'Outras'; };

export interface KeyIndicators {
  total: number; totalN: number; overdue: number; overdueN: number; overdueCard: number; overdueCardN: number;
  today: number; todayN: number; next7: number; next7N: number; next30: number; next30N: number;
  avgPaid3m: number; interest: number; paidInPeriod: number; receivable: number; receivableOverdue: number;
}
/**
 * Números-chave (aba Resumo Executivo): totais das parcelas em aberto com vencimento no período,
 * vencido (antes de hoje), cartão, hoje; próximos 7 e 30 dias contam a partir de amanhã (sem hoje).
 */
export function keyIndicators(pay: Payable[], rec: Receivable[], history: MonthHistory[], base: string, p: FinPeriod, company = ''): KeyIndicators {
  const s = (l: Payable[]) => r2(l.reduce((t, x) => t + x.value, 0));
  const inP = pay.filter((x) => dueIn(x.due, p, base));
  const over = inP.filter((x) => x.status === 'Vencido');
  const card = over.filter((x) => /cart[aã]o/i.test(x.account) || /cart[aã]o/i.test(x.method));
  const today = pay.filter((x) => x.status === 'Vence hoje');
  const n7 = pay.filter((x) => x.due && x.due > base && x.due <= addDays(base, 7));
  const n30 = pay.filter((x) => x.due && x.due > base && x.due <= addDays(base, 30));
  const val = (h: MonthHistory, k: 'paid' | 'interest') => (company ? h.byCompany[company]?.[k] ?? 0 : h[k]);
  const closed = history.filter((h) => h.month < base.slice(0, 7)).slice(-3).map((h) => val(h, 'paid'));
  const months = history.filter((h) => h.month >= p.from.slice(0, 7) && h.month <= p.to.slice(0, 7));
  const recP = rec.filter((x) => dueIn(x.due, p, base));
  return {
    total: s(inP), totalN: inP.length, overdue: s(over), overdueN: over.length, overdueCard: s(card), overdueCardN: card.length,
    today: s(today), todayN: today.length, next7: s(n7), next7N: n7.length, next30: s(n30), next30N: n30.length,
    avgPaid3m: closed.length ? r2(closed.reduce((a, b) => a + b, 0) / closed.length) : 0,
    interest: r2(months.reduce((t, h) => t + val(h, 'interest'), 0)), paidInPeriod: r2(months.reduce((t, h) => t + val(h, 'paid'), 0)),
    receivable: r2(recP.reduce((t, x) => t + x.value, 0)), receivableOverdue: r2(recP.filter((x) => x.status === 'Vencido').reduce((t, x) => t + x.value, 0)),
  };
}

export interface BankMonth { label: string; month: string | null; byGroup: Record<string, number>; total: number; cumulative: number; pctAvg: number | null }
/** Calendário mensal por conta: "Vencido" + cada mês do período (a partir de hoje), com acumulado e % da média mensal paga. */
export function monthlyByAccount(pay: Payable[], base: string, p: FinPeriod, cols: string[], avgPaid: number): BankMonth[] {
  const list = pay.filter((x) => dueIn(x.due, p, base));
  const rows: BankMonth[] = [{ label: 'Vencido', month: null, byGroup: {}, total: 0, cumulative: 0, pctAvg: null }];
  const start = (p.from > base ? p.from : base).slice(0, 7), end = p.to.slice(0, 7);
  for (let m = start; m <= end; m = addMonths(m + '-01', 1).slice(0, 7)) rows.push({ label: m, month: m, byGroup: {}, total: 0, cumulative: 0, pctAvg: null });
  for (const x of list) {
    const r = x.status === 'Vencido' ? rows[0] : rows.find((y) => y.month === (x.due ?? base).slice(0, 7));
    if (!r) continue;
    const g = colOf(cols, x.account);
    r.byGroup[g] = (r.byGroup[g] ?? 0) + x.value; r.total += x.value;
  }
  let cum = 0;
  return rows.map((r, i) => {
    cum += r.total;
    return { ...r, byGroup: Object.fromEntries(Object.entries(r.byGroup).map(([k, v]) => [k, r2(v)])), total: r2(r.total), cumulative: r2(cum), pctAvg: i && avgPaid ? r.total / avgPaid : null };
  });
}

export interface AgendaDay { day: string; week: string; byGroup: Record<string, number>; count: number; total: number; weekTotal: number | null; cumulative: number; urgent: boolean }
/**
 * Agenda semanal (terças e quintas): cada parcela a vencer vai para o dia de pagamento (payDay); vencidos não entram.
 * A 1ª linha ("urgente") é o que precisa sair hoje. Total da semana aparece no último dia de pagamento da semana.
 */
export function weeklyAgenda(pay: Payable[], base: string, p: FinPeriod, cols: string[]): AgendaDay[] {
  const m = new Map<string, AgendaDay>();
  for (const x of pay) {
    if (x.status === 'Vencido' || !dueIn(x.due, p, base)) continue;
    const d = x.payDay;
    const wd = new Date(dayNumber(d) * 86_400_000).getUTCDay();
    const r = m.get(d) ?? { day: d, week: addDays(d, -((wd + 6) % 7)), byGroup: {}, count: 0, total: 0, weekTotal: null, cumulative: 0, urgent: d === base };
    const g = colOf(cols, x.account);
    r.byGroup[g] = (r.byGroup[g] ?? 0) + x.value; r.total += x.value; r.count++;
    m.set(d, r);
  }
  const days = [...m.values()].sort((a, b) => a.day.localeCompare(b.day));
  let cum = 0;
  return days.map((r, i) => {
    cum += r.total;
    const last = i === days.length - 1 || days[i + 1].week !== r.week;
    const weekTotal = last ? days.filter((y) => y.week === r.week).reduce((t, y) => t + y.total, 0) : null;
    return { ...r, byGroup: Object.fromEntries(Object.entries(r.byGroup).map(([k, v]) => [k, r2(v)])), total: r2(r.total), weekTotal: weekTotal == null ? null : r2(weekTotal), cumulative: r2(cum) };
  });
}

export interface CompanyRow { company: string; total: number; overdue: number; today: number; next7: number; next30: number; receivable: number; receivableOverdue: number }
/** Resumo por empresa (aba Resumo por Empresa): a pagar no período e a receber, separados pela conta bancária. */
export function companySummary(pay: Payable[], rec: Receivable[], base: string, p: FinPeriod): CompanyRow[] {
  const cos = [...new Set([...pay.map((x) => x.company), ...rec.map((x) => x.company)])].sort();
  return cos.map((c) => {
    const k = keyIndicators(pay.filter((x) => x.company === c), rec.filter((x) => x.company === c), [], base, p);
    return { company: c, total: k.total, overdue: k.overdue, today: k.today, next7: k.next7, next30: k.next30, receivable: k.receivable, receivableOverdue: k.receivableOverdue };
  }).sort((a, b) => b.total - a.total);
}
