import { beforeEach, describe, expect, it, vi } from "vitest";

const mockApi = vi.hoisted(() => ({
  get: vi.fn(),
}));

vi.mock("./client", () => ({
  api: mockApi,
}));

import { swarmApi } from "./swarm";

describe("swarmApi", () => {
  beforeEach(() => {
    mockApi.get.mockReset();
    mockApi.get.mockResolvedValue({});
  });

  it("loads issue swarm summary from the company scoped endpoint", async () => {
    await swarmApi.getIssueSummary("company-1", "issue-1");

    expect(mockApi.get).toHaveBeenCalledWith("/companies/company-1/issues/issue-1/swarm");
  });

  it("passes filters through to the team run list endpoint", async () => {
    await swarmApi.listTeamRuns("company-1", {
      issueId: "issue-1",
      kind: "main",
      status: "running",
      limit: 25,
    });

    expect(mockApi.get).toHaveBeenCalledWith(
      "/companies/company-1/swarm/team-runs?issueId=issue-1&kind=main&status=running&limit=25",
    );
  });

  it("loads team run and agent instance details from company scoped endpoints", async () => {
    await swarmApi.getTeamRunDetail("company-1", "team-run-1");
    await swarmApi.getAgentInstanceDetail("company-1", "agent-instance-1");

    expect(mockApi.get).toHaveBeenNthCalledWith(
      1,
      "/companies/company-1/swarm/team-runs/team-run-1",
    );
    expect(mockApi.get).toHaveBeenNthCalledWith(
      2,
      "/companies/company-1/swarm/agent-instances/agent-instance-1",
    );
  });
});
