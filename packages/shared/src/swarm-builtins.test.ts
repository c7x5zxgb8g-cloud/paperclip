import { describe, expect, it } from "vitest";
import {
  BUILT_IN_SWARM_AGENT_TEMPLATES,
  BUILT_IN_SWARM_TOOL_POLICIES,
} from "./swarm-builtins.js";
import {
  agentTemplateRevisionSpecSchema,
  toolPolicyRevisionSpecSchema,
} from "./validators/swarm.js";

describe("built-in swarm specs", () => {
  it("keeps all built-in template and policy specs valid", () => {
    for (const template of BUILT_IN_SWARM_AGENT_TEMPLATES) {
      expect(() => agentTemplateRevisionSpecSchema.parse(template.spec)).not.toThrow();
    }

    for (const policy of BUILT_IN_SWARM_TOOL_POLICIES) {
      expect(() => toolPolicyRevisionSpecSchema.parse(policy.spec)).not.toThrow();
    }
  });

  it("keeps worker templates non-spawning by default", () => {
    const worker = BUILT_IN_SWARM_AGENT_TEMPLATES.find((template) => template.role === "worker");

    expect(worker?.spec.spec.spawnPolicy).toMatchObject({
      canSpawn: false,
      allowedRoles: [],
      maxChildren: 0,
      maxConcurrentChildren: 0,
      maxDepth: 0,
    });
  });
});
