# Swarm API and Service Contract

Status: Proposed implementation contract
Date: 2026-05-15
Audience: Engineering
Related:
- `doc/plans/2026-05-15-swarm-mvp-implementation-spec.md`
- `doc/plans/2026-05-15-swarm-runtime-state-machine.md`
- `doc/plans/2026-05-15-agent-assembly-generation.md`

## 1. Purpose

This document defines the service boundaries and first API surfaces for the
swarm MVP.

The MVP should prefer internal services first and expose REST endpoints only
when the board UI, adapters, or agent-facing integrations need them.

## 2. Service Boundaries

### TemplateRegistryService

Responsibilities:

- list templates visible to a company/project
- fetch active AgentTemplateRevision
- validate template revision specs
- enforce role and visibility constraints
- seed built-in templates

### ToolPolicyRegistryService

Responsibilities:

- list policy profiles visible to a company/project
- fetch active ToolPolicyRevision
- validate policy specs
- seed built-in policies

### RootOrchestratorService

Responsibilities:

- read TaskEnvelope and context refs
- select TeamOrchestratorTemplate
- create routing decisions
- request human approval when required
- create main TeamRuns
- create QA TeamRuns
- enforce QA attempt limit

### TeamRunService

Responsibilities:

- create TeamRuns
- transition TeamRun status
- enforce active main TeamRun constraints
- attach input and output artifact refs
- create result-produced events
- surface TeamRun summaries for UI

### AgentAssemblerService

Responsibilities:

- accept validated SpawnRequest
- lock template and policy revisions
- call PolicyResolverService
- call ContextPackService
- resolve manual and skills
- create AgentInstance
- create ResolvedAgentSpec
- create ResolvedToolPolicy

### PolicyResolverService

Responsibilities:

- compute final policy by intersection
- reject unsafe or unresolvable policies
- identify approval-required actions
- produce resolved policy artifact

### ContextPackService

Responsibilities:

- resolve ContextRefs
- enforce company and TeamRun scope
- redact secrets and disallowed content
- snapshot context into artifact storage
- return context pack artifact ref

### AgentInstanceService

Responsibilities:

- start AgentInstances after resolved specs are persisted
- renew leases
- mark completion/failure/kill
- request replacement from checkpoint where allowed

### CheckpointService

Responsibilities:

- append checkpoints
- fetch latest valid checkpoint
- validate checkpoint compatibility with template revision and policy

### ArtifactService

Responsibilities:

- store immutable artifacts
- attach artifacts to TeamRuns and AgentInstances
- provide refs for QA and retry attempts

### QAService

Responsibilities:

- create QA TeamRuns
- record QADecision
- accept, reject, or escalate task flow
- pass QA feedback into retry TeamRuns

### SandboxLifecycleService

Responsibilities:

- create sandbox from resolved sandbox spec
- attach sandbox ref to AgentInstance
- kill or cleanup sandbox
- record sandbox status

## 3. SpawnRequest Contract

SpawnRequest is internal in the MVP.

```ts
type SpawnRequest = {
  teamRunId: string;
  parentAgentInstanceId?: string;
  templateId: string;
  templateRevisionId?: string;
  role: AgentTemplateRole;
  taskSlice: TaskSlice;
  contextRefs: ContextRef[];
  requestedBudget?: RequestedBudget;
  checkpointRef?: string;
  metadata?: Record<string, unknown>;
};
```

Validation:

- TeamRun exists and is active.
- Requested role matches selected template role.
- Parent AgentInstance is in the same TeamRun when present.
- ContextRefs are allowed by template and policy.
- Requested budget is within remaining TeamRun budget.

## 4. Internal Event Names

Recommended domain events:

- `routing_decision.created`
- `team_run.created`
- `team_run.status_changed`
- `agent_instance.spawn_requested`
- `agent_instance.assembled`
- `agent_instance.started`
- `agent_instance.checkpoint_written`
- `agent_instance.completed`
- `agent_instance.failed`
- `agent_instance.killed`
- `artifact.produced`
- `team_run.result_produced`
- `qa.requested`
- `qa.decision_recorded`
- `human_input.requested`
- `human_input.resolved`

Events can be recorded in activity logs or a dedicated event table later. The
MVP can call services directly and record important events for audit.

## 5. REST API Surface

Board/API endpoints can be minimal.

Recommended first endpoints:

```text
GET  /api/companies/:companyId/swarm/templates
GET  /api/companies/:companyId/swarm/team-runs
GET  /api/companies/:companyId/swarm/team-runs/:teamRunId
GET  /api/companies/:companyId/swarm/agent-instances/:agentInstanceId
GET  /api/companies/:companyId/issues/:issueId/swarm
POST /api/companies/:companyId/issues/:issueId/swarm/start
POST /api/companies/:companyId/swarm/team-runs/:teamRunId/cancel
```

Optional later endpoints:

```text
POST /api/companies/:companyId/swarm/templates
POST /api/companies/:companyId/swarm/tool-policies
POST /api/companies/:companyId/swarm/qa-decisions
```

Template/policy authoring can stay seed-file or admin-only in the MVP.

## 6. Agent-Facing API Surface

The MVP can keep AgentInstance execution internal. If an external adapter needs
to report back, expose narrow endpoints:

```text
POST /api/agent-instances/:agentInstanceId/checkpoints
POST /api/agent-instances/:agentInstanceId/artifacts
POST /api/agent-instances/:agentInstanceId/complete
POST /api/agent-instances/:agentInstanceId/fail
```

Authentication must use existing agent API key semantics or a dedicated
instance token. Instance tokens must be company-scoped and short-lived.

## 7. Error Semantics

Use existing Paperclip HTTP error patterns.

Recommended status mapping:

- `400` malformed request
- `401` unauthenticated
- `403` authenticated but not authorized
- `404` missing resource or wrong company scope
- `409` invalid state transition or active TeamRun conflict
- `422` validation failure
- `500` unexpected server error

## 8. Company Scope

Every service method should accept `companyId` explicitly or derive it from an
already loaded company-scoped parent.

Do not trust client-provided nested ids without verifying company ownership.

## 9. Activity Logging

Log board-visible mutations:

- swarm started for issue
- routing decision made
- human approval requested
- TeamRun created/cancelled/failed
- QA accepted/rejected
- second QA rejection escalated

Agent-level checkpoint spam should not be written as board activity by default.
Expose it in run detail surfaces instead.
