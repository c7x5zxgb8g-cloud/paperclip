import { and, eq } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agentInstances,
  resolvedAgentSpecs,
  resolvedToolPolicies,
  teamRuns,
} from "@paperclipai/db";
import { conflict, notFound } from "../errors.js";

type AgentInstanceStartState = {
  agentInstance: { id: string; companyId: string; status: string } | null;
  teamRun: { id: string; status: string } | null;
  resolvedAgentSpec: { id: string } | null;
  resolvedToolPolicy: { id: string } | null;
};

const ACTIVE_START_TEAM_RUN_STATUSES = new Set(["queued", "assembling", "running"]);

export type StartSwarmAgentInstanceInput = {
  companyId: string;
  agentInstanceId: string;
};

export type SwarmAgentInstanceServiceDeps = {
  loadStartState?: (input: StartSwarmAgentInstanceInput) => Promise<AgentInstanceStartState>;
  markRunning?: (input: StartSwarmAgentInstanceInput) => Promise<{ id: string; companyId: string; status: string } | null>;
};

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
  };
}
