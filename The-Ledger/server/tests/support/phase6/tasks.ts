/**
 * The only place that knows the form of PHASE-6 4.1's periodic tasks, with job P1's public names (`platform/tasks/types.ts`).
 * A gate steps a task with `running.tasks.runOnce(name)` (`startLoop: false`); the loop's own rules run it.
 * The worker is the real one (`startWorker` with its own pool and loops); tests watch it through latches inside `run`.
 */
import { createLogger, startWorker, type ModuleRegistration, type ExecutionContext, type UnitOfWork } from '../../../platform/testing/index.ts';
import type { Harness } from '../harness.ts';
import { createLogCapture } from '../log-capture.ts';
import { withPlatformStubs } from '../probe-modules.ts';
import { workerEnv } from '../test-env.ts';

/**
 * Suspends every company earlier files left active. A pass visits all active companies (4.1): behind the thousands of a
 * whole gate run, one pass took longer than a test may. Files run one after another and share no company.
 */
export async function setOthersAside(h: Harness): Promise<void> {
  await h.ownerQuery(
    `UPDATE tenant.companies SET status = 'suspended', lifecycle_version = lifecycle_version + 1, status_changed_at = clock_timestamp()
      WHERE status = 'active'`,
  );
}

export interface Job {
  readonly companyId: string;
  readonly context: ExecutionContext;
  readonly stopSignal: AbortSignal;
  runInTransaction<T>(context: ExecutionContext, work: (uow: UnitOfWork) => Promise<T>): Promise<T>;
}
export const unit = <T>(job: Job, work: (uow: UnitOfWork) => Promise<T>): Promise<T> => job.runInTransaction(job.context, work);
export interface Task {
  readonly name: string;
  readonly everyMs?: number;
  run(job: Job): Promise<void>;
}

export const taskModule = (name: string, tasks: readonly Task[], more: Partial<ModuleRegistration> = {}): ModuleRegistration =>
  ({ name, ...more, workerTasks: () => tasks }) as unknown as ModuleRegistration;

export async function startTasks(modules: readonly ModuleRegistration[], options: { startLoop?: boolean } = {}) {
  const capture = createLogCapture();
  const exits: number[] = [];
  const running = await startWorker({
    modules: withPlatformStubs(modules),
    env: workerEnv(),
    loadOptions: { loadDotEnv: false },
    logger: createLogger({ service: 'worker', level: 'debug', destination: capture.destination }),
    exit: (code) => void exits.push(code),
    installRunner: () => undefined,
    registerCrashHandlers: () => undefined,
    handleSignals: false,
    ...options,
  });
  return { running, exits, capture };
}
