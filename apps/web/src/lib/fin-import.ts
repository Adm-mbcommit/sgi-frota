/**
 * Leitura do arquivo da importação manual do Financeiro, feita no navegador (o .xlsx completo da planilha pode
 * passar do limite de envio da Vercel; as linhas em JSON comprimido ficam bem menores).
 * - Planilha "Mais Controle - Modelo API" baixada em .xlsx: abas Lançamentos, Pagamentos, Faturamentos…
 * - Relatório "Financeiro - Pagamentos" exportado do Mais Controle: a 1ª aba, com o cabeçalho nas primeiras linhas.
 * A biblioteca ExcelJS só é carregada quando a usuária escolhe um arquivo.
 */
import { FIN_TABS, isPaymentsReport, type FinCell } from '@sgi/core';

export type FinImportPayload =
  | { format: 'planilha'; fileName: string; tabs: Record<string, FinCell[][]> }
  | { format: 'relatorio'; fileName: string; rows: FinCell[][] };

/** Valor simples de uma célula do ExcelJS. Datas viram 'AAAA-MM-DD' (o ExcelJS entrega a data da planilha em UTC). */
function cell(v: unknown): FinCell {
  if (v == null || v === '') return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('result' in o) return cell(o.result);
    if ('richText' in o) return (o.richText as { text: string }[]).map((r) => r.text).join('');
    if ('text' in o) return String(o.text);
    if ('error' in o) return null;
    return null;
  }
  return v as FinCell;
}

type Sheet = { name: string; eachRow: (o: { includeEmpty: boolean }, cb: (row: { values: unknown }) => void) => void };
function rowsOf(ws: Sheet): FinCell[][] {
  const out: FinCell[][] = [];
  ws.eachRow({ includeEmpty: false }, (row) => out.push((row.values as unknown[]).slice(1).map(cell)));
  return out;
}

export async function readFinanceFile(file: File): Promise<FinImportPayload> {
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Envie um arquivo .xlsx (no Mais Controle, exporte em Excel; no Google Planilhas, Arquivo → Fazer download → Microsoft Excel).');
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(await file.arrayBuffer()); } catch { throw new Error('Não consegui abrir o arquivo. Confira se é um .xlsx válido.'); }
  const sheets = wb.worksheets as unknown as Sheet[];
  const find = (n: string) => sheets.find((w) => w.name.trim().toLowerCase() === n.toLowerCase());
  if (find('Lançamentos') && find('Pagamentos')) {
    const tabs: Record<string, FinCell[][]> = {};
    for (const t of FIN_TABS) { const w = find(t); if (w) tabs[t] = rowsOf(w); }
    return { format: 'planilha', fileName: file.name, tabs };
  }
  for (const w of sheets) {
    const rows = rowsOf(w);
    const h = rows.slice(0, 15).findIndex((r) => isPaymentsReport(r));
    if (h >= 0) return { format: 'relatorio', fileName: file.name, rows: rows.slice(h) };
  }
  throw new Error('Não reconheci o arquivo. Use a planilha "Mais Controle - Modelo API" (com as abas Lançamentos e Pagamentos) ou o relatório "Financeiro - Pagamentos" do Mais Controle.');
}

/** JSON comprimido (gzip) para enviar à API. */
export async function gzipJson(data: unknown): Promise<Blob> {
  const stream = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}
