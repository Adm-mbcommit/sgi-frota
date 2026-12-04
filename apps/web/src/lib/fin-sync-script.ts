/**
 * Script (Google Apps Script) que envia a planilha "Mais Controle - Modelo API" ao SGI (Financeiro).
 *
 * Fica na própria planilha (Extensões → Apps Script), num arquivo novo "SGI.gs", ao lado do "carregamento_dados"
 * (fetchDataFromAPI), que não é alterado. O instalador só mexe nos gatilhos da própria função.
 * Em dias úteis, às 7h, 10h e 16h: se SGI_ATUALIZAR_DO_MAIS_CONTROLE = true, primeiro roda fetchDataFromAPI
 * (só quando o plano da API do Mais Controle permitir; acima do limite a API responde 429), depois envia as abas.
 * O envio é JSON comprimido (gzip): datas viram 'AAAA-MM-DD'; números e textos vão como estão.
 */
export const FIN_SHEET_ID = '1kC3T67RjsA-eHqBMj38oGhIznYAF7TK7hDb6WCMGC4c';

export function finSyncScript(url: string, token: string, sheetId = FIN_SHEET_ID) {
  return `/**
 * SGI Matias Brasil (Financeiro) — envia esta planilha ao SGI.
 * Em dias úteis às 7h, 10h e 16h (horário de Brasília). Não altera a planilha.
 * Para ativar: salve (ícone de disquete), escolha a função "instalarFinanceiroSGI" e clique em Executar.
 * Para enviar na hora: escolha "enviarFinanceiroSGI" e clique em Executar.
 */
const SGI_URL = ${JSON.stringify(url)};
const SGI_CHAVE = ${JSON.stringify(token)};
const SGI_PLANILHA_ID = ${JSON.stringify(sheetId)};
const SGI_ABAS = ['Lançamentos', 'Pagamentos', 'Faturamentos', 'Recebimentos', 'Obras', 'Itens Orçamento', 'Cronograma', 'Propostas'];
// Mude para true quando o plano horário da API do Mais Controle for contratado:
// assim a planilha é recarregada do Mais Controle antes de cada envio.
const SGI_ATUALIZAR_DO_MAIS_CONTROLE = false;

function sincronizarFinanceiroSGI() {
  const dia = Number(Utilities.formatDate(new Date(), 'America/Sao_Paulo', 'u')); // 1 = segunda … 7 = domingo
  if (dia > 5) return;
  if (SGI_ATUALIZAR_DO_MAIS_CONTROLE && typeof fetchDataFromAPI === 'function') {
    try { fetchDataFromAPI(); } catch (e) { console.warn('Mais Controle não atualizou: ' + e); }
  }
  enviarFinanceiroSGI();
}

function enviarFinanceiroSGI() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60 * 1000)) return; // já há um envio em andamento
  try {
    const ss = SpreadsheetApp.openById(SGI_PLANILHA_ID);
    const tz = ss.getSpreadsheetTimeZone();
    const tabs = {};
    SGI_ABAS.forEach(function (nome) {
      const aba = ss.getSheetByName(nome);
      if (!aba) return;
      tabs[nome] = aba.getDataRange().getValues().map(function (linha) {
        return linha.map(function (c) {
          if (c instanceof Date) return Utilities.formatDate(c, tz, 'yyyy-MM-dd');
          return c === '' ? null : c;
        });
      });
    });
    const alterada = DriveApp.getFileById(SGI_PLANILHA_ID).getLastUpdated();
    const json = JSON.stringify({ tabs: tabs, updatedAt: Utilities.formatDate(alterada, 'America/Sao_Paulo', 'dd/MM/yyyy HH:mm') });
    const corpo = Utilities.gzip(Utilities.newBlob(json, 'application/json'));
    const r = UrlFetchApp.fetch(SGI_URL, {
      method: 'post', contentType: 'application/octet-stream', payload: corpo.getBytes(),
      headers: { 'X-Sync-Token': SGI_CHAVE }, muteHttpExceptions: true,
    });
    if (r.getResponseCode() >= 300) throw new Error('O SGI recusou o envio (' + r.getResponseCode() + '): ' + r.getContentText());
    console.log('SGI: ' + r.getContentText());
  } finally {
    lock.releaseLock();
  }
}

function instalarFinanceiroSGI() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sincronizarFinanceiroSGI') ScriptApp.deleteTrigger(t);
  });
  [7, 10, 16].forEach(function (h) {
    ScriptApp.newTrigger('sincronizarFinanceiroSGI').timeBased().atHour(h).nearMinute(15).everyDays(1).inTimezone('America/Sao_Paulo').create();
  });
  enviarFinanceiroSGI();
  console.log('Pronto! A planilha agora é enviada ao SGI nos dias úteis às 7h, 10h e 16h.');
}
`;
}
