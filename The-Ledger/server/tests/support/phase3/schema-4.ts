/**
 * T3-11 and T3-12 of the specification (3.9, 3.10, 3.12), typed from it and not from any migration. Kept apart from
 * `schema.ts`, whose tables are iterated by rows that need a seeded row of each.
 */
import type { Column, Table } from './schema.ts';

const TZ = 'timestamp with time zone';
const c = (type: string, nullable = false, more: Omit<Column, 'type' | 'nullable'> = {}): Column => ({ type, nullable, ...more });
const words = (list: string): string[] => list.split(',');
const userFk = (column: string) => `FOREIGN KEY (company_id, ${column}) REFERENCES identity.users(company_id, user_id)`;

function itemTable(table: string, id: string, dates: readonly string[]): Table {
  const stamp = c(TZ, false, { fallback: 'some' });
  return {
    columns: {
      company_id: c('uuid'), [id]: c('uuid'), job_id: c('uuid'), title: c('text'), description: c('text', true), status: c('text'),
      ...Object.fromEntries(dates.map((d) => [d, c('date', true)])),
      removed_at: c(TZ, true), removed_by: c('uuid', true), created_by: c('uuid'), created_at: stamp, updated_at: stamp,
    },
    insert: ['company_id', id, 'job_id', 'title', 'description', 'status', ...dates, 'created_by'],
    update: ['title', 'description', 'status', ...dates, 'removed_at', 'removed_by', 'updated_at'],
    keys: {
      [`${table}_pkey`]: `PRIMARY KEY (company_id, ${id})`,
      [`${table}_job_id_fkey`]: 'FOREIGN KEY (company_id, job_id) REFERENCES operational.jobs(company_id, job_id)',
      [`${table}_company_id_fkey`]: 'FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id)',
      [`${table}_created_by_fkey`]: userFk('created_by'),
      [`${table}_removed_by_fkey`]: userFk('removed_by'),
    },
    checks: words('title,description,status,removed').map((n) => `${table}_${n}_check`),
    indexes: [`company_id, job_id, ${id}`],
    triggers: { [`${table}_no_delete`]: 'DELETE', [`${table}_no_truncate`]: 'TRUNCATE', [`${table}_enforce_rules`]: 'UPDATE' },
    immutable: ['company_id', id, 'job_id', 'created_by', 'created_at'],
  };
}

export const SCHEMA_34: Readonly<Record<'job_milestones' | 'job_deliverables', Table>> = {
  job_milestones: itemTable('job_milestones', 'milestone_id', ['target_date', 'completed_date']),
  job_deliverables: itemTable('job_deliverables', 'deliverable_id', ['issued_date']),
};
