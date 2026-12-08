/**
 * Frota → Multas: multas de trânsito dos veículos (DETRAN SC), com o prazo que importa (defesa/indicação do
 * condutor ou vencimento do boleto), o andamento interno e os PDFs no Drive (pasta FROTA → MULTAS).
 * Os dados do DETRAN chegam da planilha "Controle de Multas - Frota Matias", atualizada toda sexta.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiUrl } from '../lib/api';
import { fd, fdi, fdt, rs } from '../lib/format';
import { FINES_FOLDER_URL, FINES_SHEET_URL, finesSyncScript } from '../lib/fines-sync-script';
import { useAuth, WRITE } from '../lib/auth';
import type { Driver, Fine, FinesBoard, Vehicle } from '../lib/types';
import { DataTable, FormDialog, Header, Kpi, Loading, nn, num } from '../components/ui';

export const useFines = () => {
  const { can } = useAuth();
  return useQuery({ queryKey: ['fines'], queryFn: () => api<FinesBoard>('/fines'), enabled: !can('MOTORISTA'), staleTime: 5 * 60_000 });
};

/** Multas que pedem ação: prazo vencido ou perto de vencer. */
export const fineAlerts = (b?: FinesBoard) =>
  (b?.fines ?? []).filter((f) => f.situation === 'VENCIDO' || f.situation === 'ATENCAO').sort((a, b) => (a.days ?? 0) - (b.days ?? 0));

const CHIP: Record<Fine['situation'], string> = { OK: 'ok', ATENCAO: 'warn', VENCIDO: 'bad', PENDENTE: '' };
const SitChip = ({ f }: { f: Fine }) => <span className={'chip ' + CHIP[f.situation]} style={{ whiteSpace: 'normal' }}>{f.text}</span>;
const value = (f: Fine) => f.dueAmount ?? f.amount;
const pdfs = (f: Fine) => <>
  {f.autoLink && <a className="cnd-icon" href={f.autoLink} target="_blank" rel="noopener noreferrer" title="Abrir o auto de infração (PDF)">📄</a>}
  {f.boletoLink && <a className="cnd-icon" href={f.boletoLink} target="_blank" rel="noopener noreferrer" title="Abrir o boleto (PDF)">💲</a>}
</>;

export default function Multas() {
  const { can } = useAuth(); const qc = useQueryClient();
  const q = useFines();
  const vs = useQuery({ queryKey: ['vehicles'], queryFn: () => api<Vehicle[]>('/vehicles') });
  const ds = useQuery({ queryKey: ['drivers'], queryFn: () => api<Driver[]>('/drivers') });
  const [edit, setEdit] = useState<Partial<Fine> | null>(null);
  const [closed, setClosed] = useState(false);
  const write = can(...WRITE);
  const b = q.data;
  const alerts = fineAlerts(b);
  const rows = (b?.fines ?? []).filter((f) => closed || f.situation !== 'OK');
  const occurredDate = (f: Partial<Fine>) => (f.occurredAt ? new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(f.occurredAt)) : '');
  return (
    <>
      <Header title="Multas" sub="Multas de trânsito dos veículos no DETRAN SC. A consulta é feita toda sexta-feira e os PDFs ficam no Drive."
        actions={<>
          <a className="btn" href={FINES_FOLDER_URL} target="_blank" rel="noopener noreferrer">📁 Pasta no Drive</a>
          {write && <button className="btn" onClick={() => setEdit({ status: 'ABERTA' })}>Nova multa</button>}
        </>} />
      <Loading q={q} />
      {b && <>
        <div className="kpis">
          <Kpi label="Multas em aberto" value={b.totals.open} />
          <Kpi label="Valor em aberto" value={rs(b.totals.openAmount)} note="boleto, ou valor da multa sem boleto" />
          <Kpi label="Prazo vencido" value={b.totals.late} tone={b.totals.late ? 'bad' : undefined} note="boleto ou defesa/indicação" />
          <Kpi label="Última consulta ao DETRAN" value={b.lastCheckedOn ? fd(b.lastCheckedOn) : '—'} />
        </div>

        {alerts.length > 0
          ? <section className="panel cnd-todo">
              <h3>Resolver agora <span className="cnd-count">{alerts.length}</span></h3>
              {alerts.map((f) => (
                <div key={f.id} className={'cnd-todo-row ' + (f.situation === 'VENCIDO' ? 'bad' : 'warn')}>
                  <span className="cnd-dot" aria-hidden />
                  <span className="cnd-todo-what"><b>{f.vehicleName ?? f.plate}</b> · {f.description ?? f.autoNumber} <span className="note">({rs(value(f))})</span></span>
                  <span className="cnd-todo-when">{f.text}{f.deadline && ` (${fd(f.deadline)})`}</span>
                  <span className="cnd-todo-act">{pdfs(f)}{write && <button className="btn sm pri" onClick={() => setEdit(f)}>Atualizar</button>}</span>
                </div>
              ))}
              <p className="note">Multa sem boleto e com prazo de defesa vencido: se o condutor não foi indicado, o DETRAN costuma gerar
                outra multa (não identificação do infrator, R$ 586,94). Indicou o condutor ou entrou com recurso? Marque o andamento em <b>Atualizar</b>.</p>
            </section>
          : <section className="panel cnd-ok">✅ <b>Nenhuma multa com prazo vencido ou perto de vencer.</b></section>}

        <section className="panel">
          <DataTable rows={rows} filter={{ label: 'Todos os veículos', v: (r) => r.vehicleName ?? r.plate }}
            extra={<label className="note" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> Mostrar pagas e canceladas</label>}
            cols={[
              { h: 'Data', v: (r) => r.occurredAt, f: (r) => (r.occurredAt ? fdi(r.occurredAt) : '') },
              { h: 'Veículo', v: (r) => r.vehicleName ?? r.plate, f: (r) => <>{r.vehicleName ?? r.plate}<br /><small className="note">{r.plate}</small></> },
              { h: 'Infração', v: (r) => r.description, f: (r) => <>{r.description}<br /><small className="note">Auto {r.autoNumber}{r.location && ` · ${r.location}`}</small></>, w: true },
              { h: 'Valor', v: value, f: (r) => rs(value(r)), n: true },
              { h: 'Situação', v: (r) => r.deadline, f: (r) => <SitChip f={r} /> },
              { h: 'Andamento', v: (r) => r.statusLabel, f: (r) => <>{r.statusLabel}{r.driverName && <><br /><small className="note">Condutor: {r.driverName}</small></>}</> },
              { h: 'DETRAN', v: (r) => r.detranStatus, f: (r) => <small>{r.detranStatus}</small> },
              { h: 'PDFs', v: () => '', f: pdfs },
              { h: '', v: () => '', f: (r) => write && <button className="btn sm" onClick={() => setEdit(r)}>Editar</button> },
            ]} />
        </section>

        <p className="note">Planilha de controle: <a href={FINES_SHEET_URL} target="_blank" rel="noopener noreferrer">Controle de Multas - Frota Matias</a>.
          Os dados do DETRAN (valores, prazos e boleto) seguem a planilha; o andamento, o condutor e as observações são do SGI.
          Quando uma multa some do DETRAN, a planilha marca "Baixada/paga" e o SGI passa a multa para <b>Paga</b>.</p>

        {can('ADMIN') && <SheetSyncPanel s={b.sync} />}
      </>}

      {edit && <FormDialog title={edit.id ? `Multa ${edit.autoNumber}` : 'Nova multa'} onClose={() => setEdit(null)} fields={[
        ...(edit.sheetNotes ? [{ name: 'i', label: `Da planilha: ${edit.sheetNotes}`, type: 'info' as const }] : []),
        { name: 'vehicleId', label: 'Veículo', type: 'select', value: edit.vehicleId ?? '', required: true,
          options: [['', 'Escolha…'], ...(vs.data ?? []).map((v) => [v.id, `${v.name} (${v.plate})`] as [string, string])] },
        { name: 'autoNumber', label: 'Nº do auto de infração', value: edit.autoNumber, required: true },
        { name: 'description', label: 'Infração', value: edit.description },
        { name: 'location', label: 'Local', value: edit.location },
        { name: 'occurredOn', label: 'Data da infração', type: 'date', value: occurredDate(edit) },
        { name: 'amount', label: 'Valor da multa (R$)', type: 'number', step: '0.01', value: edit.amount },
        { name: 'detranStatus', label: 'Situação no DETRAN', value: edit.detranStatus },
        { name: 'defenseDeadline', label: 'Limite para defesa / indicação do condutor', type: 'date', value: edit.defenseDeadline },
        { name: 'dueDate', label: 'Vencimento do boleto', type: 'date', value: edit.dueDate },
        { name: 'dueAmount', label: 'Valor do boleto (R$)', type: 'number', step: '0.01', value: edit.dueAmount },
        { name: 'status', label: 'Andamento', type: 'select', value: edit.status, options: (b?.statuses ?? []).map((s) => [s.status, s.label] as [string, string]) },
        { name: 'driverId', label: 'Quem dirigia', type: 'select', value: edit.driverId ?? '',
          options: [['', 'Não informado'], ...(ds.data ?? []).filter((d) => d.active || d.id === edit.driverId).map((d) => [d.id, d.name] as [string, string])] },
        { name: 'autoLink', label: 'Link do PDF do auto no Drive', value: edit.autoLink },
        { name: 'boletoLink', label: 'Link do PDF do boleto no Drive', value: edit.boletoLink },
        { name: 'notes', label: 'Observações', value: edit.notes },
      ]} extra={edit.id ? { label: 'Excluir', run: async () => {
        if (!confirm(`Excluir a multa ${edit.autoNumber}? Se ela ainda estiver na planilha, volta na próxima leitura.`)) return;
        await api(`/fines/${edit.id}`, { method: 'DELETE' }); await qc.invalidateQueries({ queryKey: ['fines'] });
      } } : undefined} onSave={async (o) => {
        const body = {
          vehicleId: o.vehicleId, autoNumber: String(o.autoNumber).trim(), description: nn(o.description), location: nn(o.location), occurredOn: nn(o.occurredOn),
          amount: num(o.amount), detranStatus: nn(o.detranStatus), defenseDeadline: nn(o.defenseDeadline), dueDate: nn(o.dueDate), dueAmount: num(o.dueAmount),
          status: o.status, driverId: nn(o.driverId), autoLink: nn(String(o.autoLink).trim()), boletoLink: nn(String(o.boletoLink).trim()), notes: nn(o.notes),
        };
        await api(edit.id ? `/fines/${edit.id}` : '/fines', { method: edit.id ? 'PATCH' : 'POST', json: body });
        await qc.invalidateQueries({ queryKey: ['fines'] });
      }} />}
    </>
  );
}

/** Leitura automática da planilha de controle (Apps Script + chave), só para o administrador. */
function SheetSyncPanel({ s }: { s: FinesBoard['sync'] }) {
  const qc = useQueryClient();
  const [script, setScript] = useState(''); const [copied, setCopied] = useState(false);
  const generate = async () => {
    if (s.configured && !confirm('Gerar uma nova chave desliga o script atual até você colar o novo. Continuar?')) return;
    const { token } = await api<{ token: string }>('/fines/sync/token', { method: 'POST' });
    setScript(finesSyncScript(apiUrl('/fines/sync'), token)); setCopied(false);
    await qc.invalidateQueries({ queryKey: ['fines'] });
  };
  const disable = async () => {
    if (!confirm('Desligar a leitura automática da planilha de multas?')) return;
    await api('/fines/sync/token', { method: 'DELETE' }); setScript(''); await qc.invalidateQueries({ queryKey: ['fines'] });
  };
  const copy = async () => { try { await navigator.clipboard.writeText(script); setCopied(true); } catch { setCopied(false); } };
  return (
    <details className="panel cnd-sync" open={!s.configured || !!script}>
      <summary><b>Leitura automática da planilha</b>{' '}
        {s.configured ? <><span className="chip ok">Ligada</span> <span className="note">última leitura {s.lastCheckAt ? fdt(s.lastCheckAt) : 'ainda nenhuma'}</span></> : <span className="chip">Desligada</span>}
      </summary>
      <p className="note">Toda sexta às 7h40 a consulta ao DETRAN atualiza a planilha e salva os PDFs novos na pasta MULTAS.
        Com a leitura ligada, o SGI lê a planilha todo dia às 9h: multas novas entram sozinhas e as que sumirem do DETRAN viram <b>Paga</b>.
        PDFs com o nome no padrão <b>PLACA - Nº AUTO - auto.pdf</b> (ou <b>boleto.pdf</b>) ficam ligados à multa.</p>
      {s.configured && <p className="note">Última multa alterada pela leitura: {s.lastUpdateAt ? fdt(s.lastUpdateAt) : 'ainda nenhuma'}.</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn pri" onClick={generate}>{s.configured ? 'Gerar nova chave e script' : 'Ligar: gerar chave e script'}</button>
        {s.configured && <button className="btn" onClick={disable}>Desligar</button>}
      </div>
      {script && <>
        <ol className="note" style={{ fontSize: 13, lineHeight: 1.6 }}>
          <li>Clique em <b>Copiar script</b> (abaixo).</li>
          <li>Abra <b>script.google.com</b> com a conta Google dona da planilha (a mesma do Drive da frota).</li>
          <li>Clique em <b>Novo projeto</b> e dê o nome <b>SGI Multas</b> (clique em "Projeto sem título", no alto).</li>
          <li>Apague o texto de exemplo, cole o script e clique no ícone de <b>Salvar</b> (disquete).</li>
          <li>Na barra de cima, escolha a função <b>instalarMultasSGI</b> e clique em <b>Executar</b>.</li>
          <li>O Google vai pedir permissão: escolha sua conta → <b>Avançado</b> → <b>Acessar (não seguro)</b> → <b>Permitir</b>. (O aviso aparece porque o script é seu, não publicado.)</li>
          <li>Pronto. Volte aqui e recarregue a página: a "última leitura" deve mostrar o horário de agora.</li>
        </ol>
        <p className="banner">Esta chave aparece só agora. Não a compartilhe.</p>
        <button className="btn pri" onClick={copy}>{copied ? 'Copiado!' : 'Copiar script'}</button>
        <textarea readOnly value={script} rows={10} style={{ width: '100%', marginTop: 8, fontFamily: 'monospace', fontSize: 12 }} onFocus={(e) => e.target.select()} />
      </>}
    </details>
  );
}

/** Aviso no Início: multas com prazo vencido ou perto de vencer. */
export function FinesSummary() {
  const q = useFines();
  const alerts = fineAlerts(q.data);
  if (!alerts.length) return null;
  const late = alerts.filter((f) => f.situation === 'VENCIDO').length;
  return (
    <div className={'banner cal-banner' + (late ? ' bad-banner' : '')}>
      <span>🚨 <b>Multas:</b> {[late && `${late} com prazo vencido`, alerts.length - late && `${alerts.length - late} com prazo perto`].filter(Boolean).join(' · ')}</span>
      <Link className="btn sm" to="/frota/multas">Ver multas</Link>
    </div>
  );
}
