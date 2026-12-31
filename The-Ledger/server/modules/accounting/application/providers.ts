import { z } from "zod";
import {
  AppError,
  NotFoundError,
  ValidationError,
  type ExecutionContext,
  type JsonValue,
  type UnitOfWork,
} from "../../../platform";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { PROVIDERS, type Provider } from "../domain/providers";
import {
  actorFor,
  confirmActor,
  day,
  parsed,
  refuseCredentials,
  refuseFutureDay,
  today,
  type Dependencies,
  simulatedIf,
} from "./context";
import type { Settings } from "../domain/change-store";
import { providerList, type ListedProvider } from "./provider-list";
import { applyToRows } from "./row-effects";

// UC6-02 to 04 and the providers query (§5, §6). No event: §7 has none for providers.

export const PROVIDER_SOURCE = "accounting_provider";

export interface ProviderView extends ListedProvider {
  readonly enabled: boolean;
  readonly isDefault: boolean;
}

const enableBody = z.strictObject({ sendFrom: day.optional() });
const emptyBody = z.strictObject({});

/** After the role check: an unknown name is `404`. */
function providerNamed(raw: unknown): Provider {
  const found = PROVIDERS.find((provider) => provider === raw);
  if (found === undefined) throw new NotFoundError();
  return found;
}

const notAvailable = () =>
  new AppError("PROVIDER_NOT_AVAILABLE", 422, "This accounting software is not available yet.");

export function createProviderUseCases(deps: Dependencies) {
  const listIn = async (uow: UnitOfWork) => providerList(deps.simulated, await deps.settings.databaseName(uow));

  /** What the list holds of one provider; one that is not listed answers as not available. */
  const viewOf = async (uow: UnitOfWork, provider: Provider): Promise<ProviderView> => {
    const listed = (await listIn(uow)).find((entry) => entry.provider === provider);
    const enabled = (await deps.settings.enabledProviders(uow)).includes(provider);
    const { defaultProvider } = await deps.settings.read(uow);
    return {
      ...(listed ?? {
        provider,
        availability: "not_available" as const,
        canUpdate: false,
        canVoid: false,
        simulated: provider === "simulated",
      }),
      enabled,
      isDefault: defaultProvider === provider,
    };
  };

  const audit = (uow: UnitOfWork, entryType: string, previousValue: JsonValue, newValue: JsonValue) =>
    uow.audit.append({
      entryType,
      sourceObjectType: PROVIDER_SOURCE,
      sourceObjectId: uow.context.companyId,
      previousValue,
      newValue,
    });

  /**
   * Writes the default (and `sendFrom`) with the version moved on, then moves the rows that hold nothing to a
   * new default. With no default the rows stay where they are.
   */
  async function changeDefault(uow: UnitOfWork, stored: Settings, next: Partial<Settings>, userId: string) {
    const saved: Settings = { ...stored, ...next, version: stored.version + 1 };
    await deps.settings.write(uow, saved, userId);
    if (saved.defaultProvider === stored.defaultProvider) return;
    // With no default no new rows were made, so the sweep may have passed expenses by.
    if (stored.defaultProvider === null && saved.sendFrom !== null) {
      await deps.settings.resetSweep(uow, saved.sendFrom);
    }
    const moved =
      saved.defaultProvider === null
        ? 0
        : (await applyToRows(deps.rows, uow, { kind: "new_default", provider: saved.defaultProvider }, saved)).moved;
    await audit(
      uow,
      AUDIT_CATALOGUE.providerDefaultChanged.type,
      { defaultProvider: stored.defaultProvider },
      {
        defaultProvider: saved.defaultProvider,
        rowsMoved: moved,
        ...simulatedIf(stored.defaultProvider, saved.defaultProvider),
      },
    );
  }

  /** The order of every provider command: authority, lock, read, check, write, audit. */
  function command(
    context: ExecutionContext,
    userId: string,
    rawProvider: unknown,
    work: (uow: UnitOfWork, provider: Provider, userId: string) => Promise<void>,
  ): Promise<ProviderView> {
    const provider = providerNamed(rawProvider);
    return deps.run(context, async (uow) => {
      await confirmActor(deps, uow, "switchProvider");
      await deps.settings.lockProvidersExclusively(uow);
      await work(uow, provider, userId);
      return viewOf(uow, provider);
    });
  }

  return Object.freeze({
    async list(context: ExecutionContext): Promise<ProviderView[]> {
      actorFor(context, "readAccounting");
      return deps.run(context, async (uow) => {
        const enabled = await deps.settings.enabledProviders(uow);
        const { defaultProvider } = await deps.settings.read(uow);
        return (await listIn(uow)).map((entry) => ({
          ...entry,
          enabled: enabled.includes(entry.provider),
          isDefault: entry.provider === defaultProvider,
        }));
      });
    },

    /** UC6-02. */
    async enable(context: ExecutionContext, rawProvider: unknown, input: unknown): Promise<ProviderView> {
      const userId = actorFor(context, "switchProvider");
      refuseCredentials(input);
      return command(context, userId, rawProvider, async (uow, provider) => {
        const { sendFrom } = parsed(enableBody, input ?? {}, "body");
        refuseFutureDay(deps, sendFrom);
        const listed = (await listIn(uow)).find((entry) => entry.provider === provider);
        if (listed?.availability !== "available") throw notAvailable();
        const stored = await deps.settings.read(uow);
        // A date already set is changed in the settings alone: ignoring this one would mislead.
        if (sendFrom !== undefined && stored.sendFrom !== null && sendFrom !== stored.sendFrom) {
          throw new ValidationError(undefined, { sendFrom: ["A start date is already set. Change it in the settings."] });
        }
        if ((await deps.settings.enabledProviders(uow)).includes(provider)) return;
        await deps.settings.setEnabled(uow, provider, true, userId);
        const from = stored.sendFrom ?? sendFrom ?? today(deps);
        await audit(
          uow,
          AUDIT_CATALOGUE.providerEnabled.type,
          { provider, enabled: false },
          { provider, enabled: true, sendFrom: from, ...simulatedIf(provider) },
        );
        if (stored.defaultProvider === null || stored.sendFrom === null) {
          await changeDefault(
            uow,
            stored,
            { defaultProvider: stored.defaultProvider ?? provider, sendFrom: from },
            userId,
          );
        }
      });
    },

    /** UC6-03. Never needs the provider to be available: switching off is always allowed. */
    async disable(context: ExecutionContext, rawProvider: unknown, input: unknown): Promise<ProviderView> {
      const userId = actorFor(context, "switchProvider");
      refuseCredentials(input);
      return command(context, userId, rawProvider, async (uow, provider) => {
        parsed(emptyBody, input ?? {}, "body");
        if (!(await deps.settings.enabledProviders(uow)).includes(provider)) {
          if (!(await listIn(uow)).some((entry) => entry.provider === provider)) throw notAvailable();
          return;
        }
        const stored = await deps.settings.read(uow);
        await deps.settings.setEnabled(uow, provider, false, userId);
        const ended = await deps.settings.endRequestsOfProvider(uow, provider);
        for (const request of ended) {
          await uow.audit.append({
            entryType: AUDIT_CATALOGUE.requestEnded.type,
            sourceObjectType: "accounting_send_request",
            sourceObjectId: request.requestId,
            newValue: { ...request, endedHow: "provider_off", ...simulatedIf(provider) },
          });
        }
        await audit(
          uow,
          AUDIT_CATALOGUE.providerDisabled.type,
          { provider, enabled: true },
          { provider, enabled: false, requestsEnded: ended.length, ...simulatedIf(provider) },
        );
        if (stored.defaultProvider === provider) await changeDefault(uow, stored, { defaultProvider: null }, userId);
      });
    },

    /** UC6-04. */
    async setDefault(context: ExecutionContext, rawProvider: unknown, input: unknown): Promise<ProviderView> {
      const userId = actorFor(context, "switchProvider");
      refuseCredentials(input);
      return command(context, userId, rawProvider, async (uow, provider) => {
        parsed(emptyBody, input ?? {}, "body");
        const listed = (await listIn(uow)).some((entry) => entry.provider === provider);
        if (!listed || !(await deps.settings.enabledProviders(uow)).includes(provider)) {
          throw new AppError("PROVIDER_NOT_ENABLED", 409, "This provider is not switched on.");
        }
        const stored = await deps.settings.read(uow);
        if (stored.defaultProvider === provider) return;
        await changeDefault(uow, stored, { defaultProvider: provider }, userId);
      });
    },
  });
}

export type ProviderUseCases = ReturnType<typeof createProviderUseCases>;
