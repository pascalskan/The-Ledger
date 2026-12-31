import { z } from "zod";
import { AppError, ValidationError, type ExecutionContext, type JsonValue } from "../../../platform";
import { AUDIT_CATALOGUE } from "../domain/catalogue";
import { RETRY_MINUTES, SYNC_MODES, type RetryMinutes } from "../domain/values";
import {
  actorFor,
  confirmActor,
  day,
  parsed,
  refuseCredentials,
  refuseFutureDay,
  says,
  type Dependencies,
} from "./context";
import type { Settings } from "../domain/change-store";
import { applyToRows } from "./row-effects";

// UC6-01 and the settings query (§5, §6). No event: §7 has none for settings.

export const SETTINGS_SOURCE = "accounting_settings";

const settingsBody = z.strictObject({
  version: z.number(says("Send the version you were shown.")).int().min(0).max(2_147_483_647),
  syncMode: z.enum(SYNC_MODES, says("Choose manual or automatic.")),
  retryEnabled: z.boolean(says("Say whether to retry: true or false.")),
  retryMinutes: z
    .number(says("Choose one of the retry intervals."))
    .refine((minutes) => (RETRY_MINUTES as readonly number[]).includes(minutes), "Choose one of the retry intervals.")
    .transform((minutes) => minutes as RetryMinutes),
  sendFrom: day.nullable(),
});

const CHANGEABLE = ["syncMode", "retryEnabled", "retryMinutes", "sendFrom"] as const;

export function createSettingsUseCases(deps: Dependencies) {
  return Object.freeze({
    async read(context: ExecutionContext): Promise<Settings> {
      actorFor(context, "readAccounting");
      return deps.run(context, (uow) => deps.settings.read(uow));
    },

    async change(context: ExecutionContext, input: unknown): Promise<Settings> {
      const userId = actorFor(context, "changeSettings");
      refuseCredentials(input);
      const { version, ...wanted } = parsed(settingsBody, input, "body");
      refuseFutureDay(deps, wanted.sendFrom);

      return deps.run(context, async (uow) => {
        await confirmActor(deps, uow, "changeSettings");
        await deps.settings.lockProvidersExclusively(uow);
        const stored = await deps.settings.read(uow);
        const fields = CHANGEABLE.filter((field) => wanted[field] !== stored[field]);
        // The same values again: a repeat, whatever version it was sent with.
        if (fields.length === 0) return stored;
        if (version !== stored.version) {
          throw new AppError("RECORD_CHANGED", 409, "The settings have changed. Look at them again.");
        }
        // With no date every expense ever approved would be queued.
        if (wanted.sendFrom === null && stored.sendFrom !== null) {
          throw new ValidationError(undefined, { sendFrom: ["A start date cannot be taken away. Choose another."] });
        }

        const saved: Settings = { ...stored, ...wanted, version: stored.version + 1 };
        // Written before the rows are touched, so that whoever waits for this row reads the new date.
        await deps.settings.write(uow, saved, userId);
        let notNeeded = 0;
        const sendFrom = saved.sendFrom;
        if (sendFrom !== null && sendFrom !== stored.sendFrom) {
          if (stored.sendFrom !== null && sendFrom < stored.sendFrom) {
            await deps.settings.resetSweep(uow, sendFrom);
          } else {
            ({ notNeeded } = await applyToRows(deps.rows, uow, { kind: "send_from_later", sendFrom }, saved));
          }
        }

        const valuesOf = (settings: Settings): Record<string, JsonValue> =>
          Object.fromEntries(fields.map((field) => [field, settings[field]]));
        await uow.audit.append({
          entryType: AUDIT_CATALOGUE.settingsUpdated.type,
          sourceObjectType: SETTINGS_SOURCE,
          sourceObjectId: uow.context.companyId,
          previousValue: valuesOf(stored),
          newValue: { ...valuesOf(saved), notNeeded },
          metadata: { changedFields: [...fields] },
        });
        return saved;
      });
    },
  });
}

export type SettingsUseCases = ReturnType<typeof createSettingsUseCases>;
