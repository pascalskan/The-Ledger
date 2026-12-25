/** A process that is not Vitest tries to re-open the install-once runner (spec G1-73(d)). Prints what happened. */
import { resetDefaultRunnerForTests } from '../../../platform/testing/index.ts';

try {
  resetDefaultRunnerForTests();
  process.stdout.write('reset\n');
} catch {
  process.stdout.write('refused\n');
}
