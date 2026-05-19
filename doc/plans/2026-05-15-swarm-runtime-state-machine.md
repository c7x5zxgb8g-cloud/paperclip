# Swarm Runtime State Machine

Status: Proposed implementation contract
Date: 2026-05-15
Audience: Engineering
Related:
- `doc/plans/2026-05-15-swarm-mvp-implementation-spec.md`
- `doc/plans/2026-05-15-swarm-data-model-migration-plan.md`
- `doc/execution-semantics.md`

## 1. Purpose

This document defines the first-pass lifecycle for TeamRuns, AgentInstances,
checkpoints, artifacts, and QA decisions in the swarm MVP.

## 2. Top-Level Flow

```text
Issue ready for swarm execution
  -> Root creates main TeamRun attempt 1
  -> main TeamRun runs Team Orchestrator and workers
  -> main TeamRun produces result artifacts
  -> Root creates QA TeamRun attempt 1
  -> QA accepts or rejects
     -> accept: issue can move to done/accepted
     -> reject: Root creates main TeamRun attempt 2
  -> main TeamRun attempt 2 produces result artifacts
  -> Root creates QA TeamRun attempt 2
  -> QA accepts or rejects
     -> accept: issue can move to done/accepted
     -> reject: issue escalates; no automatic attempt 3
```

## 3. TeamRun Status

Recommended enum:

```ts
type TeamRunStatus =
  | "queued"
  | "assembling"
  | "running"
  | "result_produced"
  | "qa_pending"
  | "accepted"
  | "rejected"
  | "failed"
  | "cancelled"
  | "expired"
  | "escalated";
```

## 4. TeamRun Transitions

Allowed transitions:

```text
queued -> assembling
assembling -> running
assembling -> failed
running -> result_produced
running -> failed
running -> cancelled
running -> expired
result_produced -> qa_pending
qa_pending -> accepted
qa_pending -> rejected
qa_pending -> escalated
failed -> escalated
expired -> escalated
cancelled -> escalated
```

Notes:

- `accepted` is only valid after QA acceptance.
- A main TeamRun should not mark itself accepted.
- `rejected` is a QA outcome, not a worker failure.
- A rejected main attempt is not revived; a new main TeamRun is created.

## 5. AgentInstance Status

Recommended enum:

```ts
type AgentInstanceStatus =
  | "pending"
  | "assembling"
  | "running"
  | "checkpointed"
  | "completed"
  | "failed"
  | "killing"
  | "killed"
  | "expired";
```

## 6. AgentInstance Transitions

Allowed transitions:

```text
pending -> assembling
assembling -> running
assembling -> failed
running -> checkpointed
checkpointed -> running
running -> completed
running -> failed
running -> killing
running -> expired
killing -> killed
failed -> killed
expired -> killed
```

Replacement rule:

```text
Replacement creates a new AgentInstance.
The old AgentInstance remains in history.
```

## 7. QA Attempt Rules

Rules:

- Each main TeamRun result gets exactly one QA TeamRun.
- QA TeamRuns are not parallelized for the same main result.
- Max QA attempts per issue is `2`.
- QA rejection on attempt 1 creates main TeamRun attempt 2.
- QA rejection on attempt 2 escalates and stops automatic retry.

Recommended QA decision:

```ts
type QADecision = {
  decision: "accept" | "reject";
  reasons: string[];
  requiredFixes: string[];
  artifactRefsReviewed: string[];
  confidence: "high" | "medium" | "low";
};
```

## 8. Retry Semantics

Retry after QA rejection is not a rerun of the same TeamRun.

Root creates a new main TeamRun with:

- original TaskEnvelope refs
- old output artifact refs
- QA feedback ref
- new TeamRun attempt number

The second TeamRun may choose different worker templates if policy allows.

## 9. Kill and Rebuild Semantics

Kill reasons:

```ts
type KillReason =
  | "timeout"
  | "budget_exceeded"
  | "policy_violation"
  | "sandbox_failure"
  | "stuck"
  | "manual_cancel"
  | "bad_output";
```

Rebuild may happen when:

- the TeamRun is still active
- policy allows replacement
- latest checkpoint is valid
- budget remains
- max child/rebuild limits are not exceeded

Rebuild must create a new AgentInstance using the old instance's latest valid
checkpoint as input.

## 10. Checkpoint Semantics

Checkpoints are append-only and per AgentInstance.

Minimum checkpoint content:

- template revision id
- task slice summary
- resolved context pack ref
- resolved policy ref
- latest safe continuation instruction
- partial output artifact refs
- sandbox/workspace artifact refs if available
- consumed budget summary
- created timestamp

## 11. Artifact Semantics

Artifacts are immutable references.

Main TeamRun result artifacts should include:

- summary artifact
- produced work artifact refs
- worker contribution refs
- known limitations
- handoff notes for QA

QA feedback artifacts should include:

- structured QADecision
- reviewer notes
- required fixes
- reviewed artifact refs

## 12. Leases

Root, TeamRun, and AgentInstance work should use leases where concurrent workers
could act on the same object.

Lease rules:

- lease ownership is persisted
- expired lease can be reclaimed
- renewing a lease must check current ownership
- mutation services must verify lease when required

## 13. Human Escalation

Escalate when:

- Root routing confidence is low and policy requires approval
- high-risk template requires human approval
- budget is exhausted
- second QA attempt rejects
- required secret/tool approval is denied
- policy resolver cannot produce a safe final policy
- a TeamRun expires and cannot be rebuilt safely

## 14. Issue Status Mapping

MVP recommendation:

- issue `in_progress` while main TeamRun or QA TeamRun is running
- issue `in_review` while QA is pending or running
- issue `done` only after QA accept
- issue `blocked` or explicit escalation status when human input is required

Avoid adding a new issue status unless the UI needs it. Prefer a swarm-specific
derived status on TeamRun surfaces first.
