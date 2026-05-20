import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agentTemplateRevisions,
  agentTemplates,
  issues,
  teamRuns,
} from "@paperclipai/db";
import type {
  SpawnRequest,
  SwarmAgentTemplate,
  SwarmAgentTemplateRevision,
  SwarmArtifactRef,
  SwarmContextRef,
  SwarmRequestedBudget,
  SwarmTaskSlice,
  SwarmTeamRun,
  SwarmTeamRunStatus,
} from "@paperclipai/shared";
import { conflict, notFound, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import type { SwarmAgentAssemblyResult } from "./swarm-agent-assembler.js";
import { swarmAgentAssemblerService } from "./swarm-agent-assembler.js";
import {
  logSwarmIssueActivity,
  SWARM_ACTIVITY_ACTIONS,
  type LogSwarmIssueActivityInput,
} from "./swarm-activity.js";

const ACTIVE_MAIN_TEAM_RUN_STATUSES = [
  "queued",
  "assembling",
  "running",
  "result_produced",
  "qa_pending",
] as const satisfies readonly SwarmTeamRunStatus[];

const TEAM_RUN_TRANSITIONS: Record<SwarmTeamRunStatus, readonly SwarmTeamRunStatus[]> = {
  queued: ["assembling", "cancelled"],
  assembling: ["running", "failed", "cancelled"],
  running: ["result_produced", "failed", "cancelled", "expired"],
  result_produced: ["qa_pending", "failed", "cancelled", "expired"],
  qa_pending: ["accepted", "rejected", "escalated", "failed", "cancelled", "expired"],
  accepted: [],
  rejected: [],
  failed: ["escalated"],
  cancelled: ["escalated"],
  expired: ["escalated"],
  escalated: [],
};

type TeamRunRow = typeof teamRuns.$inferSelect;

type TemplateWithRevision = {
  template: SwarmAgentTemplate;
  revision: SwarmAgentTemplateRevision;
};

type CreateTeamRunRecordInput = {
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
};

type IssueScopeRow = {
  id: string;
  companyId: string;
};

export type CreateMainTeamRunInput = {
  companyId: string;
  issueId: string;
  orchestratorTemplateId: string;
  taskSlice: SwarmTaskSlice;
  contextRefs: SwarmContextRef[];
  inputArtifactRefs?: SwarmArtifactRef[];
  requestedBudget?: SwarmRequestedBudget;
  attempt?: number;
  qaFeedbackRef?: SwarmArtifactRef | null;
  supersedesTeamRunId?: string | null;
};

export type SpawnWorkerInput = {
  companyId: string;
  teamRunId: string;
  templateId: string;
  taskSlice: SwarmTaskSlice;
  contextRefs: SwarmContextRef[];
  requestedBudget?: SwarmRequestedBudget;
  parentAgentInstanceId?: string;
  metadata?: Record<string, unknown>;
};

export type ProduceResultArtifactsInput = {
  companyId: string;
  teamRunId: string;
  outputArtifactRefs: SwarmArtifactRef[];
};

export type TransitionTeamRunStatusInput = {
  companyId: string;
  teamRunId: string;
  status: SwarmTeamRunStatus;
};

export type SwarmTeamRunServiceDeps = {
  loadActiveMainTeamRun?: (companyId: string, issueId: string) => Promise<SwarmTeamRun | null>;
  loadIssue?: (companyId: string, issueId: string) => Promise<IssueScopeRow | null>;
  loadTeamRun?: (companyId: string, teamRunId: string) => Promise<SwarmTeamRun | null>;
  getTemplateWithActiveRevision?: (companyId: string, templateId: string) => Promise<TemplateWithRevision>;
  createTeamRunRecord?: (input: CreateTeamRunRecordInput) => Promise<SwarmTeamRun>;
  transitionTeamRunStatusRecord?: (
    companyId: string,
    teamRunId: string,
    fromStatus: SwarmTeamRunStatus,
    toStatus: SwarmTeamRunStatus,
    patch?: Partial<Pick<SwarmTeamRun, "orchestratorInstanceId" | "outputArtifactRefs">>,
  ) => Promise<SwarmTeamRun | null>;
  assembleAgent?: (companyId: string, request: SpawnRequest) => Promise<SwarmAgentAssemblyResult>;
  logSwarmActivity?: (input: LogSwarmIssueActivityInput) => Promise<void>;
};

function toSharedTeamRun(row: TeamRunRow): SwarmTeamRun {
  return {
    id: row.id,
    companyId: row.companyId,
    issueId: row.issueId,
    kind: row.kind,
    attempt: row.attempt,
    status: row.status,
    orchestratorTemplateId: row.orchestratorTemplateId,
    orchestratorTemplateRevisionId: row.orchestratorTemplateRevisionId,
    orchestratorInstanceId: row.orchestratorInstanceId,
    inputArtifactRefs: row.inputArtifactRefs,
    outputArtifactRefs: row.outputArtifactRefs,
    qaFeedbackRef: row.qaFeedbackRef,
    supersedesTeamRunId: row.supersedesTeamRunId,
    reviewedTeamRunId: row.reviewedTeamRunId,
  };
}

function toSharedTemplate(row: typeof agentTemplates.$inferSelect): SwarmAgentTemplate {
  return {
    id: row.id,
    companyId: row.companyId,
    key: row.key,
    role: row.role,
    name: row.name,
    description: row.description,
    visibility: row.visibility,
    riskLevel: row.riskLevel,
    status: row.status,
    activeRevisionId: row.activeRevisionId,
  };
}

function toSharedTemplateRevision(row: typeof agentTemplateRevisions.$inferSelect): SwarmAgentTemplateRevision {
  return {
    id: row.id,
    companyId: row.companyId,
    templateId: row.templateId,
    revision: row.revision,
    spec: row.spec,
    contentHash: row.contentHash,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function visibleTemplatePredicate(companyId: string) {
  return and(
    or(isNull(agentTemplates.companyId), eq(agentTemplates.companyId, companyId)),
    eq(agentTemplates.status, "active"),
  );
}

function isUniqueActiveMainConflict(error: unknown): boolean {
  const maybe = error as { code?: string; constraint?: string; message?: string } | null;
  return Boolean(
    maybe &&
      maybe.code === "23505" &&
      (
        maybe.constraint === "team_runs_active_main_issue_uq" ||
        typeof maybe.message === "string" && maybe.message.includes("team_runs_active_main_issue_uq")
      ),
  );
}

function scopedContextRefs(contextRefs: SwarmContextRef[], teamRunId: string): SwarmContextRef[] {
  return contextRefs.map((ref) => ({
    ...ref,
    scope: {
      ...ref.scope,
      teamRunId,
    },
  }));
}

function assertTransitionAllowed(from: SwarmTeamRunStatus, to: SwarmTeamRunStatus) {
  if (!TEAM_RUN_TRANSITIONS[from].includes(to)) {
    throw conflict("Invalid TeamRun status transition");
  }
}

function assertTeamRunActiveForWorkers(teamRun: SwarmTeamRun) {
  if (teamRun.kind !== "main") throw unprocessable("Workers can only spawn inside main TeamRuns");
  if (teamRun.status !== "running") throw conflict("TeamRun is not running");
  if (!teamRun.orchestratorInstanceId) {
    throw conflict("TeamRun has no Team Orchestrator instance");
  }
}

export function swarmTeamRunService(db: Db, deps: SwarmTeamRunServiceDeps = {}) {
  async function writeSwarmActivity(input: LogSwarmIssueActivityInput) {
    try {
      await (deps.logSwarmActivity ?? ((activity) => logSwarmIssueActivity(db, activity)))(input);
    } catch (error) {
      logger.warn(
        {
          err: error,
          companyId: input.companyId,
          issueId: input.issueId,
          action: input.action,
        },
        "failed to write swarm activity log",
      );
    }
  }

  function teamRunActivityDetails(teamRun: SwarmTeamRun, extra: Record<string, unknown> = {}) {
    return {
      teamRunId: teamRun.id,
      teamRunKind: teamRun.kind,
      attempt: teamRun.attempt,
      status: teamRun.status,
      orchestratorTemplateId: teamRun.orchestratorTemplateId,
      orchestratorTemplateRevisionId: teamRun.orchestratorTemplateRevisionId,
      orchestratorInstanceId: teamRun.orchestratorInstanceId,
      supersedesTeamRunId: teamRun.supersedesTeamRunId,
      reviewedTeamRunId: teamRun.reviewedTeamRunId,
      inputArtifactCount: teamRun.inputArtifactRefs.length,
      outputArtifactCount: teamRun.outputArtifactRefs.length,
      ...extra,
    };
  }

  async function loadActiveMainTeamRun(companyId: string, issueId: string): Promise<SwarmTeamRun | null> {
    const row = await db
      .select()
      .from(teamRuns)
      .where(
        and(
          eq(teamRuns.companyId, companyId),
          eq(teamRuns.issueId, issueId),
          eq(teamRuns.kind, "main"),
          inArray(teamRuns.status, [...ACTIVE_MAIN_TEAM_RUN_STATUSES]),
        ),
      )
      .orderBy(desc(teamRuns.createdAt))
      .then((rows) => rows[0] ?? null);
    return row ? toSharedTeamRun(row) : null;
  }

  async function loadIssue(companyId: string, issueId: string): Promise<IssueScopeRow | null> {
    return db
      .select({ id: issues.id, companyId: issues.companyId })
      .from(issues)
      .where(and(eq(issues.id, issueId), eq(issues.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
  }

  async function loadTeamRun(companyId: string, teamRunId: string): Promise<SwarmTeamRun | null> {
    const row = await db
      .select()
      .from(teamRuns)
      .where(and(eq(teamRuns.id, teamRunId), eq(teamRuns.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    return row ? toSharedTeamRun(row) : null;
  }

  async function getTemplateWithActiveRevision(companyId: string, templateId: string): Promise<TemplateWithRevision> {
    const templateRow = await db
      .select()
      .from(agentTemplates)
      .where(and(eq(agentTemplates.id, templateId), visibleTemplatePredicate(companyId)))
      .then((rows) => rows[0] ?? null);
    if (!templateRow) throw notFound("Agent template not found");

    const revisionRow = await db
      .select()
      .from(agentTemplateRevisions)
      .where(
        and(
          eq(agentTemplateRevisions.templateId, templateRow.id),
          templateRow.activeRevisionId
            ? eq(agentTemplateRevisions.id, templateRow.activeRevisionId)
            : eq(agentTemplateRevisions.status, "active"),
        ),
      )
      .orderBy(desc(agentTemplateRevisions.revision))
      .then((rows) => rows[0] ?? null);
    if (!revisionRow) throw notFound("Active agent template revision not found");

    return {
      template: toSharedTemplate(templateRow),
      revision: toSharedTemplateRevision(revisionRow),
    };
  }

  async function createTeamRunRecord(input: CreateTeamRunRecordInput): Promise<SwarmTeamRun> {
    const row = await db
      .insert(teamRuns)
      .values({
        companyId: input.companyId,
        issueId: input.issueId,
        kind: input.kind,
        attempt: input.attempt,
        status: input.status,
        orchestratorTemplateId: input.orchestratorTemplateId,
        orchestratorTemplateRevisionId: input.orchestratorTemplateRevisionId,
        inputArtifactRefs: input.inputArtifactRefs,
        qaFeedbackRef: input.qaFeedbackRef ?? null,
        supersedesTeamRunId: input.supersedesTeamRunId ?? null,
        reviewedTeamRunId: input.reviewedTeamRunId ?? null,
      })
      .returning()
      .then((rows) => rows[0] ?? null);
    if (!row) throw new Error("Failed to create TeamRun");
    return toSharedTeamRun(row);
  }

  async function transitionTeamRunStatusRecord(
    companyId: string,
    teamRunId: string,
    fromStatus: SwarmTeamRunStatus,
    toStatus: SwarmTeamRunStatus,
    patch: Partial<Pick<SwarmTeamRun, "orchestratorInstanceId" | "outputArtifactRefs">> = {},
  ): Promise<SwarmTeamRun | null> {
    const row = await db
      .update(teamRuns)
      .set({ ...patch, status: toStatus, updatedAt: new Date() })
      .where(
        and(
          eq(teamRuns.id, teamRunId),
          eq(teamRuns.companyId, companyId),
          eq(teamRuns.status, fromStatus),
        ),
      )
      .returning()
      .then((rows) => rows[0] ?? null);
    return row ? toSharedTeamRun(row) : null;
  }

  async function assembleAgent(companyId: string, request: SpawnRequest) {
    return swarmAgentAssemblerService(db).assemble({ companyId, request });
  }

  async function assertSupersededTeamRunScoped(input: CreateMainTeamRunInput) {
    if (!input.supersedesTeamRunId) return;
    const superseded = await (deps.loadTeamRun ?? loadTeamRun)(input.companyId, input.supersedesTeamRunId);
    if (!superseded) throw notFound("Superseded TeamRun not found");
    if (superseded.kind !== "main" || superseded.issueId !== input.issueId) {
      throw unprocessable("Superseded TeamRun must be a main TeamRun for the same issue");
    }
  }

  return {
    createMainTeamRun: async (input: CreateMainTeamRunInput) => {
      const issue = await (deps.loadIssue ?? loadIssue)(input.companyId, input.issueId);
      if (!issue || issue.companyId !== input.companyId) throw notFound("Issue not found");
      await assertSupersededTeamRunScoped(input);

      const active = await (deps.loadActiveMainTeamRun ?? loadActiveMainTeamRun)(input.companyId, input.issueId);
      if (active) throw conflict("Issue already has an active main TeamRun");

      const { template, revision } = await (deps.getTemplateWithActiveRevision ?? getTemplateWithActiveRevision)(
        input.companyId,
        input.orchestratorTemplateId,
      );
      if (template.role !== "team_orchestrator") {
        throw unprocessable("Main TeamRun requires a team_orchestrator template");
      }

      let teamRun: SwarmTeamRun;
      try {
        teamRun = await (deps.createTeamRunRecord ?? createTeamRunRecord)({
          companyId: input.companyId,
          issueId: input.issueId,
          kind: "main",
          attempt: input.attempt ?? 1,
          status: "assembling",
          orchestratorTemplateId: template.id,
          orchestratorTemplateRevisionId: revision.id,
          inputArtifactRefs: input.inputArtifactRefs ?? [],
          qaFeedbackRef: input.qaFeedbackRef ?? null,
          supersedesTeamRunId: input.supersedesTeamRunId ?? null,
        });
      } catch (error) {
        if (isUniqueActiveMainConflict(error)) {
          throw conflict("Issue already has an active main TeamRun");
        }
        throw error;
      }

      let assembly: SwarmAgentAssemblyResult;
      try {
        assembly = await (deps.assembleAgent ?? assembleAgent)(input.companyId, {
          teamRunId: teamRun.id,
          templateId: template.id,
          templateRevisionId: revision.id,
          role: "team_orchestrator",
          taskSlice: input.taskSlice,
          contextRefs: scopedContextRefs(input.contextRefs, teamRun.id),
          requestedBudget: input.requestedBudget,
        });
      } catch (error) {
        await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
          input.companyId,
          teamRun.id,
          "assembling",
          "failed",
        );
        throw error;
      }
      const updated = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
        input.companyId,
        teamRun.id,
        "assembling",
        "running",
        { orchestratorInstanceId: assembly.agentInstance.id },
      );
      if (!updated) throw conflict("TeamRun status changed before transition could be persisted");
      await writeSwarmActivity({
        companyId: input.companyId,
        issueId: input.issueId,
        action: SWARM_ACTIVITY_ACTIONS.teamRunStarted,
        details: teamRunActivityDetails(updated),
      });

      return { teamRun: updated, orchestratorInstance: assembly.agentInstance };
    },

    spawnWorker: async (input: SpawnWorkerInput) => {
      const teamRun = await (deps.loadTeamRun ?? loadTeamRun)(input.companyId, input.teamRunId);
      if (!teamRun) throw notFound("TeamRun not found");
      assertTeamRunActiveForWorkers(teamRun);

      const parentAgentInstanceId = input.parentAgentInstanceId ?? teamRun.orchestratorInstanceId;
      if (!parentAgentInstanceId) {
        throw conflict("TeamRun has no Team Orchestrator instance");
      }
      if (parentAgentInstanceId !== teamRun.orchestratorInstanceId) {
        throw unprocessable("Workers must be spawned by the Team Orchestrator");
      }

      const assembly = await (deps.assembleAgent ?? assembleAgent)(input.companyId, {
        teamRunId: input.teamRunId,
        parentAgentInstanceId,
        templateId: input.templateId,
        role: "worker",
        taskSlice: input.taskSlice,
        contextRefs: scopedContextRefs(input.contextRefs, input.teamRunId),
        requestedBudget: input.requestedBudget,
        metadata: input.metadata,
      });
      await writeSwarmActivity({
        companyId: input.companyId,
        issueId: teamRun.issueId,
        action: SWARM_ACTIVITY_ACTIONS.workerSpawned,
        details: teamRunActivityDetails(teamRun, {
          workerAgentInstanceId: assembly.agentInstance.id,
          workerTemplateId: input.templateId,
          parentAgentInstanceId,
        }),
      });
      return assembly;
    },

    produceResultArtifacts: async (input: ProduceResultArtifactsInput) => {
      const teamRun = await (deps.loadTeamRun ?? loadTeamRun)(input.companyId, input.teamRunId);
      if (!teamRun) throw notFound("TeamRun not found");
      if (teamRun.kind !== "main") throw unprocessable("Only main TeamRuns can produce final result artifacts");
      if (teamRun.status !== "running") throw conflict("TeamRun is not running");
      if (input.outputArtifactRefs.length === 0) {
        throw unprocessable("TeamRun result requires at least one artifact ref");
      }

      const updated = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
        input.companyId,
        input.teamRunId,
        "running",
        "result_produced",
        { outputArtifactRefs: input.outputArtifactRefs },
      );
      if (!updated) throw conflict("TeamRun status changed before transition could be persisted");
      await writeSwarmActivity({
        companyId: input.companyId,
        issueId: teamRun.issueId,
        action: SWARM_ACTIVITY_ACTIONS.teamRunResultProduced,
        details: teamRunActivityDetails(updated, {
          previousStatus: teamRun.status,
          nextStatus: updated.status,
        }),
      });
      return updated;
    },

    transitionStatus: async (input: TransitionTeamRunStatusInput) => {
      const teamRun = await (deps.loadTeamRun ?? loadTeamRun)(input.companyId, input.teamRunId);
      if (!teamRun) throw notFound("TeamRun not found");
      assertTransitionAllowed(teamRun.status, input.status);
      const updated = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
        input.companyId,
        input.teamRunId,
        teamRun.status,
        input.status,
      );
      if (!updated) throw conflict("TeamRun status changed before transition could be persisted");
      await writeSwarmActivity({
        companyId: input.companyId,
        issueId: teamRun.issueId,
        action: SWARM_ACTIVITY_ACTIONS.teamRunStatusChanged,
        details: teamRunActivityDetails(updated, {
          previousStatus: teamRun.status,
          nextStatus: updated.status,
        }),
      });
      return updated;
    },
  };
}
