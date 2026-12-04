/**
 * Financeiro: painel de contas a pagar e a receber, fluxo de caixa, obras e propostas (regras em @sgi/core: computeFinance).
 * Só o ADMIN vê (dados financeiros da empresa).
 *
 * Os dados vêm da planilha "Mais Controle - Modelo API" (Google Planilhas). Um Apps Script na planilha (gerado na
 * tela Financeiro → Sincronização, chave em settings.finSyncTokenHash) envia as abas como JSON comprimido (gzip)
 * para POST /finance/sync, em dias úteis às 7h, 10h e 16h (e quando a usuária pede "Enviar agora").
 * A API guarda o último envio e recalcula o painel quando muda o dia (status vencido/a vencer) ou a tela
 * Contas × Empresa. Cada dia guarda um resumo em finance_daily.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { computeFinance, defaultCompany, FIN_REQUIRED_TABS, financeSummary, localDate, type FinanceData, type FinTabs } from '@sgi/core';
import type { DB } from '../db/client.js';
import { auditLog, companies, financeAccounts, financeDaily, financeData, organizations } from '../db/schema.js';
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
function decodeBody(body: unknown): { json: string; gz: Buffer } {
  if (Buffer.isBuffer(body)) {
    if (body[0] === 0x1f && body[1] === 0x8b) {
      let json: string;
      try { json = gunzipSync(body, { maxOutputLength: 200 * 1024 * 1024 }).toString('utf8'); }
      catch { throw new HttpError(400, 'format', 'Arquivo comprimido inválido.'); }
      return { json, gz: body };
    }
    const json = body.toString('utf8');
    return { json, gz: gzipSync(json) };
  }
  if (body && typeof body === 'object') { const json = JSON.stringify(body); return { json, gz: gzipSync(json) }; }
  throw new HttpError(400, 'format', 'Envie as abas da planilha em JSON.');
}

function parseTabs(json: string) {
  let data: unknown;
  try { data = JSON.parse(json); } catch { throw new HttpError(400, 'format', 'JSON inválido.'); }
  const p = parse(syncPayload, data);
  const missing = FIN_REQUIRED_TABS.filter((t) => !p.tabs[t]?.length);
  if (missing.length) throw new HttpError(400, 'sheet_missing', `Faltam abas na planilha: ${missing.join(', ')}.`);
  return p;
}

const overridesOf = async (db: DB, org: string) =>
  Object.fromEntries((await db.select().from(financeAccounts).where(eq(financeAccounts.organizationId, org))).map((a) => [a.account, a.company]));

/** Calcula o painel do dia, guarda e grava o resumo datado. */
async function compute(db: DB, org: string, raw: Buffer, today: string, overrides: Record<string, string>) {
  const tabs = JSON.parse(gunzipSync(raw).toString('utf8')).tabs as FinTabs;
  const data = computeFinance(tabs, today, overrides);
  const key = today + ':' + sha256(JSON.stringify(Object.entries(overrides).sort()));
  await db.update(financeData).set({ result: data as unknown as Record<string, unknown>, resultKey: key, computedAt: new Date() }).where(eq(financeData.organizationId, org));
  const summary = { ...financeSummary(data.payables, data.receivables, today), ...data.global };
  await db.insert(financeDaily).values({ organizationId: org, day: today, summary })
    .onConflictDoUpdate({ target: [financeDaily.organizationId, financeDaily.day], set: { summary, at: new Date() } });
  return data;
}

export default async function financeRoutes(app: FastifyInstance) {
  const { db } = app;
  const adminOnly = { onRequest: [app.authenticate, app.requireRole('ADMIN')] };

  // o Apps Script envia o JSON comprimido
  app.addContentTypeParser(['application/octet-stream', 'application/gzip'], { parseAs: 'buffer', bodyLimit: MAX_BODY }, (_req, body, done) => done(null, body));

  /** Painel do dia. Recalcula quando mudou o dia ou a tabela Contas × Empresa. */
  app.get('/finance', adminOnly, async (req) => {
    const org = req.user.org;
    const [row] = await db.select().from(financeData).where(eq(financeData.organizationId, org));
    const cos = await db.select({ shortName: companies.shortName }).from(companies).where(and(eq(companies.organizationId, org), eq(companies.active, true)));
    const overrides = await overridesOf(db, org);
    const options = [...new Set([...cos.map((c) => c.shortName), 'Matias 26', 'Matias 44', 'Diego Rafael Brasil', ...Object.values(overrides)])].sort();
    if (!row) return { empty: true, companies: options };
    const today = localDate(Date.now());
    const key = today + ':' + sha256(JSON.stringify(Object.entries(overrides).sort()));
    const data = row.resultKey === key && row.result ? (row.result as unknown as FinanceData) : await compute(db, org, row.raw, today, overrides);
    const prev = await db.select().from(financeDaily).where(eq(financeDaily.organizationId, org)).orderBy(desc(financeDaily.day)).limit(2);
    return {
      empty: false, data, companies: options, receivedAt: row.receivedAt, sheetUpdatedAt: row.sheetUpdatedAt,
      previous: prev.find((p) => p.day < today) ?? null,
    };
  });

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
    const { json, gz } = decodeBody(req.body);
    const p = parseTabs(json);
    const hash = sha256(JSON.stringify(p.tabs));
    const now = new Date().toISOString();
    const [cur] = await db.select({ rawHash: financeData.rawHash }).from(financeData).where(eq(financeData.organizationId, o.id));
    const rows = Object.fromEntries(Object.entries(p.tabs).map(([k, v]) => [k, Math.max(v.length - 1, 0)]));
    if (cur?.rawHash === hash) {
      await mergeSettings(db, o.id, { finSyncLastCheckAt: now });
      return { unchanged: true, rows };
    }
    const v = { raw: gz, rawHash: hash, receivedAt: new Date(), sheetUpdatedAt: p.updatedAt ?? null, result: null, resultKey: null };
    await db.insert(financeData).values({ organizationId: o.id, ...v }).onConflictDoUpdate({ target: financeData.organizationId, set: v });
    const data = await compute(db, o.id, gz, localDate(Date.now()), await overridesOf(db, o.id));
    await db.insert(auditLog).values({ organizationId: o.id, userId: null, action: 'sync', entity: 'finance', entityId: o.id, data: { rows, bytes: gz.length } });
    await mergeSettings(db, o.id, { finSyncLastCheckAt: now, finSyncLastImportAt: now });
    return { updated: true, rows, payables: data.payables.length, receivables: data.receivables.length };
  });
}
