/**
 * `@intentius/chant-lexicon-gitlab/lint/browser`: what `auditFolder` and
 * `lintEntities` (`@intentius/chant/audit/browser`) take from this lexicon,
 * with no Node import. The members are the plugin's (`../plugin.ts`).
 *
 * `../generated/lint-data.json` is the part of the generated lexicon the checks
 * read, written by `npm run generate` (`../codegen/lint-data.ts`).
 */

import type { AuditLexicon } from "@intentius/chant/audit/browser";
import lintData from "../generated/lint-data.json" with { type: "json" };
import { detectTemplate } from "../detect";
import { gitlabSerializer } from "../serializer";
import { gitlabAuditCatalog } from "./audit-catalog";
import { postSynthChecks } from "./post-synth";

export const gitlabAuditLexicon: AuditLexicon = {
  name: "gitlab",
  detectTemplate,
  postSynthChecks: () => postSynthChecks,
  auditCatalog: () => gitlabAuditCatalog,
  serializer: gitlabSerializer,
  packagedJson: { "gitlab/lexicon-gitlab.json": lintData },
};
