import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import {
  agentTemplateRevisions,
  agentTemplates,
  toolPolicyProfiles,
  toolPolicyRevisions,
} from "@paperclipai/db";
import { notFound } from "../errors.js";

function visibleToCompany<T extends { companyId: unknown; status?: unknown }>(
  table: T,
  companyId: string,
) {
  return and(
    or(isNull(table.companyId as never), eq(table.companyId as never, companyId)),
    eq(table.status as never, "active"),
  );
}

export function swarmRegistryService(db: Db) {
  async function getVisibleTemplate(companyId: string, templateId: string) {
    const rows = await db
      .select()
      .from(agentTemplates)
      .where(and(eq(agentTemplates.id, templateId), visibleToCompany(agentTemplates, companyId)));
    return rows[0] ?? null;
  }

  async function getVisiblePolicy(companyId: string, profileId: string) {
    const rows = await db
      .select()
      .from(toolPolicyProfiles)
      .where(and(eq(toolPolicyProfiles.id, profileId), visibleToCompany(toolPolicyProfiles, companyId)));
    return rows[0] ?? null;
  }

  return {
    listVisibleTemplates: (companyId: string) =>
      db
        .select()
        .from(agentTemplates)
        .where(visibleToCompany(agentTemplates, companyId))
        .orderBy(asc(agentTemplates.companyId), asc(agentTemplates.key)),

    listVisiblePolicies: (companyId: string) =>
      db
        .select()
        .from(toolPolicyProfiles)
        .where(visibleToCompany(toolPolicyProfiles, companyId))
        .orderBy(asc(toolPolicyProfiles.companyId), asc(toolPolicyProfiles.key)),

    getActiveTemplateRevision: async (companyId: string, templateId: string) => {
      const template = await getVisibleTemplate(companyId, templateId);
      if (!template) throw notFound("Agent template not found");

      const rows = await db
        .select()
        .from(agentTemplateRevisions)
        .where(
          and(
            eq(agentTemplateRevisions.templateId, template.id),
            template.activeRevisionId
              ? eq(agentTemplateRevisions.id, template.activeRevisionId)
              : eq(agentTemplateRevisions.status, "active"),
          ),
        )
        .orderBy(desc(agentTemplateRevisions.revision));

      const revision = rows[0] ?? null;
      if (!revision) throw notFound("Active agent template revision not found");
      return revision;
    },

    getActivePolicyRevision: async (companyId: string, profileId: string) => {
      const profile = await getVisiblePolicy(companyId, profileId);
      if (!profile) throw notFound("Tool policy profile not found");

      const rows = await db
        .select()
        .from(toolPolicyRevisions)
        .where(
          and(
            eq(toolPolicyRevisions.profileId, profile.id),
            profile.activeRevisionId
              ? eq(toolPolicyRevisions.id, profile.activeRevisionId)
              : eq(toolPolicyRevisions.status, "active"),
          ),
        )
        .orderBy(desc(toolPolicyRevisions.revision));

      const revision = rows[0] ?? null;
      if (!revision) throw notFound("Active tool policy revision not found");
      return revision;
    },
  };
}
