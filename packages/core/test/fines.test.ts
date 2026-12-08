import { describe, expect, it } from 'vitest';
import { fineSituation, parseFineFileName, parseFineSheet, parseMoneyBr, statusFromSheet } from '../src/fines.js';

describe('multas', () => {
  const today = '2026-12-08';
  it('calcula a situação pelo prazo que importa', () => {
    expect(fineSituation({ status: 'PAGA', defenseDeadline: null, dueDate: '2026-11-30' }, today).situation).toBe('OK');
    expect(fineSituation({ status: 'A_PAGAR', defenseDeadline: '2026-08-20', dueDate: '2026-11-30' }, today))
      .toEqual({ situation: 'VENCIDO', deadline: '2026-11-30', days: -8, text: 'Boleto vencido há 8 dias' });
    expect(fineSituation({ status: 'A_PAGAR', defenseDeadline: null, dueDate: '2027-03-19' }, today).situation).toBe('PENDENTE');
    expect(fineSituation({ status: 'A_PAGAR', defenseDeadline: null, dueDate: '2026-12-20' }, today).situation).toBe('ATENCAO');
    expect(fineSituation({ status: 'ABERTA', defenseDeadline: '2026-12-03', dueDate: null }, today).situation).toBe('VENCIDO');
    expect(fineSituation({ status: 'INDICADO', defenseDeadline: '2026-12-03', dueDate: null }, today).text).toBe('Aguardando o DETRAN');
    expect(fineSituation({ status: 'ABERTA', defenseDeadline: '2027-01-20', dueDate: null }, today))
      .toEqual({ situation: 'PENDENTE', deadline: '2027-01-20', days: 43, text: 'Prazo de defesa/indicação em 43 dias' });
    expect(fineSituation({ status: 'ABERTA', defenseDeadline: null, dueDate: null }, today).text).toBe('Aguardando boleto');
  });
  it('lê valores em reais', () => {
    expect(parseMoneyBr('1.173,88')).toBe(1173.88);
    expect(parseMoneyBr('R$ 293,47')).toBe(293.47);
    expect(parseMoneyBr('130.16')).toBe(130.16);
    expect(parseMoneyBr('')).toBeNull();
    expect(parseMoneyBr('—')).toBeNull();
  });
  it('lê a planilha de controle pelo nome das colunas', () => {
    const r = parseFineSheet([
      ['Data da consulta', 'Placa', 'Veículo', 'Renavam', 'Nº do Auto', 'Descrição', 'Local', 'Data/Hora da Autuação', 'Valor (R$)', 'Situação no DETRAN',
        'Limite para defesa', 'Vencimento do boleto', 'Valor do boleto (R$)', 'Status interno', 'Observações'],
      ['08/12/2026', 'MFS7D92', 'Fiat Uno', '1', '55240047N', 'MULTA POR NÃO IDENTIF.', 'Lages/SC', '03/07/2026 09:00', '586,94', 'PENALIDADE NOTIFICADA', '20/08/2026', '30/11/2026', '592,81', 'Vencido', 'Obs'],
      ['08/12/2026', 'TPX8A21', 'Saveiro', '1', '—', 'Nenhuma infração em aberto', '', '', '', '', '', '', '', 'OK'],
    ]);
    expect(r.missing).toEqual([]);
    expect(r.fines).toHaveLength(1);
    expect(r.fines[0]).toMatchObject({ checkedOn: '2026-12-08', plate: 'MFS7D92', autoNumber: '55240047N', amount: 586.94, dueDate: '2026-11-30', dueAmount: 592.81,
      defenseDeadline: '2026-08-20', occurredAt: Date.parse('2026-07-03T09:00:00-03:00'), sheetStatus: 'Vencido', sheetNotes: 'Obs' });
    expect(parseFineSheet([['Placa', 'Valor']]).missing).toEqual(['Nº do Auto']);
  });
  it('traduz o status interno da planilha e o nome dos PDFs', () => {
    expect(statusFromSheet('Baixada/paga')).toBe('PAGA');
    expect(statusFromSheet('A pagar')).toBe('A_PAGAR');
    expect(statusFromSheet('Vencido')).toBe('A_PAGAR');
    expect(statusFromSheet('Pendente')).toBe('ABERTA');
    expect(parseFineFileName('QXI9C75 - P0dlw001pr - auto.pdf')).toEqual({ autoNumber: 'P0dlw001pr', kind: 'auto' });
    expect(parseFineFileName('TPR0F55 - N005395591 - boleto.pdf')).toEqual({ autoNumber: 'N005395591', kind: 'boleto' });
    expect(parseFineFileName('ait_123.pdf')).toBeNull();
  });
});
