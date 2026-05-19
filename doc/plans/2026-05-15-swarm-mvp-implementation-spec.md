# Swarm MVP Implementation Spec

Status: Proposed implementation contract
Date: 2026-05-15
Audience: Product and engineering
Related:
- `doc/plans/2026-05-15-dynamic-swarm-orchestration.md`
- `doc/plans/2026-05-15-agent-assembly-generation.md`
- `doc/SPEC-implementation.md`

## 1. Purpose

This document narrows the dynamic swarm architecture into a first buildable
MVP. It is intentionally smaller than the full target design.

The MVP goal is to prove that Paperclip can compile a task-scoped TeamRun from
templates, run disposable AgentInstances, produce artifacts, and require QA
before final acceptance.

## 2. MVP Thesis

Build the smallest closed loop:

```text
Issue
  -> Root routing decision
  -> Main TeamRun
  -> Team Orchestrator AgentInstance
  -> Worker AgentInstances
  -> Result artifacts
  -> QA TeamRun
  -> Accept, retry once, or escalate
```

The MVP should keep Root thin, keep worker instances disposable, and persist all
state needed for replay.

## 3. In Scope

- AgentTemplate and AgentTemplateRevision records.
- ToolPolicyProfile and ToolPolicyRevision records.
- TeamRun records for `main` and `qa`.
- AgentInstance records for team orchestrators, workers, QA orchestrators, and
  QA workers.
- ResolvedAgentSpec and ResolvedToolPolicy snapshots.
- SpawnRequest validation and deterministic Agent Assembler.
- Fixed skills on AgentTemplateRevision.
- Context refs and ContextPack artifact snapshots.
- Basic ToolPolicy intersection.
- Per-AgentInstance checkpoint records.
- Result artifact records.
- QA decisions with at most two QA attempts per issue.
- Root routing decisions with optional human escalation flag.
- Compatibility with existing issue ownership and activity logging.

## 4. Out of Scope

- Dynamic optional skills.
- Complex ABAC/RBAC policy language.
- Cross-TeamRun messaging.
- Multiple parallel main TeamRuns for one task.
- Parallel QA TeamRuns for one result.
- Automatic retries after the second QA rejection.
- Distributed queue infrastructure beyond Postgres-backed state in the first
  cut.
- Full UI authoring for every template and policy field.
- Cloud marketplace or remote template registry.
- Sandbox snapshot restore unless the selected execution backend already
  supports it.

## 5. Existing Paperclip Behavior to Preserve

- Company scope for all business entities.
- Issue remains the canonical task object.
- Single-assignee issue model remains intact at the issue layer.
- Atomic issue checkout and execution locks must not regress.
- Approval gates and activity logs remain the board-visible governance surface.
- Budget hard-stop behavior must still be able to pause work.
- Adapter/plugin boundaries remain thin and extensible.

## 6. MVP Defaults

The first build should use conservative defaults:

- one built-in Root Orchestrator template
- one built-in Main TeamOrchestratorTemplate
- one built-in QA TeamOrchestratorTemplate
- a small built-in worker template set
- fixed `skillRefs` per template revision
- Postgres for canonical state
- local object storage for artifacts and context packs
- local execution adapter or simplified CubeSandbox integration
- max QA attempts = `2`

## 7. Task Ownership Model

Issue ownership remains single-owner.

TeamRun ownership lives below the issue:

- An issue may have one active main TeamRun attempt.
- A main TeamRun may have multiple AgentInstances.
- A QA TeamRun reviews one main TeamRun result.
- A rejected first QA creates a new main TeamRun attempt.
- A rejected second QA escalates instead of creating another attempt.

## 8. Root Responsibilities

Root owns only global orchestration decisions:

- read TaskEnvelope and context refs
- select TeamOrchestratorTemplate
- ask a human when routing is uncertain or high risk
- create main TeamRun attempts
- create QA TeamRuns
- enforce max QA attempts
- enforce task-level budget and liveness constraints
- record routing and escalation decisions

Root must not:

- write worker prompts directly
- choose normal worker instances inside a TeamRun
- read full context unless escalation requires it
- bypass QA

## 9. Team Orchestrator Responsibilities

The Team Orchestrator owns local execution inside one TeamRun:

- read resolved TeamRun context
- plan task decomposition
- select worker templates from the permitted registry
- emit SpawnRequests
- aggregate worker artifacts
- produce final TeamRun result artifacts
- checkpoint progress

It may not communicate directly with other TeamRuns.

## 10. Acceptance Criteria

The MVP is complete when:

- a task can create a main TeamRun from a selected template
- a TeamRun can assemble at least one worker AgentInstance from a template
- each AgentInstance has a ResolvedAgentSpec
- each AgentInstance can write checkpoints and artifacts
- a TeamRun result triggers exactly one QA TeamRun
- QA accept marks the task accepted/done
- QA reject on attempt 1 creates a new main TeamRun with QA feedback refs
- QA reject on attempt 2 escalates and stops automatic retry
- all new entities are company-scoped
- mutating actions write activity logs where board visibility is expected

## 11. Verification Strategy

Minimum implementation verification:

- schema/type checks for new shared contracts
- service tests for Agent Assembler policy intersection
- service tests for TeamRun state transitions
- service tests for max QA attempts
- service tests for company-scope enforcement
- integration test for one full main TeamRun plus QA accept path
- integration test for reject once then retry path
- integration test for second rejection escalation path

## 12. Cut Line

The first development cut should optimize for a working lifecycle over rich
authoring UX.

If a choice appears between "more dynamic configuration" and "more replayable
runtime state", choose replayability.
