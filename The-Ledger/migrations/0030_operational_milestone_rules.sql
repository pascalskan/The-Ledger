-- Operational database rules of part 3.4 (Phase 3 specification section 3.12). Custom migration. The
-- columns that never change and removal set once, by the function of 0026; no row is ever deleted.
CREATE TRIGGER job_milestones_enforce_rules BEFORE UPDATE ON operational.job_milestones
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,milestone_id,job_id,created_by,created_at}', '{removed_at,removed_by}');
--> statement-breakpoint
CREATE TRIGGER job_milestones_no_delete BEFORE DELETE ON operational.job_milestones
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER job_milestones_no_truncate BEFORE TRUNCATE ON operational.job_milestones
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER job_deliverables_enforce_rules BEFORE UPDATE ON operational.job_deliverables
  FOR EACH ROW EXECUTE FUNCTION operational.enforce_columns('{company_id,deliverable_id,job_id,created_by,created_at}', '{removed_at,removed_by}');
--> statement-breakpoint
CREATE TRIGGER job_deliverables_no_delete BEFORE DELETE ON operational.job_deliverables
  FOR EACH ROW EXECUTE FUNCTION operational.refuse_delete();
--> statement-breakpoint
CREATE TRIGGER job_deliverables_no_truncate BEFORE TRUNCATE ON operational.job_deliverables
  FOR EACH STATEMENT EXECUTE FUNCTION operational.refuse_delete();
