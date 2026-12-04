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
 * Sem I/O: recebe as abas como matrizes (1ª linha = cabeçalho) e a data-base 'YYYY-MM-DD'.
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
export interface MonthHistory { month: string; paid: number; received: number; balance: number; interest: number; byCompany: Record<string, { paid: number; received: number }> }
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

/* ---------- cálculo ---------- */

const isModel = (name: string) => name.startsWith('[Obra Modelo]');
const add = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);

export function computeFinance(tabs: FinTabs, base: string, overrides: Record<string, string> = {}): FinanceData {
  const L = tabRows(tabs, 'Lançamentos'), P = tabRows(tabs, 'Pagamentos'), F = tabRows(tabs, 'Faturamentos'), R = tabRows(tabs, 'Recebimentos');
  const O = tabRows(tabs, 'Obras'), I = tabRows(tabs, 'Itens Orçamento'), C = tabRows(tabs, 'Cronograma'), PR = tabRows(tabs, 'Propostas');
  const company = (a: string) => companyOf(a, overrides);
  const val = (r: Row, k: string) => brNumber(r[k]) ?? 0;
  const late = (due: string | null) => (due && due < base ? dayNumber(base) - dayNumber(due) : 0);

  const jobName = new Map<string, string>(); const jobStatus = new Map<string, string>();
  for (const o of O) { jobName.set(idOf(o.id), txt(o.nome)); jobStatus.set(idOf(o.id), txt(o.status_obra)); }
  const jobOf = (id: FinCell) => { const k = idOf(id); return k ? jobName.get(k) ?? NO_JOB : NO_JOB; };

  // ---- a pagar ----
  const pk = (r: Row) => idOf(r.id_lancamento) + '|' + idOf(r.numero_parcela);
  const paidKeys = new Set(P.map(pk));
  // forma de pagamento: a do último pagamento do mesmo lançamento
  const method = new Map<string, { at: string; m: string }>();
  for (const p of P) {
    const id = idOf(p.id_lancamento), at = brDate(p.data_pagamento) ?? '', m = txt(p.forma_pagamento);
    const cur = method.get(id);
    if (m && (!cur || at >= cur.at)) method.set(id, { at, m });
  }
  // em ordem de vencimento (sem data por último), como a relação detalhada do relatório
  const openL = L.filter((r) => !paidKeys.has(pk(r)))
    .sort((a, b) => (brDate(a.data_vencimento) ?? '9999').localeCompare(brDate(b.data_vencimento) ?? '9999') || txt(a.fornecedor).localeCompare(txt(b.fornecedor)));
  const payables: Payable[] = openL.map((a, i) => {
    const due = brDate(a.data_vencimento), account = txt(a.conta_bancaria), v = val(a, 'valor_parcela'), cat = txt(a.categoria);
    const m = method.get(idOf(a.id_lancamento))?.m ?? (account.includes('Cartão') ? 'Cartão de crédito' : 'Não informada');
    return {
      id: `${idOf(a.id_lancamento)}-${idOf(a.numero_parcela)}-${i}`, due, payDay: payDay(due, base), status: dueStatus(due, base), daysLate: late(due),
      supplier: txt(a.fornecedor), description: txt(a.descricao).slice(0, 80), category: cat, kind: supplierKind(cat, v),
      job: jobOf(a.id_obra), account, company: company(account), method: m, value: r2(v),
    };
  });

  // ---- a receber ----
  const rk = (r: Row) => idOf(r.id_faturamento) + '|' + idOf(r.numero_parcela);
  const recKeys = new Set(R.map(rk));
  const openF = F.filter((r) => !recKeys.has(rk(r))).sort((a, b) => (brDate(a.data_vencimento) ?? '9999').localeCompare(brDate(b.data_vencimento) ?? '9999'));
  const receivables: Receivable[] = openF.map((f) => {
    const due = brDate(f.data_vencimento), account = txt(f.conta_bancaria);
    return {
      id: `${idOf(f.id_faturamento)}-${idOf(f.numero_parcela)}`, due, status: dueStatus(due, base), daysLate: late(due),
      client: txt(f.cliente), description: txt(f.descricao).slice(0, 80), job: jobOf(f.id_obra), invoice: txt(f.numero_documento),
      account, company: company(account), value: r2(val(f, 'valor_parcela')),
    };
  });

  // ---- histórico mensal (realizado), últimos 24 meses ----
  const firstMonth = addMonths(base.slice(0, 8) + '01', -24).slice(0, 7), lastMonth = base.slice(0, 7);
  const hist = new Map<string, MonthHistory>();
  const month = (m: string) => {
    let h = hist.get(m);
    if (!h) hist.set(m, (h = { month: m, paid: 0, received: 0, balance: 0, interest: 0, byCompany: {} }));
    return h;
  };
  const byCo = (h: MonthHistory, co: string) => (h.byCompany[co] ??= { paid: 0, received: 0 });
  for (const p of P) {
    const d = brDate(p.data_pagamento); if (!d) continue;
    const m = d.slice(0, 7); if (m < firstMonth || m > lastMonth) continue;
    const h = month(m), v = val(p, 'valor_pago');
    h.paid += v; h.interest += val(p, 'valor_juros_e_multa'); byCo(h, company(txt(p.conta_bancaria))).paid += v;
  }
  for (const r of R) {
    const d = brDate(r.data_recebimento); if (!d) continue;
    const m = d.slice(0, 7); if (m < firstMonth || m > lastMonth) continue;
    const h = month(m), v = val(r, 'valor_recebido');
    h.received += v; byCo(h, company(txt(r.conta_bancaria))).received += v;
  }
  const history = [...hist.values()].sort((a, b) => a.month.localeCompare(b.month)).map((h) => ({
    ...h, paid: r2(h.paid), received: r2(h.received), balance: r2(h.received - h.paid), interest: r2(h.interest),
    byCompany: Object.fromEntries(Object.entries(h.byCompany).map(([k, v]) => [k, { paid: r2(v.paid), received: r2(v.received) }])),
  }));

  // ---- obras ----
  const budCost = new Map<string, number>(), budPrice = new Map<string, number>();
  for (const it of I) {
    if (txt(it.etapa_item).toLowerCase() !== 'etapa') continue;
    const k = idOf(it.id_obra); add(budCost, k, val(it, 'custo_total_item')); add(budPrice, k, val(it, 'preco_total_item'));
  }
  const paidBy = new Map<string, number>(), payBy = new Map<string, number>(), invBy = new Map<string, number>(), recBy = new Map<string, number>(), arBy = new Map<string, number>();
  for (const p of P) add(paidBy, idOf(p.id_obra), val(p, 'valor_pago'));
  for (const a of openL) add(payBy, idOf(a.id_obra), val(a, 'valor_parcela'));
  for (const f of F) add(invBy, idOf(f.id_obra), val(f, 'valor_parcela'));
  for (const r of R) add(recBy, idOf(r.id_obra), val(r, 'valor_recebido'));
  for (const f of openF) add(arBy, idOf(f.id_obra), val(f, 'valor_parcela'));
  const plannedEnd = new Map<string, string>(), lateStages = new Map<string, number>();
  for (const c of C) {
    if (txt(c.etapa_item).toLowerCase() !== 'etapa') continue;
    const k = idOf(c.id_obra), end = brDate(c.data_fim_planejado);
    if (end && (!plannedEnd.has(k) || end > plannedEnd.get(k)!)) plannedEnd.set(k, end);
    if (end && end < base && !brDate(c.data_fim_realizado)) add(lateStages, k, 1);
  }
  const jobs: JobHealth[] = [];
  for (const [k, name] of jobName) {
    if (isModel(name)) continue;
    const st = jobStatus.get(k) ?? '', g = paidBy.get(k) ?? 0, pa = payBy.get(k) ?? 0, ar = arBy.get(k) ?? 0;
    if (st !== 'Em Andamento' && st !== 'A Iniciar' && !pa && !ar) continue;
    const oc = budCost.get(k) ?? 0, op = budPrice.get(k) ?? 0, inv = invBy.get(k) ?? 0, rec = recBy.get(k) ?? 0;
    jobs.push({
      job: name, status: st, budgetCost: r2(oc), paid: r2(g), payable: r2(pa), committed: r2(g + pa), pctBudget: oc ? r2((g + pa) / oc) : null,
      budgetPrice: r2(op), invoiced: r2(inv), received: r2(rec), receivable: r2(ar), toInvoice: op ? r2(Math.max(op - inv, 0)) : null,
      cashResult: r2(rec - g), plannedEnd: plannedEnd.get(k) ?? null, lateStages: lateStages.get(k) ?? 0,
    });
  }
  jobs.sort((a, b) => b.committed - a.committed);

  // ---- propostas ----
  const proposals: Proposal[] = PR.filter((p) => !isModel(txt(p.obra))).map((p) => ({
    proposal: txt(p.obra), client: txt(p.cliente) || null, status: txt(p.status_proposta), owner: txt(p.responsavel),
    created: brDate(p.data_criacao), sold: brDate(p.data_venda), value: r2(val(p, 'preco_total_com_desconto')),
  }));

  // ---- contas bancárias (para a tela Contas × Empresa) ----
  const from12 = addMonths(base, -12);
  const acc = new Map<string, AccountInfo>();
  const accOf = (a: string) => {
    let x = acc.get(a);
    if (!x) acc.set(a, (x = { account: a, company: company(a), defined: !!overrides[a], payable: 0, receivable: 0, paid12m: 0, received12m: 0, lastMove: null }));
    return x;
  };
  const touch = (x: AccountInfo, d: string | null) => { if (d && d <= base && (!x.lastMove || d > x.lastMove)) x.lastMove = d; };
  for (const p of payables) if (p.account) accOf(p.account).payable += p.value;
  for (const r of receivables) if (r.account) accOf(r.account).receivable += r.value;
  for (const p of P) { const a = txt(p.conta_bancaria), d = brDate(p.data_pagamento); if (!a) continue; const x = accOf(a); touch(x, d); if (d && d >= from12 && d <= base) x.paid12m += val(p, 'valor_pago'); }
  for (const r of R) { const a = txt(r.conta_bancaria), d = brDate(r.data_recebimento); if (!a) continue; const x = accOf(a); touch(x, d); if (d && d >= from12 && d <= base) x.received12m += val(r, 'valor_recebido'); }
  for (const l of L) { const a = txt(l.conta_bancaria); if (a) touch(accOf(a), brDate(l.data_lancamento) ?? brDate(l.data_competencia)); }
  const accounts = [...acc.values()].map((x) => ({ ...x, payable: r2(x.payable), receivable: r2(x.receivable), paid12m: r2(x.paid12m), received12m: r2(x.received12m) }))
    .sort((a, b) => (a.company === UNKNOWN_COMPANY ? 0 : 1) - (b.company === UNKNOWN_COMPANY ? 0 : 1) || b.payable + b.paid12m - (a.payable + a.paid12m));

  // ---- indicadores gerais ----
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
    counts: { lancamentos: L.length, pagamentos: P.length, faturamentos: F.length, recebimentos: R.length, obras: O.length, itensOrcamento: I.length, cronograma: C.length, propostas: PR.length },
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
