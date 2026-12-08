CREATE TABLE "traffic_fines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"vehicle_id" uuid,
	"plate" text NOT NULL,
	"auto_number" text NOT NULL,
	"description" text,
	"location" text,
	"occurred_at" timestamp with time zone,
	"occurred_raw" text,
	"amount" numeric(12, 2),
	"detran_status" text,
	"defense_deadline" date,
	"due_date" date,
	"due_amount" numeric(12, 2),
	"status" text DEFAULT 'ABERTA' NOT NULL,
	"driver_id" uuid,
	"auto_link" text,
	"boleto_link" text,
	"notes" text,
	"sheet_status" text,
	"sheet_notes" text,
	"checked_on" date,
	"source" text DEFAULT 'SGI' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "traffic_fines" ADD CONSTRAINT "traffic_fines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traffic_fines" ADD CONSTRAINT "traffic_fines_vehicle_id_vehicles_id_fk" FOREIGN KEY ("vehicle_id") REFERENCES "public"."vehicles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traffic_fines" ADD CONSTRAINT "traffic_fines_driver_id_drivers_id_fk" FOREIGN KEY ("driver_id") REFERENCES "public"."drivers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fines_org_auto_uq" ON "traffic_fines" USING btree ("organization_id","auto_number");--> statement-breakpoint
CREATE INDEX "fines_org_vehicle_idx" ON "traffic_fines" USING btree ("organization_id","vehicle_id");