/**
 * T3-10, T3-16 and T3-17 of the specification (3.8, 3.10, 3.12, 3.13), typed from it and not from any migration. Kept
 * out of `schema.ts`: that file's tables are iterated by rows that need a seeded row of each (g3-02-rules.test.ts).
 */
import type { Column, Table } from './schema.ts';

const TZ = 'timestamp with time zone';
const c = (type: string, nullable = false, more: Omit<Column, 'type' | 'nullable'> = {}): Column => ({ type, nullable, ...more });
const uuid = c('uuid');
const uuidN = c('uuid', true);
const text = c('text');
const textN = c('text', true);
const stamp = c(TZ, false, { fallback: 'some' });
const at = c(TZ);
const atN = c(TZ, true);
const words = (list: string): string[] => list.split(',');
const companyFk = 'FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id)';
const userFk = (column: string) => `FOREIGN KEY (company_id, ${column}) REFERENCES identity.users(company_id, user_id)`;
const assignmentFk =
  'FOREIGN KEY (company_id, assignment_id, job_id, worker_id) REFERENCES operational.job_assignments(company_id, assignment_id, job_id, worker_id)';
const keyFk = 'FOREIGN KEY (company_id, shift_id) REFERENCES operational.shift_keys(company_id, shift_id)';
const triggers = (table: string, rules = `${table}_enforce_rules`): Table['triggers'] => ({
  [`${table}_no_delete`]: 'DELETE',
  [`${table}_no_truncate`]: 'TRUNCATE',
  [rules]: 'UPDATE',
});
const checks = (table: string, ...names: string[]) => names.map((n) => `${table}_${n}_check`);

export const SCHEMA_33: Readonly<Record<'shift_keys' | 'shifts' | 'held_shifts', Table>> = {
  shift_keys: {
    columns: { company_id: uuid, shift_id: uuid },
    insert: words('company_id,shift_id'),
    update: [],
    keys: { shift_keys_pkey: 'PRIMARY KEY (company_id, shift_id)', shift_keys_company_id_fkey: companyFk },
    checks: [],
    indexes: [],
    triggers: triggers('shift_keys', 'shift_keys_no_update'),
    immutable: ['company_id', 'shift_id'],
  },
  shifts: {
    columns: {
      company_id: uuid, shift_id: uuid, assignment_id: uuid, job_id: uuid, worker_id: uuid, status: text, started_at: at, ended_at: atN,
      break_minutes: c('integer', false, { fallback: '0' }), notes: textN, device_id: textN, offline_queued: c('boolean'),
      start_received_at: c(TZ, false, { fallback: 'clock_timestamp()' }), end_received_at: atN,
      pm_closed: c('boolean', false, { fallback: 'false' }), pm_closed_by: uuidN, pm_close_reason: textN, recorded_by: uuid,
      created_at: stamp, updated_at: stamp,
    },
    insert: words(
      'company_id,shift_id,assignment_id,job_id,worker_id,status,started_at,ended_at,break_minutes,notes,device_id,offline_queued,end_received_at,pm_closed,pm_closed_by,pm_close_reason,recorded_by',
    ),
    update: words('status,ended_at,break_minutes,notes,device_id,offline_queued,end_received_at,pm_closed,pm_closed_by,pm_close_reason,updated_at'),
    keys: {
      shifts_pkey: 'PRIMARY KEY (company_id, shift_id)',
      shifts_shift_id_job_id_worker_id_key: 'UNIQUE (company_id, shift_id, job_id, worker_id)',
      shifts_assignment_id_fkey: assignmentFk,
      shifts_shift_id_fkey: keyFk,
      shifts_company_id_fkey: companyFk,
      shifts_recorded_by_fkey: userFk('recorded_by'),
      shifts_pm_closed_by_fkey: userFk('pm_closed_by'),
    },
    checks: checks('shifts', 'status', 'ended', 'interval', 'break', 'notes', 'device_id', 'pm_closed'),
    indexes: ['company_id, job_id, started_at, shift_id', 'company_id, worker_id, started_at, shift_id', 'company_id, worker_id, start_received_at'],
    partial: [
      { name: 'shifts_one_open_key', columns: 'company_id, worker_id', unique: true, where: [/'in_progress'/] },
      { columns: 'company_id, recorded_by, start_received_at', unique: false, where: [/recorded_by <> worker_id/] },
    ],
    triggers: triggers('shifts'),
    // 3.8 "Immutable", with the key columns and `recorded_by`, who made the row (3.1 item 4).
    immutable: ['company_id', 'shift_id', 'assignment_id', 'job_id', 'worker_id', 'started_at', 'start_received_at', 'recorded_by', 'created_at'],
  },
  held_shifts: {
    columns: {
      company_id: uuid, shift_id: uuid, assignment_id: uuid, job_id: uuid, worker_id: uuid, started_at: at, ended_at: at,
      break_minutes: c('integer', false, { fallback: '0' }), notes: textN, device_id: textN, offline_queued: c('boolean'),
      received_at: c(TZ, false, { fallback: 'clock_timestamp()' }), recorded_by: uuid, entry_reason: textN,
      status: c('text', false, { fallback: "'held'::text" }), decided_by: uuidN, decided_at: atN, decision_reason: textN,
      created_at: stamp, updated_at: stamp,
    },
    insert: words(
      'company_id,shift_id,assignment_id,job_id,worker_id,started_at,ended_at,break_minutes,notes,device_id,offline_queued,recorded_by,entry_reason',
    ),
    update: words('status,decided_by,decided_at,decision_reason,updated_at'),
    keys: {
      held_shifts_pkey: 'PRIMARY KEY (company_id, shift_id)',
      held_shifts_shift_id_fkey: keyFk,
      held_shifts_assignment_id_fkey: assignmentFk,
      held_shifts_company_id_fkey: companyFk,
      held_shifts_recorded_by_fkey: userFk('recorded_by'),
      held_shifts_decided_by_fkey: userFk('decided_by'),
    },
    checks: checks('held_shifts', 'interval', 'break', 'notes', 'device_id', 'entry_reason', 'status', 'decision'),
    indexes: [
      'company_id, received_at, shift_id', 'company_id, job_id, received_at, shift_id', 'company_id, worker_id, started_at, shift_id',
      'company_id, worker_id, received_at',
    ],
    partial: [
      { columns: 'company_id, recorded_by, received_at', unique: false, where: [/recorded_by <> worker_id/] },
      { columns: 'company_id, received_at, shift_id', unique: false, where: [/'held'/] },
    ],
    triggers: triggers('held_shifts'),
    immutable: [
      'company_id', 'shift_id', 'assignment_id', 'job_id', 'worker_id', 'started_at', 'ended_at', 'break_minutes', 'notes', 'device_id',
      'offline_queued', 'received_at', 'recorded_by', 'entry_reason', 'created_at',
    ],
  },
};
