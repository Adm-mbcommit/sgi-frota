/**
 * Financeiro: painel de contas a pagar e a receber, fluxo de caixa, obras e propostas (regras em @sgi/core: computeFinance).
 * Só o ADMIN vê (dados financeiros da empresa).
 *
 * Os dados vêm da planilha "Mais Controle - Modelo API" (Google Planilhas). Um Apps Script na planilha (gerado na
 * tela Financeiro → Sincronização, chave em settings.finSyncTokenHash) envia as abas como JSON comprimido (gzip)
 * para POST /finance/sync, em dias úteis às 7h, 10h e 16h (e quando a usuária pede "Enviar agora").
 * Importação manual (POST /finance/import): a mesma planilha baixada em .xlsx ou os relatórios "Financeiro - Pagamentos"
 * e "Financeiro - Recebimentos" do Mais Controle. O navegador lê o .xlsx e envia as linhas em JSON comprimido (o arquivo pode passar do limite da Vercel).
 * Cada parcela fica guardada em finance_records (services/finance-store.ts), sem duplicar.
 * O painel é recalculado quando muda o dia (vencido/a vencer), a tela Contas × Empresa ou os dados.
 * Cada dia guarda um resumo em finance_daily.
 */
import { gunzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq, like } from 'drizzle-orm';
import { z } from 'zod';
import { apiTabsToInput, computeFinance, defaultCompany, FIN_REQUIRED_TABS, financeSummary, localDate, parsePaymentsReport, parseReceiptsReport, type FinanceData, type FinInput } from '@sgi/core';
import type { DB } from '../db/client.js';
import { auditLog, companies, financeAccounts, financeDaily, financeData, imports, organizations } from '../db/schema.js';
import { loadFinance, migrateRaw, storeFinance, type StoreStats } from '../services/finance-store.js';
import { HttpError, parse } from '../plugins/http.js';
import { audit } from '../services/audit.js';
import { mergeSettings, newToken, orgByToken, sha256 } from '../services/settings.js';

const MAX_BODY = 10 * 1024 * 1024;

const cell = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const syncPayload = z.object({
  tabs: z.record(z.array(z.array(cell))),
  /** Quando a planilha foi carregada do Mais Controle (texto livre do Apps Script). */
  updatedAt: z.string().max(60).nullable().optional(),
});

const accountBody = z.object({
  account: z.string().trim().min(1).max(200),
  /** Empresa da conta; vazio = volta para a regra padrão. */
  company: z.string().trim().max(120).nullable().optional().transform((v) => v || null),
});

/** Corpo do envio: gzip (cabeçalho 1f 8b) ou JSON puro. */
function decodeBody(body: unknown): string {
  if (Buffer.isBuffer(body)) {
    if (body[0] === 0x1f && body[1] === 0x8b) {
      try { return gunzipSync(body, { maxOutputLength: 200 * 1024 * 1024 }).toString('utf8'); }
      catch { throw new HttpError(400, 'format', 'Arquivo comprimido inválido.'); }
    }
    return body.toString('utf8');
  }
  if (body && typeof body === 'object') return JSON.stringify(body);
  throw new HttpError(400, 'format', 'Envie as linhas da planilha em JSON.');
}

const parseJson = (json: string): unknown => { try { return JSON.parse(json); } catch { throw new HttpError(400, 'format', 'JSON inválido.'); } };

function parseTabs(data: unknown) {
  const p = parse(syncPayload, data);
  const missing = FIN_REQUIRED_TABS.filter((t) => !p.tabs[t]?.length);
  if (missing.length) throw new HttpError(400, 'sheet_missing', `Faltam abas na planilha: ${missing.join(', ')}.`);
  return p;
}

const overridesOf = async (db: DB, org: string) =>
  Object.fromEntries((await db.select().from(financeAccounts).where(eq(financeAccounts.organizationId, org))).map((a) => [a.account, a.company]));

const overridesKey = (o: Record<string, string>) => sha256(JSON.stringify(Object.entries(o).sort()));

/** Calcula o painel do dia, guarda e grava o resumo datado. */
async function compute(db: DB, org: string, input: FinInput, today: string, overrides: Record<string, string>) {
  const data = computeFinance(input, today, overrides);
  await db.update(financeData).set({ result: data as unknown as Record<string, unknown>, resultKey: today + ':' + overridesKey(overrides), computedAt: new Date() })
    .where(eq(financeData.organizationId, org));
  const summary = { ...financeSummary(data.payables, data.receivables, today), ...data.global };
  await db.insert(financeDaily).values({ organizationId: org, day: today, summary })
    .onConflictDoUpdate({ target: [financeDaily.organizationId, financeDaily.day], set: { summary, at: new Date() } });
  return data;
}

const importBody = z.discriminatedUnion('format', [
  z.object({ format: z.literal('planilha'), fileName: z.string().max(200).optional(), tabs: syncPayload.shape.tabs }),
  z.object({ format: z.literal('relatorio'), fileName: z.string().max(200).optional(), rows: z.array(z.array(cell)).max(200_000) }),
  z.object({ format: z.literal('recebimentos'), fileName: z.string().max(200).optional(), rows: z.array(z.array(cell)).max(200_000) }),
]);

export default async function financeRoutes(app: FastifyInstance) {
  const { db } = app;
  const adminOnly = { onRequest: [app.authenticate, app.requireRole('ADMIN')] };

  // o Apps Script envia o JSON comprimido
  app.addContentTypeParser(['application/octet-stream', 'application/gzip'], { parseAs: 'buffer', bodyLimit: MAX_BODY }, (_req, body, done) => done(null, body));

  /** Painel do dia. Recalcula quando mudou o dia ou a tabela Contas × Empresa. */
  app.get('/finance', adminOnly, async (req) => {
    const org = req.user.org;
    await migrateRaw(db, org);
    const cos = await db.select({ shortName: companies.shortName }).from(companies).where(and(eq(companies.organizationId, org), eq(companies.active, true)));
    const overrides = await overridesOf(db, org);
    const options = [...new Set([...cos.map((c) => c.shortName), 'Matias 26', 'Matias 44', 'Diego Rafael Brasil', ...Object.values(overrides)])].sort();
    const [row] = await db.select({ result: financeData.result, resultKey: financeData.resultKey, receivedAt: financeData.receivedAt, sheetUpdatedAt: financeData.sheetUpdatedAt })
      .from(financeData).where(eq(financeData.organizationId, org));
    if (!row) return { empty: true, companies: options };
    const today = localDate(Date.now());
    let data: FinanceData;
    if (row.resultKey === today + ':' + overridesKey(overrides) && row.result) data = row.result as unknown as FinanceData;
    else {
      const input = await loadFinance(db, org);
      if (input.empty) return { empty: true, companies: options };
      data = await compute(db, org, input, today, overrides);
    }
    const prev = await db.select().from(financeDaily).where(eq(financeDaily.organizationId, org)).orderBy(desc(financeDaily.day)).limit(2);
    return {
      empty: false, data, companies: options, receivedAt: row.receivedAt, sheetUpdatedAt: row.sheetUpdatedAt,
      previous: prev.find((p) => p.day < today) ?? null,
    };
  });

  /** Importação manual: planilha da API (.xlsx, todas as abas) ou relatórios "Financeiro - Pagamentos" / "Recebimentos", lidos no navegador. */
  app.post('/finance/import', { ...adminOnly, bodyLimit: MAX_BODY }, async (req) => {
    const b = parse(importBody, parseJson(decodeBody(req.body)));
    const org = req.user.org;
    await migrateRaw(db, org);
    let stats: StoreStats; let kind: string;
    if (b.format === 'planilha') {
      const p = parseTabs({ tabs: b.tabs });
      stats = await storeFinance(db, org, apiTabsToInput(p.tabs), { full: true, source: 'PLANILHA', sheetUpdatedAt: null });
      kind = 'FIN_PLANILHA';
    } else if (b.format === 'recebimentos') {
      let rec;
      try { rec = parseReceiptsReport(b.rows); } catch (e) { throw new HttpError(400, 'format', (e as Error).message); }
      if (!rec.length) throw new HttpError(400, 'format', 'O relatório não tem parcelas.');
      stats = await storeFinance(db, org, { rec }, { full: false, source: 'RELATORIO' });
      kind = 'FIN_RECEBIMENTOS';
    } else {
      let pay;
      try { pay = parsePaymentsReport(b.rows); } catch (e) { throw new HttpError(400, 'format', (e as Error).message); }
      if (!pay.length) throw new HttpError(400, 'format', 'O relatório não tem parcelas.');
      stats = await storeFinance(db, org, { pay }, { full: false, source: 'RELATORIO' });
      kind = 'FIN_RELATORIO';
    }
    const [imp] = await db.insert(imports).values({ organizationId: org, kind, fileName: b.fileName ?? null, stats, userId: req.user.sub }).returning();
    await audit(db, req, 'import', 'finance', imp.id, stats as Record<string, unknown>);
    return { id: imp.id, kind, ...stats };
  });

  /** Histórico das importações do Financeiro (manuais e envios automáticos com novidade). */
  app.get('/finance/imports', adminOnly, async (req) =>
    db.select().from(imports).where(and(eq(imports.organizationId, req.user.org), like(imports.kind, 'FIN_%'))).orderBy(desc(imports.at)).limit(50));

  /** Contas × Empresa: define (ou limpa) a empresa de uma conta bancária. */
  app.put('/finance/accounts', adminOnly, async (req) => {
    const b = parse(accountBody, req.body);
    const org = req.user.org;
    if (!b.company || b.company === defaultCompany(b.account)) {
      await db.delete(financeAccounts).where(and(eq(financeAccounts.organizationId, org), eq(financeAccounts.account, b.account)));
    } else {
      await db.insert(financeAccounts).values({ organizationId: org, account: b.account, company: b.company })
        .onConflictDoUpdate({ target: [financeAccounts.organizationId, financeAccounts.account], set: { company: b.company } });
    }
    await audit(db, req, 'upsert', 'finance_account', org, { account: b.account, company: b.company });
    return { account: b.account, company: b.company ?? defaultCompany(b.account) };
  });

  /* ---- sincronização com a planilha (Apps Script) ---- */

  app.get('/finance/sync', adminOnly, async (req) => {
    const [o] = await db.select().from(organizations).where(eq(organizations.id, req.user.org));
    const st = (o?.settings ?? {}) as Record<string, string | null | undefined>;
    return { configured: !!st.finSyncTokenHash, createdAt: st.finSyncTokenCreatedAt ?? null, lastCheckAt: st.finSyncLastCheckAt ?? null, lastImportAt: st.finSyncLastImportAt ?? null };
  });
  app.post('/finance/sync/token', adminOnly, async (req) => {
    const token = newToken();
    await mergeSettings(db, req.user.org, { finSyncTokenHash: sha256(token), finSyncTokenCreatedAt: new Date().toISOString() });
    await audit(db, req, 'create', 'fin_sync_token', req.user.org);
    return { token };
  });
  app.delete('/finance/sync/token', adminOnly, async (req, reply) => {
    await mergeSettings(db, req.user.org, { finSyncTokenHash: null });
    await audit(db, req, 'delete', 'fin_sync_token', req.user.org);
    return reply.code(204).send();
  });

  /** Recebe as abas da planilha. Sem mudança desde o último envio, só registra a verificação. */
  app.post('/finance/sync', { bodyLimit: MAX_BODY }, async (req) => {
    const o = await orgByToken(db, 'finSyncTokenHash', req.headers['x-sync-token']);
    if (!o) throw new HttpError(401, 'sync_token', 'Chave inválida. Gere uma nova em Financeiro → Sincronização.');
    const p = parseTabs(parseJson(decodeBody(req.body)));
    const hash = sha256(JSON.stringify(p.tabs));
    const now = new Date().toISOString();
    await migrateRaw(db, o.id);
    const [cur] = await db.select({ rawHash: financeData.rawHash }).from(financeData).where(eq(financeData.organizationId, o.id));
    const rows = Object.fromEntries(Object.entries(p.tabs).map(([k, v]) => [k, Math.max(v.length - 1, 0)]));
    if (cur?.rawHash === hash) {
      await mergeSettings(db, o.id, { finSyncLastCheckAt: now });
      return { unchanged: true, rows };
    }
    const stats = await storeFinance(db, o.id, apiTabsToInput(p.tabs), { full: true, source: 'PLANILHA', sheetUpdatedAt: p.updatedAt ?? null });
    await db.update(financeData).set({ rawHash: hash }).where(eq(financeData.organizationId, o.id));
    const [imp] = await db.insert(imports).values({ organizationId: o.id, kind: 'FIN_SYNC', fileName: 'Envio automático (planilha do Mais Controle)', stats }).returning();
    await db.insert(auditLog).values({ organizationId: o.id, userId: null, action: 'sync', entity: 'finance', entityId: imp.id, data: { rows, ...stats } });
    await mergeSettings(db, o.id, { finSyncLastCheckAt: now, finSyncLastImportAt: now });
    return { updated: true, rows, ...stats };
  });
}
