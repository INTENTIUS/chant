/**
 * `@intentius/chant-lexicon-k8s/lint/browser`: what `auditFolder` and
 * `lintEntities` (`@intentius/chant/audit/browser`) take from this lexicon,
 * with no Node import. The members are the plugin's (`../plugin.ts`).
 *
 * `../generated/lint-data.json` is the part of the generated lexicon the checks
 * read, written by `npm run generate` (`../codegen/lint-data.ts`).
 */

import type { AuditLexicon } from "@intentius/chant/audit/browser";
import lintData from "../generated/lint-data.json" with { type: "json" };
import { detectTemplate } from "../detect";
import { k8sSerializer } from "../serializer";
import { k8sAuditCatalog } from "./audit-catalog";
import { postSynthChecks } from "./post-synth";

export const k8sAuditLexicon: AuditLexicon = {
  name: "k8s",
  detectTemplate,
  postSynthChecks: () => postSynthChecks,
  auditCatalog: () => k8sAuditCatalog,
  serializer: k8sSerializer,
  packagedJson: { "k8s/lexicon-k8s.json": lintData },
};
