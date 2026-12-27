import type { TenantStatus } from "../registry/platform-ports";

// PA-02, Phase 1 spec section 5.6 (3): the in-process tenant-status cache of one API process.
//  - keyed by company ID; lifetime TENANT_STATUS_CACHE_MS, measured from the START of the lookup,
//    so a slow lookup cannot extend it; an entry is used only while now < start + lifetime;
//  - above 0, concurrent misses for one company share one lookup; at 0 nothing is cached or shared;
//  - at most 10 000 entries, the least recently used evicted first;
//  - a failed or timed-out lookup is never cached; "no such company" (null) is cached like any answer.

export const MAX_TENANT_STATUS_ENTRIES = 10_000;

export type TenantStatusLookup<T = TenantStatus | null> = (companyId: string) => Promise<T>;

export interface TenantStatusCache<T = TenantStatus | null> {
  get(companyId: string): Promise<T>;
  /** The number of cached entries. */
  readonly size: number;
}

export interface TenantStatusCacheOptions<T = TenantStatus | null> {
  readonly lifetimeMs: number;
  readonly lookup: TenantStatusLookup<T>;
  /** Milliseconds on a clock that only moves forward. Default: `performance.now`. */
  readonly clock?: () => number;
  readonly maxEntries?: number;
}

interface Entry<T> {
  readonly status: T;
  readonly startedAt: number;
}

export function createTenantStatusCache<T = TenantStatus | null>(options: TenantStatusCacheOptions<T>): TenantStatusCache<T> {
  const { lifetimeMs, lookup } = options;
  const clock = options.clock ?? (() => performance.now());
  const maxEntries = options.maxEntries ?? MAX_TENANT_STATUS_ENTRIES;
  // A Map keeps insertion order: the first key is the least recently used, because a hit re-inserts.
  const entries = new Map<string, Entry<T>>();
  const inFlight = new Map<string, { readonly startedAt: number; readonly promise: Promise<T> }>();
  const fresh = (startedAt: number) => clock() - startedAt < lifetimeMs;

  function remember(companyId: string, entry: Entry<T>): void {
    const known = entries.get(companyId);
    if (known !== undefined && known.startedAt > entry.startedAt) return; // a later lookup already answered
    entries.delete(companyId);
    entries.set(companyId, entry);
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value!);
  }

  return {
    get size() {
      return entries.size;
    },
    get(companyId) {
      if (lifetimeMs === 0) return lookup(companyId);

      const cached = entries.get(companyId);
      if (cached !== undefined) {
        entries.delete(companyId);
        if (fresh(cached.startedAt)) {
          entries.set(companyId, cached);
          return Promise.resolve(cached.status);
        }
      }

      // Join a lookup already running, unless it started a whole lifetime ago: its answer could then
      // be staler than the bound allows.
      const running = inFlight.get(companyId);
      if (running !== undefined && fresh(running.startedAt)) return running.promise;

      const startedAt = clock();
      const promise = lookup(companyId)
        .then((status) => {
          remember(companyId, { status, startedAt });
          return status;
        })
        .finally(() => {
          if (inFlight.get(companyId)?.promise === promise) {
            inFlight.delete(companyId);
          }
        });
      inFlight.set(companyId, { startedAt, promise });
      return promise;
    },
  };
}
