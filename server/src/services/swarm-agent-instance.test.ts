import { describe, expect, it, vi } from "vitest";
import { swarmAgentInstanceService } from "./swarm-agent-instance.js";

const companyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const agentInstanceId = "22222222-2222-4222-8222-222222222222";

describe("swarmAgentInstanceService", () => {
  it("refuses to start until both resolved agent spec and resolved tool policy exist", async () => {
    const service = swarmAgentInstanceService({} as never, {
      loadStartState: vi.fn(async () => ({
        agentInstance: { id: agentInstanceId, companyId, status: "pending" },
        teamRun: { id: "team-run-1", status: "running" },
        resolvedAgentSpec: null,
        resolvedToolPolicy: { id: "policy-1" },
      })),
      markRunning: vi.fn(),
    });

    await expect(service.start({ companyId, agentInstanceId })).rejects.toMatchObject({
      status: 409,
      message: "AgentInstance cannot start until resolved specs are persisted",
    });
  });

  it("refuses to start when its TeamRun is no longer active", async () => {
    const service = swarmAgentInstanceService({} as never, {
      loadStartState: vi.fn(async () => ({
        agentInstance: { id: agentInstanceId, companyId, status: "pending" },
        teamRun: { id: "team-run-1", status: "cancelled" },
        resolvedAgentSpec: { id: "spec-1" },
        resolvedToolPolicy: { id: "policy-1" },
      })),
      markRunning: vi.fn(),
    });

    await expect(service.start({ companyId, agentInstanceId })).rejects.toMatchObject({
      status: 409,
      message: "AgentInstance cannot start because TeamRun is not active",
    });
  });

  it("marks an assembled pending AgentInstance as running", async () => {
    const markRunning = vi.fn(async () => ({
      id: agentInstanceId,
      companyId,
      status: "running",
    }));
    const service = swarmAgentInstanceService({} as never, {
      loadStartState: vi.fn(async () => ({
        agentInstance: { id: agentInstanceId, companyId, status: "pending" },
        teamRun: { id: "team-run-1", status: "running" },
        resolvedAgentSpec: { id: "spec-1" },
        resolvedToolPolicy: { id: "policy-1" },
      })),
      markRunning,
    });

    const result = await service.start({ companyId, agentInstanceId });

    expect(result.status).toBe("running");
    expect(markRunning).toHaveBeenCalledWith({ companyId, agentInstanceId });
  });
});
