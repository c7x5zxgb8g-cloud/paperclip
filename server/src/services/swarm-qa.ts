import { and, desc, eq, isNull, or } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agentTemplateRevisions,
  agentTemplates,
  issues,
  qaDecisions,
  teamRuns,
} from "@paperclipai/db";
import type {
  SpawnRequest,
  SwarmAgentTemplate,
  SwarmAgentTemplateRevision,
  SwarmArtifactRef,
  SwarmContextRef,
  SwarmQaDecisionInput,
  SwarmQaDecisionRecord,
  SwarmRequestedBudget,
  SwarmTaskSlice,
  SwarmTeamRun,
  SwarmTeamRunStatus,
} from "@paperclipai/shared";
import { qaDecisionInputSchema } from "@paperclipai/shared";
import { conflict, notFound, unprocessable } from "../errors.js";
import { logger } from "../middleware/logger.js";
import type { SwarmAgentAssemblyResult } from "./swarm-agent-assembler.js";
import { swarmAgentAssemblerService } from "./swarm-agent-assembler.js";
import { issueService } from "./issues.js";
import { swarmTeamRunService } from "./swarm-team-run.js";
import {
  logSwarmIssueActivity,
  SWARM_ACTIVITY_ACTIONS,
  type LogSwarmIssueActivityInput,
} from "./swarm-activity.js";

const MAX_QA_ATTEMPTS = 2;

type TeamRunRow = typeof teamRuns.$inferSelect;
type QaDecisionRow = typeof qaDecisions.$inferSelect;

type TemplateWithRevision = {
  template: SwarmAgentTemplate;
  revision: SwarmAgentTemplateRevision;
};

type CreateQaTeamRunRecordInput = {
  companyId: string;
  issueId: string;
  attempt: number;
  status: SwarmTeamRunStatus;
  orchestratorTemplateId: string;
  orchestratorTemplateRevisionId: string;
  inputArtifactRefs: SwarmArtifactRef[];
  reviewedTeamRunId: string;
};

type CreateQaDecisionRecordInput = {
  companyId: string;
  issueId: string;
  qaTeamRunId: string;
  reviewedTeamRunId: string;
  attempt: number;
  decision: SwarmQaDecisionInput;
};

type QaReviewState = {
  qaTeamRun: SwarmTeamRun | null;
  reviewedTeamRun: SwarmTeamRun | null;
  existingDecision: SwarmQaDecisionRecord | null;
};

type SelectDb = Pick<Db, "select">;
type InsertDb = Pick<Db, "insert">;
type UpdateDb = Pick<Db, "update">;
type RuntimeDb = Db;

export type CreateQaTeamRunInput = {
  companyId: string;
  reviewedTeamRunId: string;
  qaOrchestratorTemplateId: string;
  taskSlice: SwarmTaskSlice;
  contextRefs: SwarmContextRef[];
  requestedBudget?: SwarmRequestedBudget;
};

export type RetryMainTeamRunInput = {
  orchestratorTemplateId: string;
  taskSlice: SwarmTaskSlice;
  contextRefs: SwarmContextRef[];
  inputArtifactRefs?: SwarmArtifactRef[];
  requestedBudget?: SwarmRequestedBudget;
};

export type RecordQaDecisionInput = {
  companyId: string;
  qaTeamRunId: string;
  decision: SwarmQaDecisionInput;
  retryMainTeamRun?: RetryMainTeamRunInput;
};

export type SwarmQaServiceDeps = {
  loadTeamRun?: (companyId: string, teamRunId: string) => Promise<SwarmTeamRun | null>;
  loadQaTeamRunForReviewed?: (companyId: string, reviewedTeamRunId: string) => Promise<SwarmTeamRun | null>;
  loadQaReviewState?: (companyId: string, qaTeamRunId: string) => Promise<QaReviewState>;
  getTemplateWithActiveRevision?: (companyId: string, templateId: string) => Promise<TemplateWithRevision>;
  createQaTeamRunRecord?: (input: CreateQaTeamRunRecordInput) => Promise<SwarmTeamRun>;
  transitionTeamRunStatusRecord?: (
    companyId: string,
    teamRunId: string,
    fromStatus: SwarmTeamRunStatus,
    toStatus: SwarmTeamRunStatus,
    patch?: Partial<Pick<SwarmTeamRun, "orchestratorInstanceId" | "outputArtifactRefs">>,
  ) => Promise<SwarmTeamRun | null>;
  assembleAgent?: (companyId: string, request: SpawnRequest) => Promise<SwarmAgentAssemblyResult>;
  createQaDecisionRecord?: (input: CreateQaDecisionRecordInput) => Promise<SwarmQaDecisionRecord>;
  markIssueAccepted?: (companyId: string, issueId: string) => Promise<void>;
  markIssueBlocked?: (companyId: string, issueId: string) => Promise<void>;
  createRetryMainTeamRun?: (input: {
    companyId: string;
    issueId: string;
    attempt: number;
    supersedesTeamRunId: string;
    qaFeedbackRef: SwarmArtifactRef;
    retry: RetryMainTeamRunInput;
    fallbackInputArtifactRefs: SwarmArtifactRef[];
  }) => Promise<unknown>;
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

function toSharedQaDecision(row: QaDecisionRow): SwarmQaDecisionRecord {
  return {
    id: row.id,
    companyId: row.companyId,
    issueId: row.issueId,
    qaTeamRunId: row.qaTeamRunId,
    reviewedTeamRunId: row.reviewedTeamRunId,
    attempt: row.attempt,
    decision: row.decision,
    reasons: row.reasons,
    requiredFixes: row.requiredFixes,
    artifactRefsReviewed: row.artifactRefsReviewed,
    confidence: row.confidence,
    createdAt: row.createdAt.toISOString(),
  };
}

function visibleTemplatePredicate(companyId: string) {
  return and(
    or(isNull(agentTemplates.companyId), eq(agentTemplates.companyId, companyId)),
    eq(agentTemplates.status, "active"),
  );
}

function isUniqueQaConflict(error: unknown): boolean {
  const maybe = error as { code?: string; constraint?: string; message?: string } | null;
  return Boolean(
    maybe &&
      maybe.code === "23505" &&
      (
        maybe.constraint === "team_runs_qa_reviewed_uq" ||
        maybe.constraint === "qa_decisions_qa_team_run_uq" ||
        maybe.constraint === "qa_decisions_reviewed_team_run_uq" ||
        typeof maybe.message === "string" && (
          maybe.message.includes("team_runs_qa_reviewed_uq") ||
          maybe.message.includes("qa_decisions_qa_team_run_uq") ||
          maybe.message.includes("qa_decisions_reviewed_team_run_uq")
        )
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

function qaDecisionArtifactRef(decision: SwarmQaDecisionRecord): SwarmArtifactRef {
  return {
    provider: "paperclip",
    type: "qa-decision",
    id: decision.id,
    metadata: {
      decision: decision.decision,
      qaTeamRunId: decision.qaTeamRunId,
      reviewedTeamRunId: decision.reviewedTeamRunId,
      attempt: decision.attempt,
    },
  };
}

function assertReviewableMainTeamRun(teamRun: SwarmTeamRun) {
  if (teamRun.kind !== "main") throw unprocessable("QA can only review main TeamRuns");
  if (teamRun.status !== "result_produced") throw conflict("Main TeamRun result is not ready for QA");
  if (teamRun.attempt > MAX_QA_ATTEMPTS) throw unprocessable("Main TeamRun exceeds QA attempt limit");
  if (teamRun.outputArtifactRefs.length === 0) {
    throw unprocessable("Main TeamRun has no result artifacts to review");
  }
}

function assertCanRecordDecision(state: QaReviewState) {
  if (!state.qaTeamRun) throw notFound("QA TeamRun not found");
  if (state.qaTeamRun.kind !== "qa") throw unprocessable("QA decision must be recorded against a QA TeamRun");
  if (state.qaTeamRun.status !== "running") throw conflict("QA TeamRun is not running");
  if (!state.reviewedTeamRun) throw notFound("Reviewed TeamRun not found");
  if (state.reviewedTeamRun.kind !== "main") throw unprocessable("QA TeamRun must review a main TeamRun");
  if (state.reviewedTeamRun.status !== "qa_pending") {
    throw conflict("Reviewed TeamRun is not pending QA decision");
  }
  if (state.existingDecision) throw conflict("QA decision already recorded");
}

export function swarmQaService(db: Db, deps: SwarmQaServiceDeps = {}) {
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

  async function logQaStarted(result: {
    qaTeamRun: SwarmTeamRun;
    reviewedTeamRun: SwarmTeamRun;
    orchestratorInstance: SwarmAgentAssemblyResult["agentInstance"];
  }) {
    await writeSwarmActivity({
      companyId: result.reviewedTeamRun.companyId,
      issueId: result.reviewedTeamRun.issueId,
      action: SWARM_ACTIVITY_ACTIONS.qaStarted,
      details: {
        teamRunId: result.reviewedTeamRun.id,
        qaTeamRunId: result.qaTeamRun.id,
        attempt: result.reviewedTeamRun.attempt,
        mainStatus: result.reviewedTeamRun.status,
        qaStatus: result.qaTeamRun.status,
        qaOrchestratorTemplateId: result.qaTeamRun.orchestratorTemplateId,
        qaOrchestratorInstanceId: result.orchestratorInstance.id,
        artifactCount: result.qaTeamRun.inputArtifactRefs.length,
      },
    });
  }

  async function logQaDecision(result: {
    decision: SwarmQaDecisionRecord;
    reviewedTeamRun: SwarmTeamRun;
    qaTeamRun: SwarmTeamRun;
    retryTeamRun: unknown;
  }) {
    const retryTeamRun = result.retryTeamRun as { teamRun?: { id?: unknown } } | null;
    const retryTeamRunId =
      retryTeamRun && typeof retryTeamRun.teamRun?.id === "string"
        ? retryTeamRun.teamRun.id
        : null;
    await writeSwarmActivity({
      companyId: result.reviewedTeamRun.companyId,
      issueId: result.reviewedTeamRun.issueId,
      action: SWARM_ACTIVITY_ACTIONS.qaDecisionRecorded,
      details: {
        teamRunId: result.reviewedTeamRun.id,
        qaTeamRunId: result.qaTeamRun.id,
        decisionId: result.decision.id,
        attempt: result.decision.attempt,
        decision: result.decision.decision,
        confidence: result.decision.confidence,
        reasons: result.decision.reasons,
        requiredFixes: result.decision.requiredFixes,
        reviewedArtifactCount: result.decision.artifactRefsReviewed.length,
        mainStatus: result.reviewedTeamRun.status,
        qaStatus: result.qaTeamRun.status,
        retryTeamRunId,
      },
    });
  }

  async function loadTeamRun(
    companyId: string,
    teamRunId: string,
    reader: SelectDb = db,
  ): Promise<SwarmTeamRun | null> {
    const row = await reader
      .select()
      .from(teamRuns)
      .where(and(eq(teamRuns.id, teamRunId), eq(teamRuns.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    return row ? toSharedTeamRun(row) : null;
  }

  async function loadQaTeamRunForReviewed(
    companyId: string,
    reviewedTeamRunId: string,
    reader: SelectDb = db,
  ): Promise<SwarmTeamRun | null> {
    const row = await reader
      .select()
      .from(teamRuns)
      .where(
        and(
          eq(teamRuns.companyId, companyId),
          eq(teamRuns.kind, "qa"),
          eq(teamRuns.reviewedTeamRunId, reviewedTeamRunId),
        ),
      )
      .then((rows) => rows[0] ?? null);
    return row ? toSharedTeamRun(row) : null;
  }

  async function loadQaReviewState(
    companyId: string,
    qaTeamRunId: string,
    reader: SelectDb = db,
  ): Promise<QaReviewState> {
    const qaTeamRun = await loadTeamRun(companyId, qaTeamRunId, reader);
    if (!qaTeamRun) {
      return { qaTeamRun: null, reviewedTeamRun: null, existingDecision: null };
    }
    const [reviewedTeamRun, existingDecision] = await Promise.all([
      qaTeamRun.reviewedTeamRunId ? loadTeamRun(companyId, qaTeamRun.reviewedTeamRunId, reader) : Promise.resolve(null),
      reader
        .select()
        .from(qaDecisions)
        .where(and(eq(qaDecisions.companyId, companyId), eq(qaDecisions.qaTeamRunId, qaTeamRunId)))
        .then((rows) => rows[0] ?? null),
    ]);
    return {
      qaTeamRun,
      reviewedTeamRun,
      existingDecision: existingDecision ? toSharedQaDecision(existingDecision) : null,
    };
  }

  async function getTemplateWithActiveRevision(
    companyId: string,
    templateId: string,
    reader: SelectDb = db,
  ): Promise<TemplateWithRevision> {
    const templateRow = await reader
      .select()
      .from(agentTemplates)
      .where(and(eq(agentTemplates.id, templateId), visibleTemplatePredicate(companyId)))
      .then((rows) => rows[0] ?? null);
    if (!templateRow) throw notFound("Agent template not found");

    const revisionRow = await reader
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

  async function createQaTeamRunRecord(
    input: CreateQaTeamRunRecordInput,
    writer: InsertDb = db,
  ): Promise<SwarmTeamRun> {
    const row = await writer
      .insert(teamRuns)
      .values({
        companyId: input.companyId,
        issueId: input.issueId,
        kind: "qa",
        attempt: input.attempt,
        status: input.status,
        orchestratorTemplateId: input.orchestratorTemplateId,
        orchestratorTemplateRevisionId: input.orchestratorTemplateRevisionId,
        inputArtifactRefs: input.inputArtifactRefs,
        reviewedTeamRunId: input.reviewedTeamRunId,
      })
      .returning()
      .then((rows) => rows[0] ?? null);
    if (!row) throw new Error("Failed to create QA TeamRun");
    return toSharedTeamRun(row);
  }

  async function transitionTeamRunStatusRecord(
    companyId: string,
    teamRunId: string,
    fromStatus: SwarmTeamRunStatus,
    toStatus: SwarmTeamRunStatus,
    patch: Partial<Pick<SwarmTeamRun, "orchestratorInstanceId" | "outputArtifactRefs">> = {},
    writer: UpdateDb = db,
  ): Promise<SwarmTeamRun | null> {
    const row = await writer
      .update(teamRuns)
      .set({ ...patch, status: toStatus, updatedAt: new Date() })
      .where(and(eq(teamRuns.id, teamRunId), eq(teamRuns.companyId, companyId), eq(teamRuns.status, fromStatus)))
      .returning()
      .then((rows) => rows[0] ?? null);
    return row ? toSharedTeamRun(row) : null;
  }

  async function assembleAgent(companyId: string, request: SpawnRequest, database: RuntimeDb = db) {
    return swarmAgentAssemblerService(database).assemble({ companyId, request });
  }

  async function createQaDecisionRecord(
    input: CreateQaDecisionRecordInput,
    writer: InsertDb = db,
  ): Promise<SwarmQaDecisionRecord> {
    const row = await writer
      .insert(qaDecisions)
      .values({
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
      })
      .returning()
      .then((rows) => rows[0] ?? null);
    if (!row) throw new Error("Failed to record QA decision");
    return toSharedQaDecision(row);
  }

  async function markIssueAccepted(_companyId: string, issueId: string, database: RuntimeDb = db) {
    await issueService(db).update(issueId, { status: "done" }, database);
  }

  async function markIssueBlocked(_companyId: string, issueId: string, database: RuntimeDb = db) {
    await issueService(db).update(issueId, { status: "blocked" }, database);
  }

  async function createRetryMainTeamRun(input: {
    companyId: string;
    issueId: string;
    attempt: number;
    supersedesTeamRunId: string;
    qaFeedbackRef: SwarmArtifactRef;
    retry: RetryMainTeamRunInput;
    fallbackInputArtifactRefs: SwarmArtifactRef[];
  }, database: RuntimeDb = db) {
    return swarmTeamRunService(database).createMainTeamRun({
      companyId: input.companyId,
      issueId: input.issueId,
      orchestratorTemplateId: input.retry.orchestratorTemplateId,
      taskSlice: input.retry.taskSlice,
      contextRefs: input.retry.contextRefs,
      requestedBudget: input.retry.requestedBudget,
      inputArtifactRefs: input.retry.inputArtifactRefs ?? input.fallbackInputArtifactRefs,
      attempt: input.attempt,
      qaFeedbackRef: input.qaFeedbackRef,
      supersedesTeamRunId: input.supersedesTeamRunId,
    });
  }

  async function createQaTeamRunAtomically(input: CreateQaTeamRunInput) {
    try {
      return await db.transaction(async (tx) => {
        const reviewed = await loadTeamRun(input.companyId, input.reviewedTeamRunId, tx);
        if (!reviewed) throw notFound("Reviewed TeamRun not found");
        assertReviewableMainTeamRun(reviewed);

        const existingQaRun = await loadQaTeamRunForReviewed(input.companyId, input.reviewedTeamRunId, tx);
        if (existingQaRun) throw conflict("Main TeamRun already has a QA TeamRun");

        const { template, revision } = await getTemplateWithActiveRevision(
          input.companyId,
          input.qaOrchestratorTemplateId,
          tx,
        );
        if (template.role !== "qa_orchestrator") {
          throw unprocessable("QA TeamRun requires a qa_orchestrator template");
        }

        const qaTeamRun = await createQaTeamRunRecord({
          companyId: input.companyId,
          issueId: reviewed.issueId,
          attempt: reviewed.attempt,
          status: "assembling",
          orchestratorTemplateId: template.id,
          orchestratorTemplateRevisionId: revision.id,
          inputArtifactRefs: reviewed.outputArtifactRefs,
          reviewedTeamRunId: reviewed.id,
        }, tx);

        const pendingMainTeamRun = await transitionTeamRunStatusRecord(
          input.companyId,
          reviewed.id,
          "result_produced",
          "qa_pending",
          {},
          tx,
        );
        if (!pendingMainTeamRun) throw conflict("Reviewed TeamRun status changed before QA could be attached");

        const assembly = await assembleAgent(input.companyId, {
          teamRunId: qaTeamRun.id,
          templateId: template.id,
          templateRevisionId: revision.id,
          role: "qa_orchestrator",
          taskSlice: input.taskSlice,
          contextRefs: scopedContextRefs(input.contextRefs, qaTeamRun.id),
          requestedBudget: input.requestedBudget,
        }, tx as unknown as RuntimeDb);

        const runningQaTeamRun = await transitionTeamRunStatusRecord(
          input.companyId,
          qaTeamRun.id,
          "assembling",
          "running",
          { orchestratorInstanceId: assembly.agentInstance.id },
          tx,
        );
        if (!runningQaTeamRun) throw conflict("QA TeamRun status changed before transition could be persisted");

        return {
          qaTeamRun: runningQaTeamRun,
          reviewedTeamRun: pendingMainTeamRun,
          orchestratorInstance: assembly.agentInstance,
        };
      });
    } catch (error) {
      if (isUniqueQaConflict(error)) throw conflict("Main TeamRun already has a QA TeamRun");
      throw error;
    }
  }

  async function recordDecisionAtomically(input: RecordQaDecisionInput, decisionInput: SwarmQaDecisionInput) {
    try {
      return await db.transaction(async (tx) => {
        const state = await loadQaReviewState(input.companyId, input.qaTeamRunId, tx);
        assertCanRecordDecision(state);
        const qaTeamRun = state.qaTeamRun!;
        const reviewedTeamRun = state.reviewedTeamRun!;
        const retryMainTeamRun = input.retryMainTeamRun;
        if (decisionInput.decision === "reject" && reviewedTeamRun.attempt < MAX_QA_ATTEMPTS && !retryMainTeamRun) {
          throw unprocessable("Rejecting the first QA attempt requires retry TeamRun input");
        }

        const decision = await createQaDecisionRecord({
          companyId: input.companyId,
          issueId: reviewedTeamRun.issueId,
          qaTeamRunId: qaTeamRun.id,
          reviewedTeamRunId: reviewedTeamRun.id,
          attempt: reviewedTeamRun.attempt,
          decision: decisionInput,
        }, tx);

        if (decision.decision === "accept") {
          const acceptedMain = await transitionTeamRunStatusRecord(
            input.companyId,
            reviewedTeamRun.id,
            "qa_pending",
            "accepted",
            {},
            tx,
          );
          if (!acceptedMain) throw conflict("Reviewed TeamRun status changed before QA acceptance could be persisted");
          const acceptedQa = await transitionTeamRunStatusRecord(
            input.companyId,
            qaTeamRun.id,
            "running",
            "accepted",
            {},
            tx,
          );
          if (!acceptedQa) throw conflict("QA TeamRun status changed before QA acceptance could be persisted");
          await markIssueAccepted(input.companyId, reviewedTeamRun.issueId, tx as unknown as RuntimeDb);
          return { decision, reviewedTeamRun: acceptedMain, qaTeamRun: acceptedQa, retryTeamRun: null };
        }

        const feedbackRef = qaDecisionArtifactRef(decision);
        if (reviewedTeamRun.attempt >= MAX_QA_ATTEMPTS) {
          const escalatedMain = await transitionTeamRunStatusRecord(
            input.companyId,
            reviewedTeamRun.id,
            "qa_pending",
            "escalated",
            {},
            tx,
          );
          if (!escalatedMain) throw conflict("Reviewed TeamRun status changed before QA escalation could be persisted");
          const rejectedQa = await transitionTeamRunStatusRecord(
            input.companyId,
            qaTeamRun.id,
            "running",
            "rejected",
            {},
            tx,
          );
          if (!rejectedQa) throw conflict("QA TeamRun status changed before QA rejection could be persisted");
          await markIssueBlocked(input.companyId, reviewedTeamRun.issueId, tx as unknown as RuntimeDb);
          return { decision, reviewedTeamRun: escalatedMain, qaTeamRun: rejectedQa, retryTeamRun: null };
        }

        const rejectedMain = await transitionTeamRunStatusRecord(
          input.companyId,
          reviewedTeamRun.id,
          "qa_pending",
          "rejected",
          {},
          tx,
        );
        if (!rejectedMain) throw conflict("Reviewed TeamRun status changed before QA rejection could be persisted");
        const rejectedQa = await transitionTeamRunStatusRecord(
          input.companyId,
          qaTeamRun.id,
          "running",
          "rejected",
          {},
          tx,
        );
        if (!rejectedQa) throw conflict("QA TeamRun status changed before QA rejection could be persisted");

        const retryTeamRun = await createRetryMainTeamRun({
          companyId: input.companyId,
          issueId: reviewedTeamRun.issueId,
          attempt: reviewedTeamRun.attempt + 1,
          supersedesTeamRunId: reviewedTeamRun.id,
          qaFeedbackRef: feedbackRef,
          retry: retryMainTeamRun!,
          fallbackInputArtifactRefs: [
            ...reviewedTeamRun.inputArtifactRefs,
            ...reviewedTeamRun.outputArtifactRefs,
          ],
        }, tx as unknown as RuntimeDb);

        return { decision, reviewedTeamRun: rejectedMain, qaTeamRun: rejectedQa, retryTeamRun };
      });
    } catch (error) {
      if (isUniqueQaConflict(error)) throw conflict("QA decision already recorded");
      throw error;
    }
  }

  return {
    createQaTeamRun: async (input: CreateQaTeamRunInput) => {
      if (
        !deps.loadTeamRun &&
        !deps.loadQaTeamRunForReviewed &&
        !deps.getTemplateWithActiveRevision &&
        !deps.createQaTeamRunRecord &&
        !deps.transitionTeamRunStatusRecord &&
        !deps.assembleAgent
      ) {
        const result = await createQaTeamRunAtomically(input);
        await logQaStarted(result);
        return result;
      }

      const reviewed = await (deps.loadTeamRun ?? loadTeamRun)(input.companyId, input.reviewedTeamRunId);
      if (!reviewed) throw notFound("Reviewed TeamRun not found");
      assertReviewableMainTeamRun(reviewed);

      const existingQaRun = await (deps.loadQaTeamRunForReviewed ?? loadQaTeamRunForReviewed)(
        input.companyId,
        input.reviewedTeamRunId,
      );
      if (existingQaRun) throw conflict("Main TeamRun already has a QA TeamRun");

      const { template, revision } = await (deps.getTemplateWithActiveRevision ?? getTemplateWithActiveRevision)(
        input.companyId,
        input.qaOrchestratorTemplateId,
      );
      if (template.role !== "qa_orchestrator") {
        throw unprocessable("QA TeamRun requires a qa_orchestrator template");
      }

      let qaTeamRun: SwarmTeamRun;
      try {
        qaTeamRun = await (deps.createQaTeamRunRecord ?? createQaTeamRunRecord)({
          companyId: input.companyId,
          issueId: reviewed.issueId,
          attempt: reviewed.attempt,
          status: "assembling",
          orchestratorTemplateId: template.id,
          orchestratorTemplateRevisionId: revision.id,
          inputArtifactRefs: reviewed.outputArtifactRefs,
          reviewedTeamRunId: reviewed.id,
        });
      } catch (error) {
        if (isUniqueQaConflict(error)) throw conflict("Main TeamRun already has a QA TeamRun");
        throw error;
      }

      let assembly: SwarmAgentAssemblyResult;
      try {
        assembly = await (deps.assembleAgent ?? assembleAgent)(input.companyId, {
          teamRunId: qaTeamRun.id,
          templateId: template.id,
          templateRevisionId: revision.id,
          role: "qa_orchestrator",
          taskSlice: input.taskSlice,
          contextRefs: scopedContextRefs(input.contextRefs, qaTeamRun.id),
          requestedBudget: input.requestedBudget,
        });
      } catch (error) {
        await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
          input.companyId,
          qaTeamRun.id,
          "assembling",
          "failed",
        );
        throw error;
      }

      const runningQaTeamRun = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
        input.companyId,
        qaTeamRun.id,
        "assembling",
        "running",
        { orchestratorInstanceId: assembly.agentInstance.id },
      );
      if (!runningQaTeamRun) throw conflict("QA TeamRun status changed before transition could be persisted");

      const pendingMainTeamRun = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
        input.companyId,
        reviewed.id,
        "result_produced",
        "qa_pending",
      );
      if (!pendingMainTeamRun) throw conflict("Reviewed TeamRun status changed before QA could be attached");

      const result = { qaTeamRun: runningQaTeamRun, reviewedTeamRun: pendingMainTeamRun, orchestratorInstance: assembly.agentInstance };
      await logQaStarted(result);
      return result;
    },

    recordDecision: async (input: RecordQaDecisionInput) => {
      const decisionInput = qaDecisionInputSchema.parse(input.decision);
      if (
        !deps.loadQaReviewState &&
        !deps.createQaDecisionRecord &&
        !deps.transitionTeamRunStatusRecord &&
        !deps.markIssueAccepted &&
        !deps.markIssueBlocked &&
        !deps.createRetryMainTeamRun
      ) {
        const result = await recordDecisionAtomically(input, decisionInput);
        await logQaDecision(result);
        return result;
      }

      const state = await (deps.loadQaReviewState ?? loadQaReviewState)(input.companyId, input.qaTeamRunId);
      assertCanRecordDecision(state);
      const qaTeamRun = state.qaTeamRun!;
      const reviewedTeamRun = state.reviewedTeamRun!;
      const retryMainTeamRun = input.retryMainTeamRun;
      if (decisionInput.decision === "reject" && reviewedTeamRun.attempt < MAX_QA_ATTEMPTS && !retryMainTeamRun) {
        throw unprocessable("Rejecting the first QA attempt requires retry TeamRun input");
      }

      let decision: SwarmQaDecisionRecord;
      try {
        decision = await (deps.createQaDecisionRecord ?? createQaDecisionRecord)({
          companyId: input.companyId,
          issueId: reviewedTeamRun.issueId,
          qaTeamRunId: qaTeamRun.id,
          reviewedTeamRunId: reviewedTeamRun.id,
          attempt: reviewedTeamRun.attempt,
          decision: decisionInput,
        });
      } catch (error) {
        if (isUniqueQaConflict(error)) throw conflict("QA decision already recorded");
        throw error;
      }

      if (decision.decision === "accept") {
        const acceptedMain = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
          input.companyId,
          reviewedTeamRun.id,
          "qa_pending",
          "accepted",
        );
        if (!acceptedMain) throw conflict("Reviewed TeamRun status changed before QA acceptance could be persisted");
        const acceptedQa = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
          input.companyId,
          qaTeamRun.id,
          "running",
          "accepted",
        );
        if (!acceptedQa) throw conflict("QA TeamRun status changed before QA acceptance could be persisted");
        await (deps.markIssueAccepted ?? markIssueAccepted)(input.companyId, reviewedTeamRun.issueId);
        const result = { decision, reviewedTeamRun: acceptedMain, qaTeamRun: acceptedQa, retryTeamRun: null };
        await logQaDecision(result);
        return result;
      }

      const feedbackRef = qaDecisionArtifactRef(decision);
      if (reviewedTeamRun.attempt >= MAX_QA_ATTEMPTS) {
        const escalatedMain = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
          input.companyId,
          reviewedTeamRun.id,
          "qa_pending",
          "escalated",
        );
        if (!escalatedMain) throw conflict("Reviewed TeamRun status changed before QA escalation could be persisted");
        const rejectedQa = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
          input.companyId,
          qaTeamRun.id,
          "running",
          "rejected",
        );
        if (!rejectedQa) throw conflict("QA TeamRun status changed before QA rejection could be persisted");
        await (deps.markIssueBlocked ?? markIssueBlocked)(input.companyId, reviewedTeamRun.issueId);
        const result = { decision, reviewedTeamRun: escalatedMain, qaTeamRun: rejectedQa, retryTeamRun: null };
        await logQaDecision(result);
        return result;
      }

      const rejectedMain = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
        input.companyId,
        reviewedTeamRun.id,
        "qa_pending",
        "rejected",
      );
      if (!rejectedMain) throw conflict("Reviewed TeamRun status changed before QA rejection could be persisted");
      const rejectedQa = await (deps.transitionTeamRunStatusRecord ?? transitionTeamRunStatusRecord)(
        input.companyId,
        qaTeamRun.id,
        "running",
        "rejected",
      );
      if (!rejectedQa) throw conflict("QA TeamRun status changed before QA rejection could be persisted");

      const retryTeamRun = await (deps.createRetryMainTeamRun ?? createRetryMainTeamRun)({
        companyId: input.companyId,
        issueId: reviewedTeamRun.issueId,
        attempt: reviewedTeamRun.attempt + 1,
        supersedesTeamRunId: reviewedTeamRun.id,
        qaFeedbackRef: feedbackRef,
        retry: retryMainTeamRun!,
        fallbackInputArtifactRefs: [
          ...reviewedTeamRun.inputArtifactRefs,
          ...reviewedTeamRun.outputArtifactRefs,
        ],
      });

      const result = { decision, reviewedTeamRun: rejectedMain, qaTeamRun: rejectedQa, retryTeamRun };
      await logQaDecision(result);
      return result;
    },
  };
}
