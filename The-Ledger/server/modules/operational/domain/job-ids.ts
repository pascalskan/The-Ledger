import { parseUserId } from "./ids";

// Ids the caller makes for jobs (§4.11), held in lower case like the others (`ids.ts`).

declare const jobIdBrand: unique symbol;
export type JobId = string & { readonly [jobIdBrand]: "job" };

// `parseUserId` is the exported UUID check of `ids.ts`, and it takes the field name.
export const parseJobId = (raw: unknown): JobId => parseUserId("jobId", raw) as string as JobId;
