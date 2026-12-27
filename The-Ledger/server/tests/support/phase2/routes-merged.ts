/**
 * The one switch of the Phase 2 gate files that call the routes of section 6, which do not exist yet. REMOVE this
 * file, and every `describe.skipIf(!IDENTITY_ROUTES_MERGED)`, in the commit that merges the public routes and the
 * `/auth` router into `backend` (I9, section 11). Phase 2 cannot close while it is here.
 */
export const IDENTITY_ROUTES_MERGED: boolean = false;
