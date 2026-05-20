import { getTableColumns, getTableName } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import {
  agentInstances,
  agentCheckpoints,
  agentTemplateRevisions,
  agentTemplates,
  resolvedAgentSpecs,
  resolvedToolPolicies,
  qaDecisions,
  teamRuns,
  toolPolicyProfiles,
  toolPolicyRevisions,
} from "./schema/index.js";

describe("swarm schema", () => {
  it("exports the first-batch swarm tables", () => {
    expect(getTableName(agentTemplates)).toBe("agent_templates");
    expect(getTableName(agentTemplateRevisions)).toBe("agent_template_revisions");
    expect(getTableName(toolPolicyProfiles)).toBe("tool_policy_profiles");
    expect(getTableName(toolPolicyRevisions)).toBe("tool_policy_revisions");
    expect(getTableName(teamRuns)).toBe("team_runs");
    expect(getTableName(agentInstances)).toBe("agent_instances");
    expect(getTableName(resolvedAgentSpecs)).toBe("resolved_agent_specs");
    expect(getTableName(resolvedToolPolicies)).toBe("resolved_tool_policies");
    expect(getTableName(agentCheckpoints)).toBe("agent_checkpoints");
    expect(getTableName(qaDecisions)).toBe("qa_decisions");
  });

  it("keeps runtime rows bound to immutable revisions and company scope", () => {
    const agentInstanceColumns = getTableColumns(agentInstances);
    const checkpointColumns = getTableColumns(agentCheckpoints);
    const qaDecisionColumns = getTableColumns(qaDecisions);
    const resolvedSpecColumns = getTableColumns(resolvedAgentSpecs);
    const resolvedPolicyColumns = getTableColumns(resolvedToolPolicies);

    expect(agentInstanceColumns.companyId).toBeDefined();
    expect(agentInstanceColumns.templateRevisionId).toBeDefined();
    expect(resolvedSpecColumns.templateRevisionId).toBeDefined();
    expect(resolvedSpecColumns.toolPolicyRevisionId).toBeDefined();
    expect(resolvedPolicyColumns.toolPolicyRevisionId).toBeDefined();
    expect(checkpointColumns.companyId).toBeDefined();
    expect(checkpointColumns.agentInstanceId).toBeDefined();
    expect(checkpointColumns.teamRunId).toBeDefined();
    expect(checkpointColumns.templateRevisionId).toBeDefined();
    expect(checkpointColumns.toolPolicyRevisionId).toBeDefined();
    expect(checkpointColumns.sequence).toBeDefined();
    expect(qaDecisionColumns.companyId).toBeDefined();
    expect(qaDecisionColumns.issueId).toBeDefined();
    expect(qaDecisionColumns.qaTeamRunId).toBeDefined();
    expect(qaDecisionColumns.reviewedTeamRunId).toBeDefined();
    expect(qaDecisionColumns.decision).toBeDefined();
    expect(qaDecisionColumns.confidence).toBeDefined();
  });
});
