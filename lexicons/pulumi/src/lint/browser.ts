/**
 * `@intentius/chant-lexicon-pulumi/lint/browser`: what `auditFolder`
 * (`@intentius/chant/audit/browser`) takes from this lexicon, with no Node
 * import. The members are the plugin's (`../plugin.ts`).
 */
import type { AuditLexicon } from "@intentius/chant/audit/browser";
import { pulumiSerializer } from "../serializer";
import { pulumiAuditCatalog } from "./audit-catalog";
import { auditPulumiEntities } from "./audit-member";
import { looksLikePulumi, pulumiLintPresets } from "./lexicon-checks";
import { postSynthChecks } from "./post-synth";

export const pulumiAuditLexicon: AuditLexicon = {
  name: "pulumi",
  detectTemplate: looksLikePulumi,
  postSynthChecks: () => postSynthChecks,
  auditCatalog: () => pulumiAuditCatalog,
  lintPresets: pulumiLintPresets,
  auditEntities: (content, input) => auditPulumiEntities(content, input),
  serializer: pulumiSerializer,
};
