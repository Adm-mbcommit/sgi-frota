/**
 * Frota → Multas de trânsito. ADMIN, GESTOR e LEITOR consultam; ADMIN e GESTOR alteram; MOTORISTA não vê.
 *
 * Leitura automática: um Apps Script (gerado na tela, chave em settings.finesSyncTokenHash) lê a planilha
 * "Controle de Multas - Frota Matias" e a lista de PDFs da pasta FROTA → MULTAS e envia ao SGI (POST /fines/sync).
 * A planilha é atualizada toda sexta pela consulta ao DETRAN. Cada multa é gravada pelo número do auto:
 * os campos do DETRAN seguem a planilha; o andamento (status), o condutor e as observações do SGI são preservados,
 * exceto quando a planilha marca a multa como baixada/paga (some do DETRAN): aí ela vira PAGA.
 */
import type { FastifyInstance } from 'fastify';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  FINE_CLOSED, FINE_STATUS_LABEL, FINE_STATUSES, fineSituation, localDate, parseFineFileName, parseFineSheet, plateKey,
  sheetSaysClosed, statusFromSheet, type FineStatus,
} from '@sgi/core';
import { auditLog, drivers, organizations, trafficFines, vehicles } from '../db/schema.js';
import { HttpError, isoDate, notFound, parse, uuid } from '../plugins/http.js';
import { WRITE_ROLES } from '../plugins/auth.js';
import { audit } from '../services/audit.js';
import { mergeSettings, newToken, orgByToken, sha256 } from '../services/settings.js';

const idParam = z.object({ id: uuid });
const optText = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => v || null);
const link = z.string().trim().max(2000).nullable().optional().transform((v) => v || null)
  .refine((v) => !v || /^https:\/\//i.test(v), 'O link deve começar com https://');
const money = z.number().min(0).max(1_000_000).nullable().optional().transform((v) => v ?? null);

const fineBody = z.object({
  vehicleId: uuid,
  autoNumber: z.string().trim().min(4, 'Informe o número do auto.').max(30).regex(/^[\w-]+$/, 'Use só letras e números no número do auto.'),
  description: optText(300),
  location: optText(300),
  occurredOn: isoDate.nullable().optional(),
  amount: money,
  detranStatus: optText(100),
  defenseDeadline: isoDate.nullable().optional(),
  dueDate: isoDate.nullable().optional(),
  dueAmount: money,
  status: z.enum(FINE_STATUSES),
  driverId: uuid.nullable().optional(),
  autoLink: link,
  boletoLink: link,
  notes: optText(2000),
});

const syncBody = z.object({
  /** Valores da planilha (como aparecem na tela), primeira linha = cabeçalho. */
  rows: z.array(z.array(z.union([z.string().max(1000), z.number(), z.null()])).max(40)).max(2000),
  files: z.array(z.object({
    name: z.string().max(300),
    url: z.string().max(500).refine((v) => /^https:\/\/(drive|docs)\.google\.com\//.test(v), 'Link do Drive inválido.'),
  })).max(2000).default([]),
});

export default async function fineRoutes(app: FastifyInstance) {
  const { db } = app;
  const read = { onRequest: [app.authenticate, app.requireRole('ADMIN', 'GESTOR', 'LEITOR')] };
  const write = { onRequest: [app.authenticate, app.requireRole(...WRITE_ROLES)] };
  const adminOnly = { onRequest: [app.authenticate, app.requireRole('ADMIN')] };

  const ownVehicle = async (id: string, org: string) => {
    const [v] = await db.select().from(vehicles).where(and(eq(vehicles.id, id), eq(vehicles.organizationId, org)));
    if (!v) throw notFound('Veículo');
    return v;
  };
  const ownDriver = async (id: string | null | undefined, org: string) => {
    if (!id) return;
    const [d] = await db.select({ id: drivers.id }).from(drivers).where(and(eq(drivers.id, id), eq(drivers.organizationId, org)));
    if (!d) throw notFound('Motorista');
  };

  /** Lista com a situação de cada multa (prazo de defesa ou do boleto) e os totais em aberto. */
  app.get('/fines', read, async (req) => {
    const today = localDate(Date.now());
    const rows = await db.select({ f: trafficFines, vehicleName: vehicles.name, driverName: drivers.name }).from(trafficFines)
      .leftJoin(vehicles, eq(vehicles.id, trafficFines.vehicleId)).leftJoin(drivers, eq(drivers.id, trafficFines.driverId))
      .where(eq(trafficFines.organizationId, req.user.org)).orderBy(desc(trafficFines.occurredAt), asc(trafficFines.autoNumber));
    const [o] = await db.select({ settings: organizations.settings }).from(organizations).where(eq(organizations.id, req.user.org));
    const st = (o?.settings ?? {}) as Record<string, string | null | undefined>;
    const fines = rows.map(({ f, vehicleName, driverName }) => ({
      ...f, vehicleName, driverName, statusLabel: FINE_STATUS_LABEL[f.status as FineStatus] ?? f.status, ...fineSituation(f, today),
    }));
    const open = fines.filter((f) => !FINE_CLOSED.includes(f.status as FineStatus));
    return {
      today,
      statuses: FINE_STATUSES.map((s) => ({ status: s, label: FINE_STATUS_LABEL[s] })),
      totals: { open: open.length, openAmount: open.reduce((s, f) => s + (f.dueAmount ?? f.amount ?? 0), 0), late: open.filter((f) => f.situation === 'VENCIDO').length },
      lastCheckedOn: fines.reduce<string | null>((m, f) => (f.checkedOn && (!m || f.checkedOn > m) ? f.checkedOn : m), null),
      sync: { configured: !!st.finesSyncTokenHash, lastCheckAt: st.finesSyncLastCheckAt ?? null, lastUpdateAt: st.finesSyncLastUpdateAt ?? null },
      fines,
    };
  });

  const values = (b: z.infer<typeof fineBody>, plate: string) => ({
    vehicleId: b.vehicleId, plate, autoNumber: b.autoNumber, description: b.description, location: b.location,
    occurredAt: b.occurredOn ? new Date(b.occurredOn + 'T12:00:00-03:00') : null, amount: b.amount, detranStatus: b.detranStatus,
    defenseDeadline: b.defenseDeadline ?? null, dueDate: b.dueDate ?? null, dueAmount: b.dueAmount, status: b.status,
    driverId: b.driverId ?? null, autoLink: b.autoLink, boletoLink: b.boletoLink, notes: b.notes,
  });

  app.post('/fines', write, async (req, reply) => {
    const b = parse(fineBody, req.body);
    const v = await ownVehicle(b.vehicleId, req.user.org);
    await ownDriver(b.driverId, req.user.org);
    const [r] = await db.insert(trafficFines).values({ ...values(b, v.plate), organizationId: req.user.org, source: 'SGI' }).returning();
    await audit(db, req, 'create', 'traffic_fine', r.id, { plate: r.plate, autoNumber: r.autoNumber, amount: r.amount, status: r.status });
    return reply.code(201).send(r);
  });

  app.patch('/fines/:id', write, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(fineBody, req.body);
    const v = await ownVehicle(b.vehicleId, req.user.org);
    await ownDriver(b.driverId, req.user.org);
    const [before] = await db.select().from(trafficFines).where(and(eq(trafficFines.id, id), eq(trafficFines.organizationId, req.user.org)));
    if (!before) throw notFound('Multa');
    // a data/hora exata vinda da planilha é mantida se o dia não mudou
    const vals = values(b, v.plate);
    if (before.occurredAt && b.occurredOn === localDate(before.occurredAt.getTime())) vals.occurredAt = before.occurredAt;
    const [r] = await db.update(trafficFines).set(vals).where(eq(trafficFines.id, id)).returning();
    await audit(db, req, 'update', 'traffic_fine', id, { autoNumber: r.autoNumber, status: r.status, before: before.status, driverId: r.driverId });
    return r;
  });

  app.delete('/fines/:id', write, async (req, reply) => {
    const { id } = parse(idParam, req.params);
    const [r] = await db.delete(trafficFines).where(and(eq(trafficFines.id, id), eq(trafficFines.organizationId, req.user.org))).returning();
    if (!r) throw notFound('Multa');
    await audit(db, req, 'delete', 'traffic_fine', id, { plate: r.plate, autoNumber: r.autoNumber, amount: r.amount });
    return reply.code(204).send();
  });

  /* ---- leitura automática da planilha de controle ---- */
  app.post('/fines/sync/token', adminOnly, async (req) => {
    const token = newToken();
    await mergeSettings(db, req.user.org, { finesSyncTokenHash: sha256(token), finesSyncTokenCreatedAt: new Date().toISOString() });
    await audit(db, req, 'create', 'fines_sync_token', req.user.org);
    return { token };
  });
  app.delete('/fines/sync/token', adminOnly, async (req, reply) => {
    await mergeSettings(db, req.user.org, { finesSyncTokenHash: null });
    await audit(db, req, 'delete', 'fines_sync_token', req.user.org);
    return reply.code(204).send();
  });

  app.post('/fines/sync', { bodyLimit: 4 * 1024 * 1024 }, async (req) => {
    const o = await orgByToken(db, 'finesSyncTokenHash', req.headers['x-sync-token']);
    if (!o) throw new HttpError(401, 'sync_token', 'Chave inválida. Gere uma nova em Frota → Multas.');
    const b = parse(syncBody, req.body);
    const sheet = parseFineSheet(b.rows);
    if (sheet.missing.length) throw new HttpError(400, 'sheet', `A planilha está sem a(s) coluna(s): ${sheet.missing.join(', ')}.`);

    const links = new Map<string, { auto?: string; boleto?: string }>();
    for (const f of b.files) {
      const p = parseFineFileName(f.name);
      if (p) links.set(p.autoNumber, { ...links.get(p.autoNumber), [p.kind]: f.url });
    }
    const vs = await db.select().from(vehicles).where(eq(vehicles.organizationId, o.id));
    const vehicleOf = (plate: string) => vs.find((v) => plateKey(v.plate) === plate || v.aliases.some((a) => plateKey(a) === plate));
    const current = new Map((await db.select().from(trafficFines).where(eq(trafficFines.organizationId, o.id))).map((f) => [f.autoNumber, f]));

    const created: string[] = []; const changed: string[] = []; const unknownPlates = new Set<string>();
    for (const s of sheet.fines) {
      const v = vehicleOf(s.plate);
      if (!v) unknownPlates.add(s.plate);
      const l = links.get(s.autoNumber) ?? {};
      const cur = current.get(s.autoNumber);
      const detran = {
        vehicleId: v?.id ?? cur?.vehicleId ?? null, plate: v?.plate ?? s.plate, description: s.description, location: s.location,
        occurredAt: s.occurredAt != null ? new Date(s.occurredAt) : cur?.occurredAt ?? null, occurredRaw: s.occurredRaw,
        amount: s.amount, detranStatus: s.detranStatus, defenseDeadline: s.defenseDeadline, dueDate: s.dueDate, dueAmount: s.dueAmount,
        sheetStatus: s.sheetStatus, sheetNotes: s.sheetNotes, checkedOn: s.checkedOn ?? cur?.checkedOn ?? null,
        autoLink: l.auto ?? cur?.autoLink ?? null, boletoLink: l.boleto ?? cur?.boletoLink ?? null,
      };
      if (!cur) {
        const [r] = await db.insert(trafficFines).values({ ...detran, organizationId: o.id, autoNumber: s.autoNumber, status: statusFromSheet(s.sheetStatus), source: 'PLANILHA' }).returning();
        await db.insert(auditLog).values({ organizationId: o.id, userId: null, action: 'sync', entity: 'traffic_fine', entityId: r.id, data: { plate: r.plate, autoNumber: r.autoNumber, amount: r.amount, created: true } });
        created.push(s.autoNumber);
        continue;
      }
      const closeNow = sheetSaysClosed(s.sheetStatus) && !FINE_CLOSED.includes(cur.status as FineStatus);
      // boleto apareceu: a multa passa de "em aberto" para "a pagar"
      const toPay = !closeNow && cur.status === 'ABERTA' && !!s.dueDate && !cur.dueDate;
      const set = { ...detran, ...(closeNow ? { status: 'PAGA' } : toPay ? { status: 'A_PAGAR' } : {}) };
      const diff = Object.keys(set).filter((k) => {
        const a = (cur as Record<string, unknown>)[k]; const n = (set as Record<string, unknown>)[k];
        return (a instanceof Date ? a.getTime() : a ?? null) !== (n instanceof Date ? n.getTime() : n ?? null);
      }).filter((k) => k !== 'checkedOn');
      if (!diff.length) { if (set.checkedOn !== cur.checkedOn) await db.update(trafficFines).set({ checkedOn: set.checkedOn }).where(eq(trafficFines.id, cur.id)); continue; }
      await db.update(trafficFines).set(set).where(eq(trafficFines.id, cur.id));
      await db.insert(auditLog).values({ organizationId: o.id, userId: null, action: 'sync', entity: 'traffic_fine', entityId: cur.id, data: { autoNumber: cur.autoNumber, fields: diff, status: set.status ?? cur.status } });
      changed.push(s.autoNumber);
    }
    const now = new Date().toISOString();
    await mergeSettings(db, o.id, { finesSyncLastCheckAt: now, ...(created.length || changed.length ? { finesSyncLastUpdateAt: now } : {}) });
    return { read: sheet.fines.length, created, changed, unknownPlates: [...unknownPlates] };
  });
}
