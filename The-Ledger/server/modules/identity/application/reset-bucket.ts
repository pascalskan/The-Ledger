import { takeResetToken, type ResetBucket } from "../domain/link-limits";

// UC2-06's limit for the whole process (§5.6): in memory, before any database work.

export interface ResetBucketGate {
  /** False when the bucket is empty. */
  take(now: Date): boolean;
}

export function createResetBucket(): ResetBucketGate {
  let bucket: ResetBucket | null = null;
  return {
    take(now) {
      const taken = takeResetToken(bucket, now);
      bucket = taken.bucket;
      return taken.allowed;
    },
  };
}
