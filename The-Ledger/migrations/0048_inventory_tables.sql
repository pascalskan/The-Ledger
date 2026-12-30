CREATE SCHEMA "inventory";
--> statement-breakpoint
CREATE TABLE "inventory"."stock_item_costs" (
	"cost_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"unit_cost" numeric(12, 4) NOT NULL,
	"currency" text NOT NULL,
	"set_by" uuid NOT NULL,
	"set_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_item_costs_pkey" PRIMARY KEY("company_id","cost_id"),
	CONSTRAINT "stock_item_costs_set_at_key" UNIQUE("company_id","stock_item_id","set_at"),
	CONSTRAINT "stock_item_costs_cost_check" CHECK (unit_cost >= 0 AND unit_cost <> 'NaN'),
	CONSTRAINT "stock_item_costs_currency_check" CHECK (currency = 'GBP')
);
--> statement-breakpoint
CREATE TABLE "inventory"."stock_items" (
	"stock_item_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"name" text NOT NULL,
	"sku" text,
	"category" text NOT NULL,
	"description" text,
	"unit" text NOT NULL,
	"reorder_threshold" integer,
	"status" text DEFAULT 'active' NOT NULL,
	"discontinued_at" timestamp with time zone,
	"discontinued_by" uuid,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_items_pkey" PRIMARY KEY("company_id","stock_item_id"),
	CONSTRAINT "stock_items_name_check" CHECK (length(name) BETWEEN 1 AND 200 AND name = btrim(name) AND name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "stock_items_sku_check" CHECK (length(sku) BETWEEN 1 AND 64 AND sku = btrim(sku) AND sku !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "stock_items_category_check" CHECK (category IN ('cleaning_chemicals','cleaning_consumables','safety_consumables','maintenance_supplies','security_consumables','horticultural_supplies','building_materials','other')),
	CONSTRAINT "stock_items_description_check" CHECK ((category <> 'other' OR description IS NOT NULL) AND length(description) BETWEEN 1 AND 500 AND description = btrim(description) AND description !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "stock_items_unit_check" CHECK (length(unit) BETWEEN 1 AND 20 AND unit = btrim(unit) AND unit !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "stock_items_threshold_check" CHECK (reorder_threshold >= 1),
	CONSTRAINT "stock_items_status_check" CHECK (status IN ('active','discontinued')),
	CONSTRAINT "stock_items_discontinued_check" CHECK ((status = 'discontinued') = (discontinued_at IS NOT NULL) AND (discontinued_at IS NULL) = (discontinued_by IS NULL))
);
--> statement-breakpoint
CREATE TABLE "inventory"."stock_levels" (
	"level_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity_available" numeric(24, 3) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_levels_pkey" PRIMARY KEY("company_id","stock_item_id","location_id")
);
--> statement-breakpoint
CREATE TABLE "inventory"."stock_locations" (
	"location_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"location_type" text NOT NULL,
	"name" text NOT NULL,
	"site_id" uuid,
	"holder_worker_id" uuid,
	"is_default" boolean NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	CONSTRAINT "stock_locations_pkey" PRIMARY KEY("company_id","location_id"),
	CONSTRAINT "stock_locations_type_check" CHECK (location_type IN ('depot','vehicle','site')),
	CONSTRAINT "stock_locations_name_check" CHECK (length(name) BETWEEN 1 AND 100 AND name = btrim(name) AND name !~ '[\u0001-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "stock_locations_site_check" CHECK ((location_type = 'site') = (site_id IS NOT NULL)),
	CONSTRAINT "stock_locations_holder_check" CHECK (holder_worker_id IS NULL OR location_type = 'vehicle'),
	CONSTRAINT "stock_locations_default_check" CHECK (NOT is_default OR (location_type = 'depot' AND status = 'active')),
	CONSTRAINT "stock_locations_status_check" CHECK (status IN ('active','inactive'))
);
--> statement-breakpoint
CREATE TABLE "inventory"."stock_movement_costs" (
	"movement_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"unit_cost" numeric(12, 4) NOT NULL,
	"currency" text NOT NULL,
	CONSTRAINT "stock_movement_costs_pkey" PRIMARY KEY("company_id","movement_id"),
	CONSTRAINT "stock_movement_costs_cost_check" CHECK (unit_cost >= 0 AND unit_cost <> 'NaN'),
	CONSTRAINT "stock_movement_costs_currency_check" CHECK (currency = 'GBP')
);
--> statement-breakpoint
CREATE TABLE "inventory"."stock_movements" (
	"movement_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" numeric(12, 3) NOT NULL,
	"transfer_id" uuid,
	"job_id" uuid,
	"worker_id" uuid,
	"submission_id" uuid,
	"source_mutation_id" uuid,
	"note" text,
	"recorded_by" uuid,
	"write_off_request_id" uuid,
	"requested_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"created_xact" "xid8" DEFAULT pg_current_xact_id() NOT NULL,
	CONSTRAINT "stock_movements_pkey" PRIMARY KEY("company_id","movement_id"),
	CONSTRAINT "stock_movements_kind_check" CHECK (kind IN ('usage','replenishment','transfer_out','transfer_in','writeoff')),
	CONSTRAINT "stock_movements_sign_check" CHECK (quantity <> 0 AND quantity <> 'NaN' AND (kind IN ('usage','transfer_out','writeoff')) = (quantity < 0)),
	CONSTRAINT "stock_movements_transfer_check" CHECK ((transfer_id IS NOT NULL) = (kind IN ('transfer_out','transfer_in'))),
	CONSTRAINT "stock_movements_usage_check" CHECK (num_nonnulls(job_id, worker_id, submission_id, source_mutation_id) = CASE WHEN kind = 'usage' THEN 4 ELSE 0 END AND (recorded_by IS NULL) = (kind = 'usage')),
	CONSTRAINT "stock_movements_note_check" CHECK ((kind <> 'writeoff' OR note IS NOT NULL) AND (kind <> 'usage' OR note IS NULL) AND length(note) BETWEEN 1 AND 500 AND note = btrim(note) AND note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "stock_movements_request_check" CHECK ((write_off_request_id IS NULL) = (requested_by IS NULL) AND (write_off_request_id IS NULL OR kind = 'writeoff'))
);
--> statement-breakpoint
CREATE TABLE "inventory"."write_off_requests" (
	"request_id" uuid NOT NULL,
	"company_id" uuid NOT NULL,
	"stock_item_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"quantity" numeric(12, 3) NOT NULL,
	"reason" text NOT NULL,
	"requested_by" uuid NOT NULL,
	"requested_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	CONSTRAINT "write_off_requests_pkey" PRIMARY KEY("company_id","request_id"),
	CONSTRAINT "write_off_requests_quantity_check" CHECK (quantity > 0 AND quantity <> 'NaN'),
	CONSTRAINT "write_off_requests_reason_check" CHECK (length(reason) BETWEEN 1 AND 500 AND reason = btrim(reason) AND reason !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]'),
	CONSTRAINT "write_off_requests_status_check" CHECK (status IN ('pending','approved','declined','withdrawn')),
	CONSTRAINT "write_off_requests_decision_check" CHECK ((status = 'pending') = (decided_by IS NULL) AND (decided_by IS NULL) = (decided_at IS NULL) AND (status <> 'declined' OR decision_note IS NOT NULL) AND (status IN ('approved','declined') OR decision_note IS NULL) AND (status <> 'withdrawn' OR decided_by = requested_by) AND length(decision_note) BETWEEN 1 AND 1000 AND decision_note = btrim(decision_note) AND decision_note !~ '[\u0001-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]')
);
--> statement-breakpoint
ALTER TABLE "inventory"."stock_item_costs" ADD CONSTRAINT "stock_item_costs_stock_item_id_fkey" FOREIGN KEY ("company_id","stock_item_id") REFERENCES "inventory"."stock_items"("company_id","stock_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_levels" ADD CONSTRAINT "stock_levels_stock_item_id_fkey" FOREIGN KEY ("company_id","stock_item_id") REFERENCES "inventory"."stock_items"("company_id","stock_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_levels" ADD CONSTRAINT "stock_levels_location_id_fkey" FOREIGN KEY ("company_id","location_id") REFERENCES "inventory"."stock_locations"("company_id","location_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_movement_costs" ADD CONSTRAINT "stock_movement_costs_movement_id_fkey" FOREIGN KEY ("company_id","movement_id") REFERENCES "inventory"."stock_movements"("company_id","movement_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_stock_item_id_fkey" FOREIGN KEY ("company_id","stock_item_id") REFERENCES "inventory"."stock_items"("company_id","stock_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_location_id_fkey" FOREIGN KEY ("company_id","location_id") REFERENCES "inventory"."stock_locations"("company_id","location_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."stock_movements" ADD CONSTRAINT "stock_movements_write_off_request_id_fkey" FOREIGN KEY ("company_id","write_off_request_id") REFERENCES "inventory"."write_off_requests"("company_id","request_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."write_off_requests" ADD CONSTRAINT "write_off_requests_stock_item_id_fkey" FOREIGN KEY ("company_id","stock_item_id") REFERENCES "inventory"."stock_items"("company_id","stock_item_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory"."write_off_requests" ADD CONSTRAINT "write_off_requests_location_id_fkey" FOREIGN KEY ("company_id","location_id") REFERENCES "inventory"."stock_locations"("company_id","location_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_item_costs_company_id_set_at_cost_id_idx" ON "inventory"."stock_item_costs" USING btree ("company_id","set_at","cost_id");--> statement-breakpoint
CREATE INDEX "stock_items_company_id_created_at_stock_item_id_idx" ON "inventory"."stock_items" USING btree ("company_id","created_at","stock_item_id");--> statement-breakpoint
CREATE INDEX "stock_items_company_id_status_created_at_stock_item_id_idx" ON "inventory"."stock_items" USING btree ("company_id","status","created_at","stock_item_id");--> statement-breakpoint
CREATE INDEX "stock_levels_company_id_location_id_stock_item_id_idx" ON "inventory"."stock_levels" USING btree ("company_id","location_id","stock_item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "stock_locations_site_key" ON "inventory"."stock_locations" USING btree ("company_id","site_id") WHERE status = 'active' AND site_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_locations_holder_key" ON "inventory"."stock_locations" USING btree ("company_id","holder_worker_id") WHERE status = 'active' AND holder_worker_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_locations_default_key" ON "inventory"."stock_locations" USING btree ("company_id") WHERE is_default;--> statement-breakpoint
CREATE INDEX "stock_locations_company_id_created_at_location_id_idx" ON "inventory"."stock_locations" USING btree ("company_id","created_at","location_id");--> statement-breakpoint
CREATE INDEX "stock_locations_company_id_site_id_location_id_idx" ON "inventory"."stock_locations" USING btree ("company_id","site_id","location_id") WHERE site_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_movements_source_key" ON "inventory"."stock_movements" USING btree ("company_id","source_mutation_id") WHERE source_mutation_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_movements_transfer_key" ON "inventory"."stock_movements" USING btree ("company_id","transfer_id","kind") WHERE transfer_id IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "stock_movements_request_key" ON "inventory"."stock_movements" USING btree ("company_id","write_off_request_id") WHERE write_off_request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "stock_movements_company_id_recorded_at_movement_id_idx" ON "inventory"."stock_movements" USING btree ("company_id","recorded_at","movement_id");--> statement-breakpoint
CREATE INDEX "stock_movements_company_id_stock_item_id_recorded_at_idx" ON "inventory"."stock_movements" USING btree ("company_id","stock_item_id","recorded_at","movement_id");--> statement-breakpoint
CREATE INDEX "stock_movements_company_id_location_id_recorded_at_idx" ON "inventory"."stock_movements" USING btree ("company_id","location_id","recorded_at","movement_id");--> statement-breakpoint
CREATE INDEX "stock_movements_company_id_job_id_recorded_at_idx" ON "inventory"."stock_movements" USING btree ("company_id","job_id","recorded_at","movement_id") WHERE job_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX "stock_movements_people_recorded_at_idx" ON "inventory"."stock_movements" USING btree ("company_id","recorded_at","movement_id") WHERE recorded_by IS NOT NULL;--> statement-breakpoint
CREATE INDEX "stock_movements_writeoffs_idx" ON "inventory"."stock_movements" USING btree ("company_id","stock_item_id","location_id","recorded_at") WHERE kind = 'writeoff';--> statement-breakpoint
CREATE UNIQUE INDEX "write_off_requests_pending_key" ON "inventory"."write_off_requests" USING btree ("company_id","requested_by","stock_item_id","location_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "write_off_requests_company_id_requested_at_request_id_idx" ON "inventory"."write_off_requests" USING btree ("company_id","requested_at","request_id");--> statement-breakpoint
CREATE INDEX "write_off_requests_company_id_requested_by_requested_at_idx" ON "inventory"."write_off_requests" USING btree ("company_id","requested_by","requested_at","request_id");--> statement-breakpoint
CREATE INDEX "write_off_requests_pending_requested_at_idx" ON "inventory"."write_off_requests" USING btree ("company_id","requested_at","request_id") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "write_off_requests_pending_goods_idx" ON "inventory"."write_off_requests" USING btree ("company_id","stock_item_id","location_id","requested_at","request_id") WHERE status = 'pending';