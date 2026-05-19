import type {
  SwarmAgentTemplateRevisionSpecEnvelope,
  SwarmBudgetCeilings,
  SwarmRequestedBudget,
  SwarmResolvedToolPolicyEnvelope,
  SwarmSpawnPolicy,
  SwarmToolPolicyRevision,
} from "@paperclipai/shared";
import { toolPolicyRevisionSpecSchema } from "@paperclipai/shared";

export type ResolveSwarmToolPolicyInput = {
  policyRevision: SwarmToolPolicyRevision;
  templateSpec: SwarmAgentTemplateRevisionSpecEnvelope;
  requestedBudget?: SwarmRequestedBudget;
};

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

function intersectStringLists(left: string[], right: string[]): string[] {
  const rightSet = new Set(right);
  return left.filter((value) => rightSet.has(value));
}

function intersectAllowedTemplateIds(
  left?: string[],
  right?: string[],
): string[] | undefined {
  if (left && right) return intersectStringLists(left, right);
  if (left) return [...left];
  if (right) return [...right];
  return undefined;
}

function intersectSpawnPolicy(left: SwarmSpawnPolicy, right: SwarmSpawnPolicy): SwarmSpawnPolicy {
  const allowedTemplateIds = intersectAllowedTemplateIds(left.allowedTemplateIds, right.allowedTemplateIds);
  return {
    canSpawn: left.canSpawn && right.canSpawn,
    allowedRoles: intersectStringLists(left.allowedRoles, right.allowedRoles) as SwarmSpawnPolicy["allowedRoles"],
    ...(allowedTemplateIds ? { allowedTemplateIds } : {}),
    maxChildren: Math.min(left.maxChildren, right.maxChildren),
    maxConcurrentChildren: Math.min(left.maxConcurrentChildren, right.maxConcurrentChildren),
    maxDepth: Math.min(left.maxDepth, right.maxDepth),
  };
}

export function resolveSwarmToolPolicy(
  input: ResolveSwarmToolPolicyInput,
): SwarmResolvedToolPolicyEnvelope {
  const parsedPolicy = toolPolicyRevisionSpecSchema.parse(input.policyRevision.policy);
  const effectivePolicy = {
    ...parsedPolicy.spec,
    spawn: intersectSpawnPolicy(parsedPolicy.spec.spawn, input.templateSpec.spec.spawnPolicy),
    budgetCeilings: intersectBudgetCeilings(parsedPolicy.spec.budgetCeilings, input.requestedBudget),
  };

  return {
    kind: "resolved_tool_policy/basic",
    schemaVersion: 1,
    spec: {
      sourcePolicyRevisionId: input.policyRevision.id,
      effectivePolicy,
      ...(input.requestedBudget ? { requestedBudget: input.requestedBudget } : {}),
    },
  };
}
