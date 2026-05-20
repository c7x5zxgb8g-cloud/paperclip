import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  SwarmAgentInstanceStatus,
  SwarmAgentCheckpointPayloadEnvelope,
  SwarmAgentTemplateRevisionSpecEnvelope,
  SwarmAgentTemplateRole,
  SwarmArtifactRef,
  SwarmProfileStatus,
  SwarmQaConfidence,
  SwarmQaDecision,
  SwarmRevisionStatus,
  SwarmRiskLevel,
  SwarmResolvedAgentSpecEnvelope,
  SwarmResolvedToolPolicyEnvelope,
  SwarmTeamRunKind,
  SwarmTeamRunStatus,
  SwarmTemplateVisibility,
  SwarmToolPolicyRevisionSpecEnvelope,
} from "@paperclipai/shared";
import { companies } from "./companies.js";
import { issues } from "./issues.js";

export const agentTemplates = pgTable(
  "agent_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    role: text("role").$type<SwarmAgentTemplateRole>().notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    visibility: text("visibility").$type<SwarmTemplateVisibility>().notNull().default("company"),
    riskLevel: text("risk_level").$type<SwarmRiskLevel>().notNull().default("low"),
    status: text("status").$type<SwarmProfileStatus>().notNull().default("draft"),
    activeRevisionId: uuid("active_revision_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyKeyUq: unique("agent_templates_company_key_uq").on(table.companyId, table.key).nullsNotDistinct(),
    companyStatusIdx: index("agent_templates_company_status_idx").on(table.companyId, table.status),
    companyRoleIdx: index("agent_templates_company_role_idx").on(table.companyId, table.role),
  }),
);

export const agentTemplateRevisions = pgTable(
  "agent_template_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    templateId: uuid("template_id")
      .notNull()
      .references(() => agentTemplates.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    spec: jsonb("spec").$type<SwarmAgentTemplateRevisionSpecEnvelope>().notNull(),
    contentHash: text("content_hash").notNull(),
    status: text("status").$type<SwarmRevisionStatus>().notNull().default("draft"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    templateRevisionUq: uniqueIndex("agent_template_revisions_template_revision_uq").on(
      table.templateId,
      table.revision,
    ),
    templateContentHashUq: uniqueIndex("agent_template_revisions_template_hash_uq").on(
      table.templateId,
      table.contentHash,
    ),
    companyTemplateIdx: index("agent_template_revisions_company_template_idx").on(
      table.companyId,
      table.templateId,
    ),
  }),
);

export const toolPolicyProfiles = pgTable(
  "tool_policy_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    status: text("status").$type<SwarmProfileStatus>().notNull().default("draft"),
    activeRevisionId: uuid("active_revision_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyKeyUq: unique("tool_policy_profiles_company_key_uq").on(table.companyId, table.key).nullsNotDistinct(),
    companyStatusIdx: index("tool_policy_profiles_company_status_idx").on(table.companyId, table.status),
  }),
);

export const toolPolicyRevisions = pgTable(
  "tool_policy_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").references(() => companies.id, { onDelete: "cascade" }),
    profileId: uuid("profile_id")
      .notNull()
      .references(() => toolPolicyProfiles.id, { onDelete: "cascade" }),
    revision: integer("revision").notNull(),
    policy: jsonb("policy").$type<SwarmToolPolicyRevisionSpecEnvelope>().notNull(),
    contentHash: text("content_hash").notNull(),
    status: text("status").$type<SwarmRevisionStatus>().notNull().default("draft"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    profileRevisionUq: uniqueIndex("tool_policy_revisions_profile_revision_uq").on(
      table.profileId,
      table.revision,
    ),
    profileContentHashUq: uniqueIndex("tool_policy_revisions_profile_hash_uq").on(
      table.profileId,
      table.contentHash,
    ),
    companyProfileIdx: index("tool_policy_revisions_company_profile_idx").on(
      table.companyId,
      table.profileId,
    ),
  }),
);

export const teamRuns = pgTable(
  "team_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    kind: text("kind").$type<SwarmTeamRunKind>().notNull(),
    attempt: integer("attempt").notNull().default(1),
    status: text("status").$type<SwarmTeamRunStatus>().notNull().default("queued"),
    orchestratorTemplateId: uuid("orchestrator_template_id").notNull().references(() => agentTemplates.id),
    orchestratorTemplateRevisionId: uuid("orchestrator_template_revision_id")
      .notNull()
      .references(() => agentTemplateRevisions.id),
    orchestratorInstanceId: uuid("orchestrator_instance_id"),
    inputArtifactRefs: jsonb("input_artifact_refs").$type<SwarmArtifactRef[]>().notNull().default([]),
    outputArtifactRefs: jsonb("output_artifact_refs").$type<SwarmArtifactRef[]>().notNull().default([]),
    qaFeedbackRef: jsonb("qa_feedback_ref").$type<SwarmArtifactRef | null>(),
    supersedesTeamRunId: uuid("supersedes_team_run_id").references((): AnyPgColumn => teamRuns.id, {
      onDelete: "set null",
    }),
    reviewedTeamRunId: uuid("reviewed_team_run_id").references((): AnyPgColumn => teamRuns.id, {
      onDelete: "set null",
    }),
    leaseToken: text("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyIssueIdx: index("team_runs_company_issue_idx").on(table.companyId, table.issueId, table.createdAt),
    companyStatusIdx: index("team_runs_company_status_idx").on(table.companyId, table.status),
    reviewedTeamRunIdx: index("team_runs_reviewed_team_run_idx").on(table.reviewedTeamRunId),
    qaReviewedTeamRunUq: uniqueIndex("team_runs_qa_reviewed_uq")
      .on(table.reviewedTeamRunId)
      .where(sql`${table.kind} = 'qa' and ${table.reviewedTeamRunId} is not null`),
    activeMainIssueUq: uniqueIndex("team_runs_active_main_issue_uq")
      .on(table.companyId, table.issueId)
      .where(sql`${table.kind} = 'main' and ${table.status} in ('queued', 'assembling', 'running', 'result_produced', 'qa_pending')`),
  }),
);

export const agentInstances = pgTable(
  "agent_instances",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    teamRunId: uuid("team_run_id").notNull().references(() => teamRuns.id, { onDelete: "cascade" }),
    parentAgentInstanceId: uuid("parent_agent_instance_id").references((): AnyPgColumn => agentInstances.id, {
      onDelete: "set null",
    }),
    templateId: uuid("template_id").notNull().references(() => agentTemplates.id),
    templateRevisionId: uuid("template_revision_id").notNull().references(() => agentTemplateRevisions.id),
    role: text("role").$type<SwarmAgentTemplateRole>().notNull(),
    status: text("status").$type<SwarmAgentInstanceStatus>().notNull().default("pending"),
    killReason: text("kill_reason"),
    checkpointRef: text("checkpoint_ref"),
    leaseToken: text("lease_token"),
    leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    companyTeamRunIdx: index("agent_instances_company_team_run_idx").on(
      table.companyId,
      table.teamRunId,
      table.createdAt,
    ),
    companyStatusIdx: index("agent_instances_company_status_idx").on(table.companyId, table.status),
    parentIdx: index("agent_instances_parent_idx").on(table.parentAgentInstanceId),
  }),
);

export const resolvedAgentSpecs = pgTable(
  "resolved_agent_specs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    agentInstanceId: uuid("agent_instance_id")
      .notNull()
      .references(() => agentInstances.id, { onDelete: "cascade" }),
    templateRevisionId: uuid("template_revision_id").notNull().references(() => agentTemplateRevisions.id),
    toolPolicyRevisionId: uuid("tool_policy_revision_id").notNull().references(() => toolPolicyRevisions.id),
    spec: jsonb("spec").$type<SwarmResolvedAgentSpecEnvelope>().notNull(),
    contentHash: text("content_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    agentInstanceUq: uniqueIndex("resolved_agent_specs_agent_instance_uq").on(table.agentInstanceId),
    companyIdx: index("resolved_agent_specs_company_idx").on(table.companyId, table.createdAt),
  }),
);

export const resolvedToolPolicies = pgTable(
  "resolved_tool_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    agentInstanceId: uuid("agent_instance_id")
      .notNull()
      .references(() => agentInstances.id, { onDelete: "cascade" }),
    toolPolicyRevisionId: uuid("tool_policy_revision_id").notNull().references(() => toolPolicyRevisions.id),
    policy: jsonb("policy").$type<SwarmResolvedToolPolicyEnvelope>().notNull(),
    contentHash: text("content_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    agentInstanceUq: uniqueIndex("resolved_tool_policies_agent_instance_uq").on(table.agentInstanceId),
    companyIdx: index("resolved_tool_policies_company_idx").on(table.companyId, table.createdAt),
  }),
);

export const agentCheckpoints = pgTable(
  "agent_checkpoints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    agentInstanceId: uuid("agent_instance_id")
      .notNull()
      .references(() => agentInstances.id, { onDelete: "cascade" }),
    teamRunId: uuid("team_run_id").notNull().references(() => teamRuns.id, { onDelete: "cascade" }),
    templateRevisionId: uuid("template_revision_id").notNull().references(() => agentTemplateRevisions.id),
    toolPolicyRevisionId: uuid("tool_policy_revision_id").notNull().references(() => toolPolicyRevisions.id),
    sequence: integer("sequence").notNull(),
    checkpointArtifactRef: jsonb("checkpoint_artifact_ref").$type<SwarmArtifactRef>().notNull(),
    payload: jsonb("payload").$type<SwarmAgentCheckpointPayloadEnvelope>().notNull(),
    summary: text("summary").notNull().default(""),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    agentSequenceUq: uniqueIndex("agent_checkpoints_agent_sequence_uq").on(
      table.agentInstanceId,
      table.sequence,
    ),
    companyTeamRunIdx: index("agent_checkpoints_company_team_run_idx").on(
      table.companyId,
      table.teamRunId,
      table.createdAt,
    ),
    companyAgentIdx: index("agent_checkpoints_company_agent_idx").on(
      table.companyId,
      table.agentInstanceId,
      table.sequence,
    ),
  }),
);

export const qaDecisions = pgTable(
  "qa_decisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id").notNull().references(() => issues.id, { onDelete: "cascade" }),
    qaTeamRunId: uuid("qa_team_run_id").notNull().references(() => teamRuns.id, { onDelete: "cascade" }),
    reviewedTeamRunId: uuid("reviewed_team_run_id").notNull().references(() => teamRuns.id, { onDelete: "cascade" }),
    attempt: integer("attempt").notNull(),
    decision: text("decision").$type<SwarmQaDecision>().notNull(),
    reasons: jsonb("reasons").$type<string[]>().notNull().default([]),
    requiredFixes: jsonb("required_fixes").$type<string[]>().notNull().default([]),
    artifactRefsReviewed: jsonb("artifact_refs_reviewed").$type<SwarmArtifactRef[]>().notNull().default([]),
    confidence: text("confidence").$type<SwarmQaConfidence>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    qaTeamRunUq: uniqueIndex("qa_decisions_qa_team_run_uq").on(table.qaTeamRunId),
    reviewedTeamRunUq: uniqueIndex("qa_decisions_reviewed_team_run_uq").on(table.reviewedTeamRunId),
    companyIssueIdx: index("qa_decisions_company_issue_idx").on(table.companyId, table.issueId, table.createdAt),
  }),
);
