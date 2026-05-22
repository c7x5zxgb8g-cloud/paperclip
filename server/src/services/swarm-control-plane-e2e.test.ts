import { describe, expect, it, vi } from "vitest";
import type {
  SpawnRequest,
  SwarmAgentCheckpoint,
  SwarmAgentInstance,
  SwarmAgentTemplate,
  SwarmAgentTemplateRevision,
  SwarmAgentTemplateRole,
  SwarmArtifactRef,
  SwarmQaDecisionInput,
  SwarmResolvedAgentSpecEnvelope,
  SwarmResolvedToolPolicyEnvelope,
  SwarmTaskSlice,
  SwarmTeamRun,
  SwarmTeamRunStatus,
  SwarmToolPolicyRevision,
} from "@paperclipai/shared";
import { swarmAgentAssemblerService } from "./swarm-agent-assembler.js";
import { swarmAgentInstanceService } from "./swarm-agent-instance.js";
import { swarmQaService } from "./swarm-qa.js";
import { swarmTeamRunService } from "./swarm-team-run.js";
import { resolveSwarmToolPolicy } from "./swarm-policy-resolver.js";

const companyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const issueId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const mainTemplateId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const workerTemplateId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const qaTemplateId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const policyRevisionId = "ffffffff-ffff-4fff-8fff-ffffffffffff";

const ACTIVE_MAIN_STATUSES = new Set<SwarmTeamRunStatus>([
  "queued",
  "assembling",
  "running",
  "result_produced",
  "qa_pending",
]);

type HarnessActivity = {
  action: string;
  issueId: string;
  details: Record<string, unknown>;
};

function taskSlice(objective = "Complete the issue"): SwarmTaskSlice {
  return {
    objective,
    constraints: ["stay inside the TeamRun"],
    expectedArtifacts: [{ kind: "summary", description: "control-plane proof" }],
  };
}

function contextRefs(teamRunId?: string): SpawnRequest["contextRefs"] {
  return [
    {
      provider: "paperclip",
      id: issueId,
      type: "issue",
      scope: { companyId, ...(teamRunId ? { teamRunId } : {}) },
    },
  ];
}

function artifact(id: string, type = "team-result"): SwarmArtifactRef {
  return { provider: "paperclip", type, id };
}

function decision(input: Partial<SwarmQaDecisionInput> = {}): SwarmQaDecisionInput {
  return {
    decision: "accept",
    reasons: ["Result satisfies the contract."],
    requiredFixes: [],
    artifactRefsReviewed: [artifact("result")],
    confidence: "high",
    ...input,
  };
}

function template(role: SwarmAgentTemplateRole, id: string): SwarmAgentTemplate {
  return {
    id,
    companyId,
    key: `${role}-template`,
    role,
    name: role,
    description: role,
    visibility: "company",
    riskLevel: "medium",
    status: "active",
    activeRevisionId: `${id}-revision`,
  };
}

function templateRevision(role: SwarmAgentTemplateRole, id: string): SwarmAgentTemplateRevision {
  return {
    id: `${id}-revision`,
    companyId,
    templateId: id,
    revision: 1,
    contentHash: `${id}-hash`,
    status: "active",
    createdAt: "2026-05-21T00:00:00.000Z",
    updatedAt: "2026-05-21T00:00:00.000Z",
    spec: {
      kind: "agent_template/basic",
      schemaVersion: 1,
      spec: {
        manualRef: { provider: "paperclip", type: "manual", id: `${id}-manual` },
        skillRefs: [],
        brainProfileRef: "brain:mock",
        toolPolicyProfileRef: "policy:mock",
        sandboxProfileRef: null,
        allowedContextRefTypes: ["issue", "artifact", "qa_feedback"],
        spawnPolicy: {
          canSpawn: role === "team_orchestrator",
          allowedRoles: role === "team_orchestrator" ? ["worker"] : [],
          allowedTemplateIds: role === "team_orchestrator" ? [workerTemplateId] : [],
          maxChildren: role === "team_orchestrator" ? 4 : 0,
          maxConcurrentChildren: role === "team_orchestrator" ? 2 : 0,
          maxDepth: role === "team_orchestrator" ? 1 : 0,
        },
        outputContractRef: `${id}-output`,
        checkpointPolicyRef: `${id}-checkpoint`,
      },
    },
  };
}

function policyRevision(spawnAllowed = true): SwarmToolPolicyRevision {
  return {
    id: policyRevisionId,
    companyId,
    profileId: "99999999-9999-4999-8999-999999999999",
    revision: 1,
    contentHash: "policy-hash",
    status: "active",
    createdAt: "2026-05-21T00:00:00.000Z",
    updatedAt: "2026-05-21T00:00:00.000Z",
    policy: {
      kind: "tool_policy/basic",
      schemaVersion: 1,
      spec: {
        toolRules: [],
        filesystem: { readableRefs: [], writableRefs: [], forbiddenRefs: ["host:/"] },
        network: { mode: "none", allowedHosts: [] },
        secrets: { allowedSecretRefs: [], requireApproval: true },
        approvals: { triggers: [] },
        spawn: {
          canSpawn: spawnAllowed,
          allowedRoles: spawnAllowed ? ["worker"] : [],
          allowedTemplateIds: spawnAllowed ? [workerTemplateId] : [],
          maxChildren: spawnAllowed ? 4 : 0,
          maxConcurrentChildren: spawnAllowed ? 2 : 0,
          maxDepth: spawnAllowed ? 1 : 0,
        },
        budgetCeilings: { maxToolCalls: 50, maxTokens: 10_000 },
      },
    },
  };
}

class ControlPlaneHarness {
  issueStatus: "todo" | "done" | "blocked" = "todo";
  teamRuns = new Map<string, SwarmTeamRun>();
  agents = new Map<string, SwarmAgentInstance>();
  resolvedAgentSpecs = new Map<string, SwarmResolvedAgentSpecEnvelope>();
  resolvedToolPolicies = new Map<string, SwarmResolvedToolPolicyEnvelope>();
  checkpoints = new Map<string, SwarmAgentCheckpoint>();
  activities: HarnessActivity[] = [];
  teamRunSeq = 0;
  agentSeq = 0;
  decisionSeq = 0;

  teamRunService = swarmTeamRunService({} as never, {
    loadActiveMainTeamRun: async (_companyId, candidateIssueId) =>
      [...this.teamRuns.values()].find(
        (run) =>
          run.companyId === _companyId &&
          run.issueId === candidateIssueId &&
          run.kind === "main" &&
          ACTIVE_MAIN_STATUSES.has(run.status),
      ) ?? null,
    loadIssue: async (_companyId, candidateIssueId) =>
      _companyId === companyId && candidateIssueId === issueId ? { id: issueId, companyId } : null,
    loadTeamRun: async (_companyId, teamRunId) => {
      const teamRun = this.teamRuns.get(teamRunId) ?? null;
      return teamRun?.companyId === _companyId ? teamRun : null;
    },
    getTemplateWithActiveRevision: async (_companyId, templateId) => ({
      template: this.templateFor(templateId),
      revision: this.revisionFor(templateId),
    }),
    createTeamRunRecord: async (input) => this.createTeamRun(input),
    transitionTeamRunStatusRecord: async (_companyId, teamRunId, fromStatus, toStatus, patch = {}) => {
      const current = this.teamRuns.get(teamRunId);
      if (!current || current.status !== fromStatus) return null;
      const updated = { ...current, ...patch, status: toStatus };
      this.teamRuns.set(teamRunId, updated);
      return updated;
    },
    assembleAgent: async (_companyId, request) => this.assemble(request),
    logSwarmActivity: async (activity) => {
      this.activities.push({
        action: activity.action,
        issueId: activity.issueId,
        details: activity.details,
      });
    },
  } as never);

  qaService = swarmQaService({} as never, {
    loadTeamRun: async (_companyId, teamRunId) => {
      const teamRun = this.teamRuns.get(teamRunId) ?? null;
      return teamRun?.companyId === _companyId ? teamRun : null;
    },
    loadQaTeamRunForReviewed: async (_companyId, reviewedTeamRunId) =>
      [...this.teamRuns.values()].find(
        (run) => run.companyId === _companyId && run.kind === "qa" && run.reviewedTeamRunId === reviewedTeamRunId,
      ) ?? null,
    loadQaReviewState: async (_companyId, qaTeamRunId) => {
      const qaTeamRun = this.teamRuns.get(qaTeamRunId) ?? null;
      if (qaTeamRun?.companyId !== _companyId) {
        return { qaTeamRun: null, reviewedTeamRun: null, existingDecision: null };
      }
      const reviewedTeamRun =
        qaTeamRun?.reviewedTeamRunId ? this.teamRuns.get(qaTeamRun.reviewedTeamRunId) ?? null : null;
      return {
        qaTeamRun,
        reviewedTeamRun: reviewedTeamRun?.companyId === _companyId ? reviewedTeamRun : null,
        existingDecision: null,
      };
    },
    getTemplateWithActiveRevision: async (_companyId, templateId) => ({
      template: this.templateFor(templateId),
      revision: this.revisionFor(templateId),
    }),
    createQaTeamRunRecord: async (input) => this.createTeamRun({ ...input, kind: "qa" }),
    transitionTeamRunStatusRecord: async (_companyId, teamRunId, fromStatus, toStatus, patch = {}) => {
      const current = this.teamRuns.get(teamRunId);
      if (!current || current.status !== fromStatus) return null;
      const updated = { ...current, ...patch, status: toStatus };
      this.teamRuns.set(teamRunId, updated);
      return updated;
    },
    assembleAgent: async (_companyId, request) => this.assemble(request),
    createQaDecisionRecord: async (input) => {
      this.decisionSeq += 1;
      return {
        id: `qa-decision-${this.decisionSeq}`,
        companyId: input.companyId,
        issueId: input.issueId,
        qaTeamRunId: input.qaTeamRunId,
        reviewedTeamRunId: input.reviewedTeamRunId,
        attempt: input.attempt,
        decision: input.decision.decision,
        reasons: input.decision.reasons,
        requiredFixes: input.decision.requiredFixes,
        artifactRefsReviewed: input.decision.artifactRefsReviewed,
        confidence: input.decision.confidence,
        createdAt: "2026-05-21T00:00:00.000Z",
      };
    },
    markIssueAccepted: async () => {
      this.issueStatus = "done";
    },
    markIssueBlocked: async () => {
      this.issueStatus = "blocked";
    },
    createRetryMainTeamRun: async (input) =>
      this.teamRunService.createMainTeamRun({
        companyId: input.companyId,
        issueId: input.issueId,
        orchestratorTemplateId: input.retry.orchestratorTemplateId,
        taskSlice: input.retry.taskSlice,
        contextRefs: input.retry.contextRefs,
        inputArtifactRefs: input.retry.inputArtifactRefs ?? input.fallbackInputArtifactRefs,
        requestedBudget: input.retry.requestedBudget,
        attempt: input.attempt,
        qaFeedbackRef: input.qaFeedbackRef,
        supersedesTeamRunId: input.supersedesTeamRunId,
      }),
    logSwarmActivity: async (activity) => {
      this.activities.push({
        action: activity.action,
        issueId: activity.issueId,
        details: activity.details,
      });
    },
  } as never);

  agentInstanceService = swarmAgentInstanceService({} as never, {
    loadLifecycleState: async (input) => {
      const agentInstance = this.agents.get(input.agentInstanceId) ?? null;
      if (agentInstance?.companyId !== input.companyId) {
        return {
          agentInstance: null,
          teamRun: null,
          resolvedAgentSpec: null,
          resolvedToolPolicy: null,
          latestCheckpoint: null,
        };
      }
      const teamRun = agentInstance ? this.teamRuns.get(agentInstance.teamRunId) ?? null : null;
      return {
        agentInstance,
        teamRun: teamRun?.companyId === input.companyId ? { id: teamRun.id, status: teamRun.status } : null,
        resolvedAgentSpec: agentInstance
          ? {
              id: `${agentInstance.id}-spec`,
              templateRevisionId: agentInstance.templateRevisionId,
              toolPolicyRevisionId: policyRevisionId,
              spec: this.resolvedAgentSpecs.get(agentInstance.id)!,
            }
          : null,
        resolvedToolPolicy: agentInstance
          ? {
              id: `${agentInstance.id}-policy`,
              toolPolicyRevisionId: policyRevisionId,
              policy: this.resolvedToolPolicies.get(agentInstance.id)!,
            }
          : null,
        latestCheckpoint: agentInstance ? this.checkpoints.get(agentInstance.id) ?? null : null,
      };
    },
    rebuildAtomically: async (input, state) => {
      const oldAgent = state.agentInstance!;
      const killedAgentInstance = { ...oldAgent, status: "killed" as const, killReason: input.killReason };
      this.agents.set(oldAgent.id, killedAgentInstance);
      const replacementAgentInstance: SwarmAgentInstance = {
        ...oldAgent,
        id: this.nextAgentId(),
        status: "pending",
        killReason: null,
        checkpointRef: state.latestCheckpoint!.checkpointArtifactRef.id,
      };
      this.agents.set(replacementAgentInstance.id, replacementAgentInstance);
      this.resolvedAgentSpecs.set(replacementAgentInstance.id, {
        ...state.resolvedAgentSpec!.spec,
        spec: {
          ...state.resolvedAgentSpec!.spec.spec,
          checkpointRef: state.latestCheckpoint!.checkpointArtifactRef.id,
        },
      });
      this.resolvedToolPolicies.set(replacementAgentInstance.id, state.resolvedToolPolicy!.policy);
      return { killedAgentInstance, replacementAgentInstance };
    },
  } as never);

  templateFor(id: string): SwarmAgentTemplate {
    if (id === mainTemplateId) return template("team_orchestrator", id);
    if (id === workerTemplateId) return template("worker", id);
    if (id === qaTemplateId) return template("qa_orchestrator", id);
    throw new Error(`Unknown template ${id}`);
  }

  revisionFor(id: string): SwarmAgentTemplateRevision {
    if (id === mainTemplateId) return templateRevision("team_orchestrator", id);
    if (id === workerTemplateId) return templateRevision("worker", id);
    if (id === qaTemplateId) return templateRevision("qa_orchestrator", id);
    throw new Error(`Unknown template ${id}`);
  }

  createTeamRun(input: {
    companyId: string;
    issueId: string;
    kind: "main" | "qa";
    attempt: number;
    status: SwarmTeamRunStatus;
    orchestratorTemplateId: string;
    orchestratorTemplateRevisionId: string;
    inputArtifactRefs: SwarmArtifactRef[];
    qaFeedbackRef?: SwarmArtifactRef | null;
    supersedesTeamRunId?: string | null;
    reviewedTeamRunId?: string | null;
  }): SwarmTeamRun {
    this.teamRunSeq += 1;
    const run: SwarmTeamRun = {
      id: `team-run-${this.teamRunSeq}`,
      companyId: input.companyId,
      issueId: input.issueId,
      kind: input.kind,
      attempt: input.attempt,
      status: input.status,
      orchestratorTemplateId: input.orchestratorTemplateId,
      orchestratorTemplateRevisionId: input.orchestratorTemplateRevisionId,
      orchestratorInstanceId: null,
      inputArtifactRefs: input.inputArtifactRefs,
      outputArtifactRefs: [],
      qaFeedbackRef: input.qaFeedbackRef ?? null,
      supersedesTeamRunId: input.supersedesTeamRunId ?? null,
      reviewedTeamRunId: input.reviewedTeamRunId ?? null,
    };
    this.teamRuns.set(run.id, run);
    return run;
  }

  assemble(request: SpawnRequest) {
    const teamRun = this.teamRuns.get(request.teamRunId);
    if (!teamRun) throw new Error("TeamRun not found");
    const revision = this.revisionFor(request.templateId);
    const templateRow = this.templateFor(request.templateId);
    const resolvedAgentSpec: SwarmResolvedAgentSpecEnvelope = {
      kind: "resolved_agent_spec/basic",
      schemaVersion: 1,
      spec: {
        templateId: templateRow.id,
        templateRevisionId: revision.id,
        role: request.role,
        manualRef: revision.spec.spec.manualRef,
        skillRefs: [],
        brainProfileRef: "brain:mock",
        sandboxProfileRef: null,
        taskSlice: request.taskSlice,
        contextRefs: request.contextRefs,
        outputContractRef: revision.spec.spec.outputContractRef,
        checkpointPolicyRef: revision.spec.spec.checkpointPolicyRef,
        ...(request.checkpointRef ? { checkpointRef: request.checkpointRef } : {}),
      },
    };
    const resolvedToolPolicy = resolveSwarmToolPolicy({
      policyRevision: policyRevision(),
      templateSpec: revision.spec,
      requestedBudget: request.requestedBudget,
    });
    const agentInstance: SwarmAgentInstance = {
      id: this.nextAgentId(),
      companyId,
      issueId,
      teamRunId: request.teamRunId,
      parentAgentInstanceId: request.parentAgentInstanceId ?? null,
      templateId: templateRow.id,
      templateRevisionId: revision.id,
      role: request.role,
      status: request.role === "team_orchestrator" || request.role === "qa_orchestrator" ? "running" : "pending",
      killReason: null,
      checkpointRef: request.checkpointRef ?? null,
    };
    this.agents.set(agentInstance.id, agentInstance);
    this.resolvedAgentSpecs.set(agentInstance.id, resolvedAgentSpec);
    this.resolvedToolPolicies.set(agentInstance.id, resolvedToolPolicy);
    return { agentInstance, resolvedAgentSpec, resolvedToolPolicy };
  }

  nextAgentId() {
    this.agentSeq += 1;
    return `agent-${this.agentSeq}`;
  }

  async createMain(attempt = 1) {
    return this.teamRunService.createMainTeamRun({
      companyId,
      issueId,
      orchestratorTemplateId: mainTemplateId,
      taskSlice: taskSlice(),
      contextRefs: contextRefs(),
      inputArtifactRefs: [artifact(`task-${attempt}`, "task-envelope")],
      attempt,
    });
  }

  async produceResult(teamRunId: string, resultId = teamRunId) {
    return this.teamRunService.produceResultArtifacts({
      companyId,
      teamRunId,
      outputArtifactRefs: [artifact(`result-${resultId}`)],
    });
  }

  async createQa(reviewedTeamRunId: string) {
    return this.qaService.createQaTeamRun({
      companyId,
      reviewedTeamRunId,
      qaOrchestratorTemplateId: qaTemplateId,
      taskSlice: taskSlice("Review result"),
      contextRefs: contextRefs(),
    });
  }

  appendCheckpoint(agentInstanceId: string): SwarmAgentCheckpoint {
    const agent = this.agents.get(agentInstanceId)!;
    const checkpoint: SwarmAgentCheckpoint = {
      id: `${agentInstanceId}-checkpoint-1`,
      companyId,
      agentInstanceId,
      teamRunId: agent.teamRunId,
      templateRevisionId: agent.templateRevisionId,
      toolPolicyRevisionId: policyRevisionId,
      sequence: 1,
      checkpointArtifactRef: artifact(`${agentInstanceId}-checkpoint-ref`, "agent-checkpoint"),
      payload: {
        kind: "agent_checkpoint/basic",
        schemaVersion: 1,
        spec: {
          templateRevisionId: agent.templateRevisionId,
          taskSliceSummary: "Half complete",
          continuationInstruction: "Resume from latest unit tests.",
          partialOutputArtifactRefs: [],
          workspaceArtifactRefs: [],
        },
      },
      summary: "checkpoint",
      metadata: {},
      createdAt: "2026-05-21T00:00:00.000Z",
    };
    this.checkpoints.set(agentInstanceId, checkpoint);
    return checkpoint;
  }
}

describe("swarm control-plane Phase 9A E2E", () => {
  it("closes the happy path from main TeamRun through QA acceptance", async () => {
    const harness = new ControlPlaneHarness();
    const main = await harness.createMain();
    await harness.teamRunService.spawnWorker({
      companyId,
      teamRunId: main.teamRun.id,
      templateId: workerTemplateId,
      taskSlice: taskSlice("Implement a slice"),
      contextRefs: contextRefs(main.teamRun.id),
    });
    await harness.produceResult(main.teamRun.id);
    const qa = await harness.createQa(main.teamRun.id);
    const accepted = await harness.qaService.recordDecision({
      companyId,
      qaTeamRunId: qa.qaTeamRun.id,
      decision: decision(),
    });

    expect(accepted.reviewedTeamRun.status).toBe("accepted");
    expect(accepted.qaTeamRun.status).toBe("accepted");
    expect(harness.issueStatus).toBe("done");
    expect([...harness.teamRuns.values()].filter((run) => run.kind === "main")).toHaveLength(1);
    expect(harness.activities.map((activity) => activity.action)).toEqual(expect.arrayContaining([
      "issue.swarm_team_run_started",
      "issue.swarm_worker_spawned",
      "issue.swarm_team_run_result_produced",
      "issue.swarm_qa_started",
      "issue.swarm_qa_decision_recorded",
    ]));
  });

  it("routes a first QA rejection into exactly one retry main TeamRun that can pass QA", async () => {
    const harness = new ControlPlaneHarness();
    const first = await harness.createMain();
    await harness.produceResult(first.teamRun.id, "attempt-1");
    const firstQa = await harness.createQa(first.teamRun.id);

    const rejected = await harness.qaService.recordDecision({
      companyId,
      qaTeamRunId: firstQa.qaTeamRun.id,
      decision: decision({ decision: "reject", requiredFixes: ["Add regression tests"] }),
      retryMainTeamRun: {
        orchestratorTemplateId: mainTemplateId,
        taskSlice: taskSlice("Retry with QA feedback"),
        contextRefs: contextRefs(),
      },
    });

    const retry = rejected.retryTeamRun as Awaited<ReturnType<ControlPlaneHarness["createMain"]>>;
    expect(rejected.reviewedTeamRun.status).toBe("rejected");
    expect(retry.teamRun.attempt).toBe(2);
    expect(retry.teamRun.supersedesTeamRunId).toBe(first.teamRun.id);
    expect(retry.teamRun.qaFeedbackRef).toEqual(expect.objectContaining({ type: "qa-decision" }));

    await harness.produceResult(retry.teamRun.id, "attempt-2");
    const retryQa = await harness.createQa(retry.teamRun.id);
    const accepted = await harness.qaService.recordDecision({
      companyId,
      qaTeamRunId: retryQa.qaTeamRun.id,
      decision: decision(),
    });

    expect(accepted.reviewedTeamRun.status).toBe("accepted");
    expect(harness.issueStatus).toBe("done");
    expect([...harness.teamRuns.values()].filter((run) => run.kind === "main")).toHaveLength(2);
  });

  it("escalates after the second QA rejection without creating attempt three", async () => {
    const harness = new ControlPlaneHarness();
    const first = await harness.createMain();
    await harness.produceResult(first.teamRun.id, "attempt-1");
    const firstQa = await harness.createQa(first.teamRun.id);
    const rejected = await harness.qaService.recordDecision({
      companyId,
      qaTeamRunId: firstQa.qaTeamRun.id,
      decision: decision({ decision: "reject", requiredFixes: ["Fix acceptance criteria"] }),
      retryMainTeamRun: {
        orchestratorTemplateId: mainTemplateId,
        taskSlice: taskSlice("Retry once"),
        contextRefs: contextRefs(),
      },
    });
    const retry = rejected.retryTeamRun as Awaited<ReturnType<ControlPlaneHarness["createMain"]>>;
    await harness.produceResult(retry.teamRun.id, "attempt-2");
    const retryQa = await harness.createQa(retry.teamRun.id);

    const escalated = await harness.qaService.recordDecision({
      companyId,
      qaTeamRunId: retryQa.qaTeamRun.id,
      decision: decision({ decision: "reject", requiredFixes: ["Still incomplete"] }),
    });

    expect(escalated.reviewedTeamRun.status).toBe("escalated");
    expect(escalated.retryTeamRun).toBeNull();
    expect(harness.issueStatus).toBe("blocked");
    expect([...harness.teamRuns.values()].filter((run) => run.kind === "main")).toHaveLength(2);
  });

  it("rebuilds a killed worker from its latest checkpoint without mutating old history", async () => {
    const harness = new ControlPlaneHarness();
    const main = await harness.createMain();
    const worker = await harness.teamRunService.spawnWorker({
      companyId,
      teamRunId: main.teamRun.id,
      templateId: workerTemplateId,
      taskSlice: taskSlice("Implement a worker slice"),
      contextRefs: contextRefs(main.teamRun.id),
    });
    const agent = harness.agents.get(worker.agentInstance.id)!;
    harness.agents.set(agent.id, { ...agent, status: "running" });
    const checkpoint = harness.appendCheckpoint(agent.id);

    const rebuilt = await harness.agentInstanceService.rebuildFromLatestCheckpoint({
      companyId,
      agentInstanceId: agent.id,
      killReason: "stuck",
      requestedBudget: { maxToolCalls: 5 },
    });

    expect(rebuilt.killedAgentInstance.id).toBe(agent.id);
    expect(rebuilt.killedAgentInstance.status).toBe("killed");
    expect(rebuilt.replacementAgentInstance.id).not.toBe(agent.id);
    expect(rebuilt.replacementAgentInstance.status).toBe("pending");
    expect(rebuilt.replacementAgentInstance.checkpointRef).toBe(checkpoint.checkpointArtifactRef.id);
    expect(harness.checkpoints.get(agent.id)?.id).toBe(checkpoint.id);
  });

  it("rejects worker spawn when parent policy would widen permissions", async () => {
    const parentAgentInstanceId = "11111111-1111-4111-8111-111111111111";
    const policyTeamRunId = "22222222-2222-4222-8222-222222222222";
    const assembler = swarmAgentAssemblerService({
      transaction: async (callback: (tx: unknown) => Promise<unknown>) => callback({}),
    } as never, {
      loadTeamRun: vi.fn(async () => ({
        id: policyTeamRunId,
        companyId,
        issueId,
        status: "running",
        kind: "main",
      })),
      getTemplateWithActiveRevision: vi.fn(async () => ({
        template: template("worker", workerTemplateId),
        revision: templateRevision("worker", workerTemplateId),
      })),
      getPolicyWithActiveRevisionByKey: vi.fn(async () => ({
        profile: {
          id: "policy-profile-1",
          companyId,
          key: "policy:mock",
          name: "Mock",
          description: "Mock",
          status: "active",
          activeRevisionId: policyRevisionId,
        },
        revision: policyRevision(),
      })),
      loadParentSpawnState: vi.fn(async () => ({
        parent: {
          id: parentAgentInstanceId,
          companyId,
          teamRunId: policyTeamRunId,
          role: "team_orchestrator",
          status: "running",
        },
        resolvedToolPolicy: {
          id: "parent-policy-1",
          policy: resolveSwarmToolPolicy({
            policyRevision: policyRevision(false),
            templateSpec: templateRevision("team_orchestrator", mainTemplateId).spec,
          }),
        },
        childCount: 0,
        activeChildCount: 0,
      })),
    });

    await expect(assembler.assemble({
      companyId,
      request: {
        teamRunId: policyTeamRunId,
        parentAgentInstanceId,
        templateId: workerTemplateId,
        role: "worker",
        taskSlice: taskSlice("Forbidden worker"),
        contextRefs: contextRefs(policyTeamRunId),
      },
    })).rejects.toMatchObject({
      status: 422,
      message: "Parent AgentInstance policy does not allow spawning",
    });
  });

  it("denies control-plane creation across company boundaries", async () => {
    const harness = new ControlPlaneHarness();

    await expect(harness.teamRunService.createMainTeamRun({
      companyId: "33333333-3333-4333-8333-333333333333",
      issueId,
      orchestratorTemplateId: mainTemplateId,
      taskSlice: taskSlice("Cross-company attempt"),
      contextRefs: contextRefs(),
      inputArtifactRefs: [artifact("task-cross-company", "task-envelope")],
    })).rejects.toMatchObject({
      status: 404,
      message: "Issue not found",
    });

    expect(harness.teamRuns.size).toBe(0);
    expect(harness.agents.size).toBe(0);
  });
});
