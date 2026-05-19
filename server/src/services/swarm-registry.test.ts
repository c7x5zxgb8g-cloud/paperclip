import { describe, expect, it } from "vitest";
import { swarmRegistryService } from "./swarm-registry.js";

const companyId = "11111111-1111-4111-8111-111111111111";
const templateId = "33333333-3333-4333-8333-333333333333";
const activeRevisionId = "44444444-4444-4444-8444-444444444444";
const policyId = "66666666-6666-4666-8666-666666666666";
const activePolicyRevisionId = "77777777-7777-4777-8777-777777777777";

type Row = Record<string, unknown>;

function createSelectChain(rows: Row[]) {
  return {
    from() {
      return {
        where() {
          return {
            orderBy() {
              return Promise.resolve(rows);
            },
            then(callback: (rows: Row[]) => unknown) {
              return Promise.resolve(callback(rows));
            },
          };
        },
      };
    },
  };
}

function createFakeDb(selectResults: Row[][]) {
  let selectIndex = 0;

  const db: any = {
    select() {
      const rows = selectResults[selectIndex] ?? [];
      selectIndex += 1;
      return {
        from() {
          return createSelectChain(rows).from();
        },
      };
    },
  };

  return db;
}

describe("swarmRegistryService", () => {
  it("lists visible templates and policies through company-scoped queries", async () => {
    const svc = swarmRegistryService(createFakeDb([
      [
        {
          id: templateId,
          companyId,
          key: "company-ceo",
          status: "active",
          activeRevisionId,
        },
        {
          id: "88888888-8888-4888-8888-888888888888",
          companyId: null,
          key: "global-worker",
          status: "active",
          activeRevisionId: null,
        },
      ],
      [
        {
          id: policyId,
          companyId: null,
          key: "worker-tools",
          status: "active",
          activeRevisionId: null,
        },
      ],
    ]));

    const templates = await svc.listVisibleTemplates(companyId);
    const policies = await svc.listVisiblePolicies(companyId);

    expect(templates.map((template) => template.key)).toContain("company-ceo");
    expect(templates.map((template) => template.key)).toContain("global-worker");
    expect(policies.map((policy) => policy.key)).toEqual(["worker-tools"]);
  });

  it("fetches active template and policy revisions", async () => {
    const svc = swarmRegistryService(createFakeDb([
      [
        {
          id: templateId,
          companyId,
          key: "company-ceo",
          status: "active",
          activeRevisionId,
        },
      ],
      [
        {
          id: activeRevisionId,
          companyId,
          templateId,
          revision: 2,
          status: "active",
          spec: { kind: "agent_template/basic", schemaVersion: 1, spec: {} },
        },
      ],
      [
        {
          id: policyId,
          companyId: null,
          key: "worker-tools",
          status: "active",
          activeRevisionId: null,
        },
      ],
      [
        {
          id: activePolicyRevisionId,
          companyId: null,
          profileId: policyId,
          revision: 1,
          status: "active",
          policy: { kind: "tool_policy/basic", schemaVersion: 1, spec: {} },
        },
      ],
    ]));

    await expect(svc.getActiveTemplateRevision(companyId, templateId)).resolves.toMatchObject({
      id: activeRevisionId,
      revision: 2,
      status: "active",
    });
    await expect(svc.getActivePolicyRevision(companyId, policyId)).resolves.toMatchObject({
      id: activePolicyRevisionId,
      revision: 1,
      status: "active",
    });
  });

  it("does not resolve an active revision pointer unless it belongs to the selected owner", async () => {
    const mismatchedRevisionId = "99999999-9999-4999-8999-999999999999";
    const svc = swarmRegistryService(createFakeDb([
      [
        {
          id: templateId,
          companyId,
          key: "company-ceo",
          status: "active",
          activeRevisionId: mismatchedRevisionId,
        },
      ],
      [],
      [
        {
          id: policyId,
          companyId: null,
          key: "worker-tools",
          status: "active",
          activeRevisionId: mismatchedRevisionId,
        },
      ],
      [],
    ]));

    await expect(svc.getActiveTemplateRevision(companyId, templateId)).rejects.toMatchObject({ status: 404 });
    await expect(svc.getActivePolicyRevision(companyId, policyId)).rejects.toMatchObject({ status: 404 });
  });
});
