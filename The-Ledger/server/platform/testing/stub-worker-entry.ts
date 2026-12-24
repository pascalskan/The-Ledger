import { startWorker } from "../process/start-worker";
import { stubTenantModule } from "./stub-tenant-module";

// Tests only (process/entry-points.db.test.ts): server/worker.ts with the binding full mode requires.
void startWorker({ modules: [stubTenantModule()] });
