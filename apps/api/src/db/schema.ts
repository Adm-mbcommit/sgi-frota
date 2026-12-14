/**
 * Modelo de dados do SGI Matias Brasil (PostgreSQL).
 *
 * Princípios:
 * - Multiempresa: toda tabela de negócio tem `organization_id`. Um usuário pertence a uma empresa.
 * - Dados importados guardam o texto original (`*_raw`) ao lado do valor normalizado,
 *   para auditoria e para reprocessar quando um apelido for cadastrado.
 * - Instantes em `timestamptz` (UTC); vencimentos e datas de serviço em `date`.
 * - Nada é apagado fisicamente nos cadastros principais: usa-se `active = false`.
 */
import { sql } from 'drizzle-orm';
import {
  boolean, customType, date, doublePrecision, index, integer, jsonb, numeric, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid,
} from 'drizzle-orm/pg-core';

const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const org = () => uuid('organization_id').notNull().references(() => organizations.id, { onDelete: 'cascade' });
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date());
/** Arquivo binário (fotos das vistorias). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });
const money = (name: string) => numeric(name, { precision: 12, scale: 2, mode: 'number' });

export const roleEnum = pgEnum('role', ['ADMIN', 'GESTOR', 'MOTORISTA', 'LEITOR']);
export const vehicleStatusEnum = pgEnum('vehicle_status', ['ATIVO', 'PARALISADO', 'INATIVO']);
export const sourceEnum = pgEnum('record_source', ['LEGADO', 'COMANDO_BORDO', 'CHRONOS', 'SGI', 'MAIS_CONTROLE']);
export const taskStatusEnum = pgEnum('task_status', ['ABERTO', 'RESOLVIDO', 'SUGESTAO']);

/* ---------- empresa, usuários, configuração ---------- */

export const organizations = pgTable('organizations', {
  id: id(),
  name: text('name').notNull(),
  /** Nome como aparece na coluna "Empresa" dos formulários (filtra os registros próprios). */
  companyLabel: text('company_label').notNull(),
  /** Parâmetros das regras (FleetConfig parcial). */
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const users = pgTable('users', {
  id: id(),
  organizationId: org(),
  email: text('email').notNull(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: roleEnum('role').notNull().default('LEITOR'),
  /** Motorista vinculado (para o perfil MOTORISTA registrar as próprias viagens). */
  driverId: uuid('driver_id'),
  active: boolean('active').notNull().default(true),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('users_email_uq').on(sql`lower(${t.email})`)]);

export const auditLog = pgTable('audit_log', {
  id: id(),
  organizationId: org(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  action: text('action').notNull(),
  entity: text('entity').notNull(),
  entityId: text('entity_id'),
  data: jsonb('data'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('audit_org_at_idx').on(t.organizationId, t.at)]);

/* ---------- cadastros ---------- */

export const vehicles = pgTable('vehicles', {
  id: id(),
  organizationId: org(),
  plate: text('plate').notNull(),
  name: text('name').notNull(),
  model: text('model'),
  /** Km de referência: âncora para rejeitar hodômetros digitados errado. Atualize a cada revisão. */
  refKm: integer('ref_km').notNull(),
  status: vehicleStatusEnum('status').notNull().default('ATIVO'),
  /** Grafias alternativas da placa usadas nos formulários (ex.: "QXI - 9675"). */
  aliases: text('aliases').array().notNull().default(sql`'{}'::text[]`),
  /**
   * Controle de uso (viagens, abastecimentos, km, revisões por km e checklist quinzenal).
   * false = veículo só para controle de documentos (ex.: Virtus da diretoria, sem Comando de Bordo):
   * fica fora do painel, dos cálculos e do checklist, mas aparece em Documentos e Multas.
   */
  usageControl: boolean('usage_control').notNull().default(true),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('vehicles_org_plate_uq').on(t.organizationId, t.plate)]);

export const drivers = pgTable('drivers', {
  id: id(),
  organizationId: org(),
  name: text('name').notNull(),
  aliases: text('aliases').array().notNull().default(sql`'{}'::text[]`),
  cnhNumber: text('cnh_number'),
  cnhCategory: text('cnh_category'),
  cnhExpiry: date('cnh_expiry'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('drivers_org_name_uq').on(t.organizationId, t.name)]);

export const stations = pgTable('stations', {
  id: id(),
  organizationId: org(),
  name: text('name').notNull(),
  active: boolean('active').notNull().default(true),
}, (t) => [uniqueIndex('stations_org_name_uq').on(t.organizationId, t.name)]);

/* ---------- registros operacionais ---------- */

export const trips = pgTable('trips', {
  id: id(),
  organizationId: org(),
  source: sourceEnum('source').notNull(),
  /** Chave de deduplicação na reimportação (hash da linha de origem). */
  externalKey: text('external_key'),
  company: text('company').notNull(),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  driverId: uuid('driver_id').references(() => drivers.id),
  plateRaw: text('plate_raw'),
  driverRaw: text('driver_raw'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  kmStart: doublePrecision('km_start'),
  kmEnd: doublePrecision('km_end'),
  kmStartRaw: text('km_start_raw'),
  kmEndRaw: text('km_end_raw'),
  locationStart: text('location_start'),
  locationEnd: text('location_end'),
  open: boolean('open').notNull().default(false),
  status: text('status'),
  notes: text('notes'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex('trips_org_ext_uq').on(t.organizationId, t.externalKey),
  index('trips_org_started_idx').on(t.organizationId, t.startedAt),
  index('trips_vehicle_idx').on(t.vehicleId),
]);

export const fuelings = pgTable('fuelings', {
  id: id(),
  organizationId: org(),
  source: sourceEnum('source').notNull(),
  externalKey: text('external_key'),
  company: text('company').notNull(),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  driverId: uuid('driver_id').references(() => drivers.id),
  plateRaw: text('plate_raw'),
  driverRaw: text('driver_raw'),
  at: timestamp('at', { withTimezone: true }).notNull(),
  km: doublePrecision('km'),
  liters: doublePrecision('liters'),
  total: money('total'),
  station: text('station'),
  fuelType: text('fuel_type'),
  fullTank: boolean('full_tank'),
  notes: text('notes'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex('fuelings_org_ext_uq').on(t.organizationId, t.externalKey),
  index('fuelings_org_at_idx').on(t.organizationId, t.at),
]);

/** Checklist diário / manutenção diária informada pelo motorista. */
export const checklists = pgTable('checklists', {
  id: id(),
  organizationId: org(),
  source: sourceEnum('source').notNull(),
  externalKey: text('external_key'),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  driverId: uuid('driver_id').references(() => drivers.id),
  plateRaw: text('plate_raw'),
  driverRaw: text('driver_raw'),
  at: timestamp('at', { withTimezone: true }).notNull(),
  km: doublePrecision('km'),
  /** Respostas do formulário (colunas variáveis). */
  answers: jsonb('answers').$type<unknown[]>(),
  notes: text('notes'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('checklists_org_ext_uq').on(t.organizationId, t.externalKey)]);

/** Eventos do rastreador (Chronos, relatório "Períodos de utilização"). */
export const speedEvents = pgTable('speed_events', {
  id: id(),
  organizationId: org(),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  plateRaw: text('plate_raw'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
  durationH: doublePrecision('duration_h'),
  vmax: doublePrecision('vmax').notNull(),
  vavg: doublePrecision('vavg'),
  /** Distância do período (km), quando o relatório traz a coluna. */
  distanceKm: doublePrecision('distance_km'),
  addressStart: text('address_start'),
  addressEnd: text('address_end'),
  importId: uuid('import_id'),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex('speed_org_vehicle_start_uq').on(t.organizationId, t.plateRaw, t.startedAt),
  index('speed_org_start_idx').on(t.organizationId, t.startedAt),
]);

/* ---------- manutenção, documentos, custos ---------- */

export const maintenancePlan = pgTable('maintenance_plan', {
  id: id(),
  organizationId: org(),
  vehicleId: uuid('vehicle_id').notNull().references(() => vehicles.id, { onDelete: 'cascade' }),
  item: text('item').notNull(),
  intervalKm: integer('interval_km'),
  intervalMonths: integer('interval_months'),
  lastKm: integer('last_km'),
  lastDate: date('last_date'),
  needsCheck: boolean('needs_check').notNull().default(false),
  source: text('source'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('plan_vehicle_item_uq').on(t.vehicleId, t.item)]);

/** Histórico de serviços: cada registro atualiza o último km/data do item do plano. */
export const maintenanceRecords = pgTable('maintenance_records', {
  id: id(),
  organizationId: org(),
  planItemId: uuid('plan_item_id').references(() => maintenancePlan.id, { onDelete: 'set null' }),
  vehicleId: uuid('vehicle_id').notNull().references(() => vehicles.id),
  item: text('item').notNull(),
  km: integer('km'),
  date: date('date').notNull(),
  supplier: text('supplier'),
  invoice: text('invoice'),
  costId: uuid('cost_id'),
  notes: text('notes'),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

export const vehicleDocuments = pgTable('vehicle_documents', {
  id: id(),
  organizationId: org(),
  vehicleId: uuid('vehicle_id').notNull().references(() => vehicles.id, { onDelete: 'cascade' }),
  crlv: date('crlv'),
  ipva: date('ipva'),
  licensing: date('licensing'),
  insurance: date('insurance'),
  insurer: text('insurer'),
  policy: text('policy'),
  confirmed: boolean('confirmed').notNull().default(false),
  /** Links dos arquivos (PDF no Google Drive): { crlv, ipva, licensing, insurance }. */
  links: jsonb('links').$type<Record<string, string>>().notNull().default({}),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('docs_vehicle_uq').on(t.vehicleId)]);

export const costCategories = ['Manutenção', 'Conserto', 'Pneus', 'Seguro', 'IPVA', 'Licenciamento', 'Multa', 'Pedágios', 'Lavação', 'Outros'] as const;

export const costs = pgTable('costs', {
  id: id(),
  organizationId: org(),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  date: date('date').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  supplier: text('supplier'),
  amount: money('amount'),
  invoice: text('invoice'),
  notes: text('notes'),
  source: sourceEnum('source').notNull().default('SGI'),
  /** Chave da parcela no relatório do Mais Controle (reimportar não duplica). */
  externalKey: text('external_key'),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('costs_org_date_idx').on(t.organizationId, t.date), uniqueIndex('costs_org_ext_uq').on(t.organizationId, t.externalKey)]);

export const tasks = pgTable('tasks', {
  id: id(),
  organizationId: org(),
  title: text('title').notNull(),
  description: text('description'),
  status: taskStatusEnum('status').notNull().default('ABERTO'),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id),
  assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
  dueDate: date('due_date'),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Histórico de importações de planilhas. */
export const imports = pgTable('imports', {
  id: id(),
  organizationId: org(),
  kind: text('kind').notNull(),
  fileName: text('file_name'),
  stats: jsonb('stats'),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

/* ---------- tarefas pessoais (cada usuário vê só as suas) ---------- */

export const personalTaskStatusEnum = pgEnum('personal_task_status', ['A_FAZER', 'EM_ANDAMENTO', 'AGUARDANDO', 'FEITA']);

/** Tarefas do caderno do usuário: título, detalhe, pessoa envolvida e prazo opcionais. */
export const personalTasks = pgTable('personal_tasks', {
  id: id(),
  organizationId: org(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  details: text('details'),
  /** Com quem a tarefa depende ou envolve (texto livre: "Diego", "João"). */
  person: text('person'),
  dueDate: date('due_date'),
  status: personalTaskStatusEnum('status').notNull().default('A_FAZER'),
  doneAt: timestamp('done_at', { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('personal_tasks_user_idx').on(t.userId, t.status)]);

/** Itens da rotina diária do usuário (voltam desmarcados todo dia). */
export const routineItems = pgTable('routine_items', {
  id: id(),
  organizationId: org(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  position: integer('position').notNull().default(0),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/** Marcação de um item da rotina num dia (data de calendário em America/Sao_Paulo). */
export const routineChecks = pgTable('routine_checks', {
  id: id(),
  organizationId: org(),
  itemId: uuid('item_id').notNull().references(() => routineItems.id, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('routine_checks_item_day_uq').on(t.itemId, t.day)]);

/* ---------- calendário ---------- */

/** Aniversários da equipe (o ano é opcional e não aparece na tela). */
export const birthdays = pgTable('birthdays', {
  id: id(),
  organizationId: org(),
  name: text('name').notNull(),
  day: integer('day').notNull(),
  month: integer('month').notNull(),
  year: integer('year'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('birthdays_org_name_uq').on(t.organizationId, sql`lower(${t.name})`)]);

/** Compromissos marcados no calendário. Pessoais, a menos que `shared` (aí toda a equipe vê). */
export const appointments = pgTable('appointments', {
  id: id(),
  organizationId: org(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  date: date('date').notNull(),
  /** Hora "HH:MM" (horário de Brasília), opcional. */
  time: text('time'),
  title: text('title').notNull(),
  notes: text('notes'),
  shared: boolean('shared').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('appointments_org_date_idx').on(t.organizationId, t.date)]);

/* ---------- administrativo: empresas do grupo e certidões (CNDs) ---------- */

/** Empresas (CNPJs) do grupo, usadas em licitações. */
export const companies = pgTable('companies', {
  id: id(),
  organizationId: org(),
  /** Apelido curto, como nas pastas do Drive ("Matias 26"). */
  shortName: text('short_name').notNull(),
  name: text('name').notNull(),
  cnpj: text('cnpj').notNull(),
  /** Link da pasta da empresa no Google Drive (DOCUMENTOS P/ LICITAÇÕES). */
  driveFolder: text('drive_folder'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('companies_org_cnpj_uq').on(t.organizationId, t.cnpj)]);

/** Certidão vigente de cada tipo por empresa (renovar = atualizar a linha; o histórico fica na auditoria). */
export const certificates = pgTable('certificates', {
  id: id(),
  organizationId: org(),
  companyId: uuid('company_id').notNull().references(() => companies.id, { onDelete: 'cascade' }),
  /** FEDERAL, ESTADUAL, MUNICIPAL, FGTS, TRABALHISTA, FALENCIA (CERT_KINDS do @sgi/core). */
  kind: text('kind').notNull(),
  issuedOn: date('issued_on'),
  expiresOn: date('expires_on'),
  /** Vencimento calculado (a certidão não traz a data impressa, ex.: falência do TJSC). */
  expiryEstimated: boolean('expiry_estimated').notNull().default(false),
  /** Dias de antecedência do alerta; null = padrão do tipo. */
  alertDays: integer('alert_days'),
  /** Link do PDF no Google Drive. */
  link: text('link'),
  notes: text('notes'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('certificates_company_kind_uq').on(t.companyId, t.kind), index('certificates_org_exp_idx').on(t.organizationId, t.expiresOn)]);

/* ---------- frota: checklist periódico (vistoria com fotos, feito pela administração) ---------- */

/** Vistoria de um veículo (quinzenal por padrão; prazo em @sgi/core: inspectionStatus). */
export const inspections = pgTable('inspections', {
  id: id(),
  organizationId: org(),
  vehicleId: uuid('vehicle_id').notNull().references(() => vehicles.id, { onDelete: 'cascade' }),
  /** Data da vistoria (calendário, America/Sao_Paulo). */
  date: date('date').notNull(),
  km: integer('km'),
  /** Nível do combustível (FUEL_LEVELS do @sgi/core). */
  fuelLevel: text('fuel_level'),
  /** Respostas: [{ key, label, group, status: OK|ATENCAO|PROBLEMA|NA, note }]. */
  items: jsonb('items').$type<{ key: string; label: string; group: string; status: string; note: string | null }[]>().notNull().default([]),
  notes: text('notes'),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('inspections_org_vehicle_date_idx').on(t.organizationId, t.vehicleId, t.date)]);

/** Fotos da vistoria, guardadas no próprio banco (já reduzidas no navegador, ~300 KB cada). */
export const inspectionPhotos = pgTable('inspection_photos', {
  id: id(),
  organizationId: org(),
  inspectionId: uuid('inspection_id').notNull().references(() => inspections.id, { onDelete: 'cascade' }),
  /** Posição da foto (INSPECTION_PHOTOS do @sgi/core: frente, traseira…). */
  slot: text('slot').notNull(),
  caption: text('caption'),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  data: bytea('data').notNull(),
  createdAt: createdAt(),
}, (t) => [index('inspection_photos_insp_idx').on(t.inspectionId)]);

/* ---------- financeiro (planilha "Mais Controle - Modelo API") ---------- */

/**
 * Estado do Financeiro por organização: última importação e o painel calculado (cache).
 * O painel é recalculado quando muda o dia, a tela Contas × Empresa ou os dados (importação limpa `result`).
 * `raw` (JSON das abas comprimido) só existe em envios antigos, de antes de `finance_records`: é convertido e apagado.
 */
export const financeData = pgTable('finance_data', {
  organizationId: uuid('organization_id').primaryKey().references(() => organizations.id, { onDelete: 'cascade' }),
  raw: bytea('raw'),
  /** Hash do último envio automático (envio igual não reprocessa). */
  rawHash: text('raw_hash'),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  /** Data e hora em que a planilha foi atualizada pelo Mais Controle (informada pelo Apps Script). */
  sheetUpdatedAt: text('sheet_updated_at'),
  result: jsonb('result').$type<Record<string, unknown>>(),
  /** Data-base + versão da tabela Contas × Empresa usadas no cálculo guardado em `result`. */
  resultKey: text('result_key'),
  computedAt: timestamp('computed_at', { withTimezone: true }),
});

/** Contas × Empresa: empresa definida pela usuária para uma conta bancária do Mais Controle (vence a regra padrão). */
export const financeAccounts = pgTable('finance_accounts', {
  id: id(),
  organizationId: org(),
  account: text('account').notNull(),
  company: text('company').notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('finance_accounts_org_account_uq').on(t.organizationId, t.account)]);

/** Resumo de cada dia (cópia datada dos indicadores), para comparar com dias anteriores. */
export const financeDaily = pgTable('finance_daily', {
  id: id(),
  organizationId: org(),
  day: date('day').notNull(),
  summary: jsonb('summary').$type<Record<string, unknown>>().notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('finance_daily_org_day_uq').on(t.organizationId, t.day)]);

/**
 * Parcelas do Financeiro guardadas no SGI, uma linha por parcela (PayRecord/RecRecord do @sgi/core em `data`).
 * Chave única por organização + tipo + `key`: importar de novo (planilha da API ou relatório) atualiza, não duplica.
 * O envio completo da planilha marca `removed_at` no que sumiu do Mais Controle (fica guardado, fora dos cálculos).
 */
export const financeRecords = pgTable('finance_records', {
  id: id(),
  organizationId: org(),
  /** PAGAR ou RECEBER. */
  kind: text('kind').notNull(),
  key: text('key').notNull(),
  /** sha256 de `data`: sem mudança, a importação não regrava. */
  hash: text('hash').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull(),
  /** PLANILHA (API do Mais Controle) ou RELATORIO ("Financeiro - Pagamentos"). */
  source: text('source').notNull(),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  removedAt: timestamp('removed_at', { withTimezone: true }),
}, (t) => [uniqueIndex('finance_records_org_kind_key_uq').on(t.organizationId, t.kind, t.key)]);

/** Abas de referência da planilha (Obras, Itens Orçamento, Cronograma, Propostas): a última recebida de cada uma. */
export const financeTabs = pgTable('finance_tabs', {
  id: id(),
  organizationId: org(),
  tab: text('tab').notNull(),
  rows: jsonb('rows').$type<unknown[][]>().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex('finance_tabs_org_tab_uq').on(t.organizationId, t.tab)]);


/* ---------- frota: multas de trânsito (DETRAN SC) ---------- */

/**
 * Multa (auto de infração), uma linha por número do auto. Os campos do DETRAN vêm da planilha
 * "Controle de Multas - Frota Matias" (leitura automática) ou são digitados; `status` e `notes` são do SGI.
 */
export const trafficFines = pgTable('traffic_fines', {
  id: id(),
  organizationId: org(),
  vehicleId: uuid('vehicle_id').references(() => vehicles.id, { onDelete: 'set null' }),
  plate: text('plate').notNull(),
  autoNumber: text('auto_number').notNull(),
  description: text('description'),
  location: text('location'),
  occurredAt: timestamp('occurred_at', { withTimezone: true }),
  /** Data/hora como veio da planilha. */
  occurredRaw: text('occurred_raw'),
  amount: money('amount'),
  /** Situação no DETRAN (AUTUAÇÃO NOTIFICADA, PENALIDADE NOTIFICADA…). */
  detranStatus: text('detran_status'),
  defenseDeadline: date('defense_deadline'),
  dueDate: date('due_date'),
  dueAmount: money('due_amount'),
  /** Andamento interno: FINE_STATUSES do @sgi/core. */
  status: text('status').notNull().default('ABERTA'),
  /** Quem dirigia (para indicar o condutor). */
  driverId: uuid('driver_id').references(() => drivers.id, { onDelete: 'set null' }),
  /** Links dos PDFs no Google Drive (pasta FROTA → MULTAS). */
  autoLink: text('auto_link'),
  boletoLink: text('boleto_link'),
  notes: text('notes'),
  /** "Status interno" e "Observações" da planilha (atualizados a cada leitura). */
  sheetStatus: text('sheet_status'),
  sheetNotes: text('sheet_notes'),
  /** Data da última consulta ao DETRAN em que a multa apareceu. */
  checkedOn: date('checked_on'),
  source: text('source').notNull().default('SGI'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('fines_org_auto_uq').on(t.organizationId, t.autoNumber), index('fines_org_vehicle_idx').on(t.organizationId, t.vehicleId)]);
