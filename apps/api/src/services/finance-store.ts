/**
 * Banco do Financeiro: grava as parcelas (finance_records) sem duplicar e lê de volta para o cálculo.
 * - Chave única por organização + tipo (PAGAR/RECEBER) + key (@sgi/core: payKeyBase / id do faturamento).
 * - Registro novo é inserido; mudou (hash diferente) é atualizado; igual não é regravado.
 * - Importação completa (planilha da API): o que não veio é marcado como removido (`removed_at`), sem apagar.
 *   Relatórios "Financeiro - Pagamentos" e "Financeiro - Recebimentos": só acrescentam e atualizam (podem ser um
 *   recorte por período ou situação).
 * - A receber vindo do relatório (sem id do faturamento): a parcela que já existe com a chave da planilha ("F<id>")
 *   é reconhecida pelo conteúdo (recKeyBase) e atualizada, sem duplicar.
 */
import { gunzipSync } from 'node:zlib';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { apiTabsToInput, recKeyBase, type FinInput, type FinTabs, type PayRecord, type RecRecord } from '@sgi/core';
import type { DB } from '../db/client.js';
import { financeData, financeRecords, financeTabs } from '../db/schema.js';
import { sha256 } from './settings.js';

export type FinSource = 'PLANILHA' | 'RELATORIO';
export interface KindStats { lidos: number; novos: number; alterados: number; iguais: number; removidos: number }
export interface StoreStats { pagar?: KindStats; receber?: KindStats; abas?: string[] }

const CHUNK = 500;
const chunks = <T>(l: T[]) => Array.from({ length: Math.ceil(l.length / CHUNK) }, (_, i) => l.slice(i * CHUNK, (i + 1) * CHUNK));
const hashOf = (r: PayRecord | RecRecord) => { const { key, ...data } = r; void key; return sha256(JSON.stringify(data)); };

async function storeKind(db: DB, org: string, kind: 'PAGAR' | 'RECEBER', list: (PayRecord | RecRecord)[], full: boolean, source: FinSource): Promise<KindStats> {
  const cur = await db.select({ key: financeRecords.key, hash: financeRecords.hash, removedAt: financeRecords.removedAt })
    .from(financeRecords).where(and(eq(financeRecords.organizationId, org), eq(financeRecords.kind, kind)));
  const have = new Map(cur.map((c) => [c.key, c]));
  if (kind === 'RECEBER' && source === 'RELATORIO') list = await matchReceipts(db, org, list as RecRecord[]);
  const st: KindStats = { lidos: list.length, novos: 0, alterados: 0, iguais: 0, removidos: 0 };
  const now = new Date();
  const write: (typeof financeRecords.$inferInsert)[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    if (seen.has(r.key)) continue; // a mesma chave duas vezes no arquivo conta uma vez
    seen.add(r.key);
    const h = hashOf(r), c = have.get(r.key);
    if (c && c.hash === h && !c.removedAt) { st.iguais++; continue; }
    if (c) st.alterados++; else st.novos++;
    const { key, ...data } = r;
    write.push({ organizationId: org, kind, key, hash: h, data: data as unknown as Record<string, unknown>, source, updatedAt: now, removedAt: null });
  }
  for (const part of chunks(write)) {
    await db.insert(financeRecords).values(part).onConflictDoUpdate({
      target: [financeRecords.organizationId, financeRecords.kind, financeRecords.key],
      set: { hash: sql`excluded.hash`, data: sql`excluded.data`, source: sql`excluded.source`, updatedAt: now, removedAt: null },
    });
  }
  if (full) {
    const gone = cur.filter((c) => !c.removedAt && !seen.has(c.key)).map((c) => c.key);
    st.removidos = gone.length;
    for (const part of chunks(gone)) {
      await db.update(financeRecords).set({ removedAt: now })
        .where(and(eq(financeRecords.organizationId, org), eq(financeRecords.kind, kind), inArray(financeRecords.key, part)));
    }
  }
  return st;
}

/** Troca a chave das parcelas a receber do relatório pela chave da parcela igual (pelo conteúdo) que já está guardada. */
async function matchReceipts(db: DB, org: string, list: RecRecord[]): Promise<RecRecord[]> {
  const cur = await db.select({ key: financeRecords.key, data: financeRecords.data, removedAt: financeRecords.removedAt })
    .from(financeRecords).where(and(eq(financeRecords.organizationId, org), eq(financeRecords.kind, 'RECEBER')));
  const byBase = new Map<string, string[]>();
  // as que estão valendo primeiro
  for (const c of [...cur].sort((a, b) => Number(!!a.removedAt) - Number(!!b.removedAt))) {
    const b = recKeyBase(c.data as unknown as RecRecord);
    (byBase.get(b) ?? byBase.set(b, []).get(b)!).push(c.key);
  }
  const taken = new Set<string>();
  return list.map((r) => {
    const k = byBase.get(recKeyBase(r))?.find((x) => !taken.has(x));
    if (!k) return r;
    taken.add(k);
    return { ...r, key: k };
  });
}

/** Grava uma importação. `full` = a planilha da API (traz tudo); o relatório só acrescenta e atualiza. */
export async function storeFinance(db: DB, org: string, input: Partial<FinInput>, opts: { full: boolean; source: FinSource; sheetUpdatedAt?: string | null }): Promise<StoreStats> {
  const stats: StoreStats = {};
  if (input.pay) stats.pagar = await storeKind(db, org, 'PAGAR', input.pay, opts.full, opts.source);
  if (input.rec) stats.receber = await storeKind(db, org, 'RECEBER', input.rec, opts.full, opts.source);
  if (input.ref) {
    stats.abas = Object.keys(input.ref);
    for (const [tab, rows] of Object.entries(input.ref)) {
      await db.insert(financeTabs).values({ organizationId: org, tab, rows }).onConflictDoUpdate({ target: [financeTabs.organizationId, financeTabs.tab], set: { rows, updatedAt: new Date() } });
    }
  }
  // o painel guardado deixa de valer: é recalculado na próxima abertura
  const v = { receivedAt: new Date(), result: null, resultKey: null, ...(opts.sheetUpdatedAt !== undefined ? { sheetUpdatedAt: opts.sheetUpdatedAt } : {}) };
  await db.insert(financeData).values({ organizationId: org, ...v }).onConflictDoUpdate({ target: financeData.organizationId, set: v });
  return stats;
}

/** Parcelas guardadas (sem as removidas) e as abas de referência, para o cálculo do painel. */
export async function loadFinance(db: DB, org: string): Promise<FinInput & { empty: boolean }> {
  const rows = await db.select({ kind: financeRecords.kind, key: financeRecords.key, data: financeRecords.data }).from(financeRecords)
    .where(and(eq(financeRecords.organizationId, org), isNull(financeRecords.removedAt)));
  const pay: PayRecord[] = [], rec: RecRecord[] = [];
  for (const r of rows) {
    if (r.kind === 'PAGAR') pay.push({ ...(r.data as unknown as PayRecord), key: r.key });
    else rec.push({ ...(r.data as unknown as RecRecord), key: r.key });
  }
  const ref: FinTabs = {};
  for (const t of await db.select().from(financeTabs).where(eq(financeTabs.organizationId, org))) ref[t.tab] = t.rows as FinTabs[string];
  return { pay, rec, ref, empty: !rows.length };
}

/** Envio antigo guardado inteiro (antes de finance_records): converte em registros uma vez e apaga o arquivo. */
export async function migrateRaw(db: DB, org: string) {
  const [row] = await db.select({ raw: financeData.raw }).from(financeData).where(eq(financeData.organizationId, org));
  if (!row?.raw) return;
  const tabs = JSON.parse(gunzipSync(row.raw).toString('utf8')).tabs as FinTabs;
  await storeFinance(db, org, apiTabsToInput(tabs), { full: true, source: 'PLANILHA' });
  await db.update(financeData).set({ raw: null }).where(eq(financeData.organizationId, org));
}
