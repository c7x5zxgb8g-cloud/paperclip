import type {
  SwarmAgentTemplateRevisionSpecEnvelope,
  SwarmSpawnPolicy,
  SwarmToolPolicyRevisionSpecEnvelope,
} from "./types/swarm.js";
import type {
  SwarmAgentTemplateRole,
  SwarmRiskLevel,
} from "./constants.js";

export interface BuiltInSwarmAgentTemplateSeed {
  key: string;
  role: SwarmAgentTemplateRole;
  name: string;
  description: string;
  riskLevel: SwarmRiskLevel;
  spec: SwarmAgentTemplateRevisionSpecEnvelope;
}

export interface BuiltInSwarmToolPolicySeed {
  key: string;
  name: string;
  description: string;
  spec: SwarmToolPolicyRevisionSpecEnvelope;
}

const noSpawn: SwarmSpawnPolicy = {
  canSpawn: false,
  allowedRoles: [],
  maxChildren: 0,
  maxConcurrentChildren: 0,
  maxDepth: 0,
};

export const BUILT_IN_SWARM_TOOL_POLICIES: BuiltInSwarmToolPolicySeed[] = [
  {
    key: "root-orchestrator-basic",
    name: "Root Orchestrator Basic",
    description: "Routes tasks, creates TeamRuns, and requests human approval for risky decisions.",
    spec: {
      kind: "tool_policy/basic",
      schemaVersion: 1,
      spec: {
        toolRules: [
          { toolId: "paperclip.issue.read", mode: "allow" },
          { toolId: "paperclip.agent.spawn", mode: "allow" },
          { toolId: "paperclip.artifact.write", mode: "allow" },
          { toolId: "paperclip.checkpoint.write", mode: "allow" },
        ],
        filesystem: { readableRefs: [], writableRefs: [], forbiddenRefs: ["host:/"] },
        network: { mode: "none", allowedHosts: [] },
        secrets: { allowedSecretRefs: [], requireApproval: true },
        approvals: { triggers: ["high_risk_template", "low_confidence_routing", "budget_increase"] },
        spawn: {
          canSpawn: true,
          allowedRoles: ["team_orchestrator", "qa_orchestrator"],
          maxChildren: 2,
          maxConcurrentChildren: 1,
          maxDepth: 1,
        },
        budgetCeilings: { maxToolCalls: 100 },
      },
    },
  },
  {
    key: "team-orchestrator-basic",
    name: "Team Orchestrator Basic",
    description: "Plans one TeamRun and spawns bounded worker AgentInstances.",
    spec: {
      kind: "tool_policy/basic",
      schemaVersion: 1,
      spec: {
        toolRules: [
          { toolId: "paperclip.issue.read", mode: "allow" },
          { toolId: "paperclip.agent.spawn", mode: "allow" },
          { toolId: "paperclip.artifact.write", mode: "allow" },
          { toolId: "paperclip.checkpoint.write", mode: "allow" },
        ],
        filesystem: {
          readableRefs: ["workspace:teamRun", "artifact:*"],
          writableRefs: ["workspace:agentInstance"],
          forbiddenRefs: ["host:/"],
        },
        network: { mode: "allowlist", allowedHosts: [] },
        secrets: { allowedSecretRefs: [], requireApproval: true },
        approvals: { triggers: ["secret_access", "network_open", "external_write"] },
        spawn: {
          canSpawn: true,
          allowedRoles: ["worker"],
          maxChildren: 8,
          maxConcurrentChildren: 3,
          maxDepth: 1,
        },
        budgetCeilings: { maxToolCalls: 200 },
      },
    },
  },
  {
    key: "worker-basic",
    name: "Worker Basic",
    description: "Executes one bounded task slice and writes checkpoints and artifacts.",
    spec: {
      kind: "tool_policy/basic",
      schemaVersion: 1,
      spec: {
        toolRules: [
          { toolId: "paperclip.issue.read", mode: "allow" },
          { toolId: "paperclip.artifact.write", mode: "allow" },
          { toolId: "paperclip.checkpoint.write", mode: "allow" },
          { toolId: "sandbox.command", mode: "allow" },
        ],
        filesystem: {
          readableRefs: ["workspace:agentInstance", "artifact:*"],
          writableRefs: ["workspace:agentInstance"],
          forbiddenRefs: ["host:/"],
        },
        network: { mode: "allowlist", allowedHosts: [] },
        secrets: { allowedSecretRefs: [], requireApproval: true },
        approvals: { triggers: ["secret_access", "network_open", "external_write"] },
        spawn: noSpawn,
        budgetCeilings: { maxToolCalls: 100 },
      },
    },
  },
  {
    key: "qa-basic",
    name: "QA Basic",
    description: "Reviews TeamRun result artifacts and records accept or reject decisions.",
    spec: {
      kind: "tool_policy/basic",
      schemaVersion: 1,
      spec: {
        toolRules: [
          { toolId: "paperclip.issue.read", mode: "allow" },
          { toolId: "paperclip.artifact.write", mode: "allow" },
          { toolId: "paperclip.checkpoint.write", mode: "allow" },
        ],
        filesystem: {
          readableRefs: ["artifact:*"],
          writableRefs: ["workspace:agentInstance"],
          forbiddenRefs: ["host:/"],
        },
        network: { mode: "none", allowedHosts: [] },
        secrets: { allowedSecretRefs: [], requireApproval: true },
        approvals: { triggers: [] },
        spawn: {
          canSpawn: true,
          allowedRoles: ["qa_worker"],
          maxChildren: 3,
          maxConcurrentChildren: 2,
          maxDepth: 1,
        },
        budgetCeilings: { maxToolCalls: 80 },
      },
    },
  },
];

export const BUILT_IN_SWARM_AGENT_TEMPLATES: BuiltInSwarmAgentTemplateSeed[] = [
  {
    key: "root-orchestrator",
    role: "root_orchestrator",
    name: "Root Orchestrator",
    description: "Thin long-lived router that creates task-scoped TeamRuns.",
    riskLevel: "medium",
    spec: {
      kind: "agent_template/basic",
      schemaVersion: 1,
      spec: {
        manualRef: { provider: "paperclip", type: "manual", id: "builtin:root-orchestrator" },
        skillRefs: [{ provider: "paperclip", id: "api-and-interface-design" }],
        brainProfileRef: "builtin:root-default",
        toolPolicyProfileRef: "root-orchestrator-basic",
        sandboxProfileRef: null,
        allowedContextRefTypes: ["issue", "project", "goal", "artifact", "qa_feedback"],
        spawnPolicy: {
          canSpawn: true,
          allowedRoles: ["team_orchestrator", "qa_orchestrator"],
          maxChildren: 2,
          maxConcurrentChildren: 1,
          maxDepth: 1,
        },
        outputContractRef: "builtin:root-routing-decision",
        checkpointPolicyRef: "builtin:root-checkpoint",
      },
    },
  },
  {
    key: "main-team-orchestrator",
    role: "team_orchestrator",
    name: "Main Team Orchestrator",
    description: "Creates and manages a temporary worker team for one main TeamRun.",
    riskLevel: "medium",
    spec: {
      kind: "agent_template/basic",
      schemaVersion: 1,
      spec: {
        manualRef: { provider: "paperclip", type: "manual", id: "builtin:main-team-orchestrator" },
        skillRefs: [
          { provider: "paperclip", id: "planning-and-task-breakdown" },
          { provider: "paperclip", id: "incremental-implementation" },
        ],
        brainProfileRef: "builtin:team-default",
        toolPolicyProfileRef: "team-orchestrator-basic",
        sandboxProfileRef: null,
        allowedContextRefTypes: ["issue", "comment", "document", "artifact", "qa_feedback"],
        spawnPolicy: {
          canSpawn: true,
          allowedRoles: ["worker"],
          maxChildren: 8,
          maxConcurrentChildren: 3,
          maxDepth: 1,
        },
        outputContractRef: "builtin:team-run-result",
        checkpointPolicyRef: "builtin:agent-instance-checkpoint",
      },
    },
  },
  {
    key: "general-worker",
    role: "worker",
    name: "General Worker",
    description: "Executes a bounded task slice inside an AgentInstance.",
    riskLevel: "low",
    spec: {
      kind: "agent_template/basic",
      schemaVersion: 1,
      spec: {
        manualRef: { provider: "paperclip", type: "manual", id: "builtin:general-worker" },
        skillRefs: [{ provider: "paperclip", id: "test-driven-development" }],
        brainProfileRef: "builtin:worker-default",
        toolPolicyProfileRef: "worker-basic",
        sandboxProfileRef: "builtin:local-mock",
        allowedContextRefTypes: ["issue", "comment", "document", "artifact"],
        spawnPolicy: noSpawn,
        outputContractRef: "builtin:worker-artifact",
        checkpointPolicyRef: "builtin:agent-instance-checkpoint",
      },
    },
  },
  {
    key: "qa-team-orchestrator",
    role: "qa_orchestrator",
    name: "QA Team Orchestrator",
    description: "Reviews one TeamRun result and emits a structured QA decision.",
    riskLevel: "low",
    spec: {
      kind: "agent_template/basic",
      schemaVersion: 1,
      spec: {
        manualRef: { provider: "paperclip", type: "manual", id: "builtin:qa-team-orchestrator" },
        skillRefs: [{ provider: "paperclip", id: "code-review-and-quality" }],
        brainProfileRef: "builtin:qa-default",
        toolPolicyProfileRef: "qa-basic",
        sandboxProfileRef: null,
        allowedContextRefTypes: ["issue", "artifact", "qa_feedback"],
        spawnPolicy: {
          canSpawn: true,
          allowedRoles: ["qa_worker"],
          maxChildren: 3,
          maxConcurrentChildren: 2,
          maxDepth: 1,
        },
        outputContractRef: "builtin:qa-decision",
        checkpointPolicyRef: "builtin:agent-instance-checkpoint",
      },
    },
  },
];
