import { describe, expect, it, vi } from "vitest";
import type {
  SwarmAgentCheckpoint,
  SwarmAgentCheckpointPayloadEnvelope,
  SwarmArtifactRef,
} from "@paperclipai/shared";
import { swarmCheckpointService } from "./swarm-checkpoint.js";

const companyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const agentInstanceId = "22222222-2222-4222-8222-222222222222";
const teamRunId = "33333333-3333-4333-8333-333333333333";
const templateRevisionId = "44444444-4444-4444-8444-444444444444";
const toolPolicyRevisionId = "55555555-5555-4555-8555-555555555555";

const checkpointArtifactRef: SwarmArtifactRef = {
  provider: "paperclip",
  type: "agent-checkpoint",
  id: "checkpoint-artifact-1",
};

function makePayload(): SwarmAgentCheckpointPayloadEnvelope {
  return {
    kind: "agent_checkpoint/basic",
    schemaVersion: 1,
    spec: {
      templateRevisionId,
      taskSliceSummary: "Built most of the parser.",
      continuationInstruction: "Resume at the escaped-quote branch.",
      partialOutputArtifactRefs: [],
      workspaceArtifactRefs: [],
    },
  };
}

function makeCheckpoint(overrides: Partial<SwarmAgentCheckpoint> = {}): SwarmAgentCheckpoint {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    companyId,
    agentInstanceId,
    teamRunId,
    templateRevisionId,
    toolPolicyRevisionId,
    sequence: 1,
    checkpointArtifactRef,
    payload: makePayload(),
    summary: "Parser checkpoint",
    metadata: {},
    createdAt: "2026-05-20T00:00:00.000Z",
    ...overrides,
  };
}

function makeAppendState(overrides: Record<string, unknown> = {}) {
  return {
    agentInstance: {
      id: agentInstanceId,
      companyId,
      teamRunId,
      templateRevisionId,
      status: "running",
    },
    teamRun: { id: teamRunId, companyId, status: "running" },
    resolvedAgentSpec: {
      id: "spec-1",
      templateRevisionId,
      toolPolicyRevisionId,
    },
    resolvedToolPolicy: {
      id: "policy-1",
      toolPolicyRevisionId,
    },
    latestCheckpoint: null,
    ...overrides,
  };
}

describe("swarmCheckpointService", () => {
  it("appends checkpoints with the next sequence number", async () => {
    const createCheckpointRecord = vi.fn(async (input) => makeCheckpoint({
      sequence: input.sequence,
      summary: input.summary,
    }));
    const service = swarmCheckpointService({} as never, {
      loadAppendState: vi.fn(async () => makeAppendState({
        latestCheckpoint: makeCheckpoint({ sequence: 2 }),
      })),
      createCheckpointRecord,
    });

    const result = await service.appendCheckpoint({
      companyId,
      agentInstanceId,
      checkpointArtifactRef,
      payload: makePayload(),
      summary: "new checkpoint",
    });

    expect(result.sequence).toBe(3);
    expect(result.summary).toBe("new checkpoint");
    expect(createCheckpointRecord).toHaveBeenCalledWith(expect.objectContaining({
      companyId,
      agentInstanceId,
      teamRunId,
      templateRevisionId,
      toolPolicyRevisionId,
      sequence: 3,
    }));
  });

  it("rejects checkpoints for inactive AgentInstances", async () => {
    const service = swarmCheckpointService({} as never, {
      loadAppendState: vi.fn(async () => makeAppendState({
        agentInstance: {
          id: agentInstanceId,
          companyId,
          teamRunId,
          templateRevisionId,
          status: "completed",
        },
      })),
      createCheckpointRecord: vi.fn(),
    });

    await expect(service.appendCheckpoint({
      companyId,
      agentInstanceId,
      checkpointArtifactRef,
      payload: makePayload(),
    })).rejects.toMatchObject({
      status: 409,
      message: "AgentInstance is not checkpointable",
    });
  });

  it("rejects checkpoint payloads that do not match the AgentInstance template revision", async () => {
    const payload = makePayload();
    payload.spec.templateRevisionId = "77777777-7777-4777-8777-777777777777";
    const service = swarmCheckpointService({} as never, {
      loadAppendState: vi.fn(async () => makeAppendState()),
      createCheckpointRecord: vi.fn(),
    });

    await expect(service.appendCheckpoint({
      companyId,
      agentInstanceId,
      checkpointArtifactRef,
      payload,
    })).rejects.toMatchObject({
      status: 422,
      message: "Checkpoint payload template revision does not match AgentInstance",
    });
  });

  it("returns the latest checkpoint from its store dependency", async () => {
    const latest = makeCheckpoint({ sequence: 5 });
    const getLatestCheckpoint = vi.fn(async () => latest);
    const service = swarmCheckpointService({} as never, { getLatestCheckpoint });

    await expect(service.getLatestCheckpoint({ companyId, agentInstanceId })).resolves.toEqual(latest);
    expect(getLatestCheckpoint).toHaveBeenCalledWith({ companyId, agentInstanceId });
  });
});
