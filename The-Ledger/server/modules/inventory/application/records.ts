import type { JsonValue, UnitOfWork } from "../../../platform";
import { AUDIT_CATALOGUE, EVENT_CATALOGUE } from "../domain/catalogue";

// The audit entries and events of the module, written in the unit of the change (§4.12).

export type SourceType = "stock_item" | "stock_location" | "stock_movement" | "write_off_request";

type AuditKey = keyof typeof AUDIT_CATALOGUE;
type EventKey = keyof typeof EVENT_CATALOGUE;

export function audit(
  uow: UnitOfWork,
  entry: {
    readonly type: AuditKey;
    readonly source: SourceType;
    readonly id: string;
    readonly previousValue?: Record<string, JsonValue>;
    readonly newValue: Record<string, JsonValue>;
    readonly metadata?: Record<string, JsonValue>;
  },
) {
  return uow.audit.append({
    entryType: AUDIT_CATALOGUE[entry.type].type,
    sourceObjectType: entry.source,
    sourceObjectId: entry.id,
    previousValue: entry.previousValue,
    newValue: entry.newValue,
    metadata: entry.metadata,
  });
}

export function publish(
  uow: UnitOfWork,
  type: EventKey,
  movementId: string,
  payload: Record<string, JsonValue>,
) {
  return uow.events.record({
    eventType: EVENT_CATALOGUE[type].type,
    sourceObjectType: "stock_movement",
    sourceObjectId: movementId,
    payload,
  });
}
