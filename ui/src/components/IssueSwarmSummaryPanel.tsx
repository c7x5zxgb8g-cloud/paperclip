import type {
  SwarmAgentInstanceStatus,
  SwarmIssueSummary,
  SwarmQaDecisionRecord,
  SwarmTeamRunStatus,
  SwarmTeamRunSummary,
} from "@paperclipai/shared";
import { AlertTriangle, CheckCircle2, Loader2, Network, XCircle } from "lucide-react";
import { cn, relativeTime } from "../lib/utils";

type IssueSwarmSummaryPanelProps = {
  summary?: SwarmIssueSummary | null;
  isLoading?: boolean;
  error?: Error | null;
};

const LIVE_TEAM_RUN_STATUSES = new Set<SwarmTeamRunStatus>([
  "queued",
  "assembling",
  "running",
  "result_produced",
  "qa_pending",
]);

const AGENT_STATUS_ORDER: SwarmAgentInstanceStatus[] = [
  "running",
  "assembling",
  "pending",
  "checkpointed",
  "completed",
  "failed",
  "killing",
  "killed",
  "expired",
];

function humanize(value: string) {
  return value
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function statusTone(status: SwarmTeamRunStatus) {
  if (status === "accepted") return "border-emerald-200 bg-emerald-50 text-emerald-700";
  if (status === "rejected" || status === "failed" || status === "escalated") {
    return "border-red-200 bg-red-50 text-red-700";
  }
  if (status === "qa_pending" || status === "result_produced") {
    return "border-amber-200 bg-amber-50 text-amber-700";
  }
  if (LIVE_TEAM_RUN_STATUSES.has(status)) {
    return "border-sky-200 bg-sky-50 text-sky-700";
  }
  return "border-border bg-muted text-muted-foreground";
}

function decisionTone(decision: SwarmQaDecisionRecord["decision"]) {
  return decision === "accept"
    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
    : "border-red-200 bg-red-50 text-red-700";
}

function latestQaDecision(summary: SwarmIssueSummary, run: SwarmTeamRunSummary | null) {
  if (run?.qaDecision) return run.qaDecision;
  return [...summary.qaDecisions].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  )[0] ?? null;
}

function agentStatusChips(run: SwarmTeamRunSummary) {
  return AGENT_STATUS_ORDER
    .map((status) => ({ status, count: run.agentCounts.byStatus[status] ?? 0 }))
    .filter((item) => item.count > 0);
}

export function IssueSwarmSummaryPanel({ summary, isLoading = false, error = null }: IssueSwarmSummaryPanelProps) {
  if (isLoading) {
    return (
      <section className="mb-3 rounded-lg border border-border px-3 py-2" data-testid="issue-swarm-summary-panel">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
          <span>Swarm</span>
          <span className="text-xs font-normal text-muted-foreground">Loading team state...</span>
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="mb-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2" data-testid="issue-swarm-summary-panel">
        <div className="flex items-center gap-2 text-sm font-medium text-amber-800">
          <AlertTriangle className="h-4 w-4" />
          <span>Swarm state unavailable</span>
        </div>
        <div className="mt-1 text-xs text-amber-800/80">{error.message}</div>
      </section>
    );
  }

  const run = summary?.currentMainTeamRun
    ?? summary?.teamRuns.find((teamRun) => teamRun.teamRun.kind === "main")
    ?? null;
  if (!summary || !run) return null;

  const qaDecision = latestQaDecision(summary, run);
  const statusChips = agentStatusChips(run);
  const needsAttention =
    run.teamRun.status === "escalated"
    || run.teamRun.status === "rejected"
    || qaDecision?.decision === "reject";
  const panelTone = needsAttention ? "border-red-200 bg-red-50/40" : "border-border";

  return (
    <section className={cn("mb-3 rounded-lg border px-3 py-2", panelTone)} data-testid="issue-swarm-summary-panel">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <Network className="h-4 w-4 text-muted-foreground" />
          <span>Swarm</span>
        </div>
        <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium", statusTone(run.teamRun.status))}>
          {humanize(run.teamRun.status)}
        </span>
        <span className="text-xs text-muted-foreground">
          {humanize(run.teamRun.kind)} TeamRun · attempt {run.teamRun.attempt}
        </span>
        <span className="ml-auto text-xs text-muted-foreground">Updated {relativeTime(run.updatedAt)}</span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">{run.agentCounts.total} agent{run.agentCounts.total === 1 ? "" : "s"}</span>
        {statusChips.map(({ status, count }) => (
          <span key={status} className="rounded-full border border-border bg-background px-2 py-0.5">
            {humanize(status)} {count}
          </span>
        ))}
        {run.teamRun.outputArtifactRefs.length > 0 ? (
          <span>{run.teamRun.outputArtifactRefs.length} artifact{run.teamRun.outputArtifactRefs.length === 1 ? "" : "s"}</span>
        ) : null}
      </div>

      {qaDecision ? (
        <div className="mt-2 rounded-md border border-border bg-background/70 px-2.5 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {qaDecision.decision === "accept" ? (
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            ) : (
              <XCircle className="h-3.5 w-3.5 text-red-600" />
            )}
            <span className={cn("rounded-full border px-2 py-0.5 font-medium", decisionTone(qaDecision.decision))}>
              QA {humanize(qaDecision.decision)}
            </span>
            <span className="text-muted-foreground">
              confidence {humanize(qaDecision.confidence)} · attempt {qaDecision.attempt}
            </span>
          </div>
          {qaDecision.reasons.length > 0 ? (
            <div className="mt-1.5 text-muted-foreground">
              <span className="font-medium text-foreground">Reason:</span> {qaDecision.reasons.slice(0, 2).join("; ")}
            </div>
          ) : null}
          {qaDecision.requiredFixes.length > 0 ? (
            <div className="mt-1.5 text-muted-foreground">
              <span className="font-medium text-foreground">Required fixes:</span> {qaDecision.requiredFixes.slice(0, 3).join("; ")}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
