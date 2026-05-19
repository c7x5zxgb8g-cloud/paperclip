import { describe, expect, it } from "vitest";
import type {
  SwarmAgentTemplateRevisionSpecEnvelope,
  SwarmRequestedBudget,
  SwarmToolPolicyRevision,
} from "@paperclipai/shared";
import { resolveSwarmToolPolicy } from "./swarm-policy-resolver.js";

const templateSpec: SwarmAgentTemplateRevisionSpecEnvelope = {
  kind: "agent_template/basic",
  schemaVersion: 1,
  spec: {
    manualRef: { provider: "paperclip", type: "manual", id: "manual-1" },
    skillRefs: [],
    brainProfileRef: "brain-1",
    toolPolicyProfileRef: "policy-1",
    sandboxProfileRef: "sandbox-1",
    allowedContextRefTypes: ["issue", "artifact"],
    spawnPolicy: {
      canSpawn: true,
      allowedRoles: ["worker"],
      allowedTemplateIds: ["11111111-1111-4111-8111-111111111111"],
      maxChildren: 2,
      maxConcurrentChildren: 1,
      maxDepth: 1,
    },
    outputContractRef: "output-1",
    checkpointPolicyRef: "checkpoint-1",
  },
};

const policyRevision: SwarmToolPolicyRevision = {
  id: "22222222-2222-4222-8222-222222222222",
  companyId: "33333333-3333-4333-8333-333333333333",
  profileId: "44444444-4444-4444-8444-444444444444",
  revision: 3,
  contentHash: "policy-hash",
  status: "active",
  createdAt: "2026-05-19T00:00:00.000Z",
  updatedAt: "2026-05-19T00:00:00.000Z",
  policy: {
    kind: "tool_policy/basic",
    schemaVersion: 1,
    spec: {
      toolRules: [
        { toolId: "paperclip.issue.read", mode: "allow" },
        { toolId: "paperclip.agent.spawn", mode: "allow" },
      ],
      filesystem: {
        readableRefs: ["workspace:teamRun", "artifact:*"],
        writableRefs: ["workspace:agentInstance"],
        forbiddenRefs: ["host:/"],
      },
      network: { mode: "allowlist", allowedHosts: ["api.internal.test"] },
      secrets: { allowedSecretRefs: ["secret:team"], requireApproval: true },
      approvals: { triggers: ["secret_access"] },
      spawn: {
        canSpawn: true,
        allowedRoles: ["worker", "qa_worker"],
        allowedTemplateIds: [
          "11111111-1111-4111-8111-111111111111",
          "55555555-5555-4555-8555-555555555555",
        ],
        maxChildren: 8,
        maxConcurrentChildren: 3,
        maxDepth: 3,
      },
      budgetCeilings: {
        maxToolCalls: 100,
        maxWallClockMs: 60_000,
        maxCostCents: 500,
        maxTokens: 10_000,
      },
    },
  },
};

describe("resolveSwarmToolPolicy", () => {
  it("intersects template and policy spawn permissions without widening", () => {
    const resolved = resolveSwarmToolPolicy({
      policyRevision,
      templateSpec,
    });

    expect(resolved.kind).toBe("resolved_tool_policy/basic");
    expect(resolved.spec.effectivePolicy.spawn).toEqual({
      canSpawn: true,
      allowedRoles: ["worker"],
      allowedTemplateIds: ["11111111-1111-4111-8111-111111111111"],
      maxChildren: 2,
      maxConcurrentChildren: 1,
      maxDepth: 1,
    });
  });

  it("caps requested budget at the active policy ceiling", () => {
    const requestedBudget: SwarmRequestedBudget = {
      maxToolCalls: 150,
      maxWallClockMs: 30_000,
      maxCostCents: 200,
      maxTokens: 20_000,
    };

    const resolved = resolveSwarmToolPolicy({
      policyRevision,
      templateSpec,
      requestedBudget,
    });

    expect(resolved.spec.effectivePolicy.budgetCeilings).toEqual({
      maxToolCalls: 100,
      maxWallClockMs: 30_000,
      maxCostCents: 200,
      maxTokens: 10_000,
    });
  });
});
