/**
 * G2-66: a process whose module list binds `platform.tenantStatus` and nothing that requires `platform.userAuthority`,
 * so that only the platform's own requirement can refuse it. Arguments: `api` or `worker`, then `bound` or `unbound`.
 * A process that starts is closed again and exits 0.
 */
import { startApi, startWorker } from '../../../platform/testing/index.ts';
import { statusBinding } from '../phase1/status-binding.ts';
import { userAuthorityStub } from '../probe-modules.ts';

const [role, binding] = process.argv.slice(2);
const modules = binding === 'bound' ? [statusBinding, userAuthorityStub] : [statusBinding];

if (role === 'api') {
  const running = await startApi({ modules, port: 0, listen: false });
  if (running) await running.close();
} else {
  const running = await startWorker({ modules, handleSignals: false, startLoop: false });
  if (running) await running.stop();
}
process.exit(0);
