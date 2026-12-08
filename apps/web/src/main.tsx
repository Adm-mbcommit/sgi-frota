import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './styles.css';
import { AuthProvider, useAuth } from './lib/auth';
import { PeriodProvider } from './lib/period';
import Layout from './components/Layout';
import Login from './pages/Login';
import Painel from './pages/Painel';
import Manutencao from './pages/Manutencao';
import { Motoristas, Veiculos } from './pages/Cadastros';
import { Abastecimentos, Velocidade, Viagens } from './pages/Registros';
import { Custos, Importacoes, Pendencias, Usuarios } from './pages/Gestao';
import { MinhaConta, Parametros } from './pages/Conta';
import { LEGACY_FROTA_PATHS, MODULES } from './modules';
import Inicio, { EmPreparacao } from './pages/Inicio';
import Tarefas from './pages/Tarefas';
import Calendario from './pages/Calendario';
import Certidoes from './pages/Certidoes';
import Uso from './pages/Uso';
import Checklist from './pages/Checklist';
import Multas from './pages/Multas';
import { FinContas, FinObras, FinPagar, FinPainel, FinPropostas, FinReceber, FinSync } from './pages/Financeiro';

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: true, retry: 1 } } });

function Root() {
  const { me, loading, can } = useAuth();
  if (loading) return <div className="empty">Carregando…</div>;
  if (!me) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Inicio />} />
        <Route path="frota">
          <Route index element={<Painel />} />
          <Route path="manutencao" element={<Manutencao />} />
          <Route path="veiculos" element={<Veiculos />} />
          <Route path="motoristas" element={<Motoristas />} />
          <Route path="documentos" element={<Navigate to="/frota/veiculos" replace />} />
          {!can('MOTORISTA') && <Route path="checklist" element={<Checklist />} />}
          {!can('MOTORISTA') && <Route path="multas" element={<Multas />} />}
          <Route path="viagens" element={<Viagens />} />
          <Route path="abastecimentos" element={<Abastecimentos />} />
          <Route path="velocidade" element={<Velocidade />} />
          <Route path="uso" element={<Uso />} />
          <Route path="custos" element={<Custos />} />
          <Route path="pendencias" element={<Pendencias />} />
          <Route path="importacoes" element={<Importacoes />} />
          {!can('MOTORISTA') && <Route path="parametros" element={<Parametros />} />}
        </Route>
        {!can('MOTORISTA') && <Route path="administrativo" element={<Certidoes />} />}
        {can('ADMIN') && <Route path="financeiro">
          <Route index element={<FinPainel />} />
          <Route path="pagar" element={<FinPagar />} />
          <Route path="receber" element={<FinReceber />} />
          <Route path="obras" element={<FinObras />} />
          <Route path="propostas" element={<FinPropostas />} />
          <Route path="contas" element={<FinContas />} />
          <Route path="sincronizacao" element={<FinSync />} />
        </Route>}
        {MODULES.filter((m) => m.soon).map((m) => <Route key={m.id} path={m.path.slice(1)} element={<EmPreparacao m={m} />} />)}
        {LEGACY_FROTA_PATHS.map((p) => <Route key={p} path={p} element={<Navigate to={'/frota/' + p} replace />} />)}
        <Route path="tarefas" element={<Tarefas />} />
        <Route path="calendario" element={<Calendario />} />
        <Route path="conta" element={<MinhaConta />} />
        {can('ADMIN') && <Route path="usuarios" element={<Usuarios />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <AuthProvider><PeriodProvider><BrowserRouter><Root /></BrowserRouter></PeriodProvider></AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
