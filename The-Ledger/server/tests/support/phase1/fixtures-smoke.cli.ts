/** A stand-in CLI for the harness smoke test of `spawnCli`: drops one variable, installs the crash handlers, waits. */
import { createScriptLogger, installCrashHandlers } from '../../../platform/system/index.ts';

const logger = createScriptLogger('info');
installCrashHandlers(logger, () => process.exit(4));
process.stdout.write('ready\n');
if (process.argv[2] === 'wait') setTimeout(() => process.exit(0), 5_000);
