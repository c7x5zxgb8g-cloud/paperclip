import { createHash } from "node:crypto";
import { and, desc, eq, isNull, or, sql, type SQLWrapper } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agentInstances,
  agentTemplateRevisions,
  agentTemplates,
  resolvedAgentSpecs,
  resolvedToolPolicies,
  teamRuns,
  toolPolicyProfiles,
  toolPolicyRevisions,
} from "@paperclipai/db";
import type {
  SpawnRequest,
  SwarmAgentTemplate,
  SwarmAgentTemplateRevision,
  SwarmAgentTemplateRole,
  SwarmResolvedAgentSpecEnvelope,
  SwarmResolvedToolPolicyEnvelope,
  SwarmTeamRun,
  SwarmToolPolicyProfile,
  SwarmToolPolicyRevision,
} from "@paperclipai/shared";
import {
  agentTemplateRevisionSpecSchema,
  spawnRequestSchema,
} from "@paperclipai/shared";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../errors.js";
import { resolveSwarmToolPolicy } from "./swarm-policy-resolver.js";

const ACTIVE_TEAM_RUN_STATUSES = new Set(["queued", "assembling", "running"]);
const ACTIVE_AGENT_INSTANCE_STATUSES = new Set(["pending", "running"]);

type AgentInstanceRow = typeof agentInstances.$inferSelect;

type TemplateWithRevision = {
  template: SwarmAgentTemplate;
  revision: SwarmAgentTemplateRevision;
};

type PolicyWithRevision = {
  profile: SwarmToolPolicyProfile;
  revision: SwarmToolPolicyRevision;
};

type ParentSpawnState = {
  parent: Pick<AgentInstanceRow, "id" | "companyId" | "teamRunId" | "role" | "status">;
  resolvedToolPolicy: Pick<typeof resolvedToolPolicies.$inferSelect, "id" | "policy"> | null;
  childCount: number;
  activeChildCount: number;
};

type ParentSpawnStateReader = Pick<Db, "select">;

export type AssembleSwarmAgentInput = {
  companyId: string;
  request: SpawnRequest;
};

export type SwarmAgentAssemblyResult = {
  agentInstance: AgentInstanceRow;
  resolvedAgentSpec: SwarmResolvedAgentSpecEnvelope;
  resolvedToolPolicy: SwarmResolvedToolPolicyEnvelope;
};

export type SwarmAgentAssemblerDeps = {
  loadTeamRun?: (companyId: string, teamRunId: string) => Promise<Pick<SwarmTeamRun, "id" | "companyId" | "issueId" | "status" | "kind"> | null>;
  loadParentSpawnState?: (companyId: string, parentAgentInstanceId: string) => Promise<ParentSpawnState | null>;
  getTemplateWithActiveRevision?: (companyId: string, templateId: string) => Promise<TemplateWithRevision>;
  getPolicyWithActiveRevisionByKey?: (companyId: string, key: string) => Promise<PolicyWithRevision>;
  resolveToolPolicy?: typeof resolveSwarmToolPolicy;
  hashContent?: (value: unknown) => string;
};

function hashContent(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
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

function toSharedPolicyProfile(row: typeof toolPolicyProfiles.$inferSelect): SwarmToolPolicyProfile {
  return {
    id: row.id,
    companyId: row.companyId,
    key: row.key,
    name: row.name,
    description: row.description,
    status: row.status,
    activeRevisionId: row.activeRevisionId,
  };
}

function toSharedPolicyRevision(row: typeof toolPolicyRevisions.$inferSelect): SwarmToolPolicyRevision {
  return {
    id: row.id,
    companyId: row.companyId,
    profileId: row.profileId,
    revision: row.revision,
    policy: row.policy,
    contentHash: row.contentHash,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function visibleCompanyPredicate(table: { companyId: unknown; status: unknown }, companyId: string) {
  return and(
    or(isNull(table.companyId as never), eq(table.companyId as never, companyId)),
    eq(table.status as never, "active"),
  );
}

function isUnsafeFilesystemContextRef(ref: SpawnRequest["contextRefs"][number]): boolean {
  if (ref.provider !== "filesystem") return false;
  return ref.id === "/" || ref.id.startsWith("/") || ref.id.startsWith("host:/") || ref.id.includes("..");
}

function assertContextRefsAllowed(input: {
  companyId: string;
  teamRunId: string;
  request: SpawnRequest;
  allowedContextRefTypes: string[];
}) {
  const allowedTypes = new Set(input.allowedContextRefTypes);
  for (const contextRef of input.request.contextRefs) {
    if (contextRef.scope.companyId !== input.companyId) {
      throw forbidden("Context ref is outside the TeamRun company");
    }
    if (contextRef.scope.teamRunId && contextRef.scope.teamRunId !== input.teamRunId) {
      throw unprocessable("Context ref is outside the TeamRun");
    }
    if (!allowedTypes.has(contextRef.type)) {
      throw unprocessable("Context ref type is not allowed by the agent template");
    }
    if (isUnsafeFilesystemContextRef(contextRef)) {
      throw unprocessable("Filesystem context refs must use bounded refs");
    }
  }
}

function assertParentCanSpawn(input: {
  parentState: ParentSpawnState;
  request: SpawnRequest;
  template: SwarmAgentTemplate;
}) {
  const { parentState, request, template } = input;
  if (parentState.parent.teamRunId !== request.teamRunId) {
    throw unprocessable("Parent AgentInstance must belong to the same TeamRun");
  }
  if (parentState.parent.role !== "team_orchestrator") {
    throw unprocessable("Only Team Orchestrator AgentInstances can spawn workers");
  }
  if (parentState.parent.status !== "running") {
    throw conflict("Parent AgentInstance is not running");
  }
  if (!parentState.resolvedToolPolicy) {
    throw conflict("Parent AgentInstance cannot spawn before its resolved policy is persisted");
  }

  const spawnPolicy = parentState.resolvedToolPolicy.policy.spec.effectivePolicy.spawn;
  if (!spawnPolicy.canSpawn || spawnPolicy.maxDepth <= 0) {
    throw unprocessable("Parent AgentInstance policy does not allow spawning");
  }
  if (!spawnPolicy.allowedRoles.includes(request.role)) {
    throw unprocessable("Parent AgentInstance policy does not allow spawning this role");
  }
  if (spawnPolicy.allowedTemplateIds && !spawnPolicy.allowedTemplateIds.includes(template.id)) {
    throw unprocessable("Parent AgentInstance policy does not allow spawning this template");
  }
  if (parentState.childCount >= spawnPolicy.maxChildren) {
    throw conflict("Parent AgentInstance spawn child limit is exhausted");
  }
  if (parentState.activeChildCount >= spawnPolicy.maxConcurrentChildren) {
    throw conflict("Parent AgentInstance concurrent spawn limit is exhausted");
  }
}

function buildResolvedAgentSpec(input: {
  request: SpawnRequest;
  role: SwarmAgentTemplateRole;
  templateRevision: SwarmAgentTemplateRevision;
}): SwarmResolvedAgentSpecEnvelope {
  const templateSpec = agentTemplateRevisionSpecSchema.parse(input.templateRevision.spec).spec;
  return {
    kind: "resolved_agent_spec/basic",
    schemaVersion: 1,
    spec: {
      templateId: input.templateRevision.templateId,
      templateRevisionId: input.templateRevision.id,
      role: input.role,
      manualRef: templateSpec.manualRef,
      skillRefs: templateSpec.skillRefs,
      brainProfileRef: templateSpec.brainProfileRef,
      sandboxProfileRef: templateSpec.sandboxProfileRef,
      taskSlice: input.request.taskSlice,
      contextRefs: input.request.contextRefs,
      outputContractRef: templateSpec.outputContractRef,
      checkpointPolicyRef: templateSpec.checkpointPolicyRef,
      ...(input.request.checkpointRef ? { checkpointRef: input.request.checkpointRef } : {}),
      ...(input.request.metadata ? { metadata: input.request.metadata } : {}),
    },
  };
}

export function swarmAgentAssemblerService(db: Db, deps: SwarmAgentAssemblerDeps = {}) {
  async function loadTeamRun(companyId: string, teamRunId: string) {
    return db
      .select()
      .from(teamRuns)
      .where(and(eq(teamRuns.id, teamRunId), eq(teamRuns.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
  }

  async function loadParentSpawnState(
    companyId: string,
    parentAgentInstanceId: string,
    reader: ParentSpawnStateReader = db,
  ): Promise<ParentSpawnState | null> {
    const parent = await reader
      .select()
      .from(agentInstances)
      .where(and(eq(agentInstances.id, parentAgentInstanceId), eq(agentInstances.companyId, companyId)))
      .then((rows) => rows[0] ?? null);
    if (!parent) return null;

    const [resolvedToolPolicy, childRows] = await Promise.all([
      reader
        .select({ id: resolvedToolPolicies.id, policy: resolvedToolPolicies.policy })
        .from(resolvedToolPolicies)
        .where(
          and(
            eq(resolvedToolPolicies.agentInstanceId, parentAgentInstanceId),
            eq(resolvedToolPolicies.companyId, companyId),
          ),
        )
        .then((rows) => rows[0] ?? null),
      reader
        .select({ status: agentInstances.status })
        .from(agentInstances)
        .where(
          and(
            eq(agentInstances.parentAgentInstanceId, parentAgentInstanceId),
            eq(agentInstances.companyId, companyId),
          ),
        ),
    ]);

    return {
      parent,
      resolvedToolPolicy,
      childCount: childRows.length,
      activeChildCount: childRows.filter((row) => ACTIVE_AGENT_INSTANCE_STATUSES.has(row.status)).length,
    };
  }

  async function lockParentSpawnSlot(tx: { execute?: (query: string | SQLWrapper) => unknown }, parentAgentInstanceId: string) {
    if (!tx.execute) return;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${parentAgentInstanceId}, 0))`);
  }

  async function getTemplateWithActiveRevision(companyId: string, templateId: string): Promise<TemplateWithRevision> {
    const templateRow = await db
      .select()
      .from(agentTemplates)
      .where(and(eq(agentTemplates.id, templateId), visibleCompanyPredicate(agentTemplates, companyId)))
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

  async function getPolicyWithActiveRevisionByKey(companyId: string, key: string): Promise<PolicyWithRevision> {
    const companyProfileRow = await db
      .select()
      .from(toolPolicyProfiles)
      .where(
        and(
          eq(toolPolicyProfiles.key, key),
          eq(toolPolicyProfiles.companyId, companyId),
          eq(toolPolicyProfiles.status, "active"),
        ),
      )
      .then((rows) => rows[0] ?? null);
    const profileRow = companyProfileRow ?? await db
      .select()
      .from(toolPolicyProfiles)
      .where(
        and(
          eq(toolPolicyProfiles.key, key),
          isNull(toolPolicyProfiles.companyId),
          eq(toolPolicyProfiles.status, "active"),
        ),
      )
      .then((rows) => rows[0] ?? null);
    if (!profileRow) throw notFound("Tool policy profile not found");

    const revisionRow = await db
      .select()
      .from(toolPolicyRevisions)
      .where(
        and(
          eq(toolPolicyRevisions.profileId, profileRow.id),
          profileRow.activeRevisionId
            ? eq(toolPolicyRevisions.id, profileRow.activeRevisionId)
            : eq(toolPolicyRevisions.status, "active"),
        ),
      )
      .orderBy(desc(toolPolicyRevisions.revision))
      .then((rows) => rows[0] ?? null);
    if (!revisionRow) throw notFound("Active tool policy revision not found");

    return {
      profile: toSharedPolicyProfile(profileRow),
      revision: toSharedPolicyRevision(revisionRow),
    };
  }

  return {
    assemble: async (input: AssembleSwarmAgentInput): Promise<SwarmAgentAssemblyResult> => {
      const parsedRequest = spawnRequestSchema.safeParse(input.request);
      if (!parsedRequest.success) {
        throw badRequest("Invalid SpawnRequest", parsedRequest.error.flatten());
      }
      const request = parsedRequest.data;

      const teamRun = await (deps.loadTeamRun ?? loadTeamRun)(input.companyId, request.teamRunId);
      if (!teamRun) throw notFound("TeamRun not found");
      if (!ACTIVE_TEAM_RUN_STATUSES.has(teamRun.status)) {
        throw conflict("TeamRun is not active");
      }

      const { template, revision: templateRevision } = await (deps.getTemplateWithActiveRevision ?? getTemplateWithActiveRevision)(
        input.companyId,
        request.templateId,
      );
      if (template.role !== request.role) {
        throw unprocessable("Spawn role does not match agent template role");
      }
      if (request.templateRevisionId && request.templateRevisionId !== templateRevision.id) {
        throw unprocessable("SpawnRequest templateRevisionId does not match the active template revision");
      }

      const parsedTemplateSpec = agentTemplateRevisionSpecSchema.parse(templateRevision.spec);
      assertContextRefsAllowed({
        companyId: input.companyId,
        teamRunId: request.teamRunId,
        request,
        allowedContextRefTypes: parsedTemplateSpec.spec.allowedContextRefTypes,
      });

      const { revision: policyRevision } = await (deps.getPolicyWithActiveRevisionByKey ?? getPolicyWithActiveRevisionByKey)(
        input.companyId,
        parsedTemplateSpec.spec.toolPolicyProfileRef,
      );
      const resolvedAgentSpec = buildResolvedAgentSpec({
        request,
        role: template.role,
        templateRevision,
      });
      const resolvedToolPolicy = (deps.resolveToolPolicy ?? resolveSwarmToolPolicy)({
        policyRevision,
        templateSpec: parsedTemplateSpec,
        requestedBudget: request.requestedBudget,
      });
      const createHashForContent = deps.hashContent ?? hashContent;

      const agentInstance = await db.transaction(async (tx) => {
        if (request.parentAgentInstanceId) {
          await lockParentSpawnSlot(tx, request.parentAgentInstanceId);
          const parentState = deps.loadParentSpawnState
            ? await deps.loadParentSpawnState(input.companyId, request.parentAgentInstanceId)
            : await loadParentSpawnState(input.companyId, request.parentAgentInstanceId, tx as ParentSpawnStateReader);
          if (!parentState) throw notFound("Parent AgentInstance not found");
          assertParentCanSpawn({ parentState, request, template });
        }

        const [createdAgentInstance] = await tx
          .insert(agentInstances)
          .values({
            companyId: input.companyId,
            issueId: teamRun.issueId,
            teamRunId: request.teamRunId,
            parentAgentInstanceId: request.parentAgentInstanceId ?? null,
            templateId: template.id,
            templateRevisionId: templateRevision.id,
            role: template.role,
            status: "pending",
            checkpointRef: request.checkpointRef ?? null,
          })
          .returning();
        if (!createdAgentInstance) throw new Error("Failed to create AgentInstance");

        await tx
          .insert(resolvedAgentSpecs)
          .values({
            companyId: input.companyId,
            agentInstanceId: createdAgentInstance.id,
            templateRevisionId: templateRevision.id,
            toolPolicyRevisionId: policyRevision.id,
            spec: resolvedAgentSpec,
            contentHash: createHashForContent(resolvedAgentSpec),
          })
          .returning();

        await tx
          .insert(resolvedToolPolicies)
          .values({
            companyId: input.companyId,
            agentInstanceId: createdAgentInstance.id,
            toolPolicyRevisionId: policyRevision.id,
            policy: resolvedToolPolicy,
            contentHash: createHashForContent(resolvedToolPolicy),
          })
          .returning();

        return createdAgentInstance;
      });

      return { agentInstance, resolvedAgentSpec, resolvedToolPolicy };
    },
  };
}
