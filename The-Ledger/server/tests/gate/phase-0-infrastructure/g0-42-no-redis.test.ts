/**
 * G0-42 — No Redis (D-10).
 * Spec: docs/backend/phases/PHASE-0-infrastructure.md §9.11 (G0-42).
 *
 * Reads `dependencies`, `devDependencies` and `optionalDependencies` in
 * package.json; none of `redis`, `ioredis`, `@redis/*`, `bull`, `bullmq`,
 * `connect-redis` or `rate-limit-redis` may be present. No database is used.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { defaultAppRoot } from '../../support/boundary-scanner.ts';

type Manifest = Record<string, unknown>;

const FORBIDDEN_EXACT = ['redis', 'ioredis', 'bull', 'bullmq', 'connect-redis', 'rate-limit-redis'];
const FORBIDDEN_SCOPE = '@redis/';
const SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;

/** Every forbidden package a manifest declares, as `section: name`. */
function redisPackages(manifest: Manifest): string[] {
  const found: string[] = [];
  for (const section of SECTIONS) {
    const block = manifest[section];
    if (!block || typeof block !== 'object') continue;
    for (const name of Object.keys(block as Record<string, unknown>)) {
      if (FORBIDDEN_EXACT.includes(name) || name.startsWith(FORBIDDEN_SCOPE)) found.push(`${section}: ${name}`);
    }
  }
  return found;
}

const readManifest = (): Manifest => JSON.parse(readFileSync(join(defaultAppRoot(), 'package.json'), 'utf8')) as Manifest;

describe('G0-42 no Redis (D-10)', () => {
  it('G0-42(a): package.json declares no Redis or Redis-backed queue/store package', () => {
    expect(redisPackages(readManifest())).toEqual([]);
  });

  it('G0-42(b): control - the check reads the real manifest (it declares known packages)', () => {
    const manifest = readManifest();
    const all = SECTIONS.flatMap((s) => Object.keys((manifest[s] as Record<string, unknown> | undefined) ?? {}));
    expect(all.length).toBeGreaterThan(20);
    expect(all).toContain('express');
    expect(all).toContain('drizzle-orm');
  });

  it('G0-42(c): control - the detector flags every forbidden name in every section', () => {
    for (const name of [...FORBIDDEN_EXACT, '@redis/client', '@redis/json']) {
      for (const section of SECTIONS) {
        expect(redisPackages({ [section]: { [name]: '1.0.0' } }), `${section}/${name}`).toEqual([`${section}: ${name}`]);
      }
    }
    // Near-misses are not flagged.
    expect(redisPackages({ dependencies: { 'redis-parser-lookalike': '1', redisx: '1', '@redisx/a': '1' } })).toEqual([]);
  });
});
