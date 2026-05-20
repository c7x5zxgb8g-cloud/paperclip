import { describe, expect, it, vi } from "vitest";
import type {
  SwarmAgentCheckpoint,
  SwarmResolvedAgentSpecEnvelope,
  SwarmResolvedToolPolicyEnvelope,
} from "@paperclipai/shared";
import { swarmAgentInstanceService, type SwarmAgentInstanceServiceDeps } from "./swarm-agent-instance.js";

const companyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const agentInstanceId = "22222222-2222-4222-8222-222222222222";
const teamRunId = "33333333-3333-4333-8333-333333333333";
const templateId = "44444444-4444-4444-8444-444444444444";
const templateRevisionId = "55555555-5555-4555-8555-555555555555";
const replacementAgentInstanceId = "66666666-6666-4666-8666-666666666666";

function makeAgentInstanceRow(overrides: Record<string, unknown> = {}) {
  return {
    id: agentInstanceId,
    companyId,
    issueId: "issue-1",
    teamRunId,
    parentAgentInstanceId: null,
    templateId,
    templateRevisionId,
    role: "worker" as const,
    status: "running" as const,
    checkpointRef: null,
    killReason: null,
    leaseToken: null,
    leaseExpiresAt: null,
    startedAt: null,
    completedAt: null,
    createdAt: new Date("2026-05-20T00:00:00.000Z"),
    updatedAt: new Date("2026-05-20T00:00:00.000Z"),
    ...overrides,
  };
}

function makeResolvedSpec(): SwarmResolvedAgentSpecEnvelope {
  return {
    kind: "resolved_agent_spec/basic",
    schemaVersion: 1,
    spec: {
      templateId,
      templateRevisionId,
      role: "worker",
      manualRef: { provider: "paperclip", type: "manual", id: "manual-1" },
      skillRefs: [],
      brainProfileRef: "brain-1",
      sandboxProfileRef: null,
      taskSlice: {
        objective: "Continue implementation",
        constraints: ["stay scoped"],
        expectedArtifacts: [{ kind: "patch", description: "Code changes" }],
      },
      contextRefs: [
        {
          provider: "paperclip",
          id: "issue-1",
          type: "issue",
          scope: { companyId, teamRunId },
        },
      ],
      outputContractRef: "contract-1",
      checkpointPolicyRef: "checkpoint-1",
    },
  };
}

function makeResolvedPolicy(overrides: Partial<SwarmResolvedToolPolicyEnvelope["spec"]["effectivePolicy"]["budgetCeilings"]> = {}): SwarmResolvedToolPolicyEnvelope {
  return {
    kind: "resolved_tool_policy/basic",
    schemaVersion: 1,
    spec: {
      sourcePolicyRevisionId: "77777777-7777-4777-8777-777777777777",
      effectivePolicy: {
        toolRules: [],
        filesystem: { readableRefs: [], writableRefs: [], forbiddenRefs: [] },
        network: { mode: "none", allowedHosts: [] },
        secrets: { allowedSecretRefs: [], requireApproval: true },
        approvals: { triggers: [] },
        spawn: {
          canSpawn: false,
          allowedRoles: [],
          maxChildren: 0,
          maxConcurrentChildren: 0,
          maxDepth: 0,
        },
        budgetCeilings: { maxToolCalls: 20, ...overrides },
      },
    },
  };
}

function makeCheckpoint(overrides: Partial<SwarmAgentCheckpoint> = {}): SwarmAgentCheckpoint {
  return {
    id: "88888888-8888-4888-8888-888888888888",
    companyId,
    agentInstanceId,
    teamRunId,
    templateRevisionId,
    toolPolicyRevisionId: "77777777-7777-4777-8777-777777777777",
    sequence: 2,
    checkpointArtifactRef: { provider: "paperclip", type: "agent-checkpoint", id: "checkpoint-ref-2" },
    payload: {
      kind: "agent_checkpoint/basic",
      schemaVersion: 1,
      spec: {
        templateRevisionId,
        taskSliceSummary: "Half done",
        continuationInstruction: "Resume from parser tests.",
        partialOutputArtifactRefs: [],
        workspaceArtifactRefs: [],
      },
    },
    summary: "checkpoint",
    metadata: {},
    createdAt: "2026-05-20T00:00:00.000Z",
    ...overrides,
  };
}

type LifecycleState = Awaited<ReturnType<NonNullable<SwarmAgentInstanceServiceDeps["loadLifecycleState"]>>>;

function makeLifecycleState(overrides: Partial<LifecycleState> = {}): LifecycleState {
  return {
    agentInstance: {
      id: agentInstanceId,
      companyId,
      issueId: "issue-1",
      teamRunId,
      parentAgentInstanceId: null,
      templateId,
      templateRevisionId,
      role: "worker" as const,
      status: "running",
      killReason: null,
      checkpointRef: null,
    },
    teamRun: { id: teamRunId, status: "running" },
    resolvedAgentSpec: {
      id: "spec-1",
      templateRevisionId,
      toolPolicyRevisionId: "77777777-7777-4777-8777-777777777777",
      spec: makeResolvedSpec(),
    },
    resolvedToolPolicy: {
      id: "policy-1",
      toolPolicyRevisionId: "77777777-7777-4777-8777-777777777777",
      policy: makeResolvedPolicy(),
    },
    latestCheckpoint: makeCheckpoint(),
    ...overrides,
  };
}

describe("swarmAgentInstanceService", () => {
  it("refuses to start until both resolved agent spec and resolved tool policy exist", async () => {
    const service = swarmAgentInstanceService({} as never, {
      loadStartState: vi.fn(async () => ({
        agentInstance: { id: agentInstanceId, companyId, status: "pending" },
        teamRun: { id: "team-run-1", status: "running" },
        resolvedAgentSpec: null,
        resolvedToolPolicy: { id: "policy-1" },
      })),
      markRunning: vi.fn(),
    });

    await expect(service.start({ companyId, agentInstanceId })).rejects.toMatchObject({
      status: 409,
      message: "AgentInstance cannot start until resolved specs are persisted",
    });
  });

  it("refuses to start when its TeamRun is no longer active", async () => {
    const service = swarmAgentInstanceService({} as never, {
      loadStartState: vi.fn(async () => ({
        agentInstance: { id: agentInstanceId, companyId, status: "pending" },
        teamRun: { id: "team-run-1", status: "cancelled" },
        resolvedAgentSpec: { id: "spec-1" },
        resolvedToolPolicy: { id: "policy-1" },
      })),
      markRunning: vi.fn(),
    });

    await expect(service.start({ companyId, agentInstanceId })).rejects.toMatchObject({
      status: 409,
      message: "AgentInstance cannot start because TeamRun is not active",
    });
  });

  it("marks an assembled pending AgentInstance as running", async () => {
    const markRunning = vi.fn(async () => ({
      id: agentInstanceId,
      companyId,
      status: "running",
    }));
    const service = swarmAgentInstanceService({} as never, {
      loadStartState: vi.fn(async () => ({
        agentInstance: { id: agentInstanceId, companyId, status: "pending" },
        teamRun: { id: "team-run-1", status: "running" },
        resolvedAgentSpec: { id: "spec-1" },
        resolvedToolPolicy: { id: "policy-1" },
      })),
      markRunning,
    });

    const result = await service.start({ companyId, agentInstanceId });

    expect(result.status).toBe("running");
    expect(markRunning).toHaveBeenCalledWith({ companyId, agentInstanceId });
  });

  it("kills a running AgentInstance with a reason", async () => {
    const markKilled = vi.fn(async () => ({
      id: agentInstanceId,
      companyId,
      status: "killed",
      killReason: "stuck",
    }));
    const service = swarmAgentInstanceService({} as never, {
      loadLifecycleState: vi.fn(async () => makeLifecycleState()),
      markKilled,
    });

    const result = await service.kill({ companyId, agentInstanceId, reason: "stuck" });

    expect(result.status).toBe("killed");
    expect(result.killReason).toBe("stuck");
    expect(markKilled).toHaveBeenCalledWith({
      companyId,
      agentInstanceId,
      reason: "stuck",
      fromStatus: "running",
    });
  });

  it("rejects rebuild without a latest checkpoint", async () => {
    const service = swarmAgentInstanceService({} as never, {
      loadLifecycleState: vi.fn(async () => makeLifecycleState({ latestCheckpoint: null })),
      markKilled: vi.fn(),
    });

    await expect(service.rebuildFromLatestCheckpoint({
      companyId,
      agentInstanceId,
      killReason: "stuck",
    })).rejects.toMatchObject({
      status: 409,
      message: "AgentInstance cannot rebuild without a checkpoint",
    });
  });

  it("denies rebuild when requested budget exceeds the resolved policy", async () => {
    const service = swarmAgentInstanceService({} as never, {
      loadLifecycleState: vi.fn(async () => makeLifecycleState()),
      markKilled: vi.fn(),
    });

    await expect(service.rebuildFromLatestCheckpoint({
      companyId,
      agentInstanceId,
      killReason: "budget_exceeded",
      requestedBudget: { maxToolCalls: 21 },
    })).rejects.toMatchObject({
      status: 422,
      message: "Requested rebuild budget exceeds policy ceilings",
    });
  });

  it("kills the old AgentInstance and creates a replacement from the latest checkpoint", async () => {
    const rebuildAtomically = vi.fn(async () => ({
      killedAgentInstance: makeAgentInstanceRow({ status: "killed" as const, killReason: "stuck" }),
      replacementAgentInstance: makeAgentInstanceRow({
        id: replacementAgentInstanceId,
        status: "pending" as const,
        checkpointRef: "checkpoint-ref-2",
      }),
    }));
    const service = swarmAgentInstanceService({} as never, {
      loadLifecycleState: vi.fn(async () => makeLifecycleState()),
      rebuildAtomically,
    });

    const result = await service.rebuildFromLatestCheckpoint({
      companyId,
      agentInstanceId,
      killReason: "stuck",
      requestedBudget: { maxToolCalls: 10 },
    });

    expect(result.killedAgentInstance.status).toBe("killed");
    expect(result.replacementAgentInstance.id).toBe(replacementAgentInstanceId);
    expect(rebuildAtomically).toHaveBeenCalledWith(expect.objectContaining({
      companyId,
      agentInstanceId,
      killReason: "stuck",
      requestedBudget: { maxToolCalls: 10 },
    }), expect.objectContaining({
      latestCheckpoint: expect.objectContaining({
        id: "88888888-8888-4888-8888-888888888888",
        sequence: 2,
      }),
      resolvedToolPolicy: expect.objectContaining({
        policy: expect.objectContaining({
          spec: expect.objectContaining({
            effectivePolicy: expect.any(Object),
          }),
        }),
      }),
    }));
  });

  it("keeps the old AgentInstance untouched when atomic rebuild creation fails", async () => {
    const markKilled = vi.fn();
    const rebuildAtomically = vi.fn(async () => {
      throw new Error("replacement insert failed");
    });
    const service = swarmAgentInstanceService({} as never, {
      loadLifecycleState: vi.fn(async () => makeLifecycleState()),
      markKilled,
      rebuildAtomically,
    });

    await expect(service.rebuildFromLatestCheckpoint({
      companyId,
      agentInstanceId,
      killReason: "stuck",
    })).rejects.toThrow("replacement insert failed");

    expect(markKilled).not.toHaveBeenCalled();
  });

  it("rebuilds from the transaction-latest checkpoint and narrows replacement budget", async () => {
    const insertedValues: unknown[] = [];
    const execute = vi.fn();
    const latestCheckpoint = makeCheckpoint({
      id: "99999999-9999-4999-8999-999999999999",
      sequence: 3,
      checkpointArtifactRef: { provider: "paperclip", type: "agent-checkpoint", id: "checkpoint-ref-3" },
    });
    const replacement = makeAgentInstanceRow({
      id: replacementAgentInstanceId,
      status: "pending" as const,
      checkpointRef: "checkpoint-ref-3",
    });
    const tx = {
      execute,
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            orderBy: vi.fn(() => ({
              then: (resolve: (rows: unknown[]) => unknown) =>
                Promise.resolve([{
                  ...latestCheckpoint,
                  createdAt: new Date(latestCheckpoint.createdAt),
                }]).then(resolve),
            })),
          })),
        })),
      })),
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(() => ({
            returning: vi.fn(async () => [
              makeAgentInstanceRow({ status: "killed" as const, killReason: "stuck" }),
            ]),
          })),
        })),
      })),
      insert: vi.fn(() => ({
        values: vi.fn((value: unknown) => {
          insertedValues.push(value);
          if (insertedValues.length === 1) {
            return { returning: vi.fn(async () => [replacement]) };
          }
          return Promise.resolve();
        }),
      })),
    };
    const db = {
      transaction: vi.fn(async (callback: (transaction: typeof tx) => unknown) => callback(tx)),
    };
    const service = swarmAgentInstanceService(db as never, {
      loadLifecycleState: vi.fn(async () => makeLifecycleState({
        latestCheckpoint: makeCheckpoint({ sequence: 2 }),
      })),
    });

    const result = await service.rebuildFromLatestCheckpoint({
      companyId,
      agentInstanceId,
      killReason: "stuck",
      requestedBudget: { maxToolCalls: 10 },
    });

    expect(execute).toHaveBeenCalled();
    expect(result.replacementAgentInstance.checkpointRef).toBe("checkpoint-ref-3");
    expect(insertedValues[1]).toMatchObject({
      agentInstanceId: replacementAgentInstanceId,
      spec: {
        spec: {
          checkpointRef: "checkpoint-ref-3",
          metadata: {
            sourceCheckpointSequence: 3,
          },
        },
      },
    });
    expect(insertedValues[2]).toMatchObject({
      agentInstanceId: replacementAgentInstanceId,
      policy: {
        spec: {
          requestedBudget: { maxToolCalls: 10 },
          effectivePolicy: {
            budgetCeilings: {
              maxToolCalls: 10,
            },
          },
        },
      },
    });
  });
});
