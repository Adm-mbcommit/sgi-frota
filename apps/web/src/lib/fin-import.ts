/**
 * Leitura do arquivo da importação manual do Financeiro, feita no navegador (o .xlsx completo da planilha pode
 * passar do limite de envio da Vercel; as linhas em JSON comprimido ficam bem menores).
 * - Planilha "Mais Controle - Modelo API" baixada em .xlsx: abas Lançamentos, Pagamentos, Faturamentos…
 * - Relatórios "Financeiro - Pagamentos" e "Financeiro - Recebimentos" exportados do Mais Controle: a 1ª aba, com o
 *   cabeçalho nas primeiras linhas.
 * A biblioteca ExcelJS só é carregada quando a usuária escolhe um arquivo.
 * O relatório de Recebimentos do Mais Controle vem gravado com prefixo nas marcas do XML (<x:workbook>), que o ExcelJS
 * não entende: nesse caso o arquivo é reescrito sem o prefixo (normalizeXlsx) e lido de novo.
 */
import { FIN_TABS, isPaymentsReport, isReceiptsReport, type FinCell } from '@sgi/core';

export type FinImportPayload =
  | { format: 'planilha'; fileName: string; tabs: Record<string, FinCell[][]> }
  | { format: 'relatorio'; fileName: string; rows: FinCell[][] }
  | { format: 'recebimentos'; fileName: string; rows: FinCell[][] };

const MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Tira o prefixo do namespace principal das marcas do XML (<x:row> → <row>). Exportada para os testes. */
export function unprefixXml(xml: string): string {
  const m = xml.match(new RegExp('xmlns:([A-Za-z_][\\w.-]*)="' + esc(MAIN_NS) + '"'));
  if (!m) return xml;
  const p = esc(m[1]);
  return xml
    .replace(new RegExp('xmlns:' + p + '="' + esc(MAIN_NS) + '"'), 'xmlns="' + MAIN_NS + '"')
    .replace(new RegExp('<(/?)' + p + ':', 'g'), '<$1');
}

/**
 * Reescreve o .xlsx sem os prefixos (para o ExcelJS conseguir ler). As propriedades do documento (docProps: autor,
 * datas), que o ExcelJS também recusa nesse formato e não servem para a importação, saem do arquivo.
 */
export async function normalizeXlsx(buf: ArrayBuffer | Uint8Array): Promise<ArrayBuffer> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(buf);
  for (const name of Object.keys(zip.files)) if (/^docProps\//i.test(name)) zip.remove(name);
  for (const name of Object.keys(zip.files)) {
    if (!/\.(xml|rels)$/i.test(name) || zip.files[name].dir) continue;
    const xml = (await zip.file(name)!.async('string')).replace(/^\uFEFF/, '');
    let fixed = unprefixXml(xml);
    if (/\.rels$|\[Content_Types\]\.xml$/i.test(name)) fixed = fixed.replace(/<(Relationship|Override)\b[^>]*docProps\/[^>]*\/>/g, '');
    if (fixed !== xml) zip.file(name, fixed);
  }
  return zip.generateAsync({ type: 'arraybuffer' });
}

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
  const buf = await file.arrayBuffer();
  try { await wb.xlsx.load(buf); } catch {
    try { await wb.xlsx.load(await normalizeXlsx(buf)); } catch { throw new Error(`Não consegui abrir "${file.name}". Confira se é um .xlsx válido.`); }
  }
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
    const r = rows.slice(0, 15).findIndex((x) => isReceiptsReport(x));
    if (r >= 0) return { format: 'recebimentos', fileName: file.name, rows: rows.slice(r) };
  }
  throw new Error(`Não reconheci "${file.name}". Use a planilha "Mais Controle - Modelo API" ou os relatórios "Financeiro - Pagamentos" e "Financeiro - Recebimentos" do Mais Controle.`);
}

/** JSON comprimido (gzip) para enviar à API. */
export async function gzipJson(data: unknown): Promise<Blob> {
  const stream = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}
