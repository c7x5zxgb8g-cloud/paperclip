# Dynamic Swarm Orchestration Architecture

Status: Discussion snapshot
Date: 2026-05-15
Audience: Product and engineering
Related:
- `doc/GOAL.md`
- `doc/PRODUCT.md`
- `doc/SPEC-implementation.md`
- `doc/execution-semantics.md`
- `doc/plans/2026-02-20-issue-run-orchestration-plan.md`

## 1. Purpose

This document captures the current design direction for adapting Paperclip into a
dynamic swarm orchestration system.

This is not an implementation contract yet. It is a design snapshot to preserve
the current architecture discussion before deeper planning.

The target model is:

- one long-lived Root Orchestrator
- one main task-scoped TeamRun per task attempt
- ephemeral Team Orchestrator instances created from templates
- ephemeral Worker instances selected by the Team Orchestrator
- a dedicated QA TeamRun for each produced result
- external durable state for recovery

## 2. Core Thesis

Only the Root Orchestrator is a long-lived logical lifeform.

Every other execution participant is disposable:

- Team Orchestrator instances can be killed and recreated.
- Worker Agent instances can be killed and recreated.
- CubeSandbox instances can be killed and recreated.
- Failed or rejected task attempts create new TeamRuns instead of reviving old
  ones.

Durable state lives outside process memory:

- Postgres for canonical state and leases
- a queue or stream system for dispatch, later if needed
- object storage for artifacts, checkpoints, and large logs
- per-instance checkpoint records for execution recovery

## 3. Confirmed Decisions

1. Each task has exactly one main TeamRun at a time.
2. Root chooses the TeamOrchestratorTemplate with its LLM brain.
3. TeamOrchestratorTemplate manuals are written like skills: the Root reads the
   manuals and uses them for routing.
4. Root may ask a human when template selection is uncertain.
5. A TeamRun is not chosen from existing teams. A new TeamRun creates a new
   temporary team for that task.
6. Worker templates are selected by the Team Orchestrator from a global
   registry, constrained by permissions.
7. Every template has a `role` field that distinguishes orchestrator roles from
   worker roles.
8. Final result acceptance is done by a dedicated QA TeamRun.
9. Each result round has exactly one QA TeamRun. No parallel QA TeamRuns.
10. A task allows at most two QA attempts.
11. If QA rejects the first result, Root creates a new main TeamRun with the QA
    feedback and old artifact refs.
12. If QA rejects the second result, automatic retry stops and the task
    escalates to a human or Root-level decision.
13. Checkpoints are per AgentInstance, not per TeamRun.
14. TeamRuns do not communicate directly with each other.
15. Root receives only a task envelope plus context refs, not full task context.

## 4. Lifeform Model

### Long-Lived

Root Orchestrator:

- logically singleton
- may run as multiple replicas
- uses leader election or leases so only one leader owns a task decision
- survives by keeping little context in memory
- reconstructs intent from durable state after restart

### Short-Lived

Team Orchestrator Instance:

- created from an AgentTemplate with role `team_orchestrator` or
  `qa_orchestrator`
- lives inside one TeamRun
- owns local planning for that TeamRun
- can spawn worker AgentInstances according to policy
- can be killed and recreated from its checkpoint

Worker Agent Instance:

- created from an AgentTemplate with role `worker` or `qa_worker`
- lives inside one TeamRun
- runs inside a CubeSandbox
- owns one bounded unit of execution
- can be killed and recreated from its checkpoint

## 5. Execution Flow

```text
Task created
  -> Root reads TaskEnvelope + ContextRefs
  -> Root selects TeamOrchestratorTemplate
     -> if uncertain, Root asks a human
  -> Root creates Main TeamRun attempt 1
  -> Main TeamRun creates TeamOrchestratorInstance
  -> TeamOrchestrator selects WorkerTemplates from the global registry
  -> TeamOrchestrator creates Worker AgentInstances
  -> Workers execute inside CubeSandboxes
  -> Workers write checkpoints, logs, and artifacts
  -> TeamOrchestrator aggregates result artifacts
  -> Root creates QA TeamRun attempt 1
  -> QA accepts or rejects
     -> accepted: task accepted
     -> rejected: Root creates Main TeamRun attempt 2 with QA feedback
  -> Root creates QA TeamRun attempt 2
  -> QA accepts or rejects
     -> accepted: task accepted
     -> rejected: escalate, no more automatic TeamRuns
```

## 6. Object Model Draft

### TaskEnvelope

Root should route using a small task envelope, not the full context.

```ts
type TaskEnvelope = {
  taskId: string;
  companyId: string;
  projectId: string | null;
  objective: string;
  priority: "critical" | "high" | "medium" | "low";
  constraints: string[];
  contextRefs: string[];
  budgetRef: string;
  policyRef: string;
  artifactRefs?: string[];
  qaFeedbackRef?: string | null;
};
```

### AgentTemplate

All execution participants are created from AgentTemplates. The `role` field is
the main distinction between Root, Team Orchestrator, QA Orchestrator, and
workers.

```ts
type AgentTemplateRole =
  | "root_orchestrator"
  | "team_orchestrator"
  | "worker"
  | "qa_orchestrator"
  | "qa_worker";

type AgentTemplate = {
  id: string;
  role: AgentTemplateRole;
  name: string;
  manualRef: string;
  llmBrainRef: string;
  toolPolicyRef: string;
  sandboxProfileRef: string | null;
  spawnPolicy: SpawnPolicy;
  checkpointPolicy: CheckpointPolicy;
};
```

### SpawnPolicy

```ts
type SpawnPolicy = {
  canSpawn: boolean;
  allowedRoles: AgentTemplateRole[];
  allowedTemplateIds?: string[];
  maxChildren: number;
  maxConcurrentChildren: number;
  maxDepth: number;
};
```

### TeamRun

A TeamRun is the task-scoped temporary team. It is not a long-lived department
or pool.

```ts
type TeamRun = {
  id: string;
  taskId: string;
  kind: "main" | "qa";
  attempt: number;
  orchestratorTemplateId: string;
  orchestratorInstanceId: string | null;
  status:
    | "queued"
    | "running"
    | "succeeded"
    | "accepted"
    | "rejected"
    | "failed"
    | "cancelled"
    | "escalated";
  inputArtifactRefs: string[];
  outputArtifactRefs: string[];
  qaFeedbackRef: string | null;
  leaseToken: string | null;
  createdAt: string;
  updatedAt: string;
};
```

### AgentInstance

Every non-Root instance is disposable.

```ts
type AgentInstance = {
  id: string;
  teamRunId: string;
  templateId: string;
  role: AgentTemplateRole;
  taskContextRef: string;
  checkpointRef: string | null;
  sandboxRef: string | null;
  status: "queued" | "running" | "succeeded" | "failed" | "killed";
  killReason?: string | null;
  createdAt: string;
  updatedAt: string;
};
```

### AgentCheckpoint

Checkpoint granularity is per AgentInstance.

```ts
type AgentCheckpoint = {
  id: string;
  agentInstanceId: string;
  teamRunId: string;
  objectRef: string;
  summary: string | null;
  createdAt: string;
};
```

## 7. Responsibility Boundaries

### Root Orchestrator Owns

- task intake
- task envelope routing
- TeamOrchestratorTemplate selection
- human clarification when routing confidence is low
- TeamRun creation
- TeamRun lease supervision
- QA TeamRun creation
- max QA attempt enforcement
- escalation after second QA rejection
- global budget and policy enforcement
- global liveness and recovery supervision
- preventing more than one main TeamRun from owning a task at the same time

Root should not:

- read full task context unless explicitly required for escalation
- inspect full worker logs
- write worker prompts
- manage CubeSandbox internals
- choose worker templates inside a TeamRun
- decide local implementation details for a TeamRun

### Team Orchestrator Owns

- reading full task context for its TeamRun
- planning the local execution strategy
- selecting WorkerTemplates from the global registry
- spawning Worker AgentInstances within policy
- killing and retrying workers within policy
- aggregating worker artifacts
- producing TeamRun output artifacts
- maintaining its own checkpoint

Team Orchestrators should not:

- communicate directly with other TeamRuns
- access unauthorized worker templates
- exceed TeamRun budget or spawn limits
- accept final task completion without QA

### Worker Agent Owns

- one bounded execution unit
- tool use inside its ToolPolicy
- CubeSandbox work
- per-instance checkpoint
- logs, artifacts, and a concise result summary

Workers should not:

- spawn other agents unless explicitly allowed by policy
- access other TeamRun state
- mark the parent task accepted

### QA TeamRun Owns

- reviewing one round of result artifacts
- producing accept or reject decision
- producing QA feedback when rejecting
- creating its own QA checkpoints and artifacts

QA TeamRuns should not:

- run in parallel for the same result round
- mutate main TeamRun artifacts in place
- create more main retries after the max QA attempt limit

## 8. Isolation Rules

Each TeamRun is isolated by default:

- isolated context slice
- isolated budget scope
- isolated ToolPolicy scope
- isolated sandbox namespace
- isolated AgentInstance set
- isolated checkpoint refs
- isolated logs and artifact refs

TeamRuns do not directly message each other. Cross-task coordination should be
represented through Root-owned task state, dependencies, or explicit human
escalation, not direct TeamRun-to-TeamRun calls.

## 9. QA Retry Policy

```ts
type TaskExecutionPolicy = {
  maxQaAttempts: 2;
  onFirstQaReject: "create_new_main_team_run";
  onFinalQaReject: "escalate_to_human";
};
```

Rules:

1. Main TeamRun attempt 1 produces artifacts.
2. QA TeamRun attempt 1 reviews artifacts.
3. If QA attempt 1 rejects, Root creates Main TeamRun attempt 2.
4. Main attempt 2 receives:
   - original TaskEnvelope
   - original context refs
   - old artifact refs
   - QA feedback ref
5. QA TeamRun attempt 2 reviews the second result.
6. If QA attempt 2 rejects, Root stops automatic retries and escalates.

## 10. Mapping to Current Paperclip

### Keep

Paperclip already has useful control-plane primitives:

- companies
- projects
- goals
- issues
- issue comments
- issue documents
- work products
- activity logs
- approvals
- budgets and cost events
- storage providers
- adapter registry
- execution workspaces
- environments
- plugin runtime
- live run/event surfaces

These should remain the control-plane surface.

### Modify

`agents`

- Today: long-lived employee-style agent records.
- Target: agent templates and possibly the Root singleton identity.
- Required change: separate template identity from runtime instances.

`heartbeat_runs`

- Today: heartbeat invocation records.
- Target: AgentInstanceRun or execution attempt records.
- Required change: support TeamRun linkage, template linkage, sandbox linkage,
  per-instance checkpoint refs, and kill/rebuild semantics.

`issues`

- Today: task object with assignee, checkout, execution lock, comments, docs,
  work products, recovery, and monitor fields.
- Target: still the canonical task object.
- Required change: add TeamRun ownership fields or a separate TeamRun table that
  links to issues. Keep the single-owner invariant at the issue/TeamRun level.

`heartbeatService`

- Today: creates and runs agent heartbeat invocations inside the server process.
- Target: Root/worker orchestration service or separated orchestrator worker.
- Required change: split API server responsibilities from orchestration worker
  responsibilities.

`adapters`

- Today: execute one heartbeat through process, HTTP, local CLIs, OpenClaw, or
  plugins.
- Target: execute disposable AgentInstances, often inside CubeSandbox.
- Required change: add a sandbox-backed execution adapter contract.

`execution_workspaces` and `environments`

- Today: local workspace/runtime and environment abstractions.
- Target: sandbox namespace and runtime substrate for disposable instances.
- Required change: make CubeSandbox profiles first-class and strongly tied to
  AgentInstance lifecycle.

`approvals`

- Today: board governance and review gates.
- Target: still useful for human confirmation, especially Root template
  selection uncertainty and final escalation.
- Required change: add explicit Root "ask human before routing" flow if needed.

### Add

Likely new tables or equivalents:

- `agent_templates`
- `agent_template_revisions`
- `team_runs`
- `agent_instances`
- `agent_checkpoints`
- `team_run_artifacts` or artifact links
- `root_orchestrator_leases`
- `routing_decisions`
- `qa_decisions`

Likely new services:

- Root orchestration service
- TeamRun lifecycle service
- template registry service
- template manual loader
- AgentInstance lifecycle service
- checkpoint service
- CubeSandbox lifecycle service
- QA policy service

### Replace or Delete Conceptually

These are not file deletions yet. They are conceptual replacements for the
future implementation plan.

Replace "long-lived agent employee executes heartbeat repeatedly" with:

```text
AgentTemplate creates disposable AgentInstances for task-scoped TeamRuns.
```

Replace "Root finds an existing team" with:

```text
Root creates a new TeamRun for the task from a selected TeamOrchestratorTemplate.
```

Replace "Team is a persistent organization unit" with:

```text
TeamRun is a temporary execution group scoped to one task attempt.
```

Replace "old failed TeamRun is revived after QA rejection" with:

```text
Root creates a new Main TeamRun with QA feedback and old artifact refs.
```

Remove or avoid:

- direct TeamRun-to-TeamRun communication
- multiple main TeamRuns for one task
- parallel QA TeamRuns for one result round
- Root reading full context by default
- Root managing Worker AgentInstances directly
- implicit final acceptance without a QA TeamRun
- automatic retries after two QA attempts

## 11. Paperclip-Specific Migration Direction

The least disruptive path is additive:

1. Introduce AgentTemplate and AgentInstance concepts beside current agents and
   heartbeat_runs.
2. Let current agents map to templates for compatibility.
3. Introduce TeamRun as an execution grouping over issues.
4. Teach the orchestration layer to create TeamRuns instead of directly waking
   long-lived agents.
5. Add QA TeamRun policy and max QA attempts.
6. Move sandbox execution behind a new adapter/runtime boundary.
7. Split the API server from the long-lived Root Orchestrator worker.

The existing issue model should stay central. The task object is still the
source of truth; TeamRuns and AgentInstances are execution machinery around it.

## 12. Current Open Questions

The major architecture choices are now mostly settled. Remaining design details:

1. How should Root confidence be computed before asking a human?
2. What is the exact shape of TeamOrchestratorTemplate manuals?
3. How should WorkerTemplate registry permissions be expressed?
4. Should QA TeamRun use a fixed QA template, or should Root select a QA
   template with the same manual-based routing mechanism?
5. What artifact schema is required for QA to make reliable accept/reject
   decisions?
6. What fields must be included in a per-AgentInstance checkpoint?
7. Which queue substrate should be used first: Postgres only, Redis Streams,
   NATS JetStream, or Kafka?

## 13. Context Handoff Summary

Current agreed design:

- Root Orchestrator is the only long-lived logical agent.
- Root receives task envelopes plus context refs.
- Root selects a TeamOrchestratorTemplate with its LLM brain and may ask a
  human when uncertain.
- A task has one main TeamRun at a time.
- A TeamRun is created dynamically for the task; teams are not pre-existing
  persistent pools.
- TeamOrchestratorTemplate and WorkerTemplate are both AgentTemplates
  distinguished by `role`.
- TeamOrchestrator selects worker templates from a global registry, constrained
  by policy.
- All non-Root instances are disposable AgentInstances.
- Each AgentInstance has its own checkpoint.
- TeamRuns do not communicate directly.
- Final result validation is done by a dedicated QA TeamRun.
- Each result round has exactly one QA TeamRun.
- At most two QA attempts are allowed.
- First QA rejection creates a new Main TeamRun with QA feedback and old
  artifact refs.
- Second QA rejection escalates to a human or Root-level decision.

