/**
 * `@intentius/chant-lexicon-gcp/lint/browser`: what `auditFolder` and
 * `lintEntities` (`@intentius/chant/audit/browser`) take from this lexicon,
 * with no Node import. The members are the plugin's (`../plugin.ts`).
 *
 * `../generated/lint-data.json` is the part of the generated lexicon the checks
 * read, written by `npm run generate` (`../codegen/lint-data.ts`).
 */

import type { AuditLexicon } from "@intentius/chant/audit/browser";
import lintData from "../generated/lint-data.json" with { type: "json" };
import { detectTemplate } from "../detect";
import { gcpSerializer } from "../serializer";
import { gcpAuditCatalog } from "./audit-catalog";
import { postSynthChecks } from "./post-synth";

export const gcpAuditLexicon: AuditLexicon = {
  name: "gcp",
  detectTemplate,
  postSynthChecks: () => postSynthChecks,
  auditCatalog: () => gcpAuditCatalog,
  serializer: gcpSerializer,
  packagedJson: { "gcp/lexicon-gcp.json": lintData },
};
