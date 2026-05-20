CREATE UNIQUE INDEX IF NOT EXISTS "team_runs_qa_reviewed_uq" ON "team_runs" USING btree ("reviewed_team_run_id") WHERE "kind" = 'qa' and "reviewed_team_run_id" is not null;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "qa_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"issue_id" uuid NOT NULL,
	"qa_team_run_id" uuid NOT NULL,
	"reviewed_team_run_id" uuid NOT NULL,
	"attempt" integer NOT NULL,
	"decision" text NOT NULL,
	"reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"required_fixes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"artifact_refs_reviewed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"confidence" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "qa_decisions" ADD CONSTRAINT "qa_decisions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "qa_decisions" ADD CONSTRAINT "qa_decisions_issue_id_issues_id_fk" FOREIGN KEY ("issue_id") REFERENCES "public"."issues"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "qa_decisions" ADD CONSTRAINT "qa_decisions_qa_team_run_id_team_runs_id_fk" FOREIGN KEY ("qa_team_run_id") REFERENCES "public"."team_runs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "qa_decisions" ADD CONSTRAINT "qa_decisions_reviewed_team_run_id_team_runs_id_fk" FOREIGN KEY ("reviewed_team_run_id") REFERENCES "public"."team_runs"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "qa_decisions_qa_team_run_uq" ON "qa_decisions" USING btree ("qa_team_run_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "qa_decisions_reviewed_team_run_uq" ON "qa_decisions" USING btree ("reviewed_team_run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "qa_decisions_company_issue_idx" ON "qa_decisions" USING btree ("company_id","issue_id","created_at");
