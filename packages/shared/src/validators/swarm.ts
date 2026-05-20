import { z } from "zod";
import {
  SWARM_AGENT_KILL_REASONS,
  SWARM_AGENT_TEMPLATE_ROLES,
  SWARM_APPROVAL_TRIGGERS,
  SWARM_CONTEXT_REF_PROVIDERS,
  SWARM_NETWORK_MODES,
  SWARM_QA_CONFIDENCE_LEVELS,
  SWARM_QA_DECISIONS,
  SWARM_SKILL_REF_PROVIDERS,
  SWARM_TOOL_RULE_MODES,
} from "../constants.js";

export const swarmAgentTemplateRoleSchema = z.enum(SWARM_AGENT_TEMPLATE_ROLES);
export const swarmAgentKillReasonSchema = z.enum(SWARM_AGENT_KILL_REASONS);
export const swarmQaDecisionSchema = z.enum(SWARM_QA_DECISIONS);
export const swarmQaConfidenceSchema = z.enum(SWARM_QA_CONFIDENCE_LEVELS);

export const versionedConfigEnvelopeSchema = <T extends z.ZodTypeAny>(specSchema: T) =>
  z.object({
    kind: z.string().trim().min(1),
    schemaVersion: z.number().int().positive(),
    spec: specSchema,
    metadata: z.record(z.string(), z.unknown()).optional(),
  }).strict();

export const swarmArtifactRefSchema = z.object({
  provider: z.enum(["paperclip", "s3", "filesystem", "plugin"]),
  type: z.string().trim().min(1),
  id: z.string().trim().min(1),
  version: z.string().trim().min(1).optional(),
  digest: z.string().trim().min(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const swarmSkillRefSchema = z.object({
  provider: z.enum(SWARM_SKILL_REF_PROVIDERS),
  id: z.string().trim().min(1),
  version: z.string().trim().min(1).optional(),
  digest: z.string().trim().min(1).optional(),
}).strict();

export const swarmContextRefSchema = z.object({
  provider: z.enum(SWARM_CONTEXT_REF_PROVIDERS),
  id: z.string().trim().min(1),
  type: z.string().trim().min(1),
  version: z.string().trim().min(1).optional(),
  scope: z.object({
    companyId: z.string().uuid(),
    projectId: z.string().uuid().optional().nullable(),
    taskId: z.string().uuid().optional().nullable(),
    teamRunId: z.string().uuid().optional().nullable(),
  }).strict(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const swarmSpawnPolicySchema = z.object({
  canSpawn: z.boolean(),
  allowedRoles: z.array(swarmAgentTemplateRoleSchema),
  allowedTemplateIds: z.array(z.string().uuid()).optional(),
  maxChildren: z.number().int().nonnegative(),
  maxConcurrentChildren: z.number().int().nonnegative(),
  maxDepth: z.number().int().nonnegative(),
}).strict();

export const agentTemplateSpecSchema = z.object({
  manualRef: swarmArtifactRefSchema,
  skillRefs: z.array(swarmSkillRefSchema),
  brainProfileRef: z.string().trim().min(1),
  toolPolicyProfileRef: z.string().trim().min(1),
  sandboxProfileRef: z.string().trim().min(1).nullable(),
  allowedContextRefTypes: z.array(z.string().trim().min(1)),
  spawnPolicy: swarmSpawnPolicySchema,
  outputContractRef: z.string().trim().min(1),
  checkpointPolicyRef: z.string().trim().min(1),
}).strict();

export const agentTemplateRevisionSpecSchema =
  versionedConfigEnvelopeSchema(agentTemplateSpecSchema).superRefine((value, ctx) => {
    if (value.kind !== "agent_template/basic") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported agent template spec kind",
        path: ["kind"],
      });
    }
    if (value.schemaVersion !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported agent template spec schemaVersion",
        path: ["schemaVersion"],
      });
    }
  });

export const policyConditionSchema = z.object({
  kind: z.string().trim().min(1),
}).catchall(z.unknown());

export const toolAccessRuleSchema = z.object({
  toolId: z.string().trim().min(1),
  mode: z.enum(SWARM_TOOL_RULE_MODES),
  constraints: z.record(z.string(), z.unknown()).optional(),
  condition: policyConditionSchema.optional(),
}).strict();

export const filesystemPolicySchema = z.object({
  readableRefs: z.array(z.string().trim().min(1)),
  writableRefs: z.array(z.string().trim().min(1)),
  forbiddenRefs: z.array(z.string().trim().min(1)),
}).strict();

export const networkPolicySchema = z.object({
  mode: z.enum(SWARM_NETWORK_MODES),
  allowedHosts: z.array(z.string().trim().min(1)),
}).strict();

export const secretAccessPolicySchema = z.object({
  allowedSecretRefs: z.array(z.string().trim().min(1)),
  requireApproval: z.boolean(),
}).strict();

export const approvalPolicySchema = z.object({
  triggers: z.array(z.enum(SWARM_APPROVAL_TRIGGERS)),
}).strict();

export const budgetCeilingsSchema = z.object({
  maxToolCalls: z.number().int().nonnegative().optional(),
  maxWallClockMs: z.number().int().nonnegative().optional(),
  maxCostCents: z.number().int().nonnegative().optional(),
  maxTokens: z.number().int().nonnegative().optional(),
}).strict();

export const toolPolicySpecSchema = z.object({
  toolRules: z.array(toolAccessRuleSchema),
  filesystem: filesystemPolicySchema,
  network: networkPolicySchema,
  secrets: secretAccessPolicySchema,
  approvals: approvalPolicySchema,
  spawn: swarmSpawnPolicySchema,
  budgetCeilings: budgetCeilingsSchema,
}).strict();

export const toolPolicyRevisionSpecSchema =
  versionedConfigEnvelopeSchema(toolPolicySpecSchema).superRefine((value, ctx) => {
    if (value.kind !== "tool_policy/basic") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported tool policy spec kind",
        path: ["kind"],
      });
    }
    if (value.schemaVersion !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported tool policy spec schemaVersion",
        path: ["schemaVersion"],
      });
    }
  });

export const expectedArtifactSchema = z.object({
  kind: z.string().trim().min(1),
  description: z.string().trim().min(1),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const taskSliceSchema = z.object({
  objective: z.string().trim().min(1),
  constraints: z.array(z.string()),
  expectedArtifacts: z.array(expectedArtifactSchema),
  acceptanceHints: z.array(z.string()).optional(),
}).strict();

export const requestedBudgetSchema = z.object({
  maxTokens: z.number().int().nonnegative().optional(),
  maxCostCents: z.number().int().nonnegative().optional(),
  maxWallClockMs: z.number().int().nonnegative().optional(),
  maxToolCalls: z.number().int().nonnegative().optional(),
}).strict();

export const spawnRequestSchema = z.object({
  teamRunId: z.string().uuid(),
  parentAgentInstanceId: z.string().uuid().optional(),
  templateId: z.string().uuid(),
  templateRevisionId: z.string().uuid().optional(),
  role: swarmAgentTemplateRoleSchema,
  taskSlice: taskSliceSchema,
  contextRefs: z.array(swarmContextRefSchema),
  requestedBudget: requestedBudgetSchema.optional(),
  checkpointRef: z.string().trim().min(1).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
}).strict();

export const checkpointPayloadSchema = z.object({
  templateRevisionId: z.string().uuid(),
  taskSliceSummary: z.string().trim().min(1),
  resolvedContextRef: swarmArtifactRefSchema.optional().nullable(),
  resolvedPolicyRef: swarmArtifactRefSchema.optional().nullable(),
  continuationInstruction: z.string().trim().min(1),
  partialOutputArtifactRefs: z.array(swarmArtifactRefSchema),
  workspaceArtifactRefs: z.array(swarmArtifactRefSchema),
  consumedBudget: budgetCeilingsSchema.partial().optional(),
}).strict();

export const agentCheckpointPayloadEnvelopeSchema =
  versionedConfigEnvelopeSchema(checkpointPayloadSchema).superRefine((value, ctx) => {
    if (value.kind !== "agent_checkpoint/basic") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported agent checkpoint kind",
        path: ["kind"],
      });
    }
    if (value.schemaVersion !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Unsupported agent checkpoint schemaVersion",
        path: ["schemaVersion"],
      });
    }
  });

export const qaDecisionInputSchema = z.object({
  decision: swarmQaDecisionSchema,
  reasons: z.array(z.string().trim().min(1)),
  requiredFixes: z.array(z.string().trim().min(1)),
  artifactRefsReviewed: z.array(swarmArtifactRefSchema),
  confidence: swarmQaConfidenceSchema,
}).strict();

export type AgentTemplateRevisionSpec = z.infer<typeof agentTemplateRevisionSpecSchema>;
export type ToolPolicyRevisionSpec = z.infer<typeof toolPolicyRevisionSpecSchema>;
export type SpawnRequest = z.infer<typeof spawnRequestSchema>;
export type AgentCheckpointPayloadEnvelope = z.infer<typeof agentCheckpointPayloadEnvelopeSchema>;
export type QaDecisionInput = z.infer<typeof qaDecisionInputSchema>;
