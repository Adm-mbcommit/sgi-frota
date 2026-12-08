/**
 * Frota → Multas de trânsito (consulta ao DETRAN SC).
 *
 * Fluxo: uma tarefa agendada consulta o DETRAN toda sexta e atualiza a planilha "Controle de Multas - Frota Matias"
 * (Drive, FROTA → MULTAS), onde também ficam os PDFs dos autos e boletos ("PLACA - Nº AUTO - auto|boleto.pdf").
 * Um Apps Script envia a planilha e a lista de PDFs ao SGI, que grava cada multa pelo número do auto.
 *
 * - Situação no DETRAN (texto, vem da planilha) é separada do andamento interno (FINE_STATUSES, controlado no SGI).
 * - Prazo que importa: com boleto, o vencimento do boleto; sem boleto, o limite para defesa/indicação do condutor.
 */
import { daysBetween } from './dates.js';
import { parseDate, parseInstant, plateKey } from './normalize.js';

export const FINE_STATUSES = ['ABERTA', 'INDICADO', 'RECURSO', 'A_PAGAR', 'PAGA', 'CANCELADA'] as const;
export type FineStatus = (typeof FINE_STATUSES)[number];
export const FINE_STATUS_LABEL: Record<FineStatus, string> = {
  ABERTA: 'Em aberto', INDICADO: 'Condutor indicado', RECURSO: 'Em recurso', A_PAGAR: 'A pagar', PAGA: 'Paga', CANCELADA: 'Cancelada',
};
/** Multas encerradas: não contam nos alertas nem no total em aberto. */
export const FINE_CLOSED: FineStatus[] = ['PAGA', 'CANCELADA'];

/** Dias de antecedência do alerta de prazo (defesa ou boleto). */
export const FINE_ALERT_DAYS = 15;

export interface FineDates { status: string; defenseDeadline: string | null; dueDate: string | null }
/** OK (encerrada) · ATENCAO (prazo perto) · VENCIDO (prazo passou) · PENDENTE (aguardando). */
export type FineSituation = 'OK' | 'ATENCAO' | 'VENCIDO' | 'PENDENTE';

/** Situação da multa no dia `today`, com o prazo que importa e uma frase curta. */
export function fineSituation(f: FineDates, today: string, alertDays = FINE_ALERT_DAYS):
  { situation: FineSituation; deadline: string | null; days: number | null; text: string } {
  if (FINE_CLOSED.includes(f.status as FineStatus)) return { situation: 'OK', deadline: null, days: null, text: FINE_STATUS_LABEL[f.status as FineStatus] };
  if (f.dueDate) {
    const days = daysBetween(today, f.dueDate);
    if (days < 0) return { situation: 'VENCIDO', deadline: f.dueDate, days, text: `Boleto vencido há ${-days} dia${days === -1 ? '' : 's'}` };
    return { situation: days <= alertDays ? 'ATENCAO' : 'PENDENTE', deadline: f.dueDate, days, text: days === 0 ? 'Boleto vence hoje' : `Boleto vence em ${days} dia${days === 1 ? '' : 's'}` };
  }
  if (f.defenseDeadline) {
    const days = daysBetween(today, f.defenseDeadline);
    if (days < 0) {
      // condutor indicado ou recurso feito: o prazo passou, mas já foi tratado; falta o DETRAN responder
      if (f.status === 'INDICADO' || f.status === 'RECURSO') return { situation: 'PENDENTE', deadline: f.defenseDeadline, days, text: 'Aguardando o DETRAN' };
      return { situation: 'VENCIDO', deadline: f.defenseDeadline, days, text: `Prazo de defesa/indicação passou há ${-days} dia${days === -1 ? '' : 's'}` };
    }
    return { situation: days <= alertDays ? 'ATENCAO' : 'PENDENTE', deadline: f.defenseDeadline, days,
      text: days === 0 ? 'Prazo de defesa/indicação acaba hoje' : `Prazo de defesa/indicação em ${days} dia${days === 1 ? '' : 's'}` };
  }
  return { situation: 'PENDENTE', deadline: null, days: null, text: 'Aguardando boleto' };
}

/** Valor em reais escrito como na planilha: "1.173,88", "R$ 293,47", "130.16". */
export function parseMoneyBr(v: unknown): number | null {
  if (typeof v === 'number') return isFinite(v) ? v : null;
  let s = String(v ?? '').replace(/R\$|\s/g, '');
  if (!s || !/\d/.test(s)) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return isNaN(n) ? null : n;
}

/** Linha da planilha de controle já interpretada. */
export interface FineSheetRow {
  checkedOn: string | null; plate: string; autoNumber: string; description: string | null; location: string | null;
  occurredAt: number | null; occurredRaw: string | null; amount: number | null; detranStatus: string | null;
  defenseDeadline: string | null; dueDate: string | null; dueAmount: number | null; sheetStatus: string | null; sheetNotes: string | null;
}

const HEADER_KEYS: Record<string, keyof FineSheetRow> = {
  'data da consulta': 'checkedOn', placa: 'plate', 'nº do auto': 'autoNumber', 'n do auto': 'autoNumber', 'numero do auto': 'autoNumber',
  descricao: 'description', local: 'location', 'data/hora da autuacao': 'occurredRaw', 'valor (r$)': 'amount', 'situacao no detran': 'detranStatus',
  'limite para defesa': 'defenseDeadline', 'vencimento do boleto': 'dueDate', 'valor do boleto (r$)': 'dueAmount', 'status interno': 'sheetStatus', observacoes: 'sheetNotes',
};
const headerKey = (h: string) => h.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
const txt = (v: unknown) => { const s = String(v ?? '').trim(); return s && s !== '—' && s !== '-' ? s : null; };

/**
 * Interpreta a planilha (primeira linha = cabeçalho). Ignora linhas sem número de auto
 * (veículo sem multa: "—"). Colunas são achadas pelo nome, em qualquer ordem.
 */
export function parseFineSheet(rows: unknown[][]): { fines: FineSheetRow[]; missing: string[] } {
  if (!rows.length) return { fines: [], missing: ['Placa', 'Nº do Auto'] };
  const idx = new Map<keyof FineSheetRow, number>();
  rows[0].forEach((h, i) => { const k = HEADER_KEYS[headerKey(String(h ?? ''))]; if (k && !idx.has(k)) idx.set(k, i); });
  const missing = [!idx.has('plate') && 'Placa', !idx.has('autoNumber') && 'Nº do Auto'].filter(Boolean) as string[];
  if (missing.length) return { fines: [], missing };
  const get = (r: unknown[], k: keyof FineSheetRow) => (idx.has(k) ? r[idx.get(k)!] : null);
  const fines: FineSheetRow[] = [];
  const seen = new Set<string>();
  for (const r of rows.slice(1)) {
    const autoNumber = txt(get(r, 'autoNumber'))?.replace(/\s/g, '');
    const plate = plateKey(get(r, 'plate'));
    if (!autoNumber || !plate || !/^[\w-]{4,30}$/.test(autoNumber) || seen.has(autoNumber)) continue;
    seen.add(autoNumber);
    const occurredRaw = txt(get(r, 'occurredRaw'));
    fines.push({
      checkedOn: parseDate(txt(get(r, 'checkedOn'))), plate, autoNumber,
      description: txt(get(r, 'description')), location: txt(get(r, 'location')),
      occurredAt: parseInstant(occurredRaw), occurredRaw,
      amount: parseMoneyBr(get(r, 'amount')), detranStatus: txt(get(r, 'detranStatus')),
      defenseDeadline: parseDate(txt(get(r, 'defenseDeadline'))), dueDate: parseDate(txt(get(r, 'dueDate'))),
      dueAmount: parseMoneyBr(get(r, 'dueAmount')), sheetStatus: txt(get(r, 'sheetStatus')), sheetNotes: txt(get(r, 'sheetNotes')),
    });
  }
  return { fines, missing: [] };
}

/** Andamento inicial a partir do "Status interno" da planilha (só ao criar a multa no SGI). */
export function statusFromSheet(s: string | null): FineStatus {
  const k = headerKey(s ?? '');
  if (/baixad|\bpag[ao]\b/.test(k)) return 'PAGA';
  if (/cancel/.test(k)) return 'CANCELADA';
  if (/recurso|defesa/.test(k)) return 'RECURSO';
  if (/indicad/.test(k)) return 'INDICADO';
  if (/pagar|vencid|boleto/.test(k)) return 'A_PAGAR';
  return 'ABERTA';
}

/** A planilha diz que a multa sumiu do DETRAN (paga ou baixada). */
export const sheetSaysClosed = (s: string | null) => /baixad|\bpag[ao]\b/.test(headerKey(s ?? ''));

/** PDF da pasta MULTAS ("QXI9C75 - P0dlw001pr - auto.pdf"): número do auto e tipo; null se o nome não segue o padrão. */
export function parseFineFileName(name: string): { autoNumber: string; kind: 'auto' | 'boleto' } | null {
  const m = name.match(/^\s*[A-Z0-9]{7}\s*-\s*([\w-]{4,30})\s*-\s*(auto|boleto)\b/i);
  return m ? { autoNumber: m[1], kind: m[2].toLowerCase() as 'auto' | 'boleto' } : null;
}
