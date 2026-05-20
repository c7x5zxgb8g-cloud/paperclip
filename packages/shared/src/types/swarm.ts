import type {
  SwarmAgentKillReason,
  SwarmAgentInstanceStatus,
  SwarmAgentTemplateRole,
  SwarmApprovalTrigger,
  SwarmContextRefProvider,
  SwarmNetworkMode,
  SwarmProfileStatus,
  SwarmQaConfidence,
  SwarmQaDecision,
  SwarmRevisionStatus,
  SwarmRiskLevel,
  SwarmSkillRefProvider,
  SwarmTeamRunKind,
  SwarmTeamRunStatus,
  SwarmTemplateVisibility,
  SwarmToolRuleMode,
} from "../constants.js";

export interface VersionedConfigEnvelope<T> {
  kind: string;
  schemaVersion: number;
  spec: T;
  metadata?: Record<string, unknown>;
}

export interface SwarmArtifactRef {
  provider: "paperclip" | "s3" | "filesystem" | "plugin";
  type: string;
  id: string;
  version?: string;
  digest?: string;
  metadata?: Record<string, unknown>;
}

export interface SwarmSkillRef {
  provider: SwarmSkillRefProvider;
  id: string;
  version?: string;
  digest?: string;
}

export interface SwarmContextRef {
  provider: SwarmContextRefProvider;
  id: string;
  type: string;
  version?: string;
  scope: {
    companyId: string;
    projectId?: string | null;
    taskId?: string | null;
    teamRunId?: string | null;
  };
  metadata?: Record<string, unknown>;
}

export interface SwarmSpawnPolicy {
  canSpawn: boolean;
  allowedRoles: SwarmAgentTemplateRole[];
  allowedTemplateIds?: string[];
  maxChildren: number;
  maxConcurrentChildren: number;
  maxDepth: number;
}

export interface SwarmAgentTemplateSpec {
  manualRef: SwarmArtifactRef;
  skillRefs: SwarmSkillRef[];
  brainProfileRef: string;
  toolPolicyProfileRef: string;
  sandboxProfileRef: string | null;
  allowedContextRefTypes: string[];
  spawnPolicy: SwarmSpawnPolicy;
  outputContractRef: string;
  checkpointPolicyRef: string;
}

export type SwarmAgentTemplateRevisionSpecEnvelope =
  VersionedConfigEnvelope<SwarmAgentTemplateSpec>;

export interface SwarmPolicyCondition {
  kind: string;
  [key: string]: unknown;
}

export interface SwarmToolAccessRule {
  toolId: string;
  mode: SwarmToolRuleMode;
  constraints?: Record<string, unknown>;
  condition?: SwarmPolicyCondition;
}

export interface SwarmFilesystemPolicy {
  readableRefs: string[];
  writableRefs: string[];
  forbiddenRefs: string[];
}

export interface SwarmNetworkPolicy {
  mode: SwarmNetworkMode;
  allowedHosts: string[];
}

export interface SwarmSecretAccessPolicy {
  allowedSecretRefs: string[];
  requireApproval: boolean;
}

export interface SwarmApprovalPolicy {
  triggers: SwarmApprovalTrigger[];
}

export type SwarmSpawnPermissionPolicy = SwarmSpawnPolicy;

export interface SwarmBudgetCeilings {
  maxToolCalls?: number;
  maxWallClockMs?: number;
  maxCostCents?: number;
  maxTokens?: number;
}

export interface SwarmToolPolicySpec {
  toolRules: SwarmToolAccessRule[];
  filesystem: SwarmFilesystemPolicy;
  network: SwarmNetworkPolicy;
  secrets: SwarmSecretAccessPolicy;
  approvals: SwarmApprovalPolicy;
  spawn: SwarmSpawnPermissionPolicy;
  budgetCeilings: SwarmBudgetCeilings;
}

export type SwarmToolPolicyRevisionSpecEnvelope =
  VersionedConfigEnvelope<SwarmToolPolicySpec>;

export interface SwarmResolvedAgentSpec {
  templateId: string;
  templateRevisionId: string;
  role: SwarmAgentTemplateRole;
  manualRef: SwarmArtifactRef;
  skillRefs: SwarmSkillRef[];
  brainProfileRef: string;
  sandboxProfileRef: string | null;
  taskSlice: SwarmTaskSlice;
  contextRefs: SwarmContextRef[];
  outputContractRef: string;
  checkpointPolicyRef: string;
  checkpointRef?: string;
  metadata?: Record<string, unknown>;
}

export type SwarmResolvedAgentSpecEnvelope =
  VersionedConfigEnvelope<SwarmResolvedAgentSpec>;

export interface SwarmResolvedToolPolicySpec {
  sourcePolicyRevisionId: string;
  effectivePolicy: SwarmToolPolicySpec;
  requestedBudget?: SwarmRequestedBudget;
}

export type SwarmResolvedToolPolicyEnvelope =
  VersionedConfigEnvelope<SwarmResolvedToolPolicySpec>;

export interface SwarmExpectedArtifact {
  kind: string;
  description: string;
  metadata?: Record<string, unknown>;
}

export interface SwarmTaskSlice {
  objective: string;
  constraints: string[];
  expectedArtifacts: SwarmExpectedArtifact[];
  acceptanceHints?: string[];
}

export interface SwarmRequestedBudget {
  maxTokens?: number;
  maxCostCents?: number;
  maxWallClockMs?: number;
  maxToolCalls?: number;
}

export interface SwarmSpawnRequest {
  teamRunId: string;
  parentAgentInstanceId?: string;
  templateId: string;
  templateRevisionId?: string;
  role: SwarmAgentTemplateRole;
  taskSlice: SwarmTaskSlice;
  contextRefs: SwarmContextRef[];
  requestedBudget?: SwarmRequestedBudget;
  checkpointRef?: string;
  metadata?: Record<string, unknown>;
}

export interface SwarmAgentTemplate {
  id: string;
  companyId: string | null;
  key: string;
  role: SwarmAgentTemplateRole;
  name: string;
  description: string;
  visibility: SwarmTemplateVisibility;
  riskLevel: SwarmRiskLevel;
  status: SwarmProfileStatus;
  activeRevisionId: string | null;
}

export interface SwarmAgentTemplateRevision {
  id: string;
  companyId: string | null;
  templateId: string;
  revision: number;
  spec: SwarmAgentTemplateRevisionSpecEnvelope;
  contentHash: string;
  status: SwarmRevisionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SwarmToolPolicyProfile {
  id: string;
  companyId: string | null;
  key: string;
  name: string;
  description: string;
  status: SwarmProfileStatus;
  activeRevisionId: string | null;
}

export interface SwarmToolPolicyRevision {
  id: string;
  companyId: string | null;
  profileId: string;
  revision: number;
  policy: SwarmToolPolicyRevisionSpecEnvelope;
  contentHash: string;
  status: SwarmRevisionStatus;
  createdAt: string;
  updatedAt: string;
}

export interface SwarmTeamRun {
  id: string;
  companyId: string;
  issueId: string;
  kind: SwarmTeamRunKind;
  attempt: number;
  status: SwarmTeamRunStatus;
  orchestratorTemplateId: string;
  orchestratorTemplateRevisionId: string;
  orchestratorInstanceId: string | null;
  inputArtifactRefs: SwarmArtifactRef[];
  outputArtifactRefs: SwarmArtifactRef[];
  qaFeedbackRef: SwarmArtifactRef | null;
  supersedesTeamRunId: string | null;
  reviewedTeamRunId: string | null;
}

export interface SwarmAgentInstance {
  id: string;
  companyId: string;
  issueId: string;
  teamRunId: string;
  parentAgentInstanceId: string | null;
  templateId: string;
  templateRevisionId: string;
  role: SwarmAgentTemplateRole;
  status: SwarmAgentInstanceStatus;
  killReason?: SwarmAgentKillReason | null;
  checkpointRef?: string | null;
}

export interface SwarmAgentCheckpointPayload {
  templateRevisionId: string;
  taskSliceSummary: string;
  resolvedContextRef?: SwarmArtifactRef | null;
  resolvedPolicyRef?: SwarmArtifactRef | null;
  continuationInstruction: string;
  partialOutputArtifactRefs: SwarmArtifactRef[];
  workspaceArtifactRefs: SwarmArtifactRef[];
  consumedBudget?: Partial<SwarmBudgetCeilings>;
}

export type SwarmAgentCheckpointPayloadEnvelope =
  VersionedConfigEnvelope<SwarmAgentCheckpointPayload>;

export interface SwarmAgentCheckpoint {
  id: string;
  companyId: string;
  agentInstanceId: string;
  teamRunId: string;
  templateRevisionId: string;
  toolPolicyRevisionId: string;
  sequence: number;
  checkpointArtifactRef: SwarmArtifactRef;
  payload: SwarmAgentCheckpointPayloadEnvelope;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface SwarmQaDecisionRecord {
  id: string;
  companyId: string;
  issueId: string;
  qaTeamRunId: string;
  reviewedTeamRunId: string;
  attempt: number;
  decision: SwarmQaDecision;
  reasons: string[];
  requiredFixes: string[];
  artifactRefsReviewed: SwarmArtifactRef[];
  confidence: SwarmQaConfidence;
  createdAt: string;
}

export interface SwarmQaDecisionInput {
  decision: SwarmQaDecision;
  reasons: string[];
  requiredFixes: string[];
  artifactRefsReviewed: SwarmArtifactRef[];
  confidence: SwarmQaConfidence;
}

export interface SwarmTemplateSummary {
  template: SwarmAgentTemplate;
  activeRevision: SwarmAgentTemplateRevision | null;
}

export interface SwarmAgentInstanceSummary {
  agentInstance: SwarmAgentInstance;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  completedAt: string | null;
  latestCheckpoint: SwarmAgentCheckpoint | null;
  checkpointCount: number;
}

export interface SwarmAgentInstanceDetail extends SwarmAgentInstanceSummary {
  resolvedAgentSpec: SwarmResolvedAgentSpecEnvelope | null;
  resolvedToolPolicy: SwarmResolvedToolPolicyEnvelope | null;
}

export interface SwarmTeamRunAgentCounts {
  total: number;
  byStatus: Partial<Record<SwarmAgentInstanceStatus, number>>;
}

export interface SwarmTeamRunSummary {
  teamRun: SwarmTeamRun;
  createdAt: string;
  updatedAt: string;
  orchestratorInstance: SwarmAgentInstance | null;
  agentCounts: SwarmTeamRunAgentCounts;
  qaDecision: SwarmQaDecisionRecord | null;
}

export interface SwarmTeamRunDetail extends SwarmTeamRunSummary {
  agentInstances: SwarmAgentInstanceSummary[];
  latestCheckpoints: SwarmAgentCheckpoint[];
}

export interface SwarmIssueSummary {
  issueId: string;
  currentMainTeamRun: SwarmTeamRunSummary | null;
  teamRuns: SwarmTeamRunSummary[];
  qaDecisions: SwarmQaDecisionRecord[];
}
