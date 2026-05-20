// @vitest-environment jsdom

import type { ReactElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { SwarmIssueSummary, SwarmTeamRunSummary } from "@paperclipai/shared";
import { afterEach, describe, expect, it } from "vitest";
import { IssueSwarmSummaryPanel } from "./IssueSwarmSummaryPanel";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
  }
  root = null;
  container?.remove();
  container = null;
});

function render(element: ReactElement) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root?.render(element));
  return container;
}

function createTeamRun(overrides: Partial<SwarmTeamRunSummary> = {}): SwarmTeamRunSummary {
  return {
    teamRun: {
      id: "team-run-1",
      companyId: "company-1",
      issueId: "issue-1",
      kind: "main",
      attempt: 1,
      status: "running",
      orchestratorTemplateId: "template-orchestrator",
      orchestratorTemplateRevisionId: "template-revision-1",
      orchestratorInstanceId: "agent-orchestrator-1",
      inputArtifactRefs: [],
      outputArtifactRefs: [{ provider: "paperclip", type: "patch", id: "artifact-1" }],
      qaFeedbackRef: null,
      supersedesTeamRunId: null,
      reviewedTeamRunId: null,
    },
    createdAt: "2026-05-20T00:00:00.000Z",
    updatedAt: "2026-05-20T00:05:00.000Z",
    orchestratorInstance: {
      id: "agent-orchestrator-1",
      companyId: "company-1",
      issueId: "issue-1",
      teamRunId: "team-run-1",
      parentAgentInstanceId: null,
      templateId: "template-orchestrator",
      templateRevisionId: "template-revision-1",
      role: "team_orchestrator",
      status: "running",
      killReason: null,
      checkpointRef: null,
    },
    agentCounts: {
      total: 3,
      byStatus: { running: 1, completed: 2 },
    },
    qaDecision: null,
    ...overrides,
  };
}

function createSummary(overrides: Partial<SwarmIssueSummary> = {}): SwarmIssueSummary {
  const currentMainTeamRun = createTeamRun();
  return {
    issueId: "issue-1",
    currentMainTeamRun,
    teamRuns: [currentMainTeamRun],
    qaDecisions: [],
    ...overrides,
  };
}

describe("IssueSwarmSummaryPanel", () => {
  it("renders compact current TeamRun state without checkpoint noise", () => {
    const node = render(<IssueSwarmSummaryPanel summary={createSummary()} />);

    expect(node.textContent).toContain("Swarm");
    expect(node.textContent).toContain("Running");
    expect(node.textContent).toContain("Main TeamRun");
    expect(node.textContent).toContain("attempt 1");
    expect(node.textContent).toContain("3 agents");
    expect(node.textContent).toContain("Completed 2");
    expect(node.textContent).not.toContain("checkpointArtifactRef");
  });

  it("surfaces rejected QA reasons and required fixes", () => {
    const run = createTeamRun({
      teamRun: {
        ...createTeamRun().teamRun,
        status: "rejected",
        attempt: 2,
      },
      qaDecision: {
        id: "qa-1",
        companyId: "company-1",
        issueId: "issue-1",
        qaTeamRunId: "qa-team-run-1",
        reviewedTeamRunId: "team-run-1",
        attempt: 2,
        decision: "reject",
        reasons: ["Tests failed", "Output misses acceptance criteria"],
        requiredFixes: ["Repair test coverage", "Regenerate artifacts"],
        artifactRefsReviewed: [],
        confidence: "high",
        createdAt: "2026-05-20T00:10:00.000Z",
      },
    });

    const node = render(
      <IssueSwarmSummaryPanel
        summary={createSummary({ currentMainTeamRun: run, teamRuns: [run] })}
      />,
    );

    expect(node.textContent).toContain("QA Reject");
    expect(node.textContent).toContain("Tests failed");
    expect(node.textContent).toContain("Repair test coverage");
    expect(node.querySelector(".border-red-200")).not.toBeNull();
  });

  it("renders loading and error states clearly", () => {
    const loadingNode = render(<IssueSwarmSummaryPanel isLoading />);
    expect(loadingNode.textContent).toContain("Loading team state");

    act(() => root?.unmount());
    root = null;
    container?.remove();
    container = null;

    const errorNode = render(<IssueSwarmSummaryPanel error={new Error("No access")} />);
    expect(errorNode.textContent).toContain("Swarm state unavailable");
    expect(errorNode.textContent).toContain("No access");
  });
});
