// The audit entry types and event types this module owns (Phase 5 spec §7, §8): those of part 5.2.
// The use cases name them from here, so a type cannot be written that was not registered. Timesheet and
// expense entries and invoice lines have no creation entry: Phase 4's approval entries name them (§4.10).

interface Registration {
  readonly type: string;
  readonly jobRequired: boolean;
}

export const AUDIT_CATALOGUE = {
  inventoryMutationCreated: { type: "inventory_mutation_created", jobRequired: true },
  equipmentUsageRecorded: { type: "equipment_usage_recorded", jobRequired: true },
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  timesheetEntryCreated: { type: "TimesheetEntryCreated", jobRequired: true },
  expenseEntryCreated: { type: "ExpenseEntryCreated", jobRequired: true },
  invoiceLineItemCreated: { type: "InvoiceLineItemCreated", jobRequired: true },
  payrollRecordContributed: { type: "PayrollRecordContributed", jobRequired: true },
  inventoryMutationCreated: { type: "InventoryMutationCreated", jobRequired: true },
  equipmentUsageRecorded: { type: "EquipmentUsageRecorded", jobRequired: true },
} as const satisfies Record<string, Registration>;
