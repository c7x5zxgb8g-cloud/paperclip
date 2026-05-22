# Swarm Implementation Milestones

Status: Proposed implementation plan
Date: 2026-05-15
Audience: Engineering
Related:
- `doc/plans/2026-05-15-swarm-mvp-implementation-spec.md`
- `doc/plans/2026-05-15-swarm-data-model-migration-plan.md`
- `doc/plans/2026-05-15-swarm-api-service-contract.md`
- `doc/plans/2026-05-15-swarm-runtime-state-machine.md`
- `doc/plans/2026-05-15-swarm-policy-sandbox-contract.md`

## 1. Purpose

This document sequences the swarm MVP into development milestones. It is a
planning aid, not a replacement for issue-level implementation plans.

## 2. Phase 0: Guardrails and Feature Flag

Goal: make swarm work opt-in.

Work:

- add a server-side feature flag or experimental config
- keep legacy heartbeat execution unchanged
- define built-in template and policy seed data shape

Validation:

- existing tests pass unchanged
- swarm routes/services are inert unless enabled

## 3. Phase 1: Shared Types and Database Schema

Goal: add the new persistence model.

Work:

- add DB tables from first batch
- add enums and JSONB validators
- export schema from `packages/db`
- add shared types and validators in `packages/shared`
- seed minimal built-in templates and policies

Validation:

- migration generation succeeds
- schema typecheck succeeds
- validators reject malformed versioned specs

## 4. Phase 2: Template and Policy Registries

Goal: make templates and policies fetchable and version-safe.

Work:

- TemplateRegistryService
- ToolPolicyRegistryService
- active revision lookup
- company/global visibility checks
- seed lookup tests

Validation:

- can fetch active built-in template revision
- can fetch active built-in policy revision
- company scope is enforced

## 5. Phase 3: Agent Assembler

Goal: compile SpawnRequest into replayable AgentInstance.

Work:

- SpawnRequest validator
- PolicyResolverService
- ContextPackService minimal Paperclip refs
- AgentAssemblerService
- ResolvedAgentSpec and ResolvedToolPolicy writes

Validation:

- assembler rejects role mismatch
- assembler rejects disallowed context refs
- policy intersection cannot widen permissions
- AgentInstance is not startable without resolved specs

## 6. Phase 4: TeamRun Lifecycle

Goal: run the main TeamRun state machine.

Work:

- TeamRunService
- active main TeamRun enforcement
- Team Orchestrator instance creation
- worker AgentInstance spawning from Team Orchestrator
- result artifact attachment

Validation:

- one issue cannot have two active main TeamRuns
- main TeamRun can produce result artifacts
- failed/cancelled/expired transitions are enforced

## 7. Phase 5: Checkpoints and Kill/Rebuild

Goal: make AgentInstances disposable.

Work:

- CheckpointService
- latest checkpoint lookup
- kill reason handling
- replacement AgentInstance creation from checkpoint

Validation:

- checkpoints are append-only
- replacement creates a new AgentInstance
- old AgentInstance history remains intact
- rebuild is denied when policy/budget disallows it

## 8. Phase 6: QA Flow

Goal: enforce result acceptance through QA.

Work:

- QAService
- QA TeamRun creation
- QADecision recording
- reject attempt 1 creates main attempt 2
- reject attempt 2 escalates
- accept marks issue as done/accepted according to existing issue semantics

Validation:

- exactly one QA TeamRun per main result
- no automatic attempt 3
- QA feedback refs are passed into retry TeamRun

## 9. Phase 7: API and Board Visibility

Goal: make swarm runs inspectable.

Work:

- minimal REST endpoints
- issue swarm summary endpoint
- TeamRun detail endpoint
- AgentInstance detail endpoint
- activity log entries for major transitions
- simple UI surface or detail panel if required

Validation:

- board can see current TeamRun status
- board can see QA decision and escalation reason
- raw checkpoints do not flood the main activity feed

## 10. Phase 8: Sandbox Integration

Goal: connect resolved AgentInstances to execution.

Work:

- SandboxLifecycleService
- `local_mock` sandbox or CubeSandbox provider
- sandbox status records
- cleanup handling
- adapter execution against ResolvedAgentSpec

Validation:

- execution starts only after resolved specs exist
- sandbox cleanup runs on completion/kill
- denied filesystem/network/secret access is enforced or blocked

## 11. Phase 9A: Control-Plane End-to-End Verification

Goal: prove the swarm control-plane lifecycle without requiring Sandbox
integration.

Required scenarios:

- happy path: main TeamRun -> QA accept
- retry path: main TeamRun -> QA reject -> new main TeamRun -> QA accept
- escalation path: second QA reject escalates
- kill/rebuild path from checkpoint
- policy rejection path
- company-scope denial path

Validation:

- lifecycle services can be composed into a closed state machine
- retry creates exactly one second main TeamRun
- second QA rejection does not create attempt 3
- checkpoint rebuild creates a replacement AgentInstance and preserves old history
- parent policy rejection blocks disallowed worker spawn before execution
- cross-company TeamRun creation is denied before records are created

## 12. Phase 9B: Runtime End-to-End Verification

Goal: prove the same lifecycle against real Sandbox execution after Phase 8.

Required scenarios:

- happy path with adapter execution against ResolvedAgentSpec
- retry path with QA feedback artifacts consumed by the retry TeamRun
- escalation path with operator-visible QA reasons
- kill/rebuild path that terminates Sandbox execution and resumes from checkpoint
- policy rejection path with filesystem/network/secret enforcement
- company-scope denial path

## 13. Suggested First PR Cut

The first PR should not try to execute agents.

Suggested scope:

- first-batch schema
- shared types/validators
- built-in seed specs
- registry services
- docs alignment

This creates a stable base for service implementation without mixing schema,
runtime state, and sandbox execution in one risky change.
