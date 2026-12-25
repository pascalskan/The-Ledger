/**
 * Values pinned from `backend` BEFORE any Phase 1 migration, for G1-03 and G1-11.
 * Hashes are of the file with line endings normalised to LF, so a Windows checkout and Replit agree.
 */
export const PHASE_0_MIGRATIONS: Readonly<Record<string, string>> = Object.freeze({
  '0000_platform_tables': 'bf0ba408eb362b53b85854521aa0994b5a753f6a4ca7ad360d16552a25144563',
  '0001_platform_grants': '36a810e215bd1a92b49bc96d8d913768dd512250a14ad161059c866e274e8d4e',
  '0002_platform_immutability': '0f5e0b588d46156f40a2e17c03c7c30ccea546c02d81fe05b60169f693b2bf5e',
});

/** Every index on the platform tables as Phase 0 built them: PA-04 adds none (G1-11). */
export const PLATFORM_INDEXES: readonly string[] = Object.freeze([
  'audit.audit_entries_pkey',
  'intelligence.event_log_pkey',
  'intelligence.event_outbox_event_id_key',
  'intelligence.event_outbox_pkey',
  'intelligence.event_outbox_processing_idx',
  'intelligence.event_outbox_ready_idx',
]);
