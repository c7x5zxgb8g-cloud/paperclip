import { and, desc, eq, sql, type SQLWrapper } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agentCheckpoints,
  agentInstances,
  resolvedAgentSpecs,
  resolvedToolPolicies,
  teamRuns,
} from "@paperclipai/db";
import type {
  SwarmAgentCheckpoint,
  SwarmAgentCheckpointPayloadEnvelope,
  SwarmArtifactRef,
} from "@paperclipai/shared";
import { agentCheckpointPayloadEnvelopeSchema } from "@paperclipai/shared";
import { conflict, notFound, unprocessable } from "../errors.js";

type AgentCheckpointRow = typeof agentCheckpoints.$inferSelect;

type CheckpointAppendState = {
  agentInstance: {
    id: string;
    companyId: string;
    teamRunId: string;
    templateRevisionId: string;
    status: string;
  } | null;
  teamRun: { id: string; companyId: string; status: string } | null;
  resolvedAgentSpec: { id: string; templateRevisionId: string; toolPolicyRevisionId: string } | null;
  resolvedToolPolicy: { id: string; toolPolicyRevisionId: string } | null;
  latestCheckpoint: Pick<SwarmAgentCheckpoint, "sequence"> | null;
};

type CheckpointStateReader = Pick<Db, "select">;
type CheckpointWriter = Pick<Db, "insert">;

export type AppendSwarmCheckpointInput = {
  companyId: string;
  agentInstanceId: string;
  checkpointArtifactRef: SwarmArtifactRef;
  payload: SwarmAgentCheckpointPayloadEnvelope;
  summary?: string;
  metadata?: Record<string, unknown>;
};

export type GetLatestSwarmCheckpointInput = {
  companyId: string;
  agentInstanceId: string;
};

type CreateCheckpointRecordInput = AppendSwarmCheckpointInput & {
  teamRunId: string;
  templateRevisionId: string;
  toolPolicyRevisionId: string;
  sequence: number;
};

export type SwarmCheckpointServiceDeps = {
  loadAppendState?: (input: AppendSwarmCheckpointInput) => Promise<CheckpointAppendState>;
  createCheckpointRecord?: (input: CreateCheckpointRecordInput) => Promise<SwarmAgentCheckpoint>;
  getLatestCheckpoint?: (input: GetLatestSwarmCheckpointInput) => Promise<SwarmAgentCheckpoint | null>;
};

const CHECKPOINTABLE_AGENT_STATUSES = new Set(["running", "checkpointed"]);
const CHECKPOINTABLE_TEAM_RUN_STATUSES = new Set(["assembling", "running"]);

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

function assertCanAppendCheckpoint(state: CheckpointAppendState) {
  if (!state.agentInstance) throw notFound("AgentInstance not found");
  if (!state.teamRun) throw conflict("AgentInstance TeamRun not found");
  if (!CHECKPOINTABLE_AGENT_STATUSES.has(state.agentInstance.status)) {
    throw conflict("AgentInstance is not checkpointable");
  }
  if (!CHECKPOINTABLE_TEAM_RUN_STATUSES.has(state.teamRun.status)) {
    throw conflict("AgentInstance cannot checkpoint because TeamRun is not active");
  }
  if (!state.resolvedAgentSpec || !state.resolvedToolPolicy) {
    throw conflict("AgentInstance cannot checkpoint until resolved specs are persisted");
  }
}

export function swarmCheckpointService(db: Db, deps: SwarmCheckpointServiceDeps = {}) {
  async function getLatestCheckpoint(
    input: GetLatestSwarmCheckpointInput,
    reader: CheckpointStateReader = db,
  ) {
    const row = await reader
      .select()
      .from(agentCheckpoints)
      .where(
        and(
          eq(agentCheckpoints.companyId, input.companyId),
          eq(agentCheckpoints.agentInstanceId, input.agentInstanceId),
        ),
      )
      .orderBy(desc(agentCheckpoints.sequence), desc(agentCheckpoints.createdAt))
      .then((rows) => rows[0] ?? null);
    return row ? toSharedCheckpoint(row) : null;
  }

  async function loadAppendState(
    input: AppendSwarmCheckpointInput,
    reader: CheckpointStateReader = db,
  ): Promise<CheckpointAppendState> {
    const agentInstance = await reader
      .select({
        id: agentInstances.id,
        companyId: agentInstances.companyId,
        teamRunId: agentInstances.teamRunId,
        templateRevisionId: agentInstances.templateRevisionId,
        status: agentInstances.status,
      })
      .from(agentInstances)
      .where(
        and(
          eq(agentInstances.id, input.agentInstanceId),
          eq(agentInstances.companyId, input.companyId),
        ),
      )
      .then((rows) => rows[0] ?? null);

    if (!agentInstance) {
      return {
        agentInstance: null,
        teamRun: null,
        resolvedAgentSpec: null,
        resolvedToolPolicy: null,
        latestCheckpoint: null,
      };
    }

    const [teamRun, resolvedAgentSpec, resolvedToolPolicy, latestCheckpoint] = await Promise.all([
      reader
        .select({ id: teamRuns.id, companyId: teamRuns.companyId, status: teamRuns.status })
        .from(teamRuns)
        .where(and(eq(teamRuns.id, agentInstance.teamRunId), eq(teamRuns.companyId, input.companyId)))
        .then((rows) => rows[0] ?? null),
      reader
        .select({
          id: resolvedAgentSpecs.id,
          templateRevisionId: resolvedAgentSpecs.templateRevisionId,
          toolPolicyRevisionId: resolvedAgentSpecs.toolPolicyRevisionId,
        })
        .from(resolvedAgentSpecs)
        .where(
          and(
            eq(resolvedAgentSpecs.agentInstanceId, input.agentInstanceId),
            eq(resolvedAgentSpecs.companyId, input.companyId),
          ),
        )
        .then((rows) => rows[0] ?? null),
      reader
        .select({
          id: resolvedToolPolicies.id,
          toolPolicyRevisionId: resolvedToolPolicies.toolPolicyRevisionId,
        })
        .from(resolvedToolPolicies)
        .where(
          and(
            eq(resolvedToolPolicies.agentInstanceId, input.agentInstanceId),
            eq(resolvedToolPolicies.companyId, input.companyId),
          ),
        )
        .then((rows) => rows[0] ?? null),
      deps.getLatestCheckpoint
        ? deps.getLatestCheckpoint(input)
        : getLatestCheckpoint(input, reader),
    ]);

    return { agentInstance, teamRun, resolvedAgentSpec, resolvedToolPolicy, latestCheckpoint };
  }

  async function createCheckpointRecord(
    input: CreateCheckpointRecordInput,
    writer: CheckpointWriter = db,
  ): Promise<SwarmAgentCheckpoint> {
    const row = await writer
      .insert(agentCheckpoints)
      .values({
        companyId: input.companyId,
        agentInstanceId: input.agentInstanceId,
        teamRunId: input.teamRunId,
        templateRevisionId: input.templateRevisionId,
        toolPolicyRevisionId: input.toolPolicyRevisionId,
        sequence: input.sequence,
        checkpointArtifactRef: input.checkpointArtifactRef,
        payload: input.payload,
        summary: input.summary ?? "",
        metadata: input.metadata ?? {},
      })
      .returning()
      .then((rows) => rows[0] ?? null);
    if (!row) throw new Error("Failed to create AgentCheckpoint");
    return toSharedCheckpoint(row);
  }

  async function lockCheckpointSequence(tx: { execute?: (query: string | SQLWrapper) => unknown }, agentInstanceId: string) {
    if (!tx.execute) return;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${agentInstanceId}, 17))`);
  }

  async function appendCheckpointInTransaction(input: AppendSwarmCheckpointInput) {
    return db.transaction(async (tx) => {
      await lockCheckpointSequence(tx, input.agentInstanceId);
      const state = await loadAppendState(input, tx);
      assertCanAppendCheckpoint(state);
      const payload = input.payload;
      if (payload.spec.templateRevisionId !== state.agentInstance!.templateRevisionId) {
        throw unprocessable("Checkpoint payload template revision does not match AgentInstance");
      }
      if (state.resolvedAgentSpec!.templateRevisionId !== state.agentInstance!.templateRevisionId) {
        throw conflict("AgentInstance resolved spec does not match its template revision");
      }

      const sequence = (state.latestCheckpoint?.sequence ?? 0) + 1;
      return createCheckpointRecord({
        ...input,
        teamRunId: state.agentInstance!.teamRunId,
        templateRevisionId: state.resolvedAgentSpec!.templateRevisionId,
        toolPolicyRevisionId: state.resolvedToolPolicy!.toolPolicyRevisionId,
        sequence,
      }, tx);
    });
  }

  return {
    appendCheckpoint: async (input: AppendSwarmCheckpointInput) => {
      const payload = agentCheckpointPayloadEnvelopeSchema.parse(input.payload);
      if (payload.spec.templateRevisionId.trim() === "") {
        throw unprocessable("Checkpoint payload template revision is required");
      }

      if (!deps.loadAppendState && !deps.createCheckpointRecord) {
        return appendCheckpointInTransaction({ ...input, payload });
      }

      const state = await (deps.loadAppendState ?? loadAppendState)({ ...input, payload });
      assertCanAppendCheckpoint(state);
      if (payload.spec.templateRevisionId !== state.agentInstance!.templateRevisionId) {
        throw unprocessable("Checkpoint payload template revision does not match AgentInstance");
      }
      if (state.resolvedAgentSpec!.templateRevisionId !== state.agentInstance!.templateRevisionId) {
        throw conflict("AgentInstance resolved spec does not match its template revision");
      }

      const sequence = (state.latestCheckpoint?.sequence ?? 0) + 1;
      return (deps.createCheckpointRecord ?? createCheckpointRecord)({
        ...input,
        payload,
        teamRunId: state.agentInstance!.teamRunId,
        templateRevisionId: state.resolvedAgentSpec!.templateRevisionId,
        toolPolicyRevisionId: state.resolvedToolPolicy!.toolPolicyRevisionId,
        sequence,
      });
    },

    getLatestCheckpoint: (input: GetLatestSwarmCheckpointInput) =>
      (deps.getLatestCheckpoint ?? getLatestCheckpoint)(input),
  };
}
