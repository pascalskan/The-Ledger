// The audit entry types and event types this module owns (Phase 5 spec §7, §8): those of parts 5.2, 5.4 and 5.5.
// The use cases name them from here, so a type cannot be written that was not registered. Timesheet and
// expense entries and invoice lines have no creation entry: Phase 4's approval entries name them (§4.10).

interface Registration {
  readonly type: string;
  readonly jobRequired: boolean;
}

export const AUDIT_CATALOGUE = {
  inventoryMutationCreated: { type: "inventory_mutation_created", jobRequired: true },
  equipmentUsageRecorded: { type: "equipment_usage_recorded", jobRequired: true },
  voidRequestCreated: { type: "void_request_created", jobRequired: true },
  adjustmentRequestCreated: { type: "adjustment_request_created", jobRequired: true },
  correctionApproved: { type: "correction_approved", jobRequired: true },
  correctionRejected: { type: "correction_rejected", jobRequired: true },
  payrollRecordCorrectionRequired: { type: "payroll_record_correction_required", jobRequired: true },
  // An export and its file are of many jobs (C5-17, D-51).
  payrollExported: { type: "payroll_exported", jobRequired: false },
  payrollExportDownloaded: { type: "payroll_export_downloaded", jobRequired: false },
} as const satisfies Record<string, Registration>;

export const EVENT_CATALOGUE = {
  timesheetEntryCreated: { type: "TimesheetEntryCreated", jobRequired: true },
  expenseEntryCreated: { type: "ExpenseEntryCreated", jobRequired: true },
  invoiceLineItemCreated: { type: "InvoiceLineItemCreated", jobRequired: true },
  payrollRecordContributed: { type: "PayrollRecordContributed", jobRequired: true },
  inventoryMutationCreated: { type: "InventoryMutationCreated", jobRequired: true },
  equipmentUsageRecorded: { type: "EquipmentUsageRecorded", jobRequired: true },
  correctionRequestCreated: { type: "CorrectionRequestCreated", jobRequired: true },
  correctionApproved: { type: "CorrectionApproved", jobRequired: true },
  correctionRejected: { type: "CorrectionRejected", jobRequired: true },
  voidRecordCreated: { type: "VoidRecordCreated", jobRequired: true },
  adjustmentRecordCreated: { type: "AdjustmentRecordCreated", jobRequired: true },
} as const satisfies Record<string, Registration>;
