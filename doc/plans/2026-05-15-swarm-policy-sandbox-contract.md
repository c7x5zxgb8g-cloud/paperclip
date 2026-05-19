# Swarm Policy and Sandbox Contract

Status: Proposed implementation contract
Date: 2026-05-15
Audience: Engineering and security
Related:
- `doc/plans/2026-05-15-agent-assembly-generation.md`
- `doc/plans/2026-05-15-swarm-api-service-contract.md`
- `doc/plans/2026-05-15-swarm-data-model-migration-plan.md`

## 1. Purpose

This document defines the first safety boundary for ToolPolicy and CubeSandbox
integration in the swarm MVP.

## 2. Core Principle

Skills do not grant permissions.

Permissions come only from resolved ToolPolicy, sandbox profile, context policy,
and approval state.

```text
Skill = how the agent should think and work.
ToolPolicy = what the agent may do.
SandboxPolicy = where the agent may do it.
ContextPolicy = what the agent may read.
```

## 3. Policy Intersection

Final policy is computed by narrowing:

```text
globalPolicy
  AND companyPolicy
  AND projectPolicy
  AND taskPolicy
  AND teamRunPolicy
  AND parentAgentPolicy
  AND templatePolicy
  AND spawnRequestLimits
```

No layer can grant permissions that a higher layer removed.

## 4. Tool IDs

Tool ids should be stable strings:

```text
paperclip.issue.read
paperclip.issue.comment
paperclip.artifact.write
paperclip.checkpoint.write
paperclip.agent.spawn
filesystem.read
filesystem.write
network.fetch
secret.read
sandbox.command
adapter.run
```

Adapter/plugin tools should use namespaced ids:

```text
plugin.<pluginKey>.<toolKey>
adapter.<adapterType>.<toolKey>
```

## 5. Tool Rule Modes

Each tool rule has one of:

- `allow`
- `deny`
- `approval_required`

Resolution rule:

- any matching `deny` wins
- `approval_required` wins over `allow`
- no matching allow means denied

## 6. Filesystem Policy

First version:

```ts
type FilesystemPolicy = {
  readableRefs: string[];
  writableRefs: string[];
  forbiddenRefs: string[];
};
```

Refs should be logical, not raw paths:

```text
workspace:teamRun
workspace:agentInstance
artifact:<id>
projectWorkspace:<id>
```

Raw host paths should not be accepted in SpawnRequest.

## 7. Network Policy

First version:

```ts
type NetworkPolicy = {
  mode: "none" | "allowlist" | "open";
  allowedHosts: string[];
};
```

MVP recommendation:

- workers default to `allowlist`
- QA defaults to `none` or `allowlist`
- `open` requires explicit high-risk policy and may require human approval

## 8. Secret Policy

First version:

```ts
type SecretAccessPolicy = {
  allowedSecretRefs: string[];
  requireApproval: boolean;
};
```

Rules:

- secret refs are logical ids
- secret material is never written into ResolvedAgentSpec
- resolved specs may record which secret refs were allowed
- secret reads may require approval even if the ref is allowlisted
- denied secret access is a policy failure, not a tool error to ignore

## 9. Approval Triggers

Recommended triggers:

```ts
type ApprovalTrigger =
  | "high_risk_template"
  | "network_open"
  | "secret_access"
  | "external_write"
  | "publish_or_deploy"
  | "budget_increase"
  | "low_confidence_routing";
```

Approval requirements should be detected before execution when possible.

## 10. Spawn Policy

Template spawn policy describes what a template can theoretically spawn.

ToolPolicy spawn permission describes what this run can actually spawn.

```text
finalSpawnPolicy = template.spawnPolicy AND resolvedToolPolicy.spawn
```

Workers should default to `canSpawn: false`.

Team Orchestrators may spawn workers within:

- allowed roles
- allowed template ids
- max children
- max concurrent children
- max depth
- remaining budget

## 11. Sandbox Profile

SandboxProfile should be versioned like other specs.

First version fields:

- provider: `cube` or `local_mock`
- image/profile ref
- filesystem mount refs
- network mode
- resource limits
- env binding refs
- cleanup policy

Do not put raw secrets in sandbox profile.

## 12. Sandbox Lifecycle

Recommended lifecycle:

```text
requested -> creating -> ready -> running -> stopping -> stopped
requested -> creating -> failed
running -> failed
running -> killed
```

AgentInstance execution starts only after:

- ResolvedAgentSpec is persisted
- ResolvedToolPolicy is persisted
- sandbox is ready or marked not required

## 13. Sandbox Isolation

MVP recommendation:

- each AgentInstance gets its own mutable workspace
- TeamRun may share immutable artifact refs
- TeamRun should not share mutable working directories by default
- QA should inspect artifacts, not mutate main worker workspaces

This is stricter than necessary, but easier to reason about.

## 14. Sandbox Cleanup

Cleanup should happen when:

- AgentInstance completes
- AgentInstance is killed
- TeamRun is cancelled or expired
- lease expires and recovery chooses not to rebuild

Cleanup failures should be recorded and surfaced, but should not lose already
persisted artifacts or checkpoints.

## 15. First Implementation Options

Acceptable MVP options:

- `local_mock` sandbox that maps logical refs to controlled local directories
- CubeSandbox integration for execution when available
- adapter-backed execution that consumes ResolvedAgentSpec

Not acceptable:

- executing an AgentInstance before resolved specs are persisted
- passing unrestricted host paths from SpawnRequest into execution
- injecting all company secrets into a sandbox
- letting skill selection expand tool permissions

## 16. Audit Requirements

Persist:

- selected template revision
- selected tool policy revision
- resolved final policy artifact
- sandbox provider and sandbox ref
- approval decisions
- policy rejection reasons
- kill reasons

These records are required for debugging and governance.
