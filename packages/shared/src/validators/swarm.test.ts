import { describe, expect, it } from "vitest";
import {
  agentCheckpointPayloadEnvelopeSchema,
  agentTemplateRevisionSpecSchema,
  qaDecisionInputSchema,
  swarmAgentKillReasonSchema,
  spawnRequestSchema,
  toolPolicyRevisionSpecSchema,
} from "./swarm.js";

const uuid = "11111111-1111-4111-8111-111111111111";

describe("swarm validators", () => {
  it("accepts the basic agent template revision envelope with fixed skills", () => {
    const parsed = agentTemplateRevisionSpecSchema.parse({
      kind: "agent_template/basic",
      schemaVersion: 1,
      spec: {
        manualRef: { provider: "paperclip", type: "artifact", id: "manual-main-team" },
        skillRefs: [
          { provider: "paperclip", id: "planning-and-task-breakdown", version: "1" },
          { provider: "codex", id: "test-driven-development", digest: "sha256:test" },
        ],
        brainProfileRef: "brain:default",
        toolPolicyProfileRef: "policy:main-team",
        sandboxProfileRef: null,
        allowedContextRefTypes: ["issue", "comment", "artifact"],
        spawnPolicy: {
          canSpawn: true,
          allowedRoles: ["worker"],
          maxChildren: 8,
          maxConcurrentChildren: 3,
          maxDepth: 1,
        },
        outputContractRef: "contract:team-result",
        checkpointPolicyRef: "checkpoint:default",
      },
    });

    expect(parsed.spec.skillRefs).toHaveLength(2);
    expect(parsed.spec.spawnPolicy.canSpawn).toBe(true);
  });

  it("rejects optional skill injection in the first template spec", () => {
    expect(() =>
      agentTemplateRevisionSpecSchema.parse({
        kind: "agent_template/basic",
        schemaVersion: 1,
        spec: {
          manualRef: { provider: "paperclip", type: "artifact", id: "manual-worker" },
          skillRefs: [{ provider: "paperclip", id: "frontend-ui-engineering" }],
          optionalSkillRefs: [{ provider: "plugin", id: "unreviewed-dynamic-skill" }],
          brainProfileRef: "brain:default",
          toolPolicyProfileRef: "policy:worker",
          sandboxProfileRef: "sandbox:local",
          allowedContextRefTypes: ["issue"],
          spawnPolicy: {
            canSpawn: false,
            allowedRoles: [],
            maxChildren: 0,
            maxConcurrentChildren: 0,
            maxDepth: 0,
          },
          outputContractRef: "contract:artifact",
          checkpointPolicyRef: "checkpoint:default",
        },
      }),
    ).toThrow();
  });

  it("accepts the basic tool policy envelope and reserved conditions", () => {
    const parsed = toolPolicyRevisionSpecSchema.parse({
      kind: "tool_policy/basic",
      schemaVersion: 1,
      spec: {
        toolRules: [
          { toolId: "paperclip.issue.read", mode: "allow" },
          {
            toolId: "network.fetch",
            mode: "approval_required",
            constraints: { reason: "external research" },
            condition: { kind: "reserved", expression: "future" },
          },
        ],
        filesystem: {
          readableRefs: ["workspace:agentInstance"],
          writableRefs: ["workspace:agentInstance"],
          forbiddenRefs: ["host:/"],
        },
        network: { mode: "allowlist", allowedHosts: ["api.github.com"] },
        secrets: { allowedSecretRefs: [], requireApproval: true },
        approvals: { triggers: ["network_open", "secret_access"] },
        spawn: {
          canSpawn: false,
          allowedRoles: [],
          maxChildren: 0,
          maxConcurrentChildren: 0,
          maxDepth: 0,
        },
        budgetCeilings: { maxToolCalls: 20, maxWallClockMs: 600000 },
      },
    });

    expect(parsed.spec.toolRules[1]?.mode).toBe("approval_required");
  });

  it("rejects SpawnRequest attempts to set raw tool permissions or sandbox mounts", () => {
    expect(() =>
      spawnRequestSchema.parse({
        teamRunId: uuid,
        templateId: uuid,
        role: "worker",
        taskSlice: {
          objective: "Implement the test",
          constraints: [],
          expectedArtifacts: [{ kind: "patch", description: "Code patch" }],
        },
        contextRefs: [{ provider: "paperclip", id: uuid, type: "issue", scope: { companyId: uuid } }],
        toolRules: [{ toolId: "secret.read", mode: "allow" }],
        sandboxMounts: ["/"],
      }),
    ).toThrow();
  });

  it("accepts versioned checkpoint payloads and known kill reasons", () => {
    const parsed = agentCheckpointPayloadEnvelopeSchema.parse({
      kind: "agent_checkpoint/basic",
      schemaVersion: 1,
      spec: {
        templateRevisionId: uuid,
        taskSliceSummary: "Implemented the parser and left one failing edge case.",
        continuationInstruction: "Resume by fixing the escaped-quote parser branch.",
        partialOutputArtifactRefs: [
          { provider: "paperclip", type: "patch", id: "artifact-1" },
        ],
        workspaceArtifactRefs: [],
        consumedBudget: { maxToolCalls: 12 },
      },
    });

    expect(parsed.spec.partialOutputArtifactRefs).toHaveLength(1);
    expect(swarmAgentKillReasonSchema.parse("stuck")).toBe("stuck");
  });

  it("validates structured QA decisions", () => {
    const parsed = qaDecisionInputSchema.parse({
      decision: "reject",
      reasons: ["The result missed the migration."],
      requiredFixes: ["Add the database migration."],
      artifactRefsReviewed: [{ provider: "paperclip", type: "team-result", id: "result-1" }],
      confidence: "high",
    });

    expect(parsed.decision).toBe("reject");
    expect(() => qaDecisionInputSchema.parse({
      ...parsed,
      confidence: "certain",
    })).toThrow();
  });
});
