import { and, asc, desc, eq, inArray, isNull, or, type SQL } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agentCheckpoints,
  agentInstances,
  agentTemplateRevisions,
  agentTemplates,
  issues,
  qaDecisions,
  resolvedAgentSpecs,
  resolvedToolPolicies,
  teamRuns,
} from "@paperclipai/db";
import type {
  SwarmAgentCheckpoint,
  SwarmAgentInstance,
  SwarmAgentInstanceDetail,
  SwarmAgentKillReason,
  SwarmAgentInstanceStatus,
  SwarmAgentInstanceSummary,
  SwarmAgentTemplate,
  SwarmAgentTemplateRevision,
  SwarmIssueSummary,
  SwarmQaDecisionRecord,
  SwarmTeamRun,
  SwarmTeamRunDetail,
  SwarmTeamRunKind,
  SwarmTeamRunStatus,
  SwarmTeamRunSummary,
  SwarmTemplateSummary,
} from "@paperclipai/shared";
import { notFound } from "../errors.js";

const DEFAULT_TEAM_RUN_LIMIT = 50;
const MAX_TEAM_RUN_LIMIT = 200;
const ACTIVE_MAIN_TEAM_RUN_STATUSES = new Set<SwarmTeamRunStatus>([
  "queued",
  "assembling",
  "running",
  "result_produced",
  "qa_pending",
]);

type TeamRunRow = typeof teamRuns.$inferSelect;
type AgentInstanceRow = typeof agentInstances.$inferSelect;
type AgentCheckpointRow = typeof agentCheckpoints.$inferSelect;
type QaDecisionRow = typeof qaDecisions.$inferSelect;
type AgentTemplateRow = typeof agentTemplates.$inferSelect;
type AgentTemplateRevisionRow = typeof agentTemplateRevisions.$inferSelect;
type ResolvedAgentSpecRow = typeof resolvedAgentSpecs.$inferSelect;
type ResolvedToolPolicyRow = typeof resolvedToolPolicies.$inferSelect;

type IssueScopeRow = {
  id: string;
};

export type ListSwarmTeamRunsInput = {
  companyId: string;
  issueId?: string;
  kind?: SwarmTeamRunKind;
  status?: SwarmTeamRunStatus;
  limit?: number;
};

export type SwarmVisibilityDeps = {
  listTemplateRows?: (companyId: string) => Promise<AgentTemplateRow[]>;
  loadActiveTemplateRevision?: (
    companyId: string,
    template: AgentTemplateRow,
  ) => Promise<AgentTemplateRevisionRow | null>;
  listTeamRunRows?: (input: Required<Pick<ListSwarmTeamRunsInput, "companyId" | "limit">> & Partial<ListSwarmTeamRunsInput>) => Promise<TeamRunRow[]>;
  loadTeamRunRow?: (companyId: string, teamRunId: string) => Promise<TeamRunRow | null>;
  listAgentRowsForTeamRuns?: (companyId: string, teamRunIds: string[]) => Promise<AgentInstanceRow[]>;
  loadAgentRow?: (companyId: string, agentInstanceId: string) => Promise<AgentInstanceRow | null>;
  listCheckpointRowsForAgentIds?: (companyId: string, agentInstanceIds: string[]) => Promise<AgentCheckpointRow[]>;
  listQaDecisionRowsForTeamRuns?: (companyId: string, teamRunIds: string[]) => Promise<QaDecisionRow[]>;
  loadResolvedAgentSpecRow?: (companyId: string, agentInstanceId: string) => Promise<ResolvedAgentSpecRow | null>;
  loadResolvedToolPolicyRow?: (companyId: string, agentInstanceId: string) => Promise<ResolvedToolPolicyRow | null>;
  loadIssueRow?: (companyId: string, issueId: string) => Promise<IssueScopeRow | null>;
};

function normalizeLimit(value: number | undefined) {
  if (!Number.isFinite(value)) return DEFAULT_TEAM_RUN_LIMIT;
  return Math.max(1, Math.min(MAX_TEAM_RUN_LIMIT, Math.trunc(value ?? DEFAULT_TEAM_RUN_LIMIT)));
}

function toSharedTemplate(row: AgentTemplateRow): SwarmAgentTemplate {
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

function toSharedTemplateRevision(row: AgentTemplateRevisionRow): SwarmAgentTemplateRevision {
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

function toSharedAgentInstance(row: AgentInstanceRow): SwarmAgentInstance {
  return {
    id: row.id,
    companyId: row.companyId,
    issueId: row.issueId,
    teamRunId: row.teamRunId,
    parentAgentInstanceId: row.parentAgentInstanceId,
    templateId: row.templateId,
    templateRevisionId: row.templateRevisionId,
    role: row.role,
    status: row.status,
    killReason: row.killReason as SwarmAgentKillReason | null,
    checkpointRef: row.checkpointRef,
  };
}

function toSharedCheckpoint(row: AgentCheckpointRow): SwarmAgentCheckpoint {
  return {
    id: row.id,
    companyId: row.companyId,
    agentInstanceId: row.agentInstanceId,
    teamRunId: row.teamRunId,
    templateRevisionId: row.templateRevisionId,
    toolPolicyRevisionId: row.toolPolicyRevisionId,
    sequence: row.sequence,
    checkpointArtifactRef: row.checkpointArtifactRef,
    payload: row.payload,
    summary: row.summary,
    metadata: row.metadata,
    createdAt: row.createdAt.toISOString(),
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

function indexLatestCheckpoints(rows: AgentCheckpointRow[]) {
  const countByAgentId = new Map<string, number>();
  const latestByAgentId = new Map<string, SwarmAgentCheckpoint>();

  for (const row of rows) {
    countByAgentId.set(row.agentInstanceId, (countByAgentId.get(row.agentInstanceId) ?? 0) + 1);
    const shared = toSharedCheckpoint(row);
    const existing = latestByAgentId.get(row.agentInstanceId);
    if (!existing || shared.sequence > existing.sequence) {
      latestByAgentId.set(row.agentInstanceId, shared);
    }
  }

  return { countByAgentId, latestByAgentId };
}

function indexQaDecisions(rows: QaDecisionRow[]) {
  const byQaTeamRunId = new Map<string, SwarmQaDecisionRecord>();
  const byReviewedTeamRunId = new Map<string, SwarmQaDecisionRecord>();

  for (const row of rows) {
    const shared = toSharedQaDecision(row);
    byQaTeamRunId.set(row.qaTeamRunId, shared);
    byReviewedTeamRunId.set(row.reviewedTeamRunId, shared);
  }

  return { byQaTeamRunId, byReviewedTeamRunId };
}

function buildAgentSummary(
  row: AgentInstanceRow,
  checkpoints: ReturnType<typeof indexLatestCheckpoints>,
): SwarmAgentInstanceSummary {
  return {
    agentInstance: toSharedAgentInstance(row),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    latestCheckpoint: checkpoints.latestByAgentId.get(row.id) ?? null,
    checkpointCount: checkpoints.countByAgentId.get(row.id) ?? 0,
  };
}

function countAgents(rows: AgentInstanceRow[]): SwarmTeamRunSummary["agentCounts"] {
  const byStatus: Partial<Record<SwarmAgentInstanceStatus, number>> = {};
  for (const row of rows) {
    byStatus[row.status] = (byStatus[row.status] ?? 0) + 1;
  }
  return { total: rows.length, byStatus };
}

function qaDecisionForTeamRun(
  teamRun: SwarmTeamRun,
  decisions: ReturnType<typeof indexQaDecisions>,
) {
  if (teamRun.kind === "qa") {
    return decisions.byQaTeamRunId.get(teamRun.id) ?? null;
  }
  return decisions.byReviewedTeamRunId.get(teamRun.id) ?? null;
}

function buildTeamRunSummary(
  row: TeamRunRow,
  agentsByTeamRunId: Map<string, AgentInstanceRow[]>,
  decisions: ReturnType<typeof indexQaDecisions>,
): SwarmTeamRunSummary {
  const teamRun = toSharedTeamRun(row);
  const agents = agentsByTeamRunId.get(row.id) ?? [];
  const orchestrator = row.orchestratorInstanceId
    ? agents.find((agent) => agent.id === row.orchestratorInstanceId) ?? null
    : null;

  return {
    teamRun,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    orchestratorInstance: orchestrator ? toSharedAgentInstance(orchestrator) : null,
    agentCounts: countAgents(agents),
    qaDecision: qaDecisionForTeamRun(teamRun, decisions),
  };
}

function uniqueQaDecisions(summaries: SwarmTeamRunSummary[]) {
  const seen = new Set<string>();
  const result: SwarmQaDecisionRecord[] = [];
  for (const summary of summaries) {
    if (!summary.qaDecision || seen.has(summary.qaDecision.id)) continue;
    seen.add(summary.qaDecision.id);
    result.push(summary.qaDecision);
  }
  return result;
}

export function swarmVisibilityService(db: Db, deps: SwarmVisibilityDeps = {}) {
  async function listTemplateRows(companyId: string) {
    return db
      .select()
      .from(agentTemplates)
      .where(visibleTemplatePredicate(companyId))
      .orderBy(asc(agentTemplates.companyId), asc(agentTemplates.key));
  }

  async function loadActiveTemplateRevision(_companyId: string, template: AgentTemplateRow) {
    const row = await db
      .select()
      .from(agentTemplateRevisions)
      .where(
        and(
          eq(agentTemplateRevisions.templateId, template.id),
          template.activeRevisionId
            ? eq(agentTemplateRevisions.id, template.activeRevisionId)
            : eq(agentTemplateRevisions.status, "active"),
        ),
      )
      .orderBy(desc(agentTemplateRevisions.revision))
      .then((rows) => rows[0] ?? null);
    return row;
  }

  async function listTeamRunRows(input: Required<Pick<ListSwarmTeamRunsInput, "companyId" | "limit">> & Partial<ListSwarmTeamRunsInput>) {
    const conditions: SQL[] = [eq(teamRuns.companyId, input.companyId)];
    if (input.issueId) conditions.push(eq(teamRuns.issueId, input.issueId));
    if (input.kind) conditions.push(eq(teamRuns.kind, input.kind));
    if (input.status) conditions.push(eq(teamRuns.status, input.status));

    return db
      .select()
      .from(teamRuns)
      .where(and(...conditions))
      .orderBy(desc(teamRuns.createdAt), desc(teamRuns.id))
      .limit(input.limit);
  }

  async function loadTeamRunRow(companyId: string, teamRunId: string) {
    return db
      .select()
      .from(teamRuns)
      .where(and(eq(teamRuns.id, teamRunId), eq(teamRuns.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
  }

  async function listAgentRowsForTeamRuns(companyId: string, teamRunIds: string[]) {
    if (teamRunIds.length === 0) return [];
    return db
      .select()
      .from(agentInstances)
      .where(and(eq(agentInstances.companyId, companyId), inArray(agentInstances.teamRunId, teamRunIds)))
      .orderBy(asc(agentInstances.createdAt), asc(agentInstances.id));
  }

  async function loadAgentRow(companyId: string, agentInstanceId: string) {
    return db
      .select()
      .from(agentInstances)
      .where(and(eq(agentInstances.id, agentInstanceId), eq(agentInstances.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
  }

  async function listCheckpointRowsForAgentIds(companyId: string, agentInstanceIds: string[]) {
    if (agentInstanceIds.length === 0) return [];
    return db
      .select()
      .from(agentCheckpoints)
      .where(and(eq(agentCheckpoints.companyId, companyId), inArray(agentCheckpoints.agentInstanceId, agentInstanceIds)))
      .orderBy(desc(agentCheckpoints.sequence), desc(agentCheckpoints.createdAt));
  }

  async function listQaDecisionRowsForTeamRuns(companyId: string, teamRunIds: string[]) {
    if (teamRunIds.length === 0) return [];
    return db
      .select()
      .from(qaDecisions)
      .where(
        and(
          eq(qaDecisions.companyId, companyId),
          or(
            inArray(qaDecisions.qaTeamRunId, teamRunIds),
            inArray(qaDecisions.reviewedTeamRunId, teamRunIds),
          ),
        ),
      );
  }

  async function loadResolvedAgentSpecRow(companyId: string, agentInstanceId: string) {
    return db
      .select()
      .from(resolvedAgentSpecs)
      .where(and(eq(resolvedAgentSpecs.companyId, companyId), eq(resolvedAgentSpecs.agentInstanceId, agentInstanceId)))
      .then((rows) => rows[0] ?? null);
  }

  async function loadResolvedToolPolicyRow(companyId: string, agentInstanceId: string) {
    return db
      .select()
      .from(resolvedToolPolicies)
      .where(and(eq(resolvedToolPolicies.companyId, companyId), eq(resolvedToolPolicies.agentInstanceId, agentInstanceId)))
      .then((rows) => rows[0] ?? null);
  }

  async function loadIssueRow(companyId: string, issueId: string) {
    return db
      .select({ id: issues.id })
      .from(issues)
      .where(and(eq(issues.companyId, companyId), eq(issues.id, issueId)))
      .then((rows) => rows[0] ?? null);
  }

  async function summarizeTeamRuns(companyId: string, rows: TeamRunRow[]) {
    const teamRunIds = rows.map((row) => row.id);
    const agents = await (deps.listAgentRowsForTeamRuns ?? listAgentRowsForTeamRuns)(companyId, teamRunIds);
    const decisions = indexQaDecisions(
      await (deps.listQaDecisionRowsForTeamRuns ?? listQaDecisionRowsForTeamRuns)(companyId, teamRunIds),
    );
    const agentsByTeamRunId = new Map<string, AgentInstanceRow[]>();

    for (const agent of agents) {
      const list = agentsByTeamRunId.get(agent.teamRunId) ?? [];
      list.push(agent);
      agentsByTeamRunId.set(agent.teamRunId, list);
    }

    return rows.map((row) => buildTeamRunSummary(row, agentsByTeamRunId, decisions));
  }

  return {
    listTemplates: async (companyId: string): Promise<SwarmTemplateSummary[]> => {
      const templates = await (deps.listTemplateRows ?? listTemplateRows)(companyId);
      return Promise.all(templates.map(async (template) => ({
        template: toSharedTemplate(template),
        activeRevision: await (deps.loadActiveTemplateRevision ?? loadActiveTemplateRevision)(companyId, template)
          .then((revision) => revision ? toSharedTemplateRevision(revision) : null),
      })));
    },

    listTeamRuns: async (input: ListSwarmTeamRunsInput): Promise<SwarmTeamRunSummary[]> => {
      const normalizedInput = { ...input, limit: normalizeLimit(input.limit) };
      const rows = await (deps.listTeamRunRows ?? listTeamRunRows)(normalizedInput);
      return summarizeTeamRuns(input.companyId, rows);
    },

    getTeamRunDetail: async (companyId: string, teamRunId: string): Promise<SwarmTeamRunDetail> => {
      const row = await (deps.loadTeamRunRow ?? loadTeamRunRow)(companyId, teamRunId);
      if (!row) throw notFound("TeamRun not found");

      const agents = await (deps.listAgentRowsForTeamRuns ?? listAgentRowsForTeamRuns)(companyId, [teamRunId]);
      const checkpoints = indexLatestCheckpoints(
        await (deps.listCheckpointRowsForAgentIds ?? listCheckpointRowsForAgentIds)(
          companyId,
          agents.map((agent) => agent.id),
        ),
      );
      const decisions = indexQaDecisions(
        await (deps.listQaDecisionRowsForTeamRuns ?? listQaDecisionRowsForTeamRuns)(companyId, [teamRunId]),
      );
      const agentsByTeamRunId = new Map([[teamRunId, agents]]);
      const summary = buildTeamRunSummary(row, agentsByTeamRunId, decisions);

      return {
        ...summary,
        agentInstances: agents.map((agent) => buildAgentSummary(agent, checkpoints)),
        latestCheckpoints: [...checkpoints.latestByAgentId.values()],
      };
    },

    getAgentInstanceDetail: async (
      companyId: string,
      agentInstanceId: string,
    ): Promise<SwarmAgentInstanceDetail> => {
      const row = await (deps.loadAgentRow ?? loadAgentRow)(companyId, agentInstanceId);
      if (!row) throw notFound("AgentInstance not found");

      const [checkpointRows, resolvedAgentSpec, resolvedToolPolicy] = await Promise.all([
        (deps.listCheckpointRowsForAgentIds ?? listCheckpointRowsForAgentIds)(companyId, [agentInstanceId]),
        (deps.loadResolvedAgentSpecRow ?? loadResolvedAgentSpecRow)(companyId, agentInstanceId),
        (deps.loadResolvedToolPolicyRow ?? loadResolvedToolPolicyRow)(companyId, agentInstanceId),
      ]);
      const checkpoints = indexLatestCheckpoints(checkpointRows);

      return {
        ...buildAgentSummary(row, checkpoints),
        resolvedAgentSpec: resolvedAgentSpec?.spec ?? null,
        resolvedToolPolicy: resolvedToolPolicy?.policy ?? null,
      };
    },

    getIssueSwarmSummary: async (companyId: string, issueId: string): Promise<SwarmIssueSummary> => {
      const issue = await (deps.loadIssueRow ?? loadIssueRow)(companyId, issueId);
      if (!issue) throw notFound("Issue not found");

      const rows = await (deps.listTeamRunRows ?? listTeamRunRows)({
        companyId,
        issueId,
        limit: MAX_TEAM_RUN_LIMIT,
      });
      const teamRuns = await summarizeTeamRuns(companyId, rows);
      const qaDecisions = uniqueQaDecisions(teamRuns);
      const mainRuns = teamRuns.filter((summary) => summary.teamRun.kind === "main");
      const currentMainTeamRun =
        mainRuns.find((summary) => ACTIVE_MAIN_TEAM_RUN_STATUSES.has(summary.teamRun.status))
        ?? mainRuns[0]
        ?? null;

      return {
        issueId: issue.id,
        currentMainTeamRun,
        teamRuns,
        qaDecisions,
      };
    },
  };
}
