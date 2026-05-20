import { describe, expect, it, vi } from "vitest";
import type {
  SpawnRequest,
  SwarmAgentTemplate,
  SwarmAgentTemplateRevision,
  SwarmQaDecisionInput,
  SwarmQaDecisionRecord,
  SwarmTeamRun,
} from "@paperclipai/shared";
import { swarmQaService } from "./swarm-qa.js";

const companyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const issueId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const mainTeamRunId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const qaTeamRunId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const qaTemplateId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const qaTemplateRevisionId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const qaOrchestratorInstanceId = "11111111-1111-4111-8111-111111111111";
const retryTeamRunId = "22222222-2222-4222-8222-222222222222";
const mainOrchestratorTemplateId = "33333333-3333-4333-8333-333333333333";

function makeTeamRun(overrides: Partial<SwarmTeamRun> = {}): SwarmTeamRun {
  return {
    id: mainTeamRunId,
    companyId,
    issueId,
    kind: "main",
    attempt: 1,
    status: "result_produced",
    orchestratorTemplateId: mainOrchestratorTemplateId,
    orchestratorTemplateRevisionId: "44444444-4444-4444-8444-444444444444",
    orchestratorInstanceId: "55555555-5555-4555-8555-555555555555",
    inputArtifactRefs: [{ provider: "paperclip", type: "task-envelope", id: "task-1" }],
    outputArtifactRefs: [{ provider: "paperclip", type: "team-result", id: "result-1" }],
    qaFeedbackRef: null,
    supersedesTeamRunId: null,
    reviewedTeamRunId: null,
    ...overrides,
  };
}

function makeQaTeamRun(overrides: Partial<SwarmTeamRun> = {}): SwarmTeamRun {
  return makeTeamRun({
    id: qaTeamRunId,
    kind: "qa",
    status: "running",
    orchestratorTemplateId: qaTemplateId,
    orchestratorTemplateRevisionId: qaTemplateRevisionId,
    orchestratorInstanceId: qaOrchestratorInstanceId,
    inputArtifactRefs: [{ provider: "paperclip", type: "team-result", id: "result-1" }],
    outputArtifactRefs: [],
    reviewedTeamRunId: mainTeamRunId,
    ...overrides,
  });
}

function makeQaTemplate(role: SwarmAgentTemplate["role"] = "qa_orchestrator"): SwarmAgentTemplate {
  return {
    id: qaTemplateId,
    companyId,
    key: "qa-team-orchestrator",
    role,
    name: "QA Team Orchestrator",
    description: "Reviews one TeamRun result",
    visibility: "company",
    riskLevel: "medium",
    status: "active",
    activeRevisionId: qaTemplateRevisionId,
  };
}

function makeQaTemplateRevision(): SwarmAgentTemplateRevision {
  return {
    id: qaTemplateRevisionId,
    companyId,
    templateId: qaTemplateId,
    revision: 1,
    contentHash: "qa-template-hash",
    status: "active",
    createdAt: "2026-05-20T00:00:00.000Z",
    updatedAt: "2026-05-20T00:00:00.000Z",
    spec: {
      kind: "agent_template/basic",
      schemaVersion: 1,
      spec: {
        manualRef: { provider: "paperclip", type: "manual", id: "qa-manual" },
        skillRefs: [],
        brainProfileRef: "brain:qa",
        toolPolicyProfileRef: "policy:qa-basic",
        sandboxProfileRef: null,
        allowedContextRefTypes: ["artifact", "issue"],
        spawnPolicy: {
          canSpawn: true,
          allowedRoles: ["qa_worker"],
          maxChildren: 2,
          maxConcurrentChildren: 1,
          maxDepth: 1,
        },
        outputContractRef: "qa-decision",
        checkpointPolicyRef: "checkpoint:qa",
      },
    },
  };
}

function makeTaskSlice(): SpawnRequest["taskSlice"] {
  return {
    objective: "Review the main TeamRun result",
    constraints: ["Inspect artifacts only"],
    expectedArtifacts: [{ kind: "qa-decision", description: "Structured QA decision" }],
  };
}

function makeContextRefs(): SpawnRequest["contextRefs"] {
  return [
    {
      provider: "paperclip",
      id: issueId,
      type: "issue",
      scope: { companyId },
    },
  ];
}

function makeDecision(overrides: Partial<SwarmQaDecisionInput> = {}): SwarmQaDecisionInput {
  return {
    decision: "accept",
    reasons: ["Result satisfies the contract."],
    requiredFixes: [],
    artifactRefsReviewed: [{ provider: "paperclip", type: "team-result", id: "result-1" }],
    confidence: "high",
    ...overrides,
  };
}

function makeDecisionRecord(overrides: Partial<SwarmQaDecisionRecord> = {}): SwarmQaDecisionRecord {
  return {
    id: "66666666-6666-4666-8666-666666666666",
    companyId,
    issueId,
    qaTeamRunId,
    reviewedTeamRunId: mainTeamRunId,
    attempt: 1,
    decision: "accept",
    reasons: ["Result satisfies the contract."],
    requiredFixes: [],
    artifactRefsReviewed: [{ provider: "paperclip", type: "team-result", id: "result-1" }],
    confidence: "high",
    createdAt: "2026-05-20T00:00:00.000Z",
    ...overrides,
  };
}

function makeDeps(overrides: Record<string, unknown> = {}) {
  return {
    loadTeamRun: vi.fn(async (_companyId: string, teamRunId: string) =>
      teamRunId === qaTeamRunId
        ? makeQaTeamRun()
        : makeTeamRun(),
    ),
    loadQaTeamRunForReviewed: vi.fn(async () => null),
    loadQaReviewState: vi.fn(async () => ({
      qaTeamRun: makeQaTeamRun(),
      reviewedTeamRun: makeTeamRun({ status: "qa_pending" }),
      existingDecision: null,
    })),
    getTemplateWithActiveRevision: vi.fn(async () => ({
      template: makeQaTemplate(),
      revision: makeQaTemplateRevision(),
    })),
    createQaTeamRunRecord: vi.fn(async () => makeQaTeamRun({
      status: "assembling",
      orchestratorInstanceId: null,
    })),
    transitionTeamRunStatusRecord: vi.fn(async (
      _companyId: string,
      teamRunId: string,
      _from: SwarmTeamRun["status"],
      status: SwarmTeamRun["status"],
      patch: Partial<SwarmTeamRun> = {},
    ) => ({
      ...(teamRunId === qaTeamRunId ? makeQaTeamRun() : makeTeamRun()),
      ...patch,
      id: teamRunId,
      status,
    })),
    assembleAgent: vi.fn(async (_companyId: string, request: SpawnRequest) => ({
      agentInstance: {
        id: qaOrchestratorInstanceId,
        companyId,
        issueId,
        teamRunId: request.teamRunId,
        parentAgentInstanceId: request.parentAgentInstanceId ?? null,
        templateId: request.templateId,
        templateRevisionId: request.templateRevisionId ?? qaTemplateRevisionId,
        role: request.role,
        status: "pending" as const,
      },
    })),
    createQaDecisionRecord: vi.fn(async (_input: unknown) => makeDecisionRecord()),
    markIssueAccepted: vi.fn(async () => undefined),
    markIssueBlocked: vi.fn(async () => undefined),
    createRetryMainTeamRun: vi.fn(async () => ({ teamRun: makeTeamRun({ id: retryTeamRunId, attempt: 2 }) })),
    logSwarmActivity: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("swarmQaService", () => {
  it("creates one QA TeamRun for a produced main result and moves the main run to qa_pending", async () => {
    const deps = makeDeps();
    const service = swarmQaService({} as never, deps as never);

    const result = await service.createQaTeamRun({
      companyId,
      reviewedTeamRunId: mainTeamRunId,
      qaOrchestratorTemplateId: qaTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
    });

    expect(result.qaTeamRun.status).toBe("running");
    expect(result.reviewedTeamRun.status).toBe("qa_pending");
    expect(deps.createQaTeamRunRecord).toHaveBeenCalledWith(expect.objectContaining({
      companyId,
      issueId,
      attempt: 1,
      status: "assembling",
      reviewedTeamRunId: mainTeamRunId,
      inputArtifactRefs: [{ provider: "paperclip", type: "team-result", id: "result-1" }],
    }));
    expect(deps.assembleAgent).toHaveBeenCalledWith(companyId, expect.objectContaining({
      teamRunId: qaTeamRunId,
      templateId: qaTemplateId,
      templateRevisionId: qaTemplateRevisionId,
      role: "qa_orchestrator",
      contextRefs: expect.arrayContaining([
        expect.objectContaining({ scope: expect.objectContaining({ teamRunId: qaTeamRunId }) }),
      ]),
    }));
    expect(deps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(
      companyId,
      mainTeamRunId,
      "result_produced",
      "qa_pending",
    );
    expect(deps.logSwarmActivity).toHaveBeenCalledWith(expect.objectContaining({
      companyId,
      issueId,
      action: "issue.swarm_qa_started",
      details: expect.objectContaining({
        teamRunId: mainTeamRunId,
        qaTeamRunId,
        attempt: 1,
        mainStatus: "qa_pending",
        qaStatus: "running",
        qaOrchestratorInstanceId,
      }),
    }));
  });

  it("rejects duplicate QA TeamRuns for one main result", async () => {
    const service = swarmQaService({} as never, makeDeps({
      loadQaTeamRunForReviewed: vi.fn(async () => makeQaTeamRun()),
    }) as never);

    await expect(service.createQaTeamRun({
      companyId,
      reviewedTeamRunId: mainTeamRunId,
      qaOrchestratorTemplateId: qaTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
    })).rejects.toMatchObject({
      status: 409,
      message: "Main TeamRun already has a QA TeamRun",
    });
  });

  it("records QA acceptance, accepts both TeamRuns, and marks the issue done through the injected completion hook", async () => {
    const deps = makeDeps();
    const service = swarmQaService({} as never, deps as never);

    const result = await service.recordDecision({
      companyId,
      qaTeamRunId,
      decision: makeDecision(),
    });

    expect(result.decision.decision).toBe("accept");
    expect(result.reviewedTeamRun.status).toBe("accepted");
    expect(result.qaTeamRun.status).toBe("accepted");
    expect(deps.markIssueAccepted).toHaveBeenCalledWith(companyId, issueId);
    expect(deps.createRetryMainTeamRun).not.toHaveBeenCalled();
    expect(deps.logSwarmActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "issue.swarm_qa_decision_recorded",
      details: expect.objectContaining({
        teamRunId: mainTeamRunId,
        qaTeamRunId,
        decision: "accept",
        confidence: "high",
        mainStatus: "accepted",
        qaStatus: "accepted",
      }),
    }));
  });

  it("returns the QA decision result even when swarm activity logging fails", async () => {
    const deps = makeDeps({
      logSwarmActivity: vi.fn(async () => {
        throw new Error("activity unavailable");
      }),
    });
    const service = swarmQaService({} as never, deps as never);

    const result = await service.recordDecision({
      companyId,
      qaTeamRunId,
      decision: makeDecision(),
    });

    expect(result.decision.decision).toBe("accept");
    expect(result.reviewedTeamRun.status).toBe("accepted");
    expect(deps.logSwarmActivity).toHaveBeenCalledTimes(1);
  });

  it("requires retry TeamRun input when the first QA attempt rejects", async () => {
    const service = swarmQaService({} as never, makeDeps() as never);

    await expect(service.recordDecision({
      companyId,
      qaTeamRunId,
      decision: makeDecision({ decision: "reject", requiredFixes: ["Fix failing tests"] }),
    })).rejects.toMatchObject({
      status: 422,
      message: "Rejecting the first QA attempt requires retry TeamRun input",
    });
  });

  it("records first rejection and creates main attempt 2 with QA feedback", async () => {
    const deps = makeDeps({
      createQaDecisionRecord: vi.fn(async () => makeDecisionRecord({
        decision: "reject",
        requiredFixes: ["Fix failing tests"],
      })),
    });
    const service = swarmQaService({} as never, deps as never);

    const result = await service.recordDecision({
      companyId,
      qaTeamRunId,
      decision: makeDecision({ decision: "reject", requiredFixes: ["Fix failing tests"] }),
      retryMainTeamRun: {
        orchestratorTemplateId: mainOrchestratorTemplateId,
        taskSlice: makeTaskSlice(),
        contextRefs: makeContextRefs(),
      },
    });

    expect(result.reviewedTeamRun.status).toBe("rejected");
    expect(result.qaTeamRun.status).toBe("rejected");
    expect(deps.createRetryMainTeamRun).toHaveBeenCalledWith(expect.objectContaining({
      companyId,
      issueId,
      attempt: 2,
      supersedesTeamRunId: mainTeamRunId,
      qaFeedbackRef: expect.objectContaining({
        type: "qa-decision",
        id: "66666666-6666-4666-8666-666666666666",
      }),
      fallbackInputArtifactRefs: [
        { provider: "paperclip", type: "task-envelope", id: "task-1" },
        { provider: "paperclip", type: "team-result", id: "result-1" },
      ],
    }));
    expect(deps.logSwarmActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "issue.swarm_qa_decision_recorded",
      details: expect.objectContaining({
        decision: "reject",
        requiredFixes: ["Fix failing tests"],
        retryTeamRunId,
      }),
    }));
  });

  it("escalates after the second QA rejection without creating attempt 3", async () => {
    const deps = makeDeps({
      loadQaReviewState: vi.fn(async () => ({
        qaTeamRun: makeQaTeamRun({ attempt: 2 }),
        reviewedTeamRun: makeTeamRun({ attempt: 2, status: "qa_pending" }),
        existingDecision: null,
      })),
      createQaDecisionRecord: vi.fn(async () => makeDecisionRecord({
        attempt: 2,
        decision: "reject",
        requiredFixes: ["Still missing acceptance criteria"],
      })),
    });
    const service = swarmQaService({} as never, deps as never);

    const result = await service.recordDecision({
      companyId,
      qaTeamRunId,
      decision: makeDecision({ decision: "reject", requiredFixes: ["Still missing acceptance criteria"] }),
    });

    expect(result.reviewedTeamRun.status).toBe("escalated");
    expect(result.qaTeamRun.status).toBe("rejected");
    expect(deps.markIssueBlocked).toHaveBeenCalledWith(companyId, issueId);
    expect(deps.createRetryMainTeamRun).not.toHaveBeenCalled();
    expect(deps.logSwarmActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "issue.swarm_qa_decision_recorded",
      details: expect.objectContaining({
        decision: "reject",
        requiredFixes: ["Still missing acceptance criteria"],
        mainStatus: "escalated",
        qaStatus: "rejected",
        retryTeamRunId: null,
      }),
    }));
  });

  it("rejects recording a second QA decision for the same QA TeamRun", async () => {
    const service = swarmQaService({} as never, makeDeps({
      loadQaReviewState: vi.fn(async () => ({
        qaTeamRun: makeQaTeamRun(),
        reviewedTeamRun: makeTeamRun({ status: "qa_pending" }),
        existingDecision: makeDecisionRecord(),
      })),
    }) as never);

    await expect(service.recordDecision({
      companyId,
      qaTeamRunId,
      decision: makeDecision(),
    })).rejects.toMatchObject({
      status: 409,
      message: "QA decision already recorded",
    });
  });
});
