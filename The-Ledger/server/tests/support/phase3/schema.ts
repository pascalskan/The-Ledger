/**
 * The one table of what schema `operational` is (spec docs/backend/phases/PHASE-3-operational.md 3.1 to 3.6, 3.10,
 * 3.12, 3.13), typed from the specification and not from any migration. Part 3.1 holds T3-1 to T3-6 and T3-13; part 3.2
 * adds T3-7 to T3-9, T3-14 and T3-15. A later gate job adds its tables here and the generic G3 schema rows cover them.
 *
 * Where section 3 states nothing (a default, the columns of a key), this table says so by leaving it open.
 */

export interface Column {
  readonly type: string;
  readonly nullable: boolean;
  /** The default expression as `pg_get_expr` prints it; `'some'`: there is one; left out: section 3 states none. */
  readonly fallback?: string;
  /** `GENERATED ALWAYS AS IDENTITY`. */
  readonly identity?: true;
  /** May be absent: section 3 neither lists nor forbids it. */
  readonly optional?: true;
  /** Section 3 does not say whether it may be null. */
  readonly anyNull?: true;
}

export interface PartialIndex {
  /** Left out where 3.12 gives no name. */
  readonly name?: string;
  readonly columns: string;
  readonly unique: boolean;
  /** Matches `pg_get_expr` of the predicate. */
  readonly where: readonly RegExp[];
}

export interface Table {
  readonly columns: Readonly<Record<string, Column>>;
  /** 3.10. Columns `ledger_app` may INSERT (`company_id` is in every list) and UPDATE. */
  readonly insert: readonly string[];
  readonly update: readonly string[];
  /** 3.12 keys and foreign keys by name; `ON DELETE` is judged separately. A list: any one of these definitions. */
  readonly keys: Readonly<Record<string, string | readonly string[]>>;
  readonly checks: readonly string[];
  /** 3.2 to 3.6, "Indexes": each as its columns in order. */
  readonly indexes: readonly string[];
  /** Triggers of 3.12 by name, with the event each refuses. */
  readonly triggers: Readonly<Record<string, 'DELETE' | 'TRUNCATE' | 'UPDATE'>>;
  /** 3.1 item 6 and the "Immutable" marks: no role changes these, the owner included. */
  readonly immutable: readonly string[];
  readonly partial?: readonly PartialIndex[];
}

const TZ = 'timestamp with time zone';
const c = (type: string, nullable = false, more: Omit<Column, 'type' | 'nullable'> = {}): Column => ({ type, nullable, ...more });
const uuid = c('uuid');
const uuidN = c('uuid', true);
const text = c('text');
const textN = c('text', true);
const stamp = c(TZ, false, { fallback: 'some' });
const atN = c(TZ, true);

const companyFk = 'FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id)';
const userFk = (column: string) => `FOREIGN KEY (company_id, ${column}) REFERENCES identity.users(company_id, user_id)`;
const pk = (...columns: string[]) => `PRIMARY KEY (${columns.join(', ')})`;
const checksOf = (table: string, ...names: string[]) => names.map((n) => `${table}_${n}_check`);
/** 3.12: every table refuses delete and truncate; every table but the rate tables has its rules trigger. */
const triggers = (table: string, rules: string = `${table}_enforce_rules`): Table['triggers'] => ({
  [`${table}_no_delete`]: 'DELETE',
  [`${table}_no_truncate`]: 'TRUNCATE',
  [rules]: 'UPDATE',
});

const BASE_IMMUTABLE = ['company_id', 'created_by', 'created_at'];
const ADDRESS = ['address_street', 'address_city', 'address_postcode', 'address_country'];
const words = (list: string): string[] => list.split(',');

export const SCHEMA: Readonly<Record<string, Table>> = {
  clients: {
    columns: {
      company_id: uuid, client_id: uuid, name: text, status: c('text', false, { fallback: "'active'::text" }), email: textN,
      phone: textN, billing_address: textN, payment_terms_days: c('integer', true), switch_offs: c('integer', false, { fallback: '0' }), created_by: uuid, created_at: stamp, updated_at: stamp,
    },
    insert: words('company_id,client_id,name,email,phone,billing_address,payment_terms_days,created_by'),
    update: words('name,status,email,phone,billing_address,payment_terms_days,updated_at'),
    keys: { clients_pkey: pk('company_id', 'client_id'), clients_company_id_fkey: companyFk, clients_created_by_fkey: userFk('created_by') },
    checks: checksOf('clients', 'name', 'status', 'email', 'phone', 'billing_address', 'payment_terms_days', 'switch_offs'),
    indexes: ['company_id, client_id', 'company_id, status, client_id'],
    triggers: triggers('clients'),
    immutable: [...BASE_IMMUTABLE, 'client_id'],
  },
  sites: {
    columns: {
      company_id: uuid, site_id: uuid, client_id: uuid, name: text, address_street: text, address_city: text, address_postcode: text,
      address_country: text, site_type: text, status: c('text', false, { fallback: "'active'::text" }), assigned_pm_id: uuidN,
      access_notes: textN, latitude: c('double precision', true), longitude: c('double precision', true), archived_at: atN,
      archived_by: uuidN, created_by: uuid, created_at: stamp, updated_at: stamp,
    },
    insert: ['company_id', 'site_id', 'client_id', 'name', ...ADDRESS, ...words('site_type,assigned_pm_id,access_notes,latitude,longitude,created_by')],
    update: ['name', ...ADDRESS, ...words('site_type,status,assigned_pm_id,access_notes,latitude,longitude,archived_at,archived_by,updated_at')],
    keys: {
      sites_pkey: pk('company_id', 'site_id'),
      sites_site_id_client_id_key: 'UNIQUE (company_id, site_id, client_id)',
      sites_client_id_fkey: 'FOREIGN KEY (company_id, client_id) REFERENCES operational.clients(company_id, client_id)',
      sites_company_id_fkey: companyFk,
      sites_created_by_fkey: userFk('created_by'),
      sites_assigned_pm_id_fkey: userFk('assigned_pm_id'),
      sites_archived_by_fkey: userFk('archived_by'),
    },
    checks: checksOf('sites', 'name', 'address', 'site_type', 'status', 'access_notes', 'coordinates', 'archived'),
    indexes: ['company_id, client_id, site_id', 'company_id, assigned_pm_id, site_id'],
    triggers: triggers('sites'),
    immutable: [...BASE_IMMUTABLE, 'site_id', 'client_id'],
  },
  site_contacts: {
    columns: {
      company_id: uuid, contact_id: uuid, site_id: uuid, kind: text, name: text, role: textN, phone: textN, email: textN,
      removed_at: atN, removed_by: uuidN, created_by: uuid, created_at: stamp, updated_at: stamp,
    },
    insert: words('company_id,contact_id,site_id,kind,name,role,phone,email,created_by'),
    update: words('kind,name,role,phone,email,removed_at,removed_by,updated_at'),
    keys: {
      site_contacts_pkey: pk('company_id', 'contact_id'),
      site_contacts_site_id_fkey: 'FOREIGN KEY (company_id, site_id) REFERENCES operational.sites(company_id, site_id)',
      site_contacts_company_id_fkey: companyFk,
      site_contacts_created_by_fkey: userFk('created_by'),
      site_contacts_removed_by_fkey: userFk('removed_by'),
    },
    checks: checksOf('site_contacts', 'kind', 'name', 'role', 'phone', 'email', 'removed'),
    indexes: ['company_id, site_id, contact_id'],
    triggers: triggers('site_contacts'),
    immutable: [...BASE_IMMUTABLE, 'contact_id', 'site_id'],
  },
  worker_profiles: {
    columns: { company_id: uuid, user_id: uuid, classification: text, profile_label: textN, created_by: uuid, created_at: stamp, updated_at: stamp },
    insert: words('company_id,user_id,classification,profile_label,created_by'),
    update: words('classification,profile_label,updated_at'),
    keys: {
      worker_profiles_pkey: pk('company_id', 'user_id'),
      worker_profiles_company_id_fkey: companyFk,
      worker_profiles_user_id_fkey: userFk('user_id'),
      worker_profiles_created_by_fkey: userFk('created_by'),
    },
    checks: checksOf('worker_profiles', 'classification', 'profile_label'),
    indexes: [],
    triggers: triggers('worker_profiles'),
    immutable: [...BASE_IMMUTABLE, 'user_id'],
  },
  pm_profiles: {
    columns: { company_id: uuid, user_id: uuid, profile_label: textN, created_by: uuid, created_at: stamp, updated_at: stamp },
    insert: words('company_id,user_id,profile_label,created_by'),
    update: words('profile_label,updated_at'),
    keys: {
      pm_profiles_pkey: pk('company_id', 'user_id'),
      pm_profiles_company_id_fkey: companyFk,
      pm_profiles_user_id_fkey: userFk('user_id'),
      pm_profiles_created_by_fkey: userFk('created_by'),
    },
    checks: checksOf('pm_profiles', 'profile_label'),
    indexes: [],
    triggers: triggers('pm_profiles'),
    immutable: [...BASE_IMMUTABLE, 'user_id'],
  },
  worker_rates: {
    columns: {
      company_id: uuid, rate_id: uuid, worker_id: uuid, rate: c('numeric(10,2)'), rate_currency: text, set_by: uuid,
      set_at: c(TZ, false, { fallback: 'clock_timestamp()' }), seq: c('bigint', false, { identity: true }),
      created_at: c(TZ, false, { optional: true }),
    },
    insert: words('company_id,rate_id,worker_id,rate,rate_currency,set_by'),
    update: [],
    keys: {
      // 3.5 says "`rate_id` PK"; 3.1 item 3 also allows the company pair. Either is accepted.
      worker_rates_pkey: [pk('rate_id'), pk('company_id', 'rate_id')],
      worker_rates_company_id_fkey: companyFk,
      worker_rates_worker_id_fkey: 'FOREIGN KEY (company_id, worker_id) REFERENCES operational.worker_profiles(company_id, user_id)',
      worker_rates_set_by_fkey: userFk('set_by'),
    },
    checks: checksOf('worker_rates', 'rate', 'rate_currency'),
    indexes: ['company_id, worker_id, set_at'],
    triggers: triggers('worker_rates', 'worker_rates_no_update'),
    immutable: ['company_id', 'rate_id', 'worker_id', 'rate', 'rate_currency', 'set_by', 'set_at', 'seq'],
  },
  previous_addresses: {
    columns: {
      company_id: uuid, address_id: uuid, client_id: uuidN, site_id: uuidN, billing_address: textN, address_street: textN, address_city: textN,
      address_postcode: textN, address_country: textN, replaced_by: uuid, replaced_at: c(TZ, false, { fallback: 'clock_timestamp()' }),
    },
    insert: ['company_id', 'address_id', 'client_id', 'site_id', 'billing_address', ...ADDRESS, 'replaced_by'],
    update: [],
    keys: {
      previous_addresses_pkey: pk('company_id', 'address_id'),
      previous_addresses_company_id_fkey: companyFk,
      previous_addresses_client_id_fkey: 'FOREIGN KEY (company_id, client_id) REFERENCES operational.clients(company_id, client_id)',
      previous_addresses_site_id_fkey: 'FOREIGN KEY (company_id, site_id) REFERENCES operational.sites(company_id, site_id)',
      previous_addresses_replaced_by_fkey: userFk('replaced_by'),
    },
    checks: checksOf('previous_addresses', 'target', 'address'),
    indexes: ['company_id, client_id, replaced_at, address_id', 'company_id, site_id, replaced_at, address_id'],
    triggers: triggers('previous_addresses', 'previous_addresses_no_update'),
    immutable: ['company_id', 'address_id', 'client_id', 'site_id', 'billing_address', ...ADDRESS, 'replaced_by', 'replaced_at'],
  },
  limit_lifts: {
    columns: { company_id: uuid, lift_id: uuid, user_id: uuid, lifted_by: uuid, lifted_at: c(TZ, false, { fallback: 'clock_timestamp()' }) },
    insert: ['company_id', 'lift_id', 'user_id', 'lifted_by'],
    update: [],
    keys: {
      limit_lifts_pkey: pk('company_id', 'lift_id'),
      limit_lifts_company_id_fkey: companyFk,
      limit_lifts_user_id_fkey: userFk('user_id'),
      limit_lifts_lifted_by_fkey: userFk('lifted_by'),
    },
    checks: [],
    indexes: ['company_id, user_id, lifted_at'],
    triggers: triggers('limit_lifts', 'limit_lifts_no_update'),
    immutable: ['company_id', 'lift_id', 'user_id', 'lifted_by', 'lifted_at'],
  },
  jobs: {
    columns: {
      company_id: uuid, job_id: uuid, client_id: uuid, site_id: uuid, title: text, description: textN,
      status: c('text', false, { fallback: "'draft'::text" }), assigned_pm_id: uuid, scheduled_date: c('date'), scheduled_end_date: c('date', true),
      completed_at: atN, closed_at: atN, closed_by: uuidN, closure_notes: textN, cancelled_at: atN, cancelled_by: uuidN, cancellation_reason: textN,
      created_by: uuid, created_at: stamp, updated_at: stamp,
    },
    insert: words('company_id,job_id,client_id,site_id,title,description,assigned_pm_id,scheduled_date,scheduled_end_date,created_by'),
    update: words(
      'title,description,status,assigned_pm_id,scheduled_date,scheduled_end_date,completed_at,closed_at,closed_by,closure_notes,cancelled_at,cancelled_by,cancellation_reason,updated_at',
    ),
    keys: {
      jobs_pkey: pk('company_id', 'job_id'),
      jobs_job_id_site_id_client_id_key: 'UNIQUE (company_id, job_id, site_id, client_id)',
      jobs_site_id_fkey: 'FOREIGN KEY (company_id, site_id, client_id) REFERENCES operational.sites(company_id, site_id, client_id)',
      jobs_company_id_fkey: companyFk,
      jobs_created_by_fkey: userFk('created_by'),
      jobs_assigned_pm_id_fkey: userFk('assigned_pm_id'),
      jobs_closed_by_fkey: userFk('closed_by'),
      jobs_cancelled_by_fkey: userFk('cancelled_by'),
    },
    checks: checksOf('jobs', 'title', 'description', 'status', 'end_date', 'completed_at', 'closed', 'closure_notes', 'cancelled'),
    indexes: [
      'company_id, scheduled_date, job_id', 'company_id, assigned_pm_id, scheduled_date, job_id', 'company_id, site_id, scheduled_date, job_id',
      'company_id, client_id, scheduled_date, job_id', 'company_id, status, scheduled_date, job_id', 'company_id, assigned_pm_id, status, job_id',
    ],
    triggers: triggers('jobs'),
    immutable: [...BASE_IMMUTABLE, 'job_id', 'client_id', 'site_id'],
  },
  job_assignments: {
    columns: {
      company_id: uuid, assignment_id: uuid, job_id: uuid, worker_id: uuid, assigned_by: uuid,
      assigned_at: c(TZ, false, { fallback: 'clock_timestamp()' }), removed_by: uuidN, removed_at: atN, updated_at: stamp, items_until: atN,
      // 3.1 item 4 gives these to a table with a caller-made id; an assignment's is the server's.
    },
    insert: words('company_id,assignment_id,job_id,worker_id,assigned_by'),
    update: words('removed_at,removed_by,updated_at,items_until'),
    keys: {
      job_assignments_pkey: pk('company_id', 'assignment_id'),
      job_assignments_shift_key: 'UNIQUE (company_id, assignment_id, job_id, worker_id)',
      job_assignments_job_id_fkey: 'FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id)',
      job_assignments_worker_id_fkey: 'FOREIGN KEY (company_id, worker_id) REFERENCES operational.worker_profiles(company_id, user_id)',
      job_assignments_company_id_fkey: companyFk,
      job_assignments_assigned_by_fkey: userFk('assigned_by'),
      job_assignments_removed_by_fkey: userFk('removed_by'),
    },
    checks: checksOf('job_assignments', 'removed', 'items_until'),
    indexes: ['company_id, job_id, worker_id'],
    partial: [
      { name: 'job_assignments_current_key', columns: 'company_id, job_id, worker_id', unique: true, where: [/removed_at IS NULL/] },
      { columns: 'company_id, worker_id', unique: false, where: [/removed_at IS NULL/] },
      { name: 'job_assignments_company_id_worker_id_items_until_job_id_idx', columns: 'company_id, worker_id, items_until, job_id', unique: false, where: [/removed_at IS NOT NULL/] },
    ],
    triggers: triggers('job_assignments'),
    immutable: ['company_id', 'assignment_id', 'job_id', 'worker_id', 'assigned_by', 'assigned_at'],
  },
  job_worker_rates: {
    columns: {
      company_id: uuid, job_rate_id: uuid, job_id: uuid, worker_id: uuid, rate: c('numeric(10,2)', true),
      // Whether a removed special rate still names a currency is not said.
      rate_currency: c('text', false), set_by: uuid, set_at: c(TZ, false, { fallback: 'clock_timestamp()' }),
      seq: c('bigint', false, { identity: true }), created_at: c(TZ, false, { optional: true }),
    },
    insert: words('company_id,job_rate_id,job_id,worker_id,rate,rate_currency,set_by'),
    update: [],
    keys: {
      job_worker_rates_pkey: [pk('job_rate_id'), pk('company_id', 'job_rate_id')],
      job_worker_rates_job_id_fkey: 'FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id)',
      job_worker_rates_worker_id_fkey: 'FOREIGN KEY (company_id, worker_id) REFERENCES operational.worker_profiles(company_id, user_id)',
      job_worker_rates_company_id_fkey: companyFk,
      job_worker_rates_set_by_fkey: userFk('set_by'),
    },
    checks: checksOf('job_worker_rates', 'rate', 'rate_currency'),
    indexes: ['company_id, job_id, worker_id, set_at'],
    triggers: triggers('job_worker_rates', 'job_worker_rates_no_update'),
    immutable: ['company_id', 'job_rate_id', 'job_id', 'worker_id', 'rate', 'rate_currency', 'set_by', 'set_at', 'seq'],
  },
  rate_requests: {
    columns: {
      company_id: uuid, request_id: uuid, kind: text, job_id: uuid, worker_id: uuid, amount: c('numeric(10,2)'), currency: text, note: textN,
      requested_by: uuid, requested_at: stamp, status: c('text', false, { fallback: "'pending'::text" }), decided_by: uuidN, decided_at: atN,
      decision_note: textN, rate_id: uuidN, job_rate_id: uuidN, created_at: stamp, updated_at: stamp,
    },
    insert: words('company_id,request_id,kind,job_id,worker_id,amount,currency,note,requested_by'),
    update: words('status,decided_by,decided_at,decision_note,rate_id,job_rate_id,updated_at'),
    keys: {
      rate_requests_pkey: pk('company_id', 'request_id'),
      rate_requests_job_id_fkey: 'FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id)',
      rate_requests_worker_id_fkey: 'FOREIGN KEY (company_id, worker_id) REFERENCES operational.worker_profiles(company_id, user_id)',
      rate_requests_rate_id_fkey: 'FOREIGN KEY (company_id, rate_id) REFERENCES operational.worker_rates(company_id, rate_id)',
      rate_requests_job_rate_id_fkey: 'FOREIGN KEY (company_id, job_rate_id) REFERENCES operational.job_worker_rates(company_id, job_rate_id)',
      rate_requests_company_id_fkey: companyFk,
      rate_requests_requested_by_fkey: userFk('requested_by'),
      rate_requests_decided_by_fkey: userFk('decided_by'),
    },
    checks: checksOf('rate_requests', 'kind', 'amount', 'currency', 'note', 'status', 'decision'),
    indexes: ['company_id, requested_at, request_id', 'company_id, requested_by, requested_at, request_id'],
    partial: [
      { name: 'rate_requests_pending_normal_key', columns: 'company_id, requested_by, worker_id', unique: true, where: [/'pending'/, /'normal'/] },
      { name: 'rate_requests_pending_special_key', columns: 'company_id, requested_by, job_id, worker_id', unique: true, where: [/'pending'/, /'special'/] },
      { columns: 'company_id, requested_at, request_id', unique: false, where: [/'pending'/] },
      // Job A5 (3.13). The whole predicate: a blocked request stays `pending` and both kinds are read.
      { name: 'rate_requests_company_id_job_id_pending_idx', columns: 'company_id, job_id', unique: false, where: [/^\(status = 'pending'::text\)$/] },
    ],
    triggers: triggers('rate_requests'),
    immutable: ['company_id', 'request_id', 'kind', 'job_id', 'worker_id', 'amount', 'currency', 'note', 'requested_by', 'requested_at', 'created_at'],
  },
  cancellation_requests: {
    columns: {
      company_id: uuid, request_id: uuid, job_id: uuid, reason: text, requested_by: uuid, requested_at: stamp,
      status: c('text', false, { fallback: "'pending'::text" }), decided_by: uuidN, decided_at: atN, decision_note: textN, created_at: stamp,
      updated_at: stamp,
    },
    insert: words('company_id,request_id,job_id,reason,requested_by'),
    update: words('status,decided_by,decided_at,decision_note,updated_at'),
    keys: {
      cancellation_requests_pkey: pk('company_id', 'request_id'),
      cancellation_requests_job_id_fkey: 'FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id)',
      cancellation_requests_company_id_fkey: companyFk,
      cancellation_requests_requested_by_fkey: userFk('requested_by'),
      cancellation_requests_decided_by_fkey: userFk('decided_by'),
    },
    checks: checksOf('cancellation_requests', 'reason', 'status', 'decision'),
    indexes: ['company_id, requested_at, request_id', 'company_id, requested_by, requested_at, request_id'],
    partial: [
      { name: 'cancellation_requests_pending_key', columns: 'company_id, requested_by, job_id', unique: true, where: [/'pending'/] },
      { columns: 'company_id, requested_at, request_id', unique: false, where: [/'pending'/] },
      { name: 'cancellation_requests_company_id_job_id_pending_idx', columns: 'company_id, job_id', unique: false, where: [/^\(status = 'pending'::text\)$/] },
    ],
    triggers: triggers('cancellation_requests'),
    immutable: ['company_id', 'request_id', 'job_id', 'reason', 'requested_by', 'requested_at', 'created_at'],
  },
};

export const TABLE_NAMES: readonly string[] = Object.keys(SCHEMA);
/** The tables part 3.2 adds (M2a). */
export const PART_2_TABLES: readonly string[] = ['jobs', 'job_assignments', 'job_worker_rates', 'rate_requests', 'cancellation_requests'];

/** 3.5: the only tables that hold money. */
export const MONEY_TABLES: readonly string[] = ['worker_rates', 'job_worker_rates', 'rate_requests'];
/** 3.5: the two whose id the server makes, so a key over it may leave the company out (3.1 item 3). */
export const RATE_TABLES: readonly string[] = ['worker_rates', 'job_worker_rates'];
/** A column that holds, or sounds as if it holds, money. `payment_terms_days` is a number of days. */
export const MONEY_COLUMN = /(^|_)(rate|amount|price|cost|revenue|margin|pay|wage|salary|value|total|budget|estimate|fee)(_|$)/;
