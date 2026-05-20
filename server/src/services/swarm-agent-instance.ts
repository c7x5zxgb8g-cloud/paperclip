import { createHash } from "node:crypto";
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
  SwarmAgentKillReason,
  SwarmAgentInstanceStatus,
  SwarmBudgetCeilings,
  SwarmRequestedBudget,
  SwarmResolvedToolPolicyEnvelope,
} from "@paperclipai/shared";
import { conflict, notFound, unprocessable } from "../errors.js";
import { swarmCheckpointService } from "./swarm-checkpoint.js";

type AgentInstanceStartState = {
  agentInstance: { id: string; companyId: string; status: string } | null;
  teamRun: { id: string; status: string } | null;
  resolvedAgentSpec: { id: string } | null;
  resolvedToolPolicy: { id: string } | null;
};

type AgentInstanceLifecycleState = {
  agentInstance: Pick<
    typeof agentInstances.$inferSelect,
    | "id"
    | "companyId"
    | "issueId"
    | "teamRunId"
    | "parentAgentInstanceId"
    | "templateId"
    | "templateRevisionId"
    | "role"
    | "status"
    | "killReason"
    | "checkpointRef"
  > | null;
  teamRun: { id: string; status: string } | null;
  resolvedAgentSpec: Pick<
    typeof resolvedAgentSpecs.$inferSelect,
    "id" | "templateRevisionId" | "toolPolicyRevisionId" | "spec"
  > | null;
  resolvedToolPolicy: Pick<
    typeof resolvedToolPolicies.$inferSelect,
    "id" | "toolPolicyRevisionId" | "policy"
  > | null;
  latestCheckpoint: SwarmAgentCheckpoint | null;
};

const ACTIVE_START_TEAM_RUN_STATUSES = new Set(["queued", "assembling", "running"]);
const REBUILD_ACTIVE_TEAM_RUN_STATUSES = new Set(["assembling", "running"]);
const KILLABLE_AGENT_INSTANCE_STATUSES = new Set(["running", "checkpointed", "failed", "expired"]);
const REBUILDABLE_AGENT_INSTANCE_STATUSES = new Set(["running", "checkpointed"]);

export type StartSwarmAgentInstanceInput = {
  companyId: string;
  agentInstanceId: string;
};

export type KillSwarmAgentInstanceInput = StartSwarmAgentInstanceInput & {
  reason: SwarmAgentKillReason;
};

export type RebuildSwarmAgentInstanceInput = StartSwarmAgentInstanceInput & {
  killReason: SwarmAgentKillReason;
  requestedBudget?: SwarmRequestedBudget;
};

export type SwarmAgentInstanceServiceDeps = {
  loadStartState?: (input: StartSwarmAgentInstanceInput) => Promise<AgentInstanceStartState>;
  markRunning?: (input: StartSwarmAgentInstanceInput) => Promise<{ id: string; companyId: string; status: string } | null>;
  loadLifecycleState?: (input: StartSwarmAgentInstanceInput) => Promise<AgentInstanceLifecycleState>;
  markKilled?: (
    input: KillSwarmAgentInstanceInput & { fromStatus: SwarmAgentInstanceStatus },
  ) => Promise<{ id: string; companyId: string; status: string; killReason: string | null } | null>;
  rebuildAtomically?: (
    input: RebuildSwarmAgentInstanceInput,
    state: AgentInstanceLifecycleState,
  ) => Promise<{
    killedAgentInstance: typeof agentInstances.$inferSelect;
    replacementAgentInstance: typeof agentInstances.$inferSelect;
  }>;
};

function hashContent(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function assertBudgetAllowedByPolicy(input: {
  requestedBudget?: SwarmRequestedBudget;
  policy: Pick<typeof resolvedToolPolicies.$inferSelect, "policy">;
}) {
  if (!input.requestedBudget) return;
  const ceilings = input.policy.policy.spec.effectivePolicy.budgetCeilings;
  const requested = input.requestedBudget;
  if (ceilings.maxToolCalls !== undefined && requested.maxToolCalls !== undefined && requested.maxToolCalls > ceilings.maxToolCalls) {
    throw unprocessable("Requested rebuild budget exceeds policy ceilings");
  }
  if (ceilings.maxWallClockMs !== undefined && requested.maxWallClockMs !== undefined && requested.maxWallClockMs > ceilings.maxWallClockMs) {
    throw unprocessable("Requested rebuild budget exceeds policy ceilings");
  }
  if (ceilings.maxCostCents !== undefined && requested.maxCostCents !== undefined && requested.maxCostCents > ceilings.maxCostCents) {
    throw unprocessable("Requested rebuild budget exceeds policy ceilings");
  }
  if (ceilings.maxTokens !== undefined && requested.maxTokens !== undefined && requested.maxTokens > ceilings.maxTokens) {
    throw unprocessable("Requested rebuild budget exceeds policy ceilings");
  }
}

function intersectOptionalNumber(left?: number, right?: number): number | undefined {
  if (left === undefined) return right;
  if (right === undefined) return left;
  return Math.min(left, right);
}

function intersectBudgetCeilings(
  policyCeilings: SwarmBudgetCeilings,
  requestedBudget?: SwarmRequestedBudget,
): SwarmBudgetCeilings {
  if (!requestedBudget) return { ...policyCeilings };
  return {
    maxToolCalls: intersectOptionalNumber(policyCeilings.maxToolCalls, requestedBudget.maxToolCalls),
    maxWallClockMs: intersectOptionalNumber(policyCeilings.maxWallClockMs, requestedBudget.maxWallClockMs),
    maxCostCents: intersectOptionalNumber(policyCeilings.maxCostCents, requestedBudget.maxCostCents),
    maxTokens: intersectOptionalNumber(policyCeilings.maxTokens, requestedBudget.maxTokens),
  };
}

function assertCanRebuild(state: AgentInstanceLifecycleState, input: RebuildSwarmAgentInstanceInput) {
  if (!state.agentInstance) throw notFound("AgentInstance not found");
  if (!REBUILDABLE_AGENT_INSTANCE_STATUSES.has(state.agentInstance.status)) {
    throw conflict("AgentInstance is not rebuildable");
  }
  if (!state.teamRun || !REBUILD_ACTIVE_TEAM_RUN_STATUSES.has(state.teamRun.status)) {
    throw conflict("AgentInstance cannot rebuild because TeamRun is not active");
  }
  if (!state.resolvedAgentSpec || !state.resolvedToolPolicy) {
    throw conflict("AgentInstance cannot rebuild until resolved specs are persisted");
  }
  if (!state.latestCheckpoint) throw conflict("AgentInstance cannot rebuild without a checkpoint");
  if (state.latestCheckpoint.agentInstanceId !== state.agentInstance.id) {
    throw conflict("Latest checkpoint belongs to a different AgentInstance");
  }
  if (state.latestCheckpoint.templateRevisionId !== state.agentInstance.templateRevisionId) {
    throw conflict("Latest checkpoint does not match AgentInstance template revision");
  }
  if (state.latestCheckpoint.toolPolicyRevisionId !== state.resolvedToolPolicy.toolPolicyRevisionId) {
    throw conflict("Latest checkpoint does not match AgentInstance tool policy revision");
  }
  assertBudgetAllowedByPolicy({ requestedBudget: input.requestedBudget, policy: state.resolvedToolPolicy });
}

function buildReplacementResolvedSpec(
  state: AgentInstanceLifecycleState,
  _input: RebuildSwarmAgentInstanceInput,
) {
  const agentInstance = state.agentInstance!;
  const checkpoint = state.latestCheckpoint!;
  return {
    ...state.resolvedAgentSpec!.spec,
    spec: {
      ...state.resolvedAgentSpec!.spec.spec,
      checkpointRef: checkpoint.checkpointArtifactRef.id,
      metadata: {
        ...state.resolvedAgentSpec!.spec.spec.metadata,
        rebuiltFromAgentInstanceId: agentInstance.id,
        sourceCheckpointId: checkpoint.id,
        sourceCheckpointSequence: checkpoint.sequence,
      },
    },
  };
}

function buildReplacementResolvedPolicy(
  state: AgentInstanceLifecycleState,
  input: RebuildSwarmAgentInstanceInput,
): SwarmResolvedToolPolicyEnvelope {
  if (!input.requestedBudget) return state.resolvedToolPolicy!.policy;
  return {
    ...state.resolvedToolPolicy!.policy,
    spec: {
      ...state.resolvedToolPolicy!.policy.spec,
      effectivePolicy: {
        ...state.resolvedToolPolicy!.policy.spec.effectivePolicy,
        budgetCeilings: intersectBudgetCeilings(
          state.resolvedToolPolicy!.policy.spec.effectivePolicy.budgetCeilings,
          input.requestedBudget,
        ),
      },
      requestedBudget: input.requestedBudget,
    },
  };
}

async function lockCheckpointSequence(tx: { execute?: (query: string | SQLWrapper) => unknown }, agentInstanceId: string) {
  if (!tx.execute) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${agentInstanceId}, 17))`);
}

export function swarmAgentInstanceService(db: Db, deps: SwarmAgentInstanceServiceDeps = {}) {
  async function loadStartState(input: StartSwarmAgentInstanceInput): Promise<AgentInstanceStartState> {
    const agentInstance = await db
      .select()
      .from(agentInstances)
      .where(and(eq(agentInstances.id, input.agentInstanceId), eq(agentInstances.companyId, input.companyId)))
      .then((rows) => rows[0] ?? null);
    if (!agentInstance) {
      return {
        agentInstance: null,
        teamRun: null,
        resolvedAgentSpec: null,
        resolvedToolPolicy: null,
      };
    }

    const [teamRun, resolvedAgentSpec, resolvedToolPolicy] = await Promise.all([
      db
        .select({ id: teamRuns.id, status: teamRuns.status })
        .from(teamRuns)
        .where(
          and(
            eq(teamRuns.id, agentInstance.teamRunId),
            eq(teamRuns.companyId, input.companyId),
          ),
        )
        .then((rows) => rows[0] ?? null),
      db
        .select({ id: resolvedAgentSpecs.id })
        .from(resolvedAgentSpecs)
        .where(
          and(
            eq(resolvedAgentSpecs.agentInstanceId, input.agentInstanceId),
            eq(resolvedAgentSpecs.companyId, input.companyId),
          ),
        )
        .then((rows) => rows[0] ?? null),
      db
        .select({ id: resolvedToolPolicies.id })
        .from(resolvedToolPolicies)
        .where(
          and(
            eq(resolvedToolPolicies.agentInstanceId, input.agentInstanceId),
            eq(resolvedToolPolicies.companyId, input.companyId),
          ),
        )
        .then((rows) => rows[0] ?? null),
    ]);

    return { agentInstance, teamRun, resolvedAgentSpec, resolvedToolPolicy };
  }

  async function markRunning(input: StartSwarmAgentInstanceInput) {
    return db
      .update(agentInstances)
      .set({ status: "running", startedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(agentInstances.id, input.agentInstanceId),
          eq(agentInstances.companyId, input.companyId),
          eq(agentInstances.status, "pending"),
        ),
      )
      .returning()
      .then((rows) => rows[0] ?? null);
  }

  async function loadLifecycleState(input: StartSwarmAgentInstanceInput): Promise<AgentInstanceLifecycleState> {
    const agentInstance = await db
      .select({
        id: agentInstances.id,
        companyId: agentInstances.companyId,
        issueId: agentInstances.issueId,
        teamRunId: agentInstances.teamRunId,
        parentAgentInstanceId: agentInstances.parentAgentInstanceId,
        templateId: agentInstances.templateId,
        templateRevisionId: agentInstances.templateRevisionId,
        role: agentInstances.role,
        status: agentInstances.status,
        killReason: agentInstances.killReason,
        checkpointRef: agentInstances.checkpointRef,
      })
      .from(agentInstances)
      .where(and(eq(agentInstances.id, input.agentInstanceId), eq(agentInstances.companyId, input.companyId)))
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
      db
        .select({ id: teamRuns.id, status: teamRuns.status })
        .from(teamRuns)
        .where(and(eq(teamRuns.id, agentInstance.teamRunId), eq(teamRuns.companyId, input.companyId)))
        .then((rows) => rows[0] ?? null),
      db
        .select({
          id: resolvedAgentSpecs.id,
          templateRevisionId: resolvedAgentSpecs.templateRevisionId,
          toolPolicyRevisionId: resolvedAgentSpecs.toolPolicyRevisionId,
          spec: resolvedAgentSpecs.spec,
        })
        .from(resolvedAgentSpecs)
        .where(
          and(
            eq(resolvedAgentSpecs.agentInstanceId, input.agentInstanceId),
            eq(resolvedAgentSpecs.companyId, input.companyId),
          ),
        )
        .then((rows) => rows[0] ?? null),
      db
        .select({
          id: resolvedToolPolicies.id,
          toolPolicyRevisionId: resolvedToolPolicies.toolPolicyRevisionId,
          policy: resolvedToolPolicies.policy,
        })
        .from(resolvedToolPolicies)
        .where(
          and(
            eq(resolvedToolPolicies.agentInstanceId, input.agentInstanceId),
            eq(resolvedToolPolicies.companyId, input.companyId),
          ),
        )
        .then((rows) => rows[0] ?? null),
      swarmCheckpointService(db).getLatestCheckpoint(input),
    ]);

    return { agentInstance, teamRun, resolvedAgentSpec, resolvedToolPolicy, latestCheckpoint };
  }

  async function markKilled(input: KillSwarmAgentInstanceInput & { fromStatus: SwarmAgentInstanceStatus }) {
    return db
      .update(agentInstances)
      .set({
        status: "killed",
        killReason: input.reason,
        completedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(agentInstances.id, input.agentInstanceId),
          eq(agentInstances.companyId, input.companyId),
          eq(agentInstances.status, input.fromStatus),
        ),
      )
      .returning()
      .then((rows) => rows[0] ?? null);
  }

  async function rebuildAtomically(
    input: RebuildSwarmAgentInstanceInput,
    state: AgentInstanceLifecycleState,
  ) {
    return db.transaction(async (tx) => {
      await lockCheckpointSequence(tx, input.agentInstanceId);
      const latestCheckpointRow = await tx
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
      if (!latestCheckpointRow) {
        throw conflict("AgentInstance cannot rebuild without a checkpoint");
      }
      const lockedState: AgentInstanceLifecycleState = {
        ...state,
        latestCheckpoint: {
          id: latestCheckpointRow.id,
          companyId: latestCheckpointRow.companyId,
          agentInstanceId: latestCheckpointRow.agentInstanceId,
          teamRunId: latestCheckpointRow.teamRunId,
          templateRevisionId: latestCheckpointRow.templateRevisionId,
          toolPolicyRevisionId: latestCheckpointRow.toolPolicyRevisionId,
          sequence: latestCheckpointRow.sequence,
          checkpointArtifactRef: latestCheckpointRow.checkpointArtifactRef,
          payload: latestCheckpointRow.payload,
          summary: latestCheckpointRow.summary,
          metadata: latestCheckpointRow.metadata,
          createdAt: latestCheckpointRow.createdAt.toISOString(),
        },
      };
      assertCanRebuild(lockedState, input);

      const [killedAgentInstance] = await tx
        .update(agentInstances)
        .set({
          status: "killed",
          killReason: input.killReason,
          completedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(agentInstances.id, input.agentInstanceId),
            eq(agentInstances.companyId, input.companyId),
            eq(agentInstances.status, state.agentInstance!.status),
          ),
        )
        .returning();
      if (!killedAgentInstance) {
        throw conflict("AgentInstance status changed before rebuild could be persisted");
      }

      const checkpointRef = lockedState.latestCheckpoint!.checkpointArtifactRef.id;
      const [replacementAgentInstance] = await tx
        .insert(agentInstances)
        .values({
          companyId: state.agentInstance!.companyId,
          issueId: state.agentInstance!.issueId,
          teamRunId: state.agentInstance!.teamRunId,
          parentAgentInstanceId: state.agentInstance!.parentAgentInstanceId,
          templateId: state.agentInstance!.templateId,
          templateRevisionId: state.agentInstance!.templateRevisionId,
          role: state.agentInstance!.role,
          status: "pending",
          checkpointRef,
        })
        .returning();
      if (!replacementAgentInstance) {
        throw new Error("Failed to create replacement AgentInstance");
      }

      const resolvedAgentSpec = buildReplacementResolvedSpec(lockedState, input);
      const resolvedToolPolicy = buildReplacementResolvedPolicy(lockedState, input);
      await tx
        .insert(resolvedAgentSpecs)
        .values({
          companyId: input.companyId,
          agentInstanceId: replacementAgentInstance.id,
          templateRevisionId: lockedState.resolvedAgentSpec!.templateRevisionId,
          toolPolicyRevisionId: lockedState.resolvedAgentSpec!.toolPolicyRevisionId,
          spec: resolvedAgentSpec,
          contentHash: hashContent(resolvedAgentSpec),
        });
      await tx
        .insert(resolvedToolPolicies)
        .values({
          companyId: input.companyId,
          agentInstanceId: replacementAgentInstance.id,
          toolPolicyRevisionId: lockedState.resolvedToolPolicy!.toolPolicyRevisionId,
          policy: resolvedToolPolicy,
          contentHash: hashContent(resolvedToolPolicy),
        });

      return { killedAgentInstance, replacementAgentInstance };
    });
  }

  return {
    start: async (input: StartSwarmAgentInstanceInput) => {
      const state = await (deps.loadStartState ?? loadStartState)(input);
      if (!state.agentInstance) throw notFound("AgentInstance not found");
      if (state.agentInstance.status !== "pending") {
        throw conflict("AgentInstance is not pending");
      }
      if (!state.teamRun || !ACTIVE_START_TEAM_RUN_STATUSES.has(state.teamRun.status)) {
        throw conflict("AgentInstance cannot start because TeamRun is not active");
      }
      if (!state.resolvedAgentSpec || !state.resolvedToolPolicy) {
        throw conflict("AgentInstance cannot start until resolved specs are persisted");
      }
      const updated = await (deps.markRunning ?? markRunning)(input);
      if (!updated) throw conflict("AgentInstance is not pending");
      return updated;
    },

    kill: async (input: KillSwarmAgentInstanceInput) => {
      const state = await (deps.loadLifecycleState ?? loadLifecycleState)(input);
      if (!state.agentInstance) throw notFound("AgentInstance not found");
      if (!KILLABLE_AGENT_INSTANCE_STATUSES.has(state.agentInstance.status)) {
        throw conflict("AgentInstance is not killable");
      }
      const updated = await (deps.markKilled ?? markKilled)({
        ...input,
        fromStatus: state.agentInstance.status,
      });
      if (!updated) throw conflict("AgentInstance status changed before kill could be persisted");
      return updated;
    },

    rebuildFromLatestCheckpoint: async (input: RebuildSwarmAgentInstanceInput) => {
      const state = await (deps.loadLifecycleState ?? loadLifecycleState)(input);
      assertCanRebuild(state, input);
      return (deps.rebuildAtomically ?? rebuildAtomically)(input, state);
    },
  };
}
