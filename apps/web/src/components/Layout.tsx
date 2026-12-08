import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import type { Dashboard } from '../lib/types';
import { usePeriod } from '../lib/period';
import { MODULES, SYSTEM_NAV, type NavItem } from '../modules';
import { dueInfo, useMyTasks } from '../pages/Tarefas';
import { upcoming, useBirthdays } from '../pages/Calendario';
import { certAlerts, useCertificates } from '../pages/Certidoes';
import { docAlerts, useDocuments } from '../pages/Cadastros';
import { inspectionAlerts, useInspectionBoard } from '../pages/Checklist';
import { fineAlerts, useFines } from '../pages/Multas';
import { useFinance } from '../pages/Financeiro';
import { UNKNOWN_COMPANY } from '@sgi/core';

const I = (d: string) => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const ICON: Record<string, JSX.Element> = {
  inicio: I('M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'),
  tarefas: I('M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2'),
  calendario: I('M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4'),
  frota: I('M3 16V8h11v8M14 11h4l3 3v2h-7M5 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0M15 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0'),
  administrativo: I('M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5'),
  financeiro: I('M12 3v18M17 7H9.5a3 3 0 0 0 0 6h5a3 3 0 0 1 0 6H6'),
  sun: I('M12 4V2M12 22v-2M4 12H2M22 12h-2M5.6 5.6 4.2 4.2M19.8 19.8l-1.4-1.4M5.6 18.4l-1.4 1.4M19.8 4.2l-1.4 1.4M12 17a5 5 0 1 0 0-10a5 5 0 0 0 0 10z'),
  moon: I('M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z'),
  rh: I('M9 11.5a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7zM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 7M21 20c0-2.6-1.6-4.8-4-5.6'),
};

const ROLE: Record<string, string> = { ADMIN: 'Administrador', GESTOR: 'Gestor', MOTORISTA: 'Motorista', LEITOR: 'Leitura' };

export default function Layout() {
  const { me, logout, can } = useAuth();
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
  const toggleTheme = () => {
    const t = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t; localStorage.setItem('sgi.theme', t); setTheme(t);
  };
  const { qs } = usePeriod();
  const { pathname } = useLocation();
  const current = MODULES.find((m) => pathname === m.path || pathname.startsWith(m.path + '/'));
  const dash = useQuery({ queryKey: ['dashboard', qs], queryFn: () => api<Dashboard>('/dashboard?' + qs) });
  const tasks = useMyTasks();
  const bdays = useBirthdays();
  const cnds = useCertificates();
  const docs = useDocuments();
  const insp = useInspectionBoard();
  const fin = useFinance();
  const fines = useFines();
  const bdayToday = upcoming(bdays.data ?? [], 0).some((e) => e.kind === 'birthday');
  const myLate = (tasks.data ?? []).filter((t) => dueInfo(t)?.cls === 'bad' || dueInfo(t)?.cls === 'warn').length;
  const badge: Record<string, number> = { alerts: dash.data?.kpis.maintenanceAlerts ?? 0, tasks: dash.data?.openTasks.length ?? 0, cnds: certAlerts(cnds.data).length, checklist: inspectionAlerts(insp.data).length, docs: docAlerts(docs.data).length, multas: fineAlerts(fines.data).length,
    fincontas: fin.data?.data?.accounts.filter((a) => a.company === UNKNOWN_COMPANY && (a.payable || a.receivable || a.paid12m)).length ?? 0 };
  const visible = (it: NavItem) => typeof it === 'string' || ((!it.roles || can(...it.roles)) && !(it.hide && can(...it.hide)));
  const link = (it: Exclude<NavItem, string>, base: string) => {
    const to = it.to.startsWith('/') ? it.to : base + (it.to ? '/' + it.to : '');
    return <NavLink key={to} to={to} end={!it.to} className={({ isActive }) => (isActive ? 'act' : '')}>{it.label}{it.badge && badge[it.badge] ? <i>{badge[it.badge]}</i> : null}</NavLink>;
  };
  const render = (items: NavItem[], base: string) => {
    const shown = items.filter(visible);
    // não mostra o título de um grupo que ficou sem itens
    return shown.filter((it, i) => typeof it !== 'string' || (shown[i + 1] && typeof shown[i + 1] !== 'string'))
      .map((it) => (typeof it === 'string' ? <div className="grp" key={base + it}>{it}</div> : link(it, base)));
  };
  const system = render(SYSTEM_NAV, '');
  return (
    <div className="app">
      <nav className="side" aria-label="Setores">
        <div className="brand"><div className="logo"><img src="/logo.png" alt="Matias Brasil Engenharia" /></div><b>SGI Matias Brasil</b><span>Sistema de Gestão Interno</span></div>
        <NavLink to="/" end className={({ isActive }) => 'top-link' + (isActive ? ' act' : '')}>{ICON.inicio}Início</NavLink>
        <NavLink to="/tarefas" className={({ isActive }) => 'top-link' + (isActive ? ' act' : '')}>{ICON.tarefas}Minhas tarefas{myLate ? <i title="Atrasadas ou para hoje">{myLate}</i> : null}</NavLink>
        <NavLink to="/calendario" className={({ isActive }) => 'top-link' + (isActive ? ' act' : '')}>{ICON.calendario}Calendário{bdayToday ? <i title="Aniversário hoje" className="cake">🎂</i> : null}</NavLink>
        <div className="grp">Setores</div>
        {MODULES.filter((m) => !m.roles || can(...m.roles)).map((m) => {
          const open = current?.id === m.id && !m.soon;
          return (
            <div key={m.id} className={'modgrp' + (open ? ' open' : '')}>
              <NavLink to={m.path} className={'mod-link' + (current?.id === m.id ? ' act' : '')}>
                {ICON[m.id]}<span>{m.name}</span>{m.soon ? <em>em breve</em> : <small aria-hidden>{open ? '▾' : '▸'}</small>}
              </NavLink>
              {open && <div className="sub">{render(m.nav, m.path)}</div>}
            </div>
          );
        })}
        {system.length > 0 && <><div className="grp">Sistema</div>{system}</>}
        <div className="user"><b>{me?.user.name}</b><span>{ROLE[me?.user.role ?? ''] ?? ''} · {me?.organization.name}</span><button className="theme-btn" onClick={toggleTheme} aria-pressed={theme === 'dark'}>{theme === 'dark' ? <>{ICON.sun}Modo claro</> : <>{ICON.moon}Modo escuro</>}</button><NavLink to="/conta">Minha conta</NavLink><button onClick={logout}>Sair</button></div>
      </nav>
      <main className="main"><Outlet /></main>
    </div>
  );
}
