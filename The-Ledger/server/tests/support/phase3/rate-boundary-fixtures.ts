/**
 * Planted trees for G3-14: each breaks one rate rule, or is a control that breaks none. Sources are strings, so neither
 * `tsc` nor the real-tree scan sees them. The allowed files come from `RATE_REPOSITORY_IMPORTERS`.
 */
import { posix } from 'node:path';
import type { SourceInput } from '../boundary-scanner.ts';
import { RATE_FILES, RATE_REPOSITORY_IMPORTERS, type RateRule } from './rate-boundaries.ts';

export interface RateFixture {
  readonly name: string;
  /** The file under test; the others of the tree are the good ones below. */
  readonly path: string;
  readonly text: string;
  /** Undefined for a control. */
  readonly rule?: RateRule;
}

const MODULE = 'server/modules/operational';

const relative = (from: string, to: string): string => {
  const spec = posix.relative(posix.dirname(from), to);
  return spec.startsWith('.') ? spec : `./${spec}`;
};
const DOMAIN = RATE_FILES.domain;
const INFRA = RATE_FILES.infrastructure;
const SCHEMA = RATE_FILES.schema;
const DEPS = RATE_FILES.dependencies;

const importType = (from: string) => `import type { RateRepository } from '${relative(from, DOMAIN)}';\nexport type Uses = RateRepository;`;
const importValue = (from: string) => `import { rateRepository } from '${relative(from, INFRA)}';\nexport const uses = rateRepository;`;

const goodDependencies = [
  `import type { RateRepository } from '${relative(DEPS, DOMAIN)}';`,
  `import { rateRepository } from '${relative(DEPS, INFRA)}';`,
  'export function createSharedDependencies() { return { jobs: 1 }; }',
  'export const createDependencies = (): { rates: RateRepository; shared: unknown } => ({ rates: rateRepository, shared: createSharedDependencies() });',
].join('\n');

/** The tree every fixture is read in: the four named files as they should be. */
export const BASE_TREE: readonly SourceInput[] = [
  { path: DOMAIN, text: 'export interface RateRepository { read(): string }' },
  {
    path: INFRA,
    text: [
      `import type { RateRepository } from '${relative(INFRA, DOMAIN)}';`,
      `import { workerRates } from '${relative(INFRA, SCHEMA)}';`,
      "export const rateRepository: RateRepository = { read: () => `SELECT rate FROM operational.worker_rates ${String(workerRates)}` };",
    ].join('\n'),
  },
  {
    path: SCHEMA,
    text: [
      "import { pgSchema } from 'drizzle-orm/pg-core';",
      "export const operational = pgSchema('operational');",
      "export const jobs = operational.table('jobs', {});",
      "export const workerRates = operational.table('worker_rates', {});",
      "export const jobWorkerRates = operational.table('job_worker_rates', {});",
      "export const rateRequests = operational.table('rate_requests', {});",
    ].join('\n'),
  },
  { path: DEPS, text: goodDependencies },
];

const f = (name: string, path: string, rule: RateRule | undefined, ...lines: string[]): RateFixture => ({
  name,
  path,
  text: lines.join('\n'),
  ...(rule === undefined ? {} : { rule }),
});

const short = (path: string): string => path.slice(MODULE.length + 1);
const UNLISTED = ['application/job-service.ts', 'application/worker-jobs.ts', 'domain/repositories.ts', 'api/router.ts', 'index.ts', 'infrastructure/job-repository.ts'].map(
  (file) => `${MODULE}/${file}`,
);
const OTHER = `${MODULE}/application/job-service.ts`;
const REPO = `${MODULE}/infrastructure/job-repository.ts`;
const schemaFrom = relative(REPO, SCHEMA);
const depsWith = (...lines: string[]): string[] => [`import { rateRepository as rr } from '${relative(DEPS, INFRA)}';`, ...lines];

export const RATE_FIXTURES: readonly RateFixture[] = [
  // (a) the interface
  ...RATE_REPOSITORY_IMPORTERS.map((path) => f(`a: control, ${short(path)} imports the interface`, path, undefined, importType(path))),
  ...UNLISTED.flatMap((path) => [
    f(`a: ${short(path)} imports the interface with import type`, path, 'R14a', importType(path)),
    f(`a: ${short(path)} imports the interface`, path, 'R14a', `import { RateRepository } from '${relative(path, DOMAIN)}';`, 'export type U = RateRepository;'),
  ]),
  f('a: an import() type', OTHER, 'R14a', `export type U = import('${relative(OTHER, DOMAIN)}').RateRepository;`),
  f('a: domain/repositories.ts re-exports it', `${MODULE}/domain/repositories.ts`, 'R14a', "export type { RateRepository } from './rate-repository';"),
  f('a: domain/repositories.ts declares it', `${MODULE}/domain/repositories.ts`, 'R14a', 'export interface RateRepository { read(): string }'),
  f('a: a listed file hands it on', RATE_REPOSITORY_IMPORTERS[0]!, 'R14a', `import type { RateRepository } from '${relative(RATE_REPOSITORY_IMPORTERS[0]!, DOMAIN)}';`, 'export type { RateRepository };'),

  // (b) the implementation
  f('b: control, dependencies.ts imports the implementation', DEPS, undefined, goodDependencies),
  ...[...RATE_REPOSITORY_IMPORTERS, ...UNLISTED].map((path) => f(`b: ${short(path)} imports the implementation`, path, 'R14b', importValue(path))),
  f('b: import type of the implementation', OTHER, 'R14b', `import type * as r from '${relative(OTHER, INFRA)}';`, 'export type U = typeof r;'),
  f('b: a dynamic import', OTHER, 'R14b', `export const load = () => import('${relative(OTHER, INFRA)}');`),

  // (c) the shared dependencies
  f('c: the builder returns it', DEPS, 'R14c', ...depsWith('export function createSharedDependencies() { return { money: rr }; }')),
  f('c: the builder returns what was made from it', DEPS, 'R14c', ...depsWith('const pay = { repo: rr };', 'const held = pay;', 'export function createSharedDependencies() { return { held }; }')),
  f('c: the builder calls a declared function that returns it', DEPS, 'R14c', ...depsWith('function pay() { return { repo: rr }; }', 'export function createSharedDependencies() { return { held: pay() }; }')),
  f('c: an arrow builder', DEPS, 'R14c', ...depsWith('export const createSharedDependencies = () => ({ money: rr });')),
  f('c: the builder names it', DEPS, 'R14c', 'export function createSharedDependencies(all: any) { return { rateRepository: all.x }; }'),
  f('c: no builder to check', DEPS, 'R14c', 'export function createShared() { return {}; }'),
  f('c: control, only the composition holds it', DEPS, undefined, ...depsWith(
    'export function createSharedDependencies() { return { jobs: 1 }; }',
    'export const createDependencies = () => ({ ...createSharedDependencies(), pay: rr });',
  )),

  // (d) the tables
  f('d: a named import of a rate table', REPO, 'R14d', `import { workerRates } from '${schemaFrom}';`, 'export const t = workerRates;'),
  f('d: the second rate table under another name', REPO, 'R14d', `import { jobWorkerRates as t } from '${schemaFrom}';`, 'export const u = t;'),
  f('d: the request table, which holds money too', REPO, 'R14d', `import { rateRequests } from '${schemaFrom}';`, 'export const u = rateRequests;'),
  f('d: through a namespace', REPO, 'R14d', `import * as s from '${schemaFrom}';`, 'export const t = s.workerRates;'),
  f('d: the namespace handed on whole', REPO, 'R14d', `import * as s from '${schemaFrom}';`, 'export const all = { ...s };'),
  f('d: the schema re-exported', `${MODULE}/infrastructure/index.ts`, 'R14d', "export * from './schema';"),
  f('d: a rate table re-exported by name', `${MODULE}/infrastructure/index.ts`, 'R14d', "export { workerRates as pay } from './schema';"),
  f('d: control, another table re-exported by name', `${MODULE}/infrastructure/index.ts`, undefined, "export { jobs } from './schema';"),
  f('d: SQL in a string', OTHER, 'R14d', "export const q = 'SELECT 1 FROM operational.worker_rates';"),
  f('d: SQL in a template', OTHER, 'R14d', 'export const q = (c: string) => `select ${c} from operational.job_worker_rates r`;'),
  f('d: SQL naming the request table', OTHER, 'R14d', "export const q = 'SELECT amount FROM operational.rate_requests';"),
  f('d: quoted SQL', OTHER, 'R14d', `export const q = 'SELECT 1 FROM "operational"."worker_rates"';`),
  f('d: SQL outside the module', 'server/modules/tenant/infrastructure/repo.ts', 'R14d', "export const q = 'SELECT 1 FROM Operational.Worker_Rates';"),
  f('d: a second definition of the table', REPO, 'R14d', "import { pgSchema } from 'drizzle-orm/pg-core';", "export const t = pgSchema('operational').table('worker_rates', {});"),
  f('d: control, another table of the schema', REPO, undefined, `import { jobs } from '${schemaFrom}';`, `import * as s from '${schemaFrom}';`, 'export const t = [jobs, s.jobs];'),
  f('d: control, a constraint name and a comment', OTHER, undefined, '// operational.worker_rates is read elsewhere', "export const c = 'worker_rates_rate_check';"),
  f('control: a test file', `${MODULE}/application/job-service.test.ts`, undefined, importValue(OTHER), "export const q = 'SELECT 1 FROM operational.worker_rates';"),
];

/** The base tree with the fixture's file in place. */
export const rateTree = (fixture: RateFixture): SourceInput[] => [
  ...BASE_TREE.filter((s) => s.path !== fixture.path),
  { path: fixture.path, text: fixture.text },
];
