import type { Db } from "@paperclipai/db";
import { logActivity } from "./activity-log.js";

export const SWARM_ACTIVITY_ACTIONS = {
  teamRunStarted: "issue.swarm_team_run_started",
  teamRunStatusChanged: "issue.swarm_team_run_status_changed",
  teamRunResultProduced: "issue.swarm_team_run_result_produced",
  workerSpawned: "issue.swarm_worker_spawned",
  qaStarted: "issue.swarm_qa_started",
  qaDecisionRecorded: "issue.swarm_qa_decision_recorded",
} as const;

export type SwarmActivityAction =
  (typeof SWARM_ACTIVITY_ACTIONS)[keyof typeof SWARM_ACTIVITY_ACTIONS];

export type LogSwarmIssueActivityInput = {
  companyId: string;
  issueId: string;
  action: SwarmActivityAction;
  details: Record<string, unknown>;
};

function withoutUndefined(details: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(details).filter(([, value]) => value !== undefined),
  );
}

export async function logSwarmIssueActivity(
  db: Db,
  input: LogSwarmIssueActivityInput,
): Promise<void> {
  await logActivity(db, {
    companyId: input.companyId,
    actorType: "system",
    actorId: "swarm",
    action: input.action,
    entityType: "issue",
    entityId: input.issueId,
    details: withoutUndefined(input.details),
  });
}
