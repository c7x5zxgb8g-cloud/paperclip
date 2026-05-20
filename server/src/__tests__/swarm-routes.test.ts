import express from "express";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSwarmVisibilityService = vi.hoisted(() => ({
  listTemplates: vi.fn(),
  listTeamRuns: vi.fn(),
  getTeamRunDetail: vi.fn(),
  getAgentInstanceDetail: vi.fn(),
  getIssueSwarmSummary: vi.fn(),
}));

vi.mock("../services/swarm-visibility.js", () => ({
  swarmVisibilityService: () => mockSwarmVisibilityService,
}));

async function createApp(
  actor: Record<string, unknown> = {
    type: "board",
    userId: "user-1",
    companyIds: ["company-1"],
    source: "session",
    isInstanceAdmin: false,
  },
) {
  vi.resetModules();
  const [{ errorHandler }, { swarmRoutes }] = await Promise.all([
    import("../middleware/index.js") as Promise<typeof import("../middleware/index.js")>,
    import("../routes/swarm.js") as Promise<typeof import("../routes/swarm.js")>,
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).actor = {
      ...actor,
      companyIds: Array.isArray(actor.companyIds) ? [...actor.companyIds] : actor.companyIds,
    };
    next();
  });
  app.use("/api", swarmRoutes({} as any));
  app.use(errorHandler);
  return app;
}

async function requestApp(
  app: express.Express,
  buildRequest: (baseUrl: string) => request.Test,
) {
  const { createServer } = await vi.importActual<typeof import("node:http")>("node:http");
  const server = createServer(app);
  try {
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("Expected HTTP server to listen on a TCP port");
    }
    return await buildRequest(`http://127.0.0.1:${address.port}`);
  } finally {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
    }
  }
}

describe.sequential("swarm routes", () => {
  beforeEach(() => {
    for (const mock of Object.values(mockSwarmVisibilityService)) mock.mockReset();
  });

  it("lists TeamRuns with parsed filters after company access is confirmed", async () => {
    const issueId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    mockSwarmVisibilityService.listTeamRuns.mockResolvedValue([
      { teamRun: { id: "team-run-1", kind: "main", status: "running" } },
    ]);

    const app = await createApp();
    const res = await requestApp(app, (baseUrl) => request(baseUrl)
      .get(`/api/companies/company-1/swarm/team-runs?issueId=${issueId}&kind=main&status=running&limit=25`));

    expect(res.status).toBe(200);
    expect(mockSwarmVisibilityService.listTeamRuns).toHaveBeenCalledWith({
      companyId: "company-1",
      issueId,
      kind: "main",
      status: "running",
      limit: 25,
    });
    expect(res.body).toEqual([
      { teamRun: { id: "team-run-1", kind: "main", status: "running" } },
    ]);
  });

  it("rejects reads for a company the actor cannot access", async () => {
    const app = await createApp();
    const res = await requestApp(app, (baseUrl) => request(baseUrl).get("/api/companies/company-2/swarm/templates"));

    expect(res.status).toBe(403);
    expect(mockSwarmVisibilityService.listTemplates).not.toHaveBeenCalled();
  });

  it("returns 401 before service calls for anonymous actors", async () => {
    const app = await createApp({ type: "none", source: "none" });
    const res = await requestApp(app, (baseUrl) => request(baseUrl).get("/api/companies/company-1/swarm/templates"));

    expect(res.status).toBe(401);
    expect(mockSwarmVisibilityService.listTemplates).not.toHaveBeenCalled();
  });

  it("routes issue swarm summary requests through the visibility service", async () => {
    mockSwarmVisibilityService.getIssueSwarmSummary.mockResolvedValue({
      issueId: "issue-1",
      currentMainTeamRun: null,
      teamRuns: [],
      qaDecisions: [],
    });

    const app = await createApp();
    const res = await requestApp(app, (baseUrl) => request(baseUrl).get("/api/companies/company-1/issues/issue-1/swarm"));

    expect(res.status).toBe(200);
    expect(mockSwarmVisibilityService.getIssueSwarmSummary).toHaveBeenCalledWith("company-1", "issue-1");
    expect(res.body).toEqual({
      issueId: "issue-1",
      currentMainTeamRun: null,
      teamRuns: [],
      qaDecisions: [],
    });
  });

  it("propagates service 404s for scoped detail lookups", async () => {
    const app = await createApp();
    const { HttpError } = await import("../errors.js");
    mockSwarmVisibilityService.getTeamRunDetail.mockRejectedValue(
      new HttpError(404, "TeamRun not found"),
    );

    const res = await requestApp(app, (baseUrl) =>
      request(baseUrl).get("/api/companies/company-1/swarm/team-runs/missing-team-run"),
    );

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "TeamRun not found" });
  });
});
