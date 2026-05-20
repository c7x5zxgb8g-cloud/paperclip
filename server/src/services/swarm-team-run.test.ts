import { describe, expect, it, vi } from "vitest";
import type {
  SpawnRequest,
  SwarmAgentTemplate,
  SwarmAgentTemplateRevision,
  SwarmArtifactRef,
  SwarmTeamRun,
} from "@paperclipai/shared";
import { swarmTeamRunService } from "./swarm-team-run.js";

const companyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const issueId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const teamRunId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const orchestratorTemplateId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const orchestratorTemplateRevisionId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const orchestratorInstanceId = "11111111-1111-4111-8111-111111111111";
const workerTemplateId = "22222222-2222-4222-8222-222222222222";
const workerInstanceId = "33333333-3333-4333-8333-333333333333";
const supersededTeamRunId = "44444444-4444-4444-8444-444444444444";

function makeTeamRun(overrides: Partial<SwarmTeamRun> = {}): SwarmTeamRun {
  return {
    id: teamRunId,
    companyId,
    issueId,
    kind: "main",
    attempt: 1,
    status: "running",
    orchestratorTemplateId,
    orchestratorTemplateRevisionId,
    orchestratorInstanceId,
    inputArtifactRefs: [],
    outputArtifactRefs: [],
    qaFeedbackRef: null,
    supersedesTeamRunId: null,
    reviewedTeamRunId: null,
    ...overrides,
  };
}

function makeTemplate(role: SwarmAgentTemplate["role"] = "team_orchestrator"): SwarmAgentTemplate {
  return {
    id: orchestratorTemplateId,
    companyId,
    key: "main-team-orchestrator",
    role,
    name: "Main Team Orchestrator",
    description: "Runs one main TeamRun",
    visibility: "company",
    riskLevel: "medium",
    status: "active",
    activeRevisionId: orchestratorTemplateRevisionId,
  };
}

function makeTemplateRevision(): SwarmAgentTemplateRevision {
  return {
    id: orchestratorTemplateRevisionId,
    companyId,
    templateId: orchestratorTemplateId,
    revision: 1,
    contentHash: "template-hash",
    status: "active",
    createdAt: "2026-05-19T00:00:00.000Z",
    updatedAt: "2026-05-19T00:00:00.000Z",
    spec: {
      kind: "agent_template/basic",
      schemaVersion: 1,
      spec: {
        manualRef: { provider: "paperclip", type: "manual", id: "manual-1" },
        skillRefs: [],
        brainProfileRef: "brain-1",
        toolPolicyProfileRef: "team-orchestrator-basic",
        sandboxProfileRef: null,
        allowedContextRefTypes: ["issue", "artifact", "qa_feedback"],
        spawnPolicy: {
          canSpawn: true,
          allowedRoles: ["worker"],
          maxChildren: 8,
          maxConcurrentChildren: 3,
          maxDepth: 1,
        },
        outputContractRef: "team-result",
        checkpointPolicyRef: "team-checkpoint",
      },
    },
  };
}

function makeTaskSlice(): SpawnRequest["taskSlice"] {
  return {
    objective: "Complete the issue",
    constraints: ["Stay inside the TeamRun"],
    expectedArtifacts: [{ kind: "summary", description: "TeamRun result summary" }],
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

function makeDeps(overrides: Record<string, unknown> = {}) {
  return {
    loadActiveMainTeamRun: vi.fn(async () => null),
    loadIssue: vi.fn(async () => ({ id: issueId, companyId })),
    loadTeamRun: vi.fn(async () => makeTeamRun()),
    getTemplateWithActiveRevision: vi.fn(async () => ({
      template: makeTemplate(),
      revision: makeTemplateRevision(),
    })),
    createTeamRunRecord: vi.fn(async () => makeTeamRun({ status: "assembling", orchestratorInstanceId: null })),
    transitionTeamRunStatusRecord: vi.fn(async (
      _companyId: string,
      _teamRunId: string,
      _from: SwarmTeamRun["status"],
      status: SwarmTeamRun["status"],
      patch: Partial<SwarmTeamRun> = {},
    ) => ({
      ...makeTeamRun(),
      ...patch,
      status,
    })),
    assembleAgent: vi.fn(async (_companyId: string, request: SpawnRequest) => ({
      agentInstance: {
        id: request.role === "worker" ? workerInstanceId : orchestratorInstanceId,
        companyId,
        issueId,
        teamRunId: request.teamRunId,
        parentAgentInstanceId: request.parentAgentInstanceId ?? null,
        templateId: request.templateId,
        templateRevisionId: request.templateRevisionId ?? orchestratorTemplateRevisionId,
        role: request.role,
        status: "pending",
      },
    })),
    logSwarmActivity: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("swarmTeamRunService", () => {
  it("creates a main TeamRun and assembles its Team Orchestrator", async () => {
    const deps = makeDeps();
    const service = swarmTeamRunService({} as never, deps as never);

    const result = await service.createMainTeamRun({
      companyId,
      issueId,
      orchestratorTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
      inputArtifactRefs: [{ provider: "paperclip", type: "task-envelope", id: "task-1" }],
    });

    expect(result.teamRun.status).toBe("running");
    expect(result.orchestratorInstance.id).toBe(orchestratorInstanceId);
    expect(deps.createTeamRunRecord).toHaveBeenCalledWith(expect.objectContaining({
      companyId,
      issueId,
      kind: "main",
      status: "assembling",
      orchestratorTemplateId,
      orchestratorTemplateRevisionId,
    }));
    expect(deps.assembleAgent).toHaveBeenCalledWith(companyId, expect.objectContaining({
      teamRunId,
      templateId: orchestratorTemplateId,
      templateRevisionId: orchestratorTemplateRevisionId,
      role: "team_orchestrator",
      contextRefs: expect.arrayContaining([
        expect.objectContaining({ scope: expect.objectContaining({ teamRunId }) }),
      ]),
    }));
    expect(deps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(
      companyId,
      teamRunId,
      "assembling",
      "running",
      { orchestratorInstanceId },
    );
    expect(deps.logSwarmActivity).toHaveBeenCalledWith(expect.objectContaining({
      companyId,
      issueId,
      action: "issue.swarm_team_run_started",
      details: expect.objectContaining({
        teamRunId,
        teamRunKind: "main",
        attempt: 1,
        status: "running",
        orchestratorInstanceId,
      }),
    }));
  });

  it("rejects creating a second active main TeamRun for the same issue", async () => {
    const service = swarmTeamRunService({} as never, makeDeps({
      loadActiveMainTeamRun: vi.fn(async () => makeTeamRun({ status: "running" })),
    }) as never);

    await expect(service.createMainTeamRun({
      companyId,
      issueId,
      orchestratorTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
    })).rejects.toMatchObject({
      status: 409,
      message: "Issue already has an active main TeamRun",
    });
  });

  it("rejects creating a TeamRun for an issue outside the company", async () => {
    const service = swarmTeamRunService({} as never, makeDeps({
      loadIssue: vi.fn(async () => ({ id: issueId, companyId: "99999999-9999-4999-8999-999999999999" })),
    }) as never);

    await expect(service.createMainTeamRun({
      companyId,
      issueId,
      orchestratorTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
    })).rejects.toMatchObject({
      status: 404,
      message: "Issue not found",
    });
  });

  it("rejects non-Team-Orchestrator templates for main TeamRuns", async () => {
    const service = swarmTeamRunService({} as never, makeDeps({
      getTemplateWithActiveRevision: vi.fn(async () => ({
        template: makeTemplate("worker"),
        revision: makeTemplateRevision(),
      })),
    }) as never);

    await expect(service.createMainTeamRun({
      companyId,
      issueId,
      orchestratorTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
    })).rejects.toMatchObject({
      status: 422,
      message: "Main TeamRun requires a team_orchestrator template",
    });
  });

  it("requires superseded TeamRuns to belong to the same issue and company", async () => {
    const crossCompanyService = swarmTeamRunService({} as never, makeDeps({
      loadTeamRun: vi.fn(async () => null),
    }) as never);

    await expect(crossCompanyService.createMainTeamRun({
      companyId,
      issueId,
      orchestratorTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
      supersedesTeamRunId: supersededTeamRunId,
    })).rejects.toMatchObject({
      status: 404,
      message: "Superseded TeamRun not found",
    });

    const otherIssueService = swarmTeamRunService({} as never, makeDeps({
      loadTeamRun: vi.fn(async () => makeTeamRun({
        id: supersededTeamRunId,
        issueId: "99999999-9999-4999-8999-999999999999",
      })),
    }) as never);

    await expect(otherIssueService.createMainTeamRun({
      companyId,
      issueId,
      orchestratorTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
      supersedesTeamRunId: supersededTeamRunId,
    })).rejects.toMatchObject({
      status: 422,
      message: "Superseded TeamRun must be a main TeamRun for the same issue",
    });
  });

  it("spawns workers through the Team Orchestrator instance", async () => {
    const deps = makeDeps();
    const service = swarmTeamRunService({} as never, deps as never);

    const result = await service.spawnWorker({
      companyId,
      teamRunId,
      templateId: workerTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
    });

    expect(result.agentInstance.id).toBe(workerInstanceId);
    expect(deps.assembleAgent).toHaveBeenCalledWith(companyId, expect.objectContaining({
      teamRunId,
      parentAgentInstanceId: orchestratorInstanceId,
      templateId: workerTemplateId,
      role: "worker",
    }));
    expect(deps.logSwarmActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "issue.swarm_worker_spawned",
      details: expect.objectContaining({
        teamRunId,
        workerAgentInstanceId: workerInstanceId,
        workerTemplateId,
        parentAgentInstanceId: orchestratorInstanceId,
      }),
    }));
  });

  it("returns a spawned worker even when swarm activity logging fails", async () => {
    const deps = makeDeps({
      logSwarmActivity: vi.fn(async () => {
        throw new Error("activity unavailable");
      }),
    });
    const service = swarmTeamRunService({} as never, deps as never);

    const result = await service.spawnWorker({
      companyId,
      teamRunId,
      templateId: workerTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
    });

    expect(result.agentInstance.id).toBe(workerInstanceId);
    expect(deps.assembleAgent).toHaveBeenCalledTimes(1);
    expect(deps.logSwarmActivity).toHaveBeenCalledTimes(1);
  });

  it("rejects worker spawn before the Team Orchestrator exists", async () => {
    const service = swarmTeamRunService({} as never, makeDeps({
      loadTeamRun: vi.fn(async () => makeTeamRun({ orchestratorInstanceId: null })),
    }) as never);

    await expect(service.spawnWorker({
      companyId,
      teamRunId,
      templateId: workerTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
    })).rejects.toMatchObject({
      status: 409,
      message: "TeamRun has no Team Orchestrator instance",
    });
  });

  it("attaches result artifacts and moves a running main TeamRun to result_produced", async () => {
    const outputArtifactRefs: SwarmArtifactRef[] = [
      { provider: "paperclip", type: "team-result", id: "result-1" },
    ];
    const deps = makeDeps();
    const service = swarmTeamRunService({} as never, deps as never);

    const result = await service.produceResultArtifacts({
      companyId,
      teamRunId,
      outputArtifactRefs,
    });

    expect(result.status).toBe("result_produced");
    expect(result.outputArtifactRefs).toEqual(outputArtifactRefs);
    expect(deps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(
      companyId,
      teamRunId,
      "running",
      "result_produced",
      { outputArtifactRefs },
    );
    expect(deps.logSwarmActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "issue.swarm_team_run_result_produced",
      details: expect.objectContaining({
        teamRunId,
        previousStatus: "running",
        nextStatus: "result_produced",
        outputArtifactCount: 1,
      }),
    }));
  });

  it("maps stale result artifact transitions to conflict", async () => {
    const service = swarmTeamRunService({} as never, makeDeps({
      transitionTeamRunStatusRecord: vi.fn(async () => null),
    }) as never);

    await expect(service.produceResultArtifacts({
      companyId,
      teamRunId,
      outputArtifactRefs: [{ provider: "paperclip", type: "team-result", id: "result-1" }],
    })).rejects.toMatchObject({
      status: 409,
      message: "TeamRun status changed before transition could be persisted",
    });
  });

  it("enforces allowed TeamRun status transitions", async () => {
    const service = swarmTeamRunService({} as never, makeDeps({
      loadTeamRun: vi.fn(async () => makeTeamRun({ status: "queued" })),
    }) as never);

    await expect(service.transitionStatus({
      companyId,
      teamRunId,
      status: "failed",
    })).rejects.toMatchObject({
      status: 409,
      message: "Invalid TeamRun status transition",
    });
  });

  it("allows running TeamRuns to fail, cancel, or expire", async () => {
    const deps = makeDeps();
    const service = swarmTeamRunService({} as never, deps as never);

    await service.transitionStatus({ companyId, teamRunId, status: "failed" });
    await service.transitionStatus({ companyId, teamRunId, status: "cancelled" });
    await service.transitionStatus({ companyId, teamRunId, status: "expired" });

    expect(deps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(companyId, teamRunId, "running", "failed");
    expect(deps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(companyId, teamRunId, "running", "cancelled");
    expect(deps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(companyId, teamRunId, "running", "expired");
    expect(deps.logSwarmActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "issue.swarm_team_run_status_changed",
      details: expect.objectContaining({ previousStatus: "running", nextStatus: "failed" }),
    }));
    expect(deps.logSwarmActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "issue.swarm_team_run_status_changed",
      details: expect.objectContaining({ previousStatus: "running", nextStatus: "cancelled" }),
    }));
    expect(deps.logSwarmActivity).toHaveBeenCalledWith(expect.objectContaining({
      action: "issue.swarm_team_run_status_changed",
      details: expect.objectContaining({ previousStatus: "running", nextStatus: "expired" }),
    }));
  });

  it("allows queued and assembling TeamRuns to be cancelled", async () => {
    const queuedDeps = makeDeps({
      loadTeamRun: vi.fn(async () => makeTeamRun({ status: "queued" })),
    });
    const assemblingDeps = makeDeps({
      loadTeamRun: vi.fn(async () => makeTeamRun({ status: "assembling" })),
    });

    await swarmTeamRunService({} as never, queuedDeps as never).transitionStatus({
      companyId,
      teamRunId,
      status: "cancelled",
    });
    await swarmTeamRunService({} as never, assemblingDeps as never).transitionStatus({
      companyId,
      teamRunId,
      status: "cancelled",
    });

    expect(queuedDeps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(companyId, teamRunId, "queued", "cancelled");
    expect(assemblingDeps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(companyId, teamRunId, "assembling", "cancelled");
  });

  it("allows result-produced and QA-pending TeamRuns to be stopped instead of getting stuck active", async () => {
    const resultProducedDeps = makeDeps({
      loadTeamRun: vi.fn(async () => makeTeamRun({ status: "result_produced" })),
    });
    const qaPendingDeps = makeDeps({
      loadTeamRun: vi.fn(async () => makeTeamRun({ status: "qa_pending" })),
    });

    await swarmTeamRunService({} as never, resultProducedDeps as never).transitionStatus({
      companyId,
      teamRunId,
      status: "cancelled",
    });
    await swarmTeamRunService({} as never, qaPendingDeps as never).transitionStatus({
      companyId,
      teamRunId,
      status: "expired",
    });

    expect(resultProducedDeps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(
      companyId,
      teamRunId,
      "result_produced",
      "cancelled",
    );
    expect(qaPendingDeps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(
      companyId,
      teamRunId,
      "qa_pending",
      "expired",
    );
  });

  it("marks the TeamRun failed when Team Orchestrator assembly fails", async () => {
    const deps = makeDeps({
      assembleAgent: vi.fn(async () => {
        throw new Error("assembler exploded");
      }),
    });
    const service = swarmTeamRunService({} as never, deps as never);

    await expect(service.createMainTeamRun({
      companyId,
      issueId,
      orchestratorTemplateId,
      taskSlice: makeTaskSlice(),
      contextRefs: makeContextRefs(),
    })).rejects.toThrow("assembler exploded");

    expect(deps.transitionTeamRunStatusRecord).toHaveBeenCalledWith(
      companyId,
      teamRunId,
      "assembling",
      "failed",
    );
  });

  it("maps stale TeamRun transition writes to conflict", async () => {
    const service = swarmTeamRunService({} as never, makeDeps({
      transitionTeamRunStatusRecord: vi.fn(async () => null),
    }) as never);

    await expect(service.transitionStatus({
      companyId,
      teamRunId,
      status: "failed",
    })).rejects.toMatchObject({
      status: 409,
      message: "TeamRun status changed before transition could be persisted",
    });
  });
});
