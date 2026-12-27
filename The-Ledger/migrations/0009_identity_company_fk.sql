-- Phase 2 specification section 3.1 (and Phase 1 section 3.1.5): every company_id names a company that
-- exists. Custom, because the identity module cannot declare a reference to the tenant module's table.
-- sign_in_attempts holds no company (section 3.9).
ALTER TABLE identity.users ADD CONSTRAINT users_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.sign_in_addresses ADD CONSTRAINT sign_in_addresses_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.address_history ADD CONSTRAINT address_history_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.credentials ADD CONSTRAINT credentials_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.authenticators ADD CONSTRAINT authenticators_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.recovery_codes ADD CONSTRAINT recovery_codes_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.sign_in_challenges ADD CONSTRAINT sign_in_challenges_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.user_roles ADD CONSTRAINT user_roles_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.sessions ADD CONSTRAINT sessions_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.refresh_tokens ADD CONSTRAINT refresh_tokens_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.password_tokens ADD CONSTRAINT password_tokens_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.custom_roles ADD CONSTRAINT custom_roles_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.user_custom_roles ADD CONSTRAINT user_custom_roles_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
--> statement-breakpoint
ALTER TABLE identity.company_guards ADD CONSTRAINT company_guards_company_id_fkey
  FOREIGN KEY (company_id) REFERENCES tenant.companies(company_id) ON DELETE RESTRICT;
