import { describe, expect, it, vi } from "vitest";
import type {
  SpawnRequest,
  SwarmAgentTemplate,
  SwarmAgentTemplateRevision,
  SwarmToolPolicyProfile,
  SwarmToolPolicyRevision,
} from "@paperclipai/shared";
import { swarmAgentAssemblerService } from "./swarm-agent-assembler.js";

const companyId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const issueId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const teamRunId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const templateId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const templateRevisionId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const policyProfileId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const policyRevisionId = "11111111-1111-4111-8111-111111111111";

function makeTemplate(role: SwarmAgentTemplate["role"] = "worker"): SwarmAgentTemplate {
  return {
    id: templateId,
    companyId,
    key: "general-worker",
    role,
    name: "General Worker",
    description: "Runs one task slice",
    visibility: "company",
    riskLevel: "low",
    status: "active",
    activeRevisionId: templateRevisionId,
  };
}

function makeTemplateRevision(): SwarmAgentTemplateRevision {
  return {
    id: templateRevisionId,
    companyId,
    templateId,
    revision: 1,
    contentHash: "template-hash",
    status: "active",
    createdAt: "2026-05-19T00:00:00.000Z",
    updatedAt: "2026-05-19T00:00:00.000Z",
    spec: {
      kind: "agent_template/basic",
      schemaVersion: 1,
      spec: {
        manualRef: { provider: "paperclip", type: "manual", id: "manual-1" },
        skillRefs: [{ provider: "paperclip", id: "test-driven-development" }],
        brainProfileRef: "brain-1",
        toolPolicyProfileRef: "worker-basic",
        sandboxProfileRef: "sandbox-1",
        allowedContextRefTypes: ["issue", "artifact"],
        spawnPolicy: {
          canSpawn: false,
          allowedRoles: [],
          maxChildren: 0,
          maxConcurrentChildren: 0,
          maxDepth: 0,
        },
        outputContractRef: "output-1",
        checkpointPolicyRef: "checkpoint-1",
      },
    },
  };
}

function makePolicyProfile(): SwarmToolPolicyProfile {
  return {
    id: policyProfileId,
    companyId,
    key: "worker-basic",
    name: "Worker Basic",
    description: "Worker policy",
    status: "active",
    activeRevisionId: policyRevisionId,
  };
}

function makePolicyRevision(): SwarmToolPolicyRevision {
  return {
    id: policyRevisionId,
    companyId,
    profileId: policyProfileId,
    revision: 1,
    contentHash: "policy-hash",
    status: "active",
    createdAt: "2026-05-19T00:00:00.000Z",
    updatedAt: "2026-05-19T00:00:00.000Z",
    policy: {
      kind: "tool_policy/basic",
      schemaVersion: 1,
      spec: {
        toolRules: [{ toolId: "sandbox.command", mode: "allow" }],
        filesystem: {
          readableRefs: ["workspace:agentInstance"],
          writableRefs: ["workspace:agentInstance"],
          forbiddenRefs: ["host:/"],
        },
        network: { mode: "allowlist", allowedHosts: [] },
        secrets: { allowedSecretRefs: [], requireApproval: true },
        approvals: { triggers: [] },
        spawn: {
          canSpawn: false,
          allowedRoles: [],
          maxChildren: 0,
          maxConcurrentChildren: 0,
          maxDepth: 0,
        },
        budgetCeilings: { maxToolCalls: 100 },
      },
    },
  };
}

function makeSpawnRequest(overrides: Partial<SpawnRequest> = {}): SpawnRequest {
  return {
    teamRunId,
    templateId,
    role: "worker",
    taskSlice: {
      objective: "Implement one bounded task",
      constraints: ["Stay in scope"],
      expectedArtifacts: [{ kind: "patch", description: "Code patch" }],
    },
    contextRefs: [
      {
        provider: "paperclip",
        id: issueId,
        type: "issue",
        scope: { companyId, teamRunId },
      },
    ],
    requestedBudget: { maxToolCalls: 50 },
    ...overrides,
  };
}

function makeDb() {
  const insertedValues: unknown[] = [];
  const returningRows = [
    {
      id: "22222222-2222-4222-8222-222222222222",
      companyId,
      issueId,
      teamRunId,
      parentAgentInstanceId: null,
      templateId,
      templateRevisionId,
      role: "worker",
      status: "pending",
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      agentInstanceId: "22222222-2222-4222-8222-222222222222",
    },
    {
      id: "44444444-4444-4444-8444-444444444444",
      agentInstanceId: "22222222-2222-4222-8222-222222222222",
    },
  ];
  const tx = {
    insert: vi.fn(() => ({
      values: vi.fn((value: unknown) => {
        insertedValues.push(value);
        return {
          returning: vi.fn(async () => [returningRows.shift()]),
        };
      }),
    })),
  };
  return {
    insertedValues,
    tx,
    db: {
      transaction: vi.fn(async (callback: (transaction: unknown) => Promise<unknown>) => callback(tx)),
    },
  };
}

function makeDeps(overrides: Record<string, unknown> = {}) {
  return {
    loadTeamRun: vi.fn(async () => ({
      id: teamRunId,
      companyId,
      issueId,
      status: "running",
      kind: "main",
      })),
      loadParentAgentInstance: vi.fn(async () => null),
      loadParentSpawnState: vi.fn(async () => null),
      getTemplateWithActiveRevision: vi.fn(async () => ({
        template: makeTemplate(),
        revision: makeTemplateRevision(),
    })),
    getPolicyWithActiveRevisionByKey: vi.fn(async () => ({
      profile: makePolicyProfile(),
      revision: makePolicyRevision(),
    })),
    ...overrides,
  };
}

describe("swarmAgentAssemblerService", () => {
  it("persists an AgentInstance plus resolved agent spec and policy in one transaction", async () => {
    const { db, insertedValues } = makeDb();
    const service = swarmAgentAssemblerService(db as never, makeDeps() as never);

    const result = await service.assemble({
      companyId,
      request: makeSpawnRequest(),
    });

    expect(result.agentInstance.id).toBe("22222222-2222-4222-8222-222222222222");
    expect(result.resolvedAgentSpec.kind).toBe("resolved_agent_spec/basic");
    expect(result.resolvedAgentSpec.spec.taskSlice.objective).toBe("Implement one bounded task");
    expect(result.resolvedToolPolicy.kind).toBe("resolved_tool_policy/basic");
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(insertedValues).toHaveLength(3);
  });

  it("rejects a spawn request when the requested role does not match the selected template", async () => {
    const { db } = makeDb();
    const service = swarmAgentAssemblerService(
      db as never,
      makeDeps({
        getTemplateWithActiveRevision: vi.fn(async () => ({
          template: makeTemplate("qa_worker"),
          revision: makeTemplateRevision(),
        })),
      }) as never,
    );

    await expect(service.assemble({
      companyId,
      request: makeSpawnRequest(),
    })).rejects.toMatchObject({
      status: 422,
      message: "Spawn role does not match agent template role",
    });
  });

  it("rejects context refs outside the TeamRun company or allowed template types", async () => {
    const { db } = makeDb();
    const service = swarmAgentAssemblerService(db as never, makeDeps() as never);

    await expect(service.assemble({
      companyId,
      request: makeSpawnRequest({
        contextRefs: [
          {
            provider: "paperclip",
            id: "other",
            type: "secret",
            scope: {
              companyId: "99999999-9999-4999-8999-999999999999",
              teamRunId,
            },
          },
        ],
      }),
    })).rejects.toMatchObject({
      status: 403,
      message: "Context ref is outside the TeamRun company",
    });
  });

  it("rejects context refs whose type is not allowed by the selected template", async () => {
    const { db } = makeDb();
    const service = swarmAgentAssemblerService(db as never, makeDeps() as never);

    await expect(service.assemble({
      companyId,
      request: makeSpawnRequest({
        contextRefs: [
          {
            provider: "paperclip",
            id: "secret-context",
            type: "secret",
            scope: { companyId, teamRunId },
          },
        ],
      }),
    })).rejects.toMatchObject({
      status: 422,
      message: "Context ref type is not allowed by the agent template",
    });
  });

  it("rejects unsafe raw filesystem context refs", async () => {
    const { db } = makeDb();
    const service = swarmAgentAssemblerService(
      db as never,
      makeDeps({
        getTemplateWithActiveRevision: vi.fn(async () => {
          const revision = makeTemplateRevision();
          revision.spec.spec.allowedContextRefTypes = ["filesystem"];
          return { template: makeTemplate(), revision };
        }),
      }) as never,
    );

    await expect(service.assemble({
      companyId,
      request: makeSpawnRequest({
        contextRefs: [
          {
            provider: "filesystem",
            id: "/",
            type: "filesystem",
            scope: { companyId, teamRunId },
          },
        ],
      }),
    })).rejects.toMatchObject({
      status: 422,
      message: "Filesystem context refs must use bounded refs",
    });
  });

  it("rejects explicit template revisions that do not match the active selected revision", async () => {
    const { db } = makeDb();
    const service = swarmAgentAssemblerService(db as never, makeDeps() as never);

    await expect(service.assemble({
      companyId,
      request: makeSpawnRequest({
        templateRevisionId: "77777777-7777-4777-8777-777777777777",
      }),
    })).rejects.toMatchObject({
      status: 422,
      message: "SpawnRequest templateRevisionId does not match the active template revision",
    });
  });

  it("rejects parent AgentInstances from another TeamRun", async () => {
    const { db } = makeDb();
    const service = swarmAgentAssemblerService(
      db as never,
      makeDeps({
        loadParentSpawnState: vi.fn(async () => ({
          parent: {
            id: "55555555-5555-4555-8555-555555555555",
            companyId,
            teamRunId: "66666666-6666-4666-8666-666666666666",
            role: "team_orchestrator",
            status: "running",
          },
          resolvedToolPolicy: null,
          childCount: 0,
          activeChildCount: 0,
        })),
      }) as never,
    );

    await expect(service.assemble({
      companyId,
      request: makeSpawnRequest({
        parentAgentInstanceId: "55555555-5555-4555-8555-555555555555",
      }),
    })).rejects.toMatchObject({
      status: 422,
      message: "Parent AgentInstance must belong to the same TeamRun",
    });
  });

  it("rejects child spawn when the parent policy cannot spawn the requested role", async () => {
    const { db } = makeDb();
    const service = swarmAgentAssemblerService(
      db as never,
      makeDeps({
        loadParentSpawnState: vi.fn(async () => ({
          parent: {
            id: "55555555-5555-4555-8555-555555555555",
            companyId,
            teamRunId,
            role: "team_orchestrator",
            status: "running",
          },
          resolvedToolPolicy: {
            id: "parent-policy",
            policy: {
              kind: "resolved_tool_policy/basic",
              schemaVersion: 1,
              spec: {
                sourcePolicyRevisionId: policyRevisionId,
                effectivePolicy: {
                  ...makePolicyRevision().policy.spec,
                  spawn: {
                    canSpawn: true,
                    allowedRoles: ["qa_worker"],
                    maxChildren: 2,
                    maxConcurrentChildren: 1,
                    maxDepth: 1,
                  },
                },
              },
            },
          },
          childCount: 0,
          activeChildCount: 0,
        })),
      }) as never,
    );

    await expect(service.assemble({
      companyId,
      request: makeSpawnRequest({
        parentAgentInstanceId: "55555555-5555-4555-8555-555555555555",
      }),
    })).rejects.toMatchObject({
      status: 422,
      message: "Parent AgentInstance policy does not allow spawning this role",
    });
  });

  it("rejects child spawn when the parent policy child budget is exhausted", async () => {
    const { db } = makeDb();
    const service = swarmAgentAssemblerService(
      db as never,
      makeDeps({
        loadParentSpawnState: vi.fn(async () => ({
          parent: {
            id: "55555555-5555-4555-8555-555555555555",
            companyId,
            teamRunId,
            role: "team_orchestrator",
            status: "running",
          },
          resolvedToolPolicy: {
            id: "parent-policy",
            policy: {
              kind: "resolved_tool_policy/basic",
              schemaVersion: 1,
              spec: {
                sourcePolicyRevisionId: policyRevisionId,
                effectivePolicy: {
                  ...makePolicyRevision().policy.spec,
                  spawn: {
                    canSpawn: true,
                    allowedRoles: ["worker"],
                    maxChildren: 1,
                    maxConcurrentChildren: 1,
                    maxDepth: 1,
                  },
                },
              },
            },
          },
          childCount: 1,
          activeChildCount: 0,
        })),
      }) as never,
    );

    await expect(service.assemble({
      companyId,
      request: makeSpawnRequest({
        parentAgentInstanceId: "55555555-5555-4555-8555-555555555555",
      }),
    })).rejects.toMatchObject({
      status: 409,
      message: "Parent AgentInstance spawn child limit is exhausted",
    });
  });

  it("rejects child spawn when the parent is not a Team Orchestrator", async () => {
    const { db } = makeDb();
    const service = swarmAgentAssemblerService(
      db as never,
      makeDeps({
        loadParentSpawnState: vi.fn(async () => ({
          parent: {
            id: "55555555-5555-4555-8555-555555555555",
            companyId,
            teamRunId,
            role: "worker",
            status: "running",
          },
          resolvedToolPolicy: null,
          childCount: 0,
          activeChildCount: 0,
        })),
      }) as never,
    );

    await expect(service.assemble({
      companyId,
      request: makeSpawnRequest({
        parentAgentInstanceId: "55555555-5555-4555-8555-555555555555",
      }),
    })).rejects.toMatchObject({
      status: 422,
      message: "Only Team Orchestrator AgentInstances can spawn workers",
    });
  });

  it("rejects child spawn when the parent Team Orchestrator is not running", async () => {
    const { db } = makeDb();
    const service = swarmAgentAssemblerService(
      db as never,
      makeDeps({
        loadParentSpawnState: vi.fn(async () => ({
          parent: {
            id: "55555555-5555-4555-8555-555555555555",
            companyId,
            teamRunId,
            role: "team_orchestrator",
            status: "failed",
          },
          resolvedToolPolicy: null,
          childCount: 0,
          activeChildCount: 0,
        })),
      }) as never,
    );

    await expect(service.assemble({
      companyId,
      request: makeSpawnRequest({
        parentAgentInstanceId: "55555555-5555-4555-8555-555555555555",
      }),
    })).rejects.toMatchObject({
      status: 409,
      message: "Parent AgentInstance is not running",
    });
  });
});
