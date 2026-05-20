import { describe, expect, it, vi } from "vitest";
import type { SwarmArtifactRef } from "@paperclipai/shared";
import { swarmVisibilityService } from "./swarm-visibility.js";

const companyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const issueId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const mainTeamRunId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const qaTeamRunId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const orchestratorInstanceId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const workerInstanceId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const templateId = "11111111-1111-4111-8111-111111111111";
const templateRevisionId = "22222222-2222-4222-8222-222222222222";
const now = new Date("2026-05-21T00:00:00.000Z");

function makeArtifactRef(type: string, id: string): SwarmArtifactRef {
  return { provider: "paperclip", type, id };
}

function makeTeamRun(overrides: Record<string, unknown> = {}) {
  return {
    id: mainTeamRunId,
    companyId,
    issueId,
    kind: "main",
    attempt: 1,
    status: "qa_pending",
    orchestratorTemplateId: templateId,
    orchestratorTemplateRevisionId: templateRevisionId,
    orchestratorInstanceId,
    inputArtifactRefs: [makeArtifactRef("task-envelope", "task-1")],
    outputArtifactRefs: [makeArtifactRef("team-result", "result-1")],
    qaFeedbackRef: null,
    supersedesTeamRunId: null,
    reviewedTeamRunId: null,
    leaseToken: null,
    leaseExpiresAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeAgentInstance(overrides: Record<string, unknown> = {}) {
  return {
    id: orchestratorInstanceId,
    companyId,
    issueId,
    teamRunId: mainTeamRunId,
    parentAgentInstanceId: null,
    templateId,
    templateRevisionId,
    role: "team_orchestrator",
    status: "running",
    killReason: null,
    checkpointRef: null,
    leaseToken: null,
    leaseExpiresAt: null,
    startedAt: now,
    completedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCheckpoint(overrides: Record<string, unknown> = {}) {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    companyId,
    agentInstanceId: workerInstanceId,
    teamRunId: mainTeamRunId,
    templateRevisionId,
    toolPolicyRevisionId: "44444444-4444-4444-8444-444444444444",
    sequence: 2,
    checkpointArtifactRef: makeArtifactRef("agent-checkpoint", "checkpoint-2"),
    payload: {
      kind: "agent_checkpoint/basic",
      schemaVersion: 1,
      spec: {
        templateRevisionId,
        taskSliceSummary: "Implementation in progress",
        continuationInstruction: "Continue from tests.",
        partialOutputArtifactRefs: [],
        workspaceArtifactRefs: [],
      },
    },
    summary: "checkpoint two",
    metadata: {},
    createdAt: now,
    ...overrides,
  };
}

function makeQaDecision(overrides: Record<string, unknown> = {}) {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    companyId,
    issueId,
    qaTeamRunId,
    reviewedTeamRunId: mainTeamRunId,
    attempt: 1,
    decision: "reject",
    reasons: ["Missing tests"],
    requiredFixes: ["Add route coverage"],
    artifactRefsReviewed: [makeArtifactRef("team-result", "result-1")],
    confidence: "high",
    createdAt: now,
    ...overrides,
  };
}

describe("swarmVisibilityService", () => {
  it("builds TeamRun detail with agents, latest checkpoints, and QA decision", async () => {
    const svc = swarmVisibilityService({} as never, {
      loadTeamRunRow: vi.fn(async () => makeTeamRun() as never),
      listAgentRowsForTeamRuns: vi.fn(async () => [
        makeAgentInstance(),
        makeAgentInstance({
          id: workerInstanceId,
          parentAgentInstanceId: orchestratorInstanceId,
          role: "worker",
          status: "checkpointed",
        }),
      ] as never),
      listCheckpointRowsForAgentIds: vi.fn(async () => [
        makeCheckpoint({ sequence: 1, checkpointArtifactRef: makeArtifactRef("agent-checkpoint", "checkpoint-1") }),
        makeCheckpoint(),
      ] as never),
      listQaDecisionRowsForTeamRuns: vi.fn(async () => [makeQaDecision()] as never),
    });

    const detail = await svc.getTeamRunDetail(companyId, mainTeamRunId);

    expect(detail.teamRun.id).toBe(mainTeamRunId);
    expect(detail.orchestratorInstance?.id).toBe(orchestratorInstanceId);
    expect(detail.agentCounts).toEqual({
      total: 2,
      byStatus: { running: 1, checkpointed: 1 },
    });
    expect(detail.agentInstances.find((agent) => agent.agentInstance.id === workerInstanceId)?.checkpointCount).toBe(2);
    expect(detail.latestCheckpoints).toHaveLength(1);
    expect(detail.latestCheckpoints[0]?.sequence).toBe(2);
    expect(detail.qaDecision?.decision).toBe("reject");
  });

  it("summarizes an issue with the active retry attempt as the current main TeamRun", async () => {
    const retryTeamRunId = "66666666-6666-4666-8666-666666666666";
    const svc = swarmVisibilityService({} as never, {
      loadIssueRow: vi.fn(async () => ({ id: issueId })),
      listTeamRunRows: vi.fn(async () => [
        makeTeamRun({
          id: retryTeamRunId,
          attempt: 2,
          status: "running",
          supersedesTeamRunId: mainTeamRunId,
          orchestratorInstanceId: null,
        }),
        makeTeamRun({ status: "rejected" }),
        makeTeamRun({
          id: qaTeamRunId,
          kind: "qa",
          status: "rejected",
          reviewedTeamRunId: mainTeamRunId,
          orchestratorInstanceId: null,
        }),
      ] as never),
      listAgentRowsForTeamRuns: vi.fn(async () => []),
      listQaDecisionRowsForTeamRuns: vi.fn(async () => [makeQaDecision()] as never),
    });

    const summary = await svc.getIssueSwarmSummary(companyId, issueId);

    expect(summary.issueId).toBe(issueId);
    expect(summary.currentMainTeamRun?.teamRun.id).toBe(retryTeamRunId);
    expect(summary.currentMainTeamRun?.teamRun.attempt).toBe(2);
    expect(summary.qaDecisions).toHaveLength(1);
    expect(summary.qaDecisions[0]?.decision).toBe("reject");
  });

  it("returns 404 for agent details outside the requested company scope", async () => {
    const svc = swarmVisibilityService({} as never, {
      loadAgentRow: vi.fn(async () => null),
    });

    await expect(svc.getAgentInstanceDetail(companyId, workerInstanceId)).rejects.toMatchObject({
      status: 404,
      message: "AgentInstance not found",
    });
  });
});
