-- Operational grants of part 3.3 (Phase 3 specification section 3.10). Custom migration. ledger_app
-- only, column by column; no role gets DELETE or TRUNCATE. The schema's own grants are in 0015.
REVOKE ALL ON operational.shift_keys, operational.shifts, operational.held_shifts FROM PUBLIC;
--> statement-breakpoint
GRANT SELECT ON operational.shift_keys, operational.shifts, operational.held_shifts TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, shift_id)
  ON operational.shift_keys TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, shift_id, assignment_id, job_id, worker_id, status, started_at, ended_at,
    break_minutes, notes, device_id, offline_queued, end_received_at, pm_closed, pm_closed_by,
    pm_close_reason, recorded_by)
  ON operational.shifts TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, ended_at, break_minutes, notes, device_id, offline_queued, end_received_at, pm_closed,
    pm_closed_by, pm_close_reason, updated_at)
  ON operational.shifts TO ledger_app;
--> statement-breakpoint
GRANT INSERT (company_id, shift_id, assignment_id, job_id, worker_id, started_at, ended_at, break_minutes,
    notes, device_id, offline_queued, recorded_by, entry_reason)
  ON operational.held_shifts TO ledger_app;
--> statement-breakpoint
GRANT UPDATE (status, decided_by, decided_at, decision_reason, updated_at)
  ON operational.held_shifts TO ledger_app;
