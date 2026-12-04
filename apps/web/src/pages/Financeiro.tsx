/**
 * Financeiro: painel de contas a pagar e a receber da Matias Brasil, a partir da planilha do Mais Controle.
 * Telas: Painel (resumo e gráficos), A pagar, A receber, Obras, Propostas, Contas × Empresa e Sincronização.
 * As regras ficam em @sgi/core (computeFinance e as agregações); o filtro de empresa vale para todas as telas.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  cashFlow, financeSummary, monthlyPivot, overdueSuppliers, paymentAgenda, UNKNOWN_COMPANY,
  type FinanceData, type FinanceSummary, type FlowMonth, type Payable, type Receivable,
} from '@sgi/core';
import { api, apiUrl } from '../lib/api';
import { fd, fdt, nf, rs } from '../lib/format';
import { useAuth } from '../lib/auth';
import { finSyncScript } from '../lib/fin-sync-script';
import { gzipJson, readFinanceFile } from '../lib/fin-import';
import { DataTable, Header, Kpi, Loading, type Col } from '../components/ui';

interface FinanceResponse {
  empty: boolean; companies: string[]; data?: FinanceData; receivedAt?: string; sheetUpdatedAt?: string | null;
  previous?: { day: string; summary: Partial<FinanceSummary> } | null;
}

export const useFinance = () => {
  const { can } = useAuth();
  return useQuery({ queryKey: ['finance'], queryFn: () => api<FinanceResponse>('/finance'), enabled: can('ADMIN'), staleTime: 5 * 60_000 });
};

/* ---------- filtro de empresa (guardado no navegador) ---------- */
const CO_KEY = 'sgi.fin.company';
function useCompanyFilter() {
  const [co, setCo] = useState(() => localStorage.getItem(CO_KEY) ?? '');
  return [co, (v: string) => { localStorage.setItem(CO_KEY, v); setCo(v); }] as const;
}

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthLabel = (m: string) => (/^\d{4}-\d{2}$/.test(m) ? `${MONTHS[+m.slice(5) - 1]}/${m.slice(2, 4)}` : m);
const WD = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const weekday = (iso: string) => WD[new Date(iso + 'T12:00:00Z').getUTCDay()];
/** R$ abreviado para eixos e cartões: 1,2 mi · 350 mil. */
const short = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e6) return nf(v / 1e6, 1) + ' mi';
  if (a >= 1e3) return nf(v / 1e3, 0) + ' mil';
  return nf(v, 0);
};
const statusChip = (s: string) => <span className={'chip ' + (s === 'Vencido' ? 'bad' : s === 'Vence hoje' ? 'warn' : '')}>{s}</span>;

/** Moldura comum: cabeçalho, filtro de empresa, aviso de contas sem empresa e estado vazio. */
function Shell({ title, sub, children, plain }: { title: string; sub: string; plain?: boolean; children: (d: FinanceData, co: string, r: FinanceResponse) => ReactNode }) {
  const q = useFinance();
  const [co, setCo] = useCompanyFilter();
  const r = q.data;
  const d = r?.data;
  const options = useMemo(() => (d ? [...new Set([...d.payables.map((p) => p.company), ...d.receivables.map((x) => x.company)])].sort() : []), [d]);
  const unknown = d?.accounts.filter((a) => a.company === UNKNOWN_COMPANY && (a.payable || a.receivable || a.paid12m)) ?? [];
  return (
    <>
      <Header title={title} sub={sub}
        actions={r?.receivedAt && <div className="asof">Planilha do Mais Controle: {r.sheetUpdatedAt ?? '—'}<br />Recebida pelo SGI: {fdt(r.receivedAt)} · data-base {fd(d?.base)}</div>} />
      <Loading q={q} />
      {r?.empty && <div className="panel" style={{ maxWidth: 680 }}>
        <p style={{ marginTop: 0 }}><b>Ainda não chegaram dados do Mais Controle.</b></p>
        <p className="note">Importe a planilha ou o relatório do Mais Controle, ou ligue o envio automático, em <Link to="/financeiro/sincronizacao">Financeiro → Importação</Link>.</p>
      </div>}
      {d && <>
        {!plain && <div className="tools per" style={{ alignItems: 'center' }}>
          <label className="note" htmlFor="fin-co">Empresa</label>
          <select id="fin-co" value={options.includes(co) ? co : ''} onChange={(e) => setCo(e.target.value)}>
            <option value="">Todas as empresas</option>{options.map((o) => <option key={o}>{o}</option>)}
          </select>
        </div>}
        {!plain && unknown.length > 0 && <div className="banner" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <span><b>{unknown.length} conta{unknown.length > 1 ? 's' : ''} sem empresa</b> ({unknown.slice(0, 3).map((a) => a.account).join(', ')}{unknown.length > 3 ? '…' : ''}): os valores delas aparecem como "{UNKNOWN_COMPANY}".</span>
          <Link className="btn sm" to="/financeiro/contas">Definir empresa</Link>
        </div>}
        {children(d, options.includes(co) ? co : '', r!)}
      </>}
    </>
  );
}

const byCo = <T extends { company: string }>(l: T[], co: string) => (co ? l.filter((x) => x.company === co) : l);

/* ---------- gráfico de barras agrupadas (entradas × saídas) ---------- */
function PairChart({ rows, a, b }: { rows: { label: string; a: number; b: number; title?: string }[]; a: string; b: string }) {
  const W = 760, H = 250, L = 58, B = 28, T = 16, R = 8, cw = W - L - R, ch = H - T - B;
  const max = Math.max(1, ...rows.flatMap((r) => [r.a, r.b]));
  const p = Math.pow(10, Math.floor(Math.log10(max)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => max / v <= 5) ?? p * 10;
  const top = Math.ceil(max / step) * step;
  const gw = cw / rows.length, bw = Math.min(18, (gw * 0.8) / 2);
  const grid: number[] = []; for (let v = 0; v <= top; v += step) grid.push(v);
  const y = (v: number) => T + ch - (v / top) * ch;
  return (
    <>
      <div className="legend"><span><i style={{ background: 'var(--c1)' }} />{a}</span><span><i style={{ background: 'var(--c2)' }} />{b}</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${a} e ${b} por mês`}>
        {grid.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="10.5" fill="var(--muted)">{short(v)}</text></g>)}
        {rows.map((r, i) => {
          const x0 = L + gw * i + (gw - bw * 2) / 2;
          return <g key={r.label}>
            <title>{`${r.title ?? r.label}\n${a}: ${rs(r.a)}\n${b}: ${rs(r.b)}\nSaldo: ${rs(r.a - r.b)}`}</title>
            <rect x={L + gw * i} y={T} width={gw} height={ch} fill="transparent" />
            {r.a > 0 && <rect x={x0 + 1} y={y(r.a)} width={bw - 2} height={T + ch - y(r.a)} rx={2} fill="var(--c1)" />}
            {r.b > 0 && <rect x={x0 + bw + 1} y={y(r.b)} width={bw - 2} height={T + ch - y(r.b)} rx={2} fill="var(--c2)" />}
            {(rows.length <= 16 || i % 2 === (rows.length - 1) % 2) && <text x={L + gw * (i + 0.5)} y={H - 9} textAnchor="middle" fontSize="10.5" fill="var(--muted)">{r.label}</text>}
          </g>;
        })}
      </svg>
    </>
  );
}

/** Variação desde o resumo do último dia guardado ("+ R$ 1.234,00 desde 03/12"). */
const delta = (now: number, before?: number, day?: string) => {
  if (before == null || !day || Math.abs(now - before) < 0.005) return undefined;
  return `${now > before ? '+' : '−'} ${rs(Math.abs(now - before))} desde ${fd(day).slice(0, 5)}`;
};

/* ---------- Painel ---------- */
export function FinPainel() {
  return (
    <Shell title="Financeiro" sub="Contas a pagar e a receber, fluxo de caixa e obras, com os dados do Mais Controle.">
      {(d, co, r) => {
        const pay = byCo(d.payables, co), rec = byCo(d.receivables, co);
        const s = financeSummary(pay, rec, d.base);
        const prev = co ? undefined : r.previous?.summary;
        const flow = cashFlow(pay, rec, d.base);
        const hist = d.history.map((h) => ({ month: h.month, paid: co ? h.byCompany[co]?.paid ?? 0 : h.paid, received: co ? h.byCompany[co]?.received ?? 0 : h.received }));
        return <>
          <h2>Hoje ({fd(d.base)})</h2>
          <div className="kpis">
            <Kpi label="A pagar em aberto" value={rs(s.payable)} note={`${nf(s.payableN)} parcelas`} />
            <Kpi label="A pagar vencido (inclui hoje)" value={rs(s.overdue)} note={delta(s.overdue, prev?.overdue, r.previous?.day) ?? `${nf(s.overdueN)} parcelas`} />
            <Kpi label="Próximos 7 dias" value={rs(s.next7)} />
            <Kpi label="A pagar no mês" value={rs(s.thisMonth)} />
            <Kpi label="A receber em aberto" value={rs(s.receivable)} />
            <Kpi label="A receber vencido" value={rs(s.receivableOverdue)} note={`${nf(s.receivableOverdueN)} faturas`} />
            <Kpi label="Saldo das contas lançadas (12 meses)" value={rs(s.balance12m)} note="a receber − a pagar" />
          </div>
          {!co && <>
            <h2>Obras e comercial</h2>
            <div className="kpis">
              <Kpi label="A faturar (obras em andamento)" value={'R$ ' + short(d.global.toInvoice)} note="orçamento de venda − faturado" />
              <Kpi label="Obras acima do orçado" value={nf(d.global.jobsOverBudget)} note={`de ${nf(d.jobs.length)} obras acompanhadas`} />
              <Kpi label="Média paga por mês" value={rs(d.global.avgPaid3m)} note="últimos 3 meses fechados" />
              <Kpi label="Juros e multas pagos" value={rs(d.global.interest12m)} note="últimos 12 meses" />
              <Kpi label="Propostas aguardando o cliente" value={'R$ ' + short(d.global.proposalsDelivered)} note={`${nf(d.global.proposalsDeliveredN)} proposta${d.global.proposalsDeliveredN === 1 ? '' : 's'}`} />
            </div>
          </>}
          <h2>Fluxo de caixa projetado — próximos 12 meses</h2>
          <div className="panel">
            <PairChart a="Entradas (a receber)" b="Saídas (a pagar)" rows={flow.map((f) => ({ label: f.month === 'atrasado' ? 'atraso' : monthLabel(f.month), title: f.label, a: f.inflow, b: f.outflow }))} />
            <FlowTable flow={flow} />
            <div className="note">Só o que já está lançado no Mais Controle. Entradas ainda não faturadas (o "a faturar" das obras) não entram.</div>
          </div>
          <h2>Pago × recebido — últimos 24 meses</h2>
          <div className="panel">
            <PairChart a="Recebido" b="Pago" rows={hist.map((h) => ({ label: monthLabel(h.month), a: h.received, b: h.paid }))} />
            {co && <div className="note">Pelo filtro de empresa, conforme a conta bancária de cada pagamento e recebimento.</div>}
          </div>
        </>;
      }}
    </Shell>
  );
}

function FlowTable({ flow }: { flow: FlowMonth[] }) {
  return (
    <div className="tw chart-table"><table>
      <thead><tr><th>Mês</th>{flow.map((f) => <th key={f.month} className="n">{f.month === 'atrasado' ? 'Em atraso' : monthLabel(f.month)}</th>)}</tr></thead>
      <tbody>
        <tr><td>Entradas</td>{flow.map((f) => <td key={f.month} className="n">{short(f.inflow)}</td>)}</tr>
        <tr><td>Saídas</td>{flow.map((f) => <td key={f.month} className="n">{short(f.outflow)}</td>)}</tr>
        <tr><td><b>Acumulado</b></td>{flow.map((f) => <td key={f.month} className="n" style={{ color: f.cumulative < 0 ? 'var(--bad)' : undefined }}><b>{short(f.cumulative)}</b></td>)}</tr>
      </tbody>
    </table></div>
  );
}

/* ---------- A pagar ---------- */
const DIMS: [string, string, (p: Payable) => string][] = [
  ['categoria', 'Categoria', (p) => p.category], ['obra', 'Obra', (p) => p.job], ['conta', 'Conta bancária', (p) => p.account],
  ['forma', 'Forma de pagamento', (p) => p.method], ['fornecedor', 'Fornecedor', (p) => p.supplier], ['tipo', 'Tipo de fornecedor', (p) => p.kind],
  ['empresa', 'Empresa', (p) => p.company],
];

export function FinPagar() {
  const [dim, setDim] = useState('categoria');
  return (
    <Shell title="Contas a pagar" sub="Parcelas em aberto no Mais Controle. Pagamentos às terças e quintas.">
      {(d, co) => {
        const pay = byCo(d.payables, co);
        const s = financeSummary(pay, [], d.base);
        const agenda = paymentAgenda(pay, 12);
        const dd = DIMS.find((x) => x[0] === dim) ?? DIMS[0];
        const pv = monthlyPivot(pay, dd[2], d.base, 6);
        const late = overdueSuppliers(pay);
        const cols: Col<Payable>[] = [
          { h: 'Vencimento', v: (p) => p.due, f: (p) => fd(p.due) },
          { h: 'Pagar em', v: (p) => p.payDay, f: (p) => `${weekday(p.payDay)} ${fd(p.payDay).slice(0, 5)}` },
          { h: 'Situação', v: (p) => p.status, f: (p) => <>{statusChip(p.status)}{p.daysLate > 0 && <span className="note"> {p.daysLate} d</span>}</> },
          { h: 'Fornecedor', v: (p) => p.supplier }, { h: 'Descrição', v: (p) => p.description, w: true },
          { h: 'Categoria', v: (p) => p.category }, { h: 'Obra', v: (p) => p.job }, { h: 'Conta', v: (p) => p.account },
          { h: 'Empresa', v: (p) => p.company }, { h: 'Forma', v: (p) => p.method }, { h: 'Valor', v: (p) => p.value, f: (p) => rs(p.value), n: true },
        ];
        return <>
          <div className="kpis">
            <Kpi label="A pagar em aberto" value={rs(s.payable)} note={`${nf(s.payableN)} parcelas`} />
            <Kpi label="Vencido (inclui hoje)" value={rs(s.overdue)} note={`${nf(s.overdueN)} parcelas`} />
            <Kpi label="Próximos 7 dias" value={rs(s.next7)} />
            <Kpi label="No mês" value={rs(s.thisMonth)} />
          </div>
          <div className="two">
            <div><h2>Agenda de pagamentos (terças e quintas)</h2>
              <div className="panel"><div className="tw"><table>
                <thead><tr><th>Dia</th><th className="n">Parcelas</th><th className="n">Valor</th><th className="n">Já vencido</th></tr></thead>
                <tbody>{agenda.map((a) => <tr key={a.day}><td>{weekday(a.day)} {fd(a.day)}{a.day === d.base ? ' (hoje)' : ''}</td><td className="n">{nf(a.count)}</td><td className="n">{rs(a.value)}</td><td className="n">{a.overdue ? rs(a.overdue) : ''}</td></tr>)}</tbody>
              </table></div>
              <div className="note">Cada parcela vai para a terça ou quinta anterior ao vencimento. O que já venceu fica para hoje.</div></div>
            </div>
            <div><h2>Fornecedores vencidos</h2>
              <div className="panel"><div className="tw" style={{ maxHeight: 420, overflow: 'auto' }}><table>
                <thead><tr><th>Fornecedor</th><th className="n">Parcelas</th><th className="n">Mais antiga</th><th className="n">Valor</th></tr></thead>
                <tbody>
                  {late.map((x) => <tr key={x.supplier}><td>{x.supplier}{x.kind === 'Empreiteiro' && <span className="chip" style={{ marginLeft: 6 }}>Empreiteiro</span>}</td><td className="n">{nf(x.count)}</td><td className="n">{fd(x.oldest)} ({x.maxDaysLate} d)</td><td className="n">{rs(x.value)}</td></tr>)}
                  {!late.length && <tr><td colSpan={4}>Nenhum fornecedor vencido. 🎉</td></tr>}
                </tbody>
              </table></div></div>
            </div>
          </div>
          <h2>Mês a mês</h2>
          <div className="panel">
            <div className="tools"><select aria-label="Agrupar por" value={dim} onChange={(e) => setDim(e.target.value)}>{DIMS.map(([k, l]) => <option key={k} value={k}>Por {l.toLowerCase()}</option>)}</select></div>
            <div className="tw" style={{ maxHeight: 480, overflow: 'auto' }}><table>
              <thead><tr><th>{dd[1]}</th>{pv.months.map((m) => <th key={m} className="n">{monthLabel(m)}</th>)}<th className="n">Total</th></tr></thead>
              <tbody>
                {pv.rows.map((r) => <tr key={r.key}><td>{r.key}</td>{pv.months.map((m) => <td key={m} className="n">{r.byMonth[m] ? nf(r.byMonth[m], 2) : ''}</td>)}<td className="n"><b>{nf(r.total, 2)}</b></td></tr>)}
                <tr><td><b>Total</b></td>{pv.months.map((m) => <td key={m} className="n"><b>{pv.totals[m] ? nf(pv.totals[m], 2) : ''}</b></td>)}<td className="n"><b>{nf(pv.total, 2)}</b></td></tr>
              </tbody>
            </table></div>
            <div className="note">"Vencido" inclui o que vence hoje. "Depois" soma os meses seguintes.</div>
          </div>
          <h2>Todas as parcelas em aberto</h2>
          <div className="panel"><DataTable rows={pay} cols={cols} filter={{ label: 'Situação', v: (p) => p.status }} limit={500} maxh={600} /></div>
        </>;
      }}
    </Shell>
  );
}

/* ---------- A receber ---------- */
export function FinReceber() {
  return (
    <Shell title="Contas a receber" sub="Faturas emitidas no Mais Controle e ainda não recebidas.">
      {(d, co) => {
        const rec = byCo(d.receivables, co);
        const s = financeSummary([], rec, d.base);
        const clients = [...rec.reduce((m, r) => m.set(r.client, (m.get(r.client) ?? 0) + r.value), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
        const cols: Col<Receivable>[] = [
          { h: 'Vencimento', v: (r) => r.due, f: (r) => fd(r.due) },
          { h: 'Situação', v: (r) => r.status, f: (r) => <>{statusChip(r.status)}{r.daysLate > 0 && <span className="note"> {r.daysLate} d</span>}</> },
          { h: 'Cliente', v: (r) => r.client }, { h: 'Descrição', v: (r) => r.description, w: true }, { h: 'NF', v: (r) => r.invoice },
          { h: 'Obra', v: (r) => r.job }, { h: 'Conta', v: (r) => r.account }, { h: 'Empresa', v: (r) => r.company },
          { h: 'Valor', v: (r) => r.value, f: (r) => rs(r.value), n: true },
        ];
        return <>
          <div className="kpis">
            <Kpi label="A receber em aberto" value={rs(s.receivable)} note={`${nf(rec.length)} faturas`} />
            <Kpi label="Vencido" value={rs(s.receivableOverdue)} note={`${nf(s.receivableOverdueN)} faturas`} />
            {clients.slice(0, 3).map(([c, v]) => <Kpi key={c} label={c} value={rs(v)} />)}
          </div>
          <h2>Faturas em aberto</h2>
          <div className="panel"><DataTable rows={rec} cols={cols} filter={{ label: 'Situação', v: (r) => r.status }} /></div>
        </>;
      }}
    </Shell>
  );
}

/* ---------- Obras ---------- */
export function FinObras() {
  return (
    <Shell plain title="Saúde das obras" sub="Orçado × comprometido (pago + a pagar), faturado × recebido e etapas atrasadas.">
      {(d) => {
        type J = FinanceData['jobs'][number];
        const pct = (j: J) => j.pctBudget == null ? <span className="note">sem orçamento</span>
          : <span className={'chip ' + (j.pctBudget > 1 ? 'bad' : j.pctBudget > 0.9 ? 'warn' : 'ok')}>{nf(j.pctBudget * 100, 0)}%</span>;
        const cols: Col<J>[] = [
          { h: 'Obra', v: (j) => j.job, w: true }, { h: 'Situação', v: (j) => j.status },
          { h: 'Orçado (custo)', v: (j) => j.budgetCost, f: (j) => rs(j.budgetCost), n: true },
          { h: 'Pago', v: (j) => j.paid, f: (j) => rs(j.paid), n: true }, { h: 'A pagar', v: (j) => j.payable, f: (j) => rs(j.payable), n: true },
          { h: '% do orçado', v: (j) => j.pctBudget, f: pct, n: true },
          { h: 'Venda', v: (j) => j.budgetPrice, f: (j) => rs(j.budgetPrice), n: true }, { h: 'Faturado', v: (j) => j.invoiced, f: (j) => rs(j.invoiced), n: true },
          { h: 'Recebido', v: (j) => j.received, f: (j) => rs(j.received), n: true }, { h: 'A receber', v: (j) => j.receivable, f: (j) => rs(j.receivable), n: true },
          { h: 'A faturar', v: (j) => j.toInvoice, f: (j) => rs(j.toInvoice), n: true },
          { h: 'Caixa (recebido − pago)', v: (j) => j.cashResult, f: (j) => <span style={{ color: j.cashResult < 0 ? 'var(--bad)' : undefined }}>{rs(j.cashResult)}</span>, n: true },
          { h: 'Fim planejado', v: (j) => j.plannedEnd, f: (j) => fd(j.plannedEnd) },
          { h: 'Etapas atrasadas', v: (j) => j.lateStages, f: (j) => (j.lateStages ? <span className="chip warn">{j.lateStages}</span> : ''), n: true },
        ];
        return <>
          <div className="kpis">
            <Kpi label="Obras em andamento" value={nf(d.global.jobsInProgress)} />
            <Kpi label="Acima do orçado" value={nf(d.global.jobsOverBudget)} />
            <Kpi label="A faturar (em andamento)" value={rs(d.global.toInvoice)} />
          </div>
          <div className="panel" style={{ marginTop: 12 }}><DataTable rows={d.jobs} cols={cols} filter={{ label: 'Situação', v: (j) => j.status }} /></div>
          <div className="note">Lista as obras em andamento ou a iniciar e as demais que ainda têm contas em aberto. Não filtra por empresa.</div>
        </>;
      }}
    </Shell>
  );
}

/* ---------- Propostas ---------- */
export function FinPropostas() {
  return (
    <Shell plain title="Propostas" sub="Propostas comerciais cadastradas no Mais Controle.">
      {(d) => {
        type P = FinanceData['proposals'][number];
        const cols: Col<P>[] = [
          { h: 'Proposta / obra', v: (p) => p.proposal, w: true }, { h: 'Cliente', v: (p) => p.client }, { h: 'Situação', v: (p) => p.status },
          { h: 'Responsável', v: (p) => p.owner }, { h: 'Criada', v: (p) => p.created, f: (p) => fd(p.created) }, { h: 'Vendida', v: (p) => p.sold, f: (p) => fd(p.sold) },
          { h: 'Valor', v: (p) => p.value, f: (p) => rs(p.value), n: true },
        ];
        const byStatus = [...d.proposals.reduce((m, p) => m.set(p.status, [(m.get(p.status)?.[0] ?? 0) + 1, (m.get(p.status)?.[1] ?? 0) + p.value]), new Map<string, [number, number]>())];
        return <>
          <div className="kpis">{byStatus.map(([s, [n, v]]) => <Kpi key={s} label={s} value={'R$ ' + short(v)} note={`${n} proposta${n > 1 ? 's' : ''}`} />)}</div>
          <div className="panel" style={{ marginTop: 12 }}><DataTable rows={d.proposals} cols={cols} filter={{ label: 'Situação', v: (p) => p.status }} /></div>
        </>;
      }}
    </Shell>
  );
}

/* ---------- Contas × Empresa ---------- */
export function FinContas() {
  const qc = useQueryClient();
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const save = async (account: string, company: string | null) => {
    if (company === '__outra') {
      const v = prompt(`Empresa da conta "${account}":`);
      if (!v?.trim()) return;
      company = v.trim();
    }
    setBusy(account); setErr('');
    try { await api('/finance/accounts', { method: 'PUT', json: { account, company } }); await qc.invalidateQueries({ queryKey: ['finance'] }); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(''); }
  };
  return (
    <Shell plain title="Contas × Empresa" sub="De qual empresa é cada conta bancária do Mais Controle. Vale para todos os totais por empresa.">
      {(d, _co, r) => <>
        <div className="panel" style={{ marginBottom: 12 }}>
          <p className="note" style={{ margin: 0 }}>Regra padrão: <b>Banco Unicred</b> e cartões "Matias 26" → Matias 26 · <b>Banco Sicoob Empreendimentos</b> e cartões "Matias 44" → Matias 44 ·
            contas com "Diego" → Diego Rafael Brasil · as demais ficam <b>{UNKNOWN_COMPANY}</b>. Escolha a empresa abaixo para mudar; "Regra padrão" desfaz a escolha.</p>
        </div>
        {err && <div className="err">{err}</div>}
        <div className="panel"><div className="tw"><table>
          <thead><tr><th>Conta bancária</th><th>Empresa</th><th className="n">A pagar</th><th className="n">A receber</th><th className="n">Pago (12 meses)</th><th className="n">Recebido (12 meses)</th><th className="n">Último movimento</th></tr></thead>
          <tbody>{d.accounts.map((a) => (
            <tr key={a.account} style={a.company === UNKNOWN_COMPANY ? { background: 'var(--warn-bg)' } : undefined}>
              <td>{a.account}</td>
              <td>
                <select aria-label={`Empresa da conta ${a.account}`} disabled={busy === a.account} value={a.defined ? a.company : ''} onChange={(e) => save(a.account, e.target.value || null)}>
                  <option value="">Regra padrão ({a.defined ? 'outra' : a.company})</option>
                  {[...new Set([...r.companies, ...(a.defined ? [a.company] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
                  <option value="__outra">Outra…</option>
                </select>
                {a.defined && <span className="chip ok" style={{ marginLeft: 6 }}>definida</span>}
              </td>
              <td className="n">{a.payable ? rs(a.payable) : ''}</td><td className="n">{a.receivable ? rs(a.receivable) : ''}</td>
              <td className="n">{a.paid12m ? rs(a.paid12m) : ''}</td><td className="n">{a.received12m ? rs(a.received12m) : ''}</td>
              <td className="n">{fd(a.lastMove)}</td>
            </tr>
          ))}</tbody>
        </table></div></div>
      </>}
    </Shell>
  );
}

/* ---------- Sincronização ---------- */
export function FinSync() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['fin-sync'], queryFn: () => api<{ configured: boolean; createdAt: string | null; lastCheckAt: string | null; lastImportAt: string | null }>('/finance/sync'), refetchInterval: 60_000 });
  const [script, setScript] = useState(''); const [copied, setCopied] = useState(false);
  const d = q.data;
  const generate = async () => {
    if (d?.configured && !confirm('Gerar uma nova chave desliga o script atual até você colar o novo. Continuar?')) return;
    const { token } = await api<{ token: string }>('/finance/sync/token', { method: 'POST' });
    setScript(finSyncScript(apiUrl('/finance/sync'), token)); setCopied(false);
    await qc.invalidateQueries({ queryKey: ['fin-sync'] });
  };
  const disable = async () => {
    if (!confirm('Desligar o envio automático da planilha do Mais Controle?')) return;
    await api('/finance/sync/token', { method: 'DELETE' }); setScript(''); await qc.invalidateQueries({ queryKey: ['fin-sync'] });
  };
  const copy = async () => { try { await navigator.clipboard.writeText(script); setCopied(true); } catch { setCopied(false); } };
  return (
    <>
      <Header title="Importação e sincronização" sub="Os dados do Mais Controle entram no SGI pelo envio automático da planilha ou importando o arquivo aqui. Cada parcela fica guardada uma vez só." />
      <FinImportPanel />
      <h2>Envio automático da planilha</h2>
      <p className="note" style={{ marginTop: -4 }}>A planilha "Mais Controle - Modelo API" envia os dados ao SGI sozinha, nos dias úteis às 7h, 10h e 16h.</p>
      <Loading q={q} />
      {d && <div className="panel" style={{ maxWidth: 860 }}>
        <p style={{ marginTop: 0 }}>{d.configured ? <span className="chip ok">Ligada</span> : <span className="chip">Desligada</span>}{' '}
          {d.configured && <span className="note">último envio recebido {d.lastCheckAt ? fdt(d.lastCheckAt) : 'ainda nenhum'} · última planilha com novidade {d.lastImportAt ? fdt(d.lastImportAt) : 'ainda nenhuma'}</span>}</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn pri" onClick={generate}>{d.configured ? 'Gerar nova chave e script' : 'Ligar: gerar chave e script'}</button>
          {d.configured && <button className="btn" onClick={disable}>Desligar</button>}
        </div>
        {script && <>
          <ol className="note" style={{ fontSize: 13, lineHeight: 1.6 }}>
            <li>Clique em <b>Copiar script</b> (abaixo).</li>
            <li>Abra a planilha <b>Mais Controle - Modelo API</b> no Google Planilhas (com a conta dona dela).</li>
            <li>No menu, clique em <b>Extensões → Apps Script</b>.</li>
            <li>À esquerda, ao lado de "Arquivos", clique no <b>+</b> → <b>Script</b> e dê o nome <b>SGI</b>. Não mexa no arquivo "carregamento_dados".</li>
            <li>Apague o texto de exemplo do arquivo SGI, cole o script e clique no ícone de <b>Salvar</b> (disquete).</li>
            <li>Na barra de cima, escolha a função <b>instalarFinanceiroSGI</b> e clique em <b>Executar</b>.</li>
            <li>O Google vai pedir permissão: escolha sua conta → <b>Avançado</b> → <b>Acessar (não seguro)</b> → <b>Permitir</b>. (O aviso aparece porque o script é seu, não publicado.)</li>
            <li>Pronto. Abra <Link to="/financeiro">Financeiro → Painel</Link>: os números devem aparecer em até 1 minuto.</li>
          </ol>
          <p className="note">Quer que o botão "Atualizar planilha" também envie ao SGI? No arquivo carregamento_dados, na última linha de dentro da função <b>fetchDataFromAPI</b>, acrescente <code>enviarFinanceiroSGI();</code>.
            Quando o plano horário da API do Mais Controle for contratado, troque <code>SGI_ATUALIZAR_DO_MAIS_CONTROLE = false</code> por <code>true</code> no arquivo SGI: a planilha passa a se recarregar sozinha antes de cada envio.</p>
          <p className="banner">Esta chave aparece só agora. Não a compartilhe.</p>
          <button className="btn pri" onClick={copy}>{copied ? 'Copiado!' : 'Copiar script'}</button>
          <textarea readOnly value={script} rows={10} style={{ width: '100%', marginTop: 8, fontFamily: 'monospace', fontSize: 12 }} onFocus={(e) => e.target.select()} />
        </>}
      </div>}
    </>
  );
}

interface KindStats { lidos: number; novos: number; alterados: number; iguais: number; removidos: number }
interface FinImport { id: string; kind: string; fileName: string | null; at: string; stats: { pagar?: KindStats; receber?: KindStats } | null }
const IMPORT_KIND: Record<string, string> = { FIN_SYNC: 'Envio automático', FIN_PLANILHA: 'Planilha (manual)', FIN_RELATORIO: 'Relatório Pagamentos (manual)' };
const statsText = (s?: KindStats) => (s ? `${nf(s.novos)} novas · ${nf(s.alterados)} atualizadas · ${nf(s.iguais)} iguais${s.removidos ? ` · ${nf(s.removidos)} saíram do Mais Controle` : ''}` : '—');

/** Importação manual: planilha da API (.xlsx) ou relatório "Financeiro - Pagamentos"; o arquivo é lido no navegador. */
function FinImportPanel() {
  const qc = useQueryClient();
  const hist = useQuery({ queryKey: ['fin-imports'], queryFn: () => api<FinImport[]>('/finance/imports') });
  const [step, setStep] = useState(''); const [err, setErr] = useState(''); const [last, setLast] = useState<FinImport['stats'] & { kind: string } | null>(null);
  const run = async (file: File) => {
    setErr(''); setLast(null);
    try {
      setStep('Lendo o arquivo…');
      const payload = await readFinanceFile(file);
      setStep(payload.format === 'planilha' ? 'Enviando a planilha completa…' : 'Enviando o relatório de pagamentos…');
      const body = await gzipJson(payload);
      const r = await api<FinImport['stats'] & { kind: string }>('/finance/import', { method: 'POST', body, headers: { 'content-type': 'application/octet-stream' } });
      setLast(r);
      await Promise.all([qc.invalidateQueries({ queryKey: ['finance'] }), qc.invalidateQueries({ queryKey: ['fin-imports'] })]);
    } catch (e) { setErr((e as Error).message); }
    finally { setStep(''); }
  };
  return (
    <>
      <h2>Importar arquivo</h2>
      <div className="panel" style={{ maxWidth: 860 }}>
        <p style={{ marginTop: 0 }} className="note">Aceita dois arquivos (.xlsx). O SGI reconhece qual é pelo conteúdo:</p>
        <ul className="note" style={{ lineHeight: 1.6 }}>
          <li><b>Planilha "Mais Controle - Modelo API"</b>: no Google Planilhas, <b>Arquivo → Fazer download → Microsoft Excel (.xlsx)</b>. Traz tudo (a pagar, a receber, obras, propostas). As parcelas que não estão mais nela saem do painel, mas continuam guardadas.</li>
          <li><b>Relatório "Financeiro - Pagamentos"</b> exportado do Mais Controle em Excel. Traz só contas a pagar: acrescenta as parcelas novas e atualiza as que mudaram (pagas, vencimento, valor), sem apagar nada.</li>
        </ul>
        <p className="note">Pode importar o mesmo arquivo quantas vezes quiser: cada parcela é guardada uma vez só.</p>
        <label className="btn pri" style={{ cursor: step ? 'wait' : 'pointer' }}>
          {step || 'Escolher arquivo .xlsx'}
          <input type="file" accept=".xlsx" hidden disabled={!!step} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void run(f); }} />
        </label>
        {err && <div className="err">{err}</div>}
        {last && <div className="banner" style={{ marginTop: 12, background: 'var(--ok-bg)', color: 'var(--ok)' }}>
          ✅ <b>{IMPORT_KIND[last.kind] ?? 'Importado'}</b>. A pagar: {statsText(last.pagar)}{last.receber && <> · A receber: {statsText(last.receber)}</>}.{' '}
          <Link to="/financeiro">Ver o painel</Link>
        </div>}
      </div>
      {!!hist.data?.length && <>
        <h2>Últimas importações</h2>
        <div className="panel" style={{ maxWidth: 1100 }}><div className="tw"><table>
          <thead><tr><th>Quando</th><th>Origem</th><th>Arquivo</th><th>A pagar</th><th>A receber</th></tr></thead>
          <tbody>{hist.data.map((h) => <tr key={h.id}><td>{fdt(h.at)}</td><td>{IMPORT_KIND[h.kind] ?? h.kind}</td><td>{h.fileName ?? ''}</td><td>{statsText(h.stats?.pagar)}</td><td>{statsText(h.stats?.receber)}</td></tr>)}</tbody>
        </table></div></div>
      </>}
    </>
  );
}

/** Resumo no Início (só administrador): vencidos a pagar e a receber. */
export function FinanceSummaryCard() {
  const q = useFinance();
  const d = q.data?.data;
  if (!d) return null;
  const s = financeSummary(d.payables, d.receivables, d.base);
  return (
    <div className="kv">
      <span>A pagar vencido</span><b>{rs(s.overdue)}</b>
      <span>Próximos 7 dias</span><b>{rs(s.next7)}</b>
      <span>A receber vencido</span><b>{rs(s.receivableOverdue)}</b>
    </div>
  );
}
