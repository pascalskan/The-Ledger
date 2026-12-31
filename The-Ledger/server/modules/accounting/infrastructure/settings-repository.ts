import { and, eq, isNull, sql } from "drizzle-orm";
import { tenantScope, tenantValues, tenantWhere, type UnitOfWork } from "../../../platform";
import type { Settings, SettingsRepository } from "../domain/change-store";
import type { Provider } from "../domain/providers";
import type { RequestScope, RetryMinutes, SyncMode } from "../domain/values";
import { providers, sendRequests, settings, sweepState } from "./schema";

const DEFAULTS: Settings = {
  version: 0,
  defaultProvider: null,
  syncMode: "manual",
  retryEnabled: true,
  retryMinutes: 60,
  sendFrom: null,
};

const providerLock = (uow: UnitOfWork) => `accounting.provider:${uow.context.companyId}`;

export const settingsRepository: SettingsRepository<UnitOfWork> = {
  async databaseName(uow) {
    const result = await uow.tx.execute(sql`SELECT current_database() AS name`);
    return String((result.rows[0] as { name: unknown }).name);
  },

  async lockProvidersExclusively(uow) {
    await uow.tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${providerLock(uow)}, 0))`);
  },

  async lockProvidersShared(uow) {
    await uow.tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${providerLock(uow)}, 0))`);
  },

  async read(uow) {
    const [row] = await uow.tx.select().from(settings).where(tenantScope(settings, uow.context));
    if (row === undefined) return DEFAULTS;
    return {
      version: row.version,
      defaultProvider: row.defaultProvider as Provider | null,
      syncMode: row.syncMode as SyncMode,
      retryEnabled: row.retryEnabled,
      retryMinutes: row.retryMinutes as RetryMinutes,
      sendFrom: row.sendFrom,
    };
  },

  async write(uow, saved, updatedBy) {
    const values = { ...saved, updatedBy };
    await uow.tx
      .insert(settings)
      .values(tenantValues(settings, uow.context, values))
      .onConflictDoUpdate({ target: settings.companyId, set: { ...values, updatedAt: sql`clock_timestamp()` } });
  },

  async enabledProviders(uow) {
    const rows = await uow.tx
      .select({ provider: providers.provider })
      .from(providers)
      .where(tenantWhere(providers, uow.context, eq(providers.enabled, true)));
    return rows.map((row) => row.provider as Provider);
  },

  async setEnabled(uow, provider, enabled, changedBy) {
    const values = { enabled, changedBy };
    await uow.tx
      .insert(providers)
      .values(tenantValues(providers, uow.context, { provider, ...values }))
      .onConflictDoUpdate({
        target: [providers.companyId, providers.provider],
        set: { ...values, changedAt: sql`clock_timestamp()` },
      });
  },

  async endRequestsOfProvider(uow, provider) {
    const ended = await uow.tx
      .update(sendRequests)
      .set({ endedAt: sql`clock_timestamp()`, endedHow: "provider_off" })
      .where(
        tenantWhere(sendRequests, uow.context, and(eq(sendRequests.provider, provider), isNull(sendRequests.endedAt))),
      )
      .returning({
        requestId: sendRequests.requestId,
        scope: sendRequests.scope,
        recordCount: sendRequests.recordCount,
      });
    return ended.map((row) => ({ ...row, provider, scope: row.scope as RequestScope }));
  },

  async resetSweep(uow, from) {
    const start = `${from}T00:00:00Z`;
    await uow.tx
      .update(sweepState)
      .set({
        recordsRecentWatermark: start,
        recordsRecentCursorAt: null,
        recordsRecentCursorId: null,
        recordsFullCursorAt: null,
        recordsFullCursorId: null,
        correctionsRecentWatermark: start,
        correctionsRecentCursorAt: null,
        correctionsRecentCursorId: null,
        correctionsFullCursorAt: null,
        correctionsFullCursorId: null,
      })
      .where(tenantScope(sweepState, uow.context));
  },
};
