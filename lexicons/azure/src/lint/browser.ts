/**
 * `@intentius/chant-lexicon-azure/lint/browser`: what `auditFolder` and
 * `lintEntities` (`@intentius/chant/audit/browser`) take from this lexicon,
 * with no Node import. The members are the plugin's (`../plugin.ts`).
 *
 * `../generated/lint-data.json` is the part of the generated lexicon the checks
 * read, written by `npm run generate` (`../codegen/lint-data.ts`).
 */

import type { AuditLexicon } from "@intentius/chant/audit/browser";
import lintData from "../generated/lint-data.json" with { type: "json" };
import { detectTemplate } from "../detect";
import { azureSerializer } from "../serializer";
import { azureAuditCatalog } from "./audit-catalog";
import { postSynthChecks } from "./post-synth";

export const azureAuditLexicon: AuditLexicon = {
  name: "azure",
  detectTemplate,
  postSynthChecks: () => postSynthChecks,
  auditCatalog: () => azureAuditCatalog,
  serializer: azureSerializer,
  packagedJson: { "azure/lexicon-azure.json": lintData },
};
