CREATE TABLE IF NOT EXISTS "agent_checkpoints" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_instance_id" uuid NOT NULL,
	"team_run_id" uuid NOT NULL,
	"template_revision_id" uuid NOT NULL,
	"tool_policy_revision_id" uuid NOT NULL,
	"sequence" integer NOT NULL,
	"checkpoint_artifact_ref" jsonb NOT NULL,
	"payload" jsonb NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_checkpoints" ADD CONSTRAINT "agent_checkpoints_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_checkpoints" ADD CONSTRAINT "agent_checkpoints_agent_instance_id_agent_instances_id_fk" FOREIGN KEY ("agent_instance_id") REFERENCES "public"."agent_instances"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_checkpoints" ADD CONSTRAINT "agent_checkpoints_team_run_id_team_runs_id_fk" FOREIGN KEY ("team_run_id") REFERENCES "public"."team_runs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_checkpoints" ADD CONSTRAINT "agent_checkpoints_template_revision_id_agent_template_revisions_id_fk" FOREIGN KEY ("template_revision_id") REFERENCES "public"."agent_template_revisions"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_checkpoints" ADD CONSTRAINT "agent_checkpoints_tool_policy_revision_id_tool_policy_revisions_id_fk" FOREIGN KEY ("tool_policy_revision_id") REFERENCES "public"."tool_policy_revisions"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_checkpoints_agent_sequence_uq" ON "agent_checkpoints" USING btree ("agent_instance_id","sequence");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_checkpoints_company_team_run_idx" ON "agent_checkpoints" USING btree ("company_id","team_run_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_checkpoints_company_agent_idx" ON "agent_checkpoints" USING btree ("company_id","agent_instance_id","sequence");
