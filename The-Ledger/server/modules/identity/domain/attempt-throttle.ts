import { MINUTE_MS } from "./time";

// §4.5: the sign-in count of an address and the `reentry` count of a user. Five attempts in 15
// minutes; the fifth sets a 15-minute block and is still compared.

export const ATTEMPT_LIMIT = 5;
export const ATTEMPT_WINDOW_MS = 15 * MINUTE_MS;
export const ATTEMPT_BLOCK_MS = 15 * MINUTE_MS;
