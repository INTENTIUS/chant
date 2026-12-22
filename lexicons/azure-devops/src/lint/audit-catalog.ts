/**
 * The azure-devops lexicon's chant audit catalog: metadata for its
 * post-synth checks, contributed via `azureDevOpsPlugin.auditCatalog()`.
 * Each check reads the chant model (`ctx.entities`).
 */

import type { RuleMeta } from "@intentius/chant/audit/catalog-core";

export const azureDevOpsAuditCatalog: Record<string, RuleMeta> = {
  ADO101: {
    id: "ADO101",
    tier: "report-only",
    fixKind: "guidance",
    category: "correctness",
    title: "Schedule without always runs only when the code changed",
    remediation: "Set always: true on a schedule that should run whether or not the repository changed, or always: false to keep Azure Pipelines' default.",
    yamlBased: false,
  },
};
