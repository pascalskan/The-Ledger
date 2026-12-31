import type { ModuleRegistration } from "../platform";
import { createAccountingModule } from "./accounting";
import { createFinancialNormalizationModule } from "./financial_normalization";
import { createIdentityModule } from "./identity";
import { createInventoryModule } from "./inventory";
import { operationalModule } from "./operational";
import { createPortalModule } from "./portal";
import { createReviewCentreModule } from "./review_centre";
import { tenantModule } from "./tenant";

// The list of registered modules (Phase 0 spec section 4.8): each module engineer adds one line. Only the two process
// entry points import it (import rule 8). It is the composition root, not a module: it reaches
// the platform through its public surface like a module does.
export const modules: readonly ModuleRegistration[] = [tenantModule, createIdentityModule({ requireArchivedWork: true, requireArchivedEquipment: true, provideCeoReentry: true }), operationalModule, createReviewCentreModule({ requireUnfinishedAssets: true, requireUnfinishedCorrections: true }), createInventoryModule({ consumeUsage: true }), createFinancialNormalizationModule(), createAccountingModule(), createPortalModule()];
