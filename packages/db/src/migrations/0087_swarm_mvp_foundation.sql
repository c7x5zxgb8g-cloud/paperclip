CREATE TABLE IF NOT EXISTS "agent_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid,
	"key" text NOT NULL,
	"role" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"visibility" text DEFAULT 'company' NOT NULL,
	"risk_level" text DEFAULT 'low' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"active_revision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_templates_company_key_uq" UNIQUE NULLS NOT DISTINCT("company_id","key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agent_template_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid,
	"template_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"spec" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tool_policy_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"active_revision_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tool_policy_profiles_company_key_uq" UNIQUE NULLS NOT DISTINCT("company_id","key")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "tool_policy_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid,
	"profile_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"policy" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "team_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"orchestrator_template_id" uuid NOT NULL,
	"orchestrator_template_revision_id" uuid NOT NULL,
	"orchestrator_instance_id" uuid,
	"input_artifact_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"output_artifact_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"qa_feedback_ref" jsonb,
	"supersedes_team_run_id" uuid,
	"reviewed_team_run_id" uuid,
	"lease_token" text,
	"lease_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agent_instances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"team_run_id" uuid NOT NULL,
	"parent_agent_instance_id" uuid,
	"template_id" uuid NOT NULL,
	"template_revision_id" uuid NOT NULL,
	"role" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"kill_reason" text,
	"checkpoint_ref" text,
	"lease_token" text,
	"lease_expires_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resolved_agent_specs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_instance_id" uuid NOT NULL,
	"template_revision_id" uuid NOT NULL,
	"tool_policy_revision_id" uuid NOT NULL,
	"spec" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "resolved_tool_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"agent_instance_id" uuid NOT NULL,
	"tool_policy_revision_id" uuid NOT NULL,
	"policy" jsonb NOT NULL,
	"content_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_templates" ADD CONSTRAINT "agent_templates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_template_revisions" ADD CONSTRAINT "agent_template_revisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_template_revisions" ADD CONSTRAINT "agent_template_revisions_template_id_agent_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."agent_templates"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "tool_policy_profiles" ADD CONSTRAINT "tool_policy_profiles_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "tool_policy_revisions" ADD CONSTRAINT "tool_policy_revisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "tool_policy_revisions" ADD CONSTRAINT "tool_policy_revisions_profile_id_tool_policy_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."tool_policy_profiles"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "team_runs" ADD CONSTRAINT "team_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "team_runs" ADD CONSTRAINT "team_runs_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "team_runs" ADD CONSTRAINT "team_runs_orchestrator_template_id_agent_templates_id_fk" FOREIGN KEY ("orchestrator_template_id") REFERENCES "public"."agent_templates"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "team_runs" ADD CONSTRAINT "team_runs_orchestrator_template_revision_id_agent_template_revisions_id_fk" FOREIGN KEY ("orchestrator_template_revision_id") REFERENCES "public"."agent_template_revisions"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "team_runs" ADD CONSTRAINT "team_runs_supersedes_team_run_id_team_runs_id_fk" FOREIGN KEY ("supersedes_team_run_id") REFERENCES "public"."team_runs"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "team_runs" ADD CONSTRAINT "team_runs_reviewed_team_run_id_team_runs_id_fk" FOREIGN KEY ("reviewed_team_run_id") REFERENCES "public"."team_runs"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_instances" ADD CONSTRAINT "agent_instances_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_instances" ADD CONSTRAINT "agent_instances_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_instances" ADD CONSTRAINT "agent_instances_team_run_id_team_runs_id_fk" FOREIGN KEY ("team_run_id") REFERENCES "public"."team_runs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_instances" ADD CONSTRAINT "agent_instances_parent_agent_instance_id_agent_instances_id_fk" FOREIGN KEY ("parent_agent_instance_id") REFERENCES "public"."agent_instances"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_instances" ADD CONSTRAINT "agent_instances_template_id_agent_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."agent_templates"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "agent_instances" ADD CONSTRAINT "agent_instances_template_revision_id_agent_template_revisions_id_fk" FOREIGN KEY ("template_revision_id") REFERENCES "public"."agent_template_revisions"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resolved_agent_specs" ADD CONSTRAINT "resolved_agent_specs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resolved_agent_specs" ADD CONSTRAINT "resolved_agent_specs_agent_instance_id_agent_instances_id_fk" FOREIGN KEY ("agent_instance_id") REFERENCES "public"."agent_instances"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resolved_agent_specs" ADD CONSTRAINT "resolved_agent_specs_template_revision_id_agent_template_revisions_id_fk" FOREIGN KEY ("template_revision_id") REFERENCES "public"."agent_template_revisions"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resolved_agent_specs" ADD CONSTRAINT "resolved_agent_specs_tool_policy_revision_id_tool_policy_revisions_id_fk" FOREIGN KEY ("tool_policy_revision_id") REFERENCES "public"."tool_policy_revisions"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resolved_tool_policies" ADD CONSTRAINT "resolved_tool_policies_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resolved_tool_policies" ADD CONSTRAINT "resolved_tool_policies_agent_instance_id_agent_instances_id_fk" FOREIGN KEY ("agent_instance_id") REFERENCES "public"."agent_instances"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "resolved_tool_policies" ADD CONSTRAINT "resolved_tool_policies_tool_policy_revision_id_tool_policy_revisions_id_fk" FOREIGN KEY ("tool_policy_revision_id") REFERENCES "public"."tool_policy_revisions"("id") ON DELETE no action ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_template_revisions_template_revision_uq" ON "agent_template_revisions" USING btree ("template_id","revision");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "agent_template_revisions_template_hash_uq" ON "agent_template_revisions" USING btree ("template_id","content_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_template_revisions_company_template_idx" ON "agent_template_revisions" USING btree ("company_id","template_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_templates_company_status_idx" ON "agent_templates" USING btree ("company_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_templates_company_role_idx" ON "agent_templates" USING btree ("company_id","role");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tool_policy_revisions_profile_revision_uq" ON "tool_policy_revisions" USING btree ("profile_id","revision");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "tool_policy_revisions_profile_hash_uq" ON "tool_policy_revisions" USING btree ("profile_id","content_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_policy_revisions_company_profile_idx" ON "tool_policy_revisions" USING btree ("company_id","profile_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tool_policy_profiles_company_status_idx" ON "tool_policy_profiles" USING btree ("company_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_runs_company_issue_idx" ON "team_runs" USING btree ("company_id","issue_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_runs_company_status_idx" ON "team_runs" USING btree ("company_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "team_runs_reviewed_team_run_idx" ON "team_runs" USING btree ("reviewed_team_run_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "team_runs_active_main_issue_uq" ON "team_runs" USING btree ("company_id","issue_id") WHERE "kind" = 'main' and "status" in ('queued', 'assembling', 'running', 'result_produced', 'qa_pending');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_instances_company_team_run_idx" ON "agent_instances" USING btree ("company_id","team_run_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_instances_company_status_idx" ON "agent_instances" USING btree ("company_id","status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_instances_parent_idx" ON "agent_instances" USING btree ("parent_agent_instance_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "resolved_agent_specs_agent_instance_uq" ON "resolved_agent_specs" USING btree ("agent_instance_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resolved_agent_specs_company_idx" ON "resolved_agent_specs" USING btree ("company_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "resolved_tool_policies_agent_instance_uq" ON "resolved_tool_policies" USING btree ("agent_instance_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "resolved_tool_policies_company_idx" ON "resolved_tool_policies" USING btree ("company_id","created_at");
