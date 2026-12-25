/** A stand-in CLI for the harness smoke test of `spawnCli`: drops one variable, installs the crash handlers, waits. */
import { existsSync } from 'node:fs';
import { createScriptLogger, installCrashHandlers } from '../../../platform/system/index.ts';

const logger = createScriptLogger('info');
installCrashHandlers(logger, () => process.exit(4));
process.stdout.write('ready\n');
// What the working folder holds decides what the real CLI would read from `.env`.
if (process.argv[2] === 'echo') process.stdout.write(`${existsSync('.env') ? 'dotenv' : 'no-dotenv'}\n${process.argv[3]}\n`);
if (process.argv[2] === 'wait') setTimeout(() => process.exit(0), 5_000);
