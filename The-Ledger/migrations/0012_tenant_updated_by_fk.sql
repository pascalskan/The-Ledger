-- Phase 2 specification section 3.10: a configuration can only name a user of its own company.
-- Custom, because the tenant module cannot declare a reference to the identity module's table.
-- Validated on purpose: a row naming an unknown user makes the migration fail.
ALTER TABLE tenant.configurations ADD CONSTRAINT configurations_updated_by_fkey
  FOREIGN KEY (company_id, updated_by) REFERENCES identity.users (company_id, user_id) ON DELETE RESTRICT;
