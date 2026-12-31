/**
 * The only place that knows the form of PHASE-6 4.1's periodic tasks. The worker is the real one (`startWorker` with its
 * own pool and loops); tests watch it through latches inside `run`. The plan names `workerTasks`, `name`, `everyMs`,
 * `run(job)` and `runInTransaction`; `job.companyId`, `job.context`, `job.signal` and `runInTransaction(work)` are
 * assumed until job P1 lands.
 */
import { createLogger, startWorker, type ModuleRegistration, type ExecutionContext, type UnitOfWork } from '../../../platform/testing/index.ts';
import { createLogCapture } from '../log-capture.ts';
import { withPlatformStubs } from '../probe-modules.ts';
import { workerEnv } from '../test-env.ts';

export interface Job {
  readonly companyId: string;
  readonly context: ExecutionContext;
  readonly signal: AbortSignal;
  runInTransaction<T>(work: (uow: UnitOfWork) => Promise<T>): Promise<T>;
}
export interface Task {
  readonly name: string;
  readonly everyMs?: number;
  run(job: Job): Promise<void>;
}

export const taskModule = (name: string, tasks: readonly Task[], more: Partial<ModuleRegistration> = {}): ModuleRegistration =>
  ({ name, ...more, workerTasks: () => tasks }) as unknown as ModuleRegistration;

export async function startTasks(modules: readonly ModuleRegistration[]) {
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
  });
  return { running, exits, capture };
}
