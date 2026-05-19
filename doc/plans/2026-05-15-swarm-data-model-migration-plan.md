# Swarm Data Model and Migration Plan

Status: Proposed implementation contract
Date: 2026-05-15
Audience: Engineering
Related:
- `doc/plans/2026-05-15-swarm-mvp-implementation-spec.md`
- `doc/plans/2026-05-15-agent-assembly-generation.md`
- `doc/DATABASE.md`

## 1. Purpose

This document defines the first-pass database shape for the swarm MVP and how
it should coexist with Paperclip's current `agents`, `issues`, and
`heartbeat_runs` model.

## 2. Data Modeling Principles

- Every business row is company-scoped.
- Revision tables are immutable after activation.
- Runtime rows bind to revision ids, not mutable profiles.
- Specs are versioned JSONB envelopes for early extensibility.
- Resolved runtime snapshots are persisted before execution starts.
- Existing issue invariants remain the task-level source of truth.

## 3. New Tables: First Batch

These tables are required to assemble reproducible AgentInstances.

### `agent_templates`

Stable authoring handle.

Required fields:

- `id`
- `company_id` nullable, `null` for built-in global templates
- `key`
- `role`
- `name`
- `description`
- `visibility`
- `risk_level`
- `status`
- `active_revision_id` nullable
- `created_at`
- `updated_at`

Recommended constraints:

- unique `(company_id, key)` with global handling for `company_id is null`
- role enum values: `root_orchestrator`, `team_orchestrator`, `worker`,
  `qa_orchestrator`, `qa_worker`

### `agent_template_revisions`

Immutable behavior definition.

Required fields:

- `id`
- `company_id`
- `template_id`
- `revision`
- `spec` JSONB
- `content_hash`
- `status`
- `created_at`
- `updated_at`

Recommended constraints:

- unique `(template_id, revision)`
- unique `(template_id, content_hash)`
- `spec.kind`, `spec.schemaVersion`, and `spec.spec` required by validation

### `tool_policy_profiles`

Stable authoring handle for policies.

Required fields:

- `id`
- `company_id` nullable for global built-ins
- `key`
- `name`
- `description`
- `status`
- `active_revision_id` nullable
- `created_at`
- `updated_at`

Recommended constraints:

- unique `(company_id, key)` with global handling for `company_id is null`

### `tool_policy_revisions`

Immutable policy definition.

Required fields:

- `id`
- `company_id`
- `profile_id`
- `revision`
- `policy` JSONB
- `content_hash`
- `status`
- `created_at`
- `updated_at`

Recommended constraints:

- unique `(profile_id, revision)`
- unique `(profile_id, content_hash)`

### `team_runs`

Task-scoped temporary team.

Required fields:

- `id`
- `company_id`
- `issue_id`
- `kind`: `main` or `qa`
- `attempt`
- `status`
- `orchestrator_template_id`
- `orchestrator_template_revision_id`
- `orchestrator_instance_id` nullable
- `input_artifact_refs` JSONB
- `output_artifact_refs` JSONB
- `qa_feedback_ref` nullable
- `supersedes_team_run_id` nullable
- `reviewed_team_run_id` nullable for QA runs
- `lease_token` nullable
- `lease_expires_at` nullable
- `created_at`
- `updated_at`

Recommended constraints:

- one active main TeamRun per issue
- one QA TeamRun per main result round
- attempt is positive
- kind/status transitions enforced in service layer first

### `agent_instances`

Short-lived runtime participants.

Required fields:

- `id`
- `company_id`
- `issue_id`
- `team_run_id`
- `parent_agent_instance_id` nullable
- `template_id`
- `template_revision_id`
- `role`
- `status`
- `kill_reason` nullable
- `checkpoint_ref` nullable
- `lease_token` nullable
- `lease_expires_at` nullable
- `started_at` nullable
- `completed_at` nullable
- `created_at`
- `updated_at`

Recommended constraints:

- instance company must match TeamRun company
- instance issue must match TeamRun issue
- parent instance must be in same TeamRun

### `resolved_agent_specs`

Replayable runtime snapshot.

Required fields:

- `id`
- `company_id`
- `agent_instance_id`
- `template_revision_id`
- `tool_policy_revision_id`
- `spec` JSONB
- `content_hash`
- `created_at`
- `updated_at`

Recommended constraints:

- unique `(agent_instance_id)`

### `resolved_tool_policies`

Final policy after intersection.

Required fields:

- `id`
- `company_id`
- `agent_instance_id`
- `tool_policy_revision_id`
- `policy` JSONB
- `content_hash`
- `created_at`
- `updated_at`

Recommended constraints:

- unique `(agent_instance_id)`

## 4. New Tables: Second Batch

These close recovery, QA, routing audit, and sandbox lifecycle.

### `agent_checkpoints`

Required fields:

- `id`
- `company_id`
- `agent_instance_id`
- `team_run_id`
- `checkpoint_artifact_ref`
- `summary`
- `sequence`
- `created_at`

Recommended constraints:

- unique `(agent_instance_id, sequence)`

### `team_run_artifacts`

Required fields:

- `id`
- `company_id`
- `team_run_id`
- `agent_instance_id` nullable
- `kind`
- `artifact_ref`
- `metadata` JSONB
- `created_at`

### `routing_decisions`

Required fields:

- `id`
- `company_id`
- `issue_id`
- `selected_template_id`
- `selected_template_revision_id`
- `confidence`
- `needs_human_approval`
- `rationale`
- `created_at`

### `qa_decisions`

Required fields:

- `id`
- `company_id`
- `issue_id`
- `qa_team_run_id`
- `reviewed_team_run_id`
- `attempt`
- `decision`: `accept` or `reject`
- `reasons` JSONB
- `required_fixes` JSONB
- `artifact_refs_reviewed` JSONB
- `confidence`
- `created_at`

### `sandbox_instances`

Required fields:

- `id`
- `company_id`
- `agent_instance_id`
- `provider`
- `sandbox_ref`
- `status`
- `metadata` JSONB
- `created_at`
- `updated_at`

## 5. Existing Tables

### `issues`

Keep as canonical task entity.

Potential additive fields:

- `active_team_run_id` nullable
- `swarm_status` nullable
- `qa_attempts_count` nullable

Alternatively, derive these from `team_runs` and avoid adding issue columns in
the first migration.

### `agents`

Do not delete or rewrite in the MVP.

Use existing `agents` as the board-visible employee/identity surface while the
swarm runtime develops underneath. A later migration can split long-lived
identity from templates more formally.

### `heartbeat_runs`

Do not delete in the MVP.

Either:

- keep heartbeat runs for legacy execution, or
- add nullable links from new AgentInstances to heartbeat runs when an adapter
  still reports through the old run model.

## 6. JSONB Envelope Contract

All extensible specs should use:

```ts
type VersionedConfigEnvelope<T> = {
  kind: string;
  schemaVersion: number;
  spec: T;
  metadata?: Record<string, unknown>;
};
```

Initial kinds:

- `agent_template/basic`
- `tool_policy/basic`
- `resolved_agent_spec/basic`
- `resolved_tool_policy/basic`

## 7. Migration Strategy

Phase 1:

- add new tables without changing existing execution behavior
- seed global built-in templates and policies
- add shared validators for JSONB specs

Phase 2:

- write services against the new tables
- keep legacy heartbeat paths untouched
- add compatibility links only where needed

Phase 3:

- route selected issues through swarm runtime behind a feature flag or explicit
  operator action
- keep legacy issue execution available

## 8. Backfill

No destructive backfill is required for MVP.

Optional seed data:

- Root Orchestrator template
- Main Team Orchestrator template
- QA Orchestrator template
- a small worker template set
- basic low-risk ToolPolicy profiles

## 9. Indexing Notes

Add indexes for:

- company-scoped list queries
- active TeamRuns by issue
- AgentInstances by TeamRun
- checkpoints by AgentInstance and sequence
- QA decisions by reviewed TeamRun
- active revision lookup by template/profile

## 10. Contract Sync

Any schema addition must update:

- `packages/db`
- `packages/shared` types and validators
- server services
- API clients if exposed to UI
- docs when behavior changes
