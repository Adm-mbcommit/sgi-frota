/**
 * Script (Google Apps Script) que lê a planilha "Controle de Multas - Frota Matias" e a pasta FROTA → MULTAS no Drive
 * e manda as multas ao SGI, todo dia às 9h (a consulta ao DETRAN atualiza a planilha às sextas, 7h40).
 * Só lê o Drive: não altera a planilha nem os PDFs.
 */
/** Planilha e pasta criadas em 08/12/2026 (podem ser trocadas no próprio script). */
export const FINES_SHEET_ID = '1dHIWEKoYqAP3bZgfesemHZ-Orh_egKvqr3zJjLq_-4g';
export const FINES_FOLDER_ID = '1dxKBAAI5gxe25H7oRYWK591N5L0Nl5CB';
export const FINES_FOLDER_URL = `https://drive.google.com/drive/folders/${FINES_FOLDER_ID}`;
export const FINES_SHEET_URL = `https://docs.google.com/spreadsheets/d/${FINES_SHEET_ID}/edit`;

export function finesSyncScript(url: string, token: string) {
  return `/**
 * SGI Matias Brasil (Frota) — leitura automática das multas.
 * Todo dia às 9h lê a planilha "Controle de Multas - Frota Matias" e os PDFs da pasta MULTAS e atualiza o SGI.
 * Para ativar: salve (ícone de disquete), escolha a função "instalarMultasSGI" e clique em Executar.
 * Para ler agora: escolha "lerMultasSGI" e clique em Executar.
 */
const SGI_URL = ${JSON.stringify(url)};
const SGI_CHAVE = ${JSON.stringify(token)};
const PLANILHA_ID = ${JSON.stringify(FINES_SHEET_ID)};
const PASTA_ID = ${JSON.stringify(FINES_FOLDER_ID)};

function lerMultasSGI() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60 * 1000)) return;
  try {
    const linhas = SpreadsheetApp.openById(PLANILHA_ID).getSheets()[0].getDataRange().getDisplayValues();
    const arquivos = [];
    const it = DriveApp.getFolderById(PASTA_ID).getFiles();
    while (it.hasNext()) {
      const f = it.next();
      if (f.getMimeType() === 'application/pdf') arquivos.push({ name: f.getName(), url: f.getUrl() });
    }
    const r = UrlFetchApp.fetch(SGI_URL, {
      method: 'post', contentType: 'application/json', headers: { 'X-Sync-Token': SGI_CHAVE },
      payload: JSON.stringify({ rows: linhas, files: arquivos }), muteHttpExceptions: true,
    });
    if (r.getResponseCode() >= 300) throw new Error('O SGI recusou (' + r.getResponseCode() + '): ' + r.getContentText());
    const d = JSON.parse(r.getContentText());
    console.log(d.read + ' multas na planilha. Novas: ' + (d.created.join(', ') || 'nenhuma') + '. Atualizadas: ' + (d.changed.join(', ') || 'nenhuma')
      + (d.unknownPlates.length ? '. Placas que não estão no SGI: ' + d.unknownPlates.join(', ') : ''));
  } finally {
    lock.releaseLock();
  }
}

function instalarMultasSGI() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'lerMultasSGI') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('lerMultasSGI').timeBased().everyDays(1).atHour(9).create();
  lerMultasSGI();
  console.log('Pronto! As multas agora são lidas da planilha todo dia às 9h.');
}
`;
}
