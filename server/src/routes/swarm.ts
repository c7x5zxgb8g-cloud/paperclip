import { Router } from "express";
import { z } from "zod";
import type { Db } from "@paperclipai/db";
import {
  SWARM_TEAM_RUN_KINDS,
  SWARM_TEAM_RUN_STATUSES,
} from "@paperclipai/shared";
import { swarmVisibilityService } from "../services/swarm-visibility.js";
import { assertCompanyAccess } from "./authz.js";

const teamRunListQuerySchema = z.object({
  issueId: z.string().uuid().optional(),
  kind: z.enum(SWARM_TEAM_RUN_KINDS).optional(),
  status: z.enum(SWARM_TEAM_RUN_STATUSES).optional(),
  limit: z.coerce.number().int().positive().max(200).optional(),
}).strict();

export function swarmRoutes(db: Db) {
  const router = Router();
  const svc = swarmVisibilityService(db);

  router.get("/companies/:companyId/swarm/templates", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.listTemplates(companyId));
  });

  router.get("/companies/:companyId/swarm/team-runs", async (req, res) => {
    const companyId = req.params.companyId as string;
    assertCompanyAccess(req, companyId);
    const query = teamRunListQuerySchema.parse(req.query);
    res.json(await svc.listTeamRuns({ companyId, ...query }));
  });

  router.get("/companies/:companyId/swarm/team-runs/:teamRunId", async (req, res) => {
    const companyId = req.params.companyId as string;
    const teamRunId = req.params.teamRunId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.getTeamRunDetail(companyId, teamRunId));
  });

  router.get("/companies/:companyId/swarm/agent-instances/:agentInstanceId", async (req, res) => {
    const companyId = req.params.companyId as string;
    const agentInstanceId = req.params.agentInstanceId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.getAgentInstanceDetail(companyId, agentInstanceId));
  });

  router.get("/companies/:companyId/issues/:issueId/swarm", async (req, res) => {
    const companyId = req.params.companyId as string;
    const issueId = req.params.issueId as string;
    assertCompanyAccess(req, companyId);
    res.json(await svc.getIssueSwarmSummary(companyId, issueId));
  });

  return router;
}
