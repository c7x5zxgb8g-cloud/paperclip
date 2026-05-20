import type {
  SwarmAgentInstanceDetail,
  SwarmIssueSummary,
  SwarmTeamRunDetail,
  SwarmTeamRunKind,
  SwarmTeamRunStatus,
  SwarmTeamRunSummary,
  SwarmTemplateSummary,
} from "@paperclipai/shared";
import { api } from "./client";

export type SwarmTeamRunListFilters = {
  issueId?: string;
  kind?: SwarmTeamRunKind;
  status?: SwarmTeamRunStatus;
  limit?: number;
};

function swarmTeamRunListQuery(filters: SwarmTeamRunListFilters = {}) {
  const params = new URLSearchParams();
  if (filters.issueId) params.set("issueId", filters.issueId);
  if (filters.kind) params.set("kind", filters.kind);
  if (filters.status) params.set("status", filters.status);
  if (filters.limit !== undefined) params.set("limit", String(filters.limit));
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const swarmApi = {
  listTemplates: (companyId: string) =>
    api.get<SwarmTemplateSummary[]>(`/companies/${companyId}/swarm/templates`),

  listTeamRuns: (companyId: string, filters: SwarmTeamRunListFilters = {}) =>
    api.get<SwarmTeamRunSummary[]>(
      `/companies/${companyId}/swarm/team-runs${swarmTeamRunListQuery(filters)}`,
    ),

  getTeamRunDetail: (companyId: string, teamRunId: string) =>
    api.get<SwarmTeamRunDetail>(`/companies/${companyId}/swarm/team-runs/${teamRunId}`),

  getAgentInstanceDetail: (companyId: string, agentInstanceId: string) =>
    api.get<SwarmAgentInstanceDetail>(
      `/companies/${companyId}/swarm/agent-instances/${agentInstanceId}`,
    ),

  getIssueSummary: (companyId: string, issueId: string) =>
    api.get<SwarmIssueSummary>(`/companies/${companyId}/issues/${issueId}/swarm`),
};
