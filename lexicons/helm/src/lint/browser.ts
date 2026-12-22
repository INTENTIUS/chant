/**
 * `@intentius/chant-lexicon-helm/lint/browser`: what `auditFolder` and
 * `lintEntities` (`@intentius/chant/audit/browser`) take from this lexicon,
 * with no Node import. The members are the plugin's (`../plugin.ts`).
 */

import type { AuditLexicon } from "@intentius/chant/audit/browser";
import { detectTemplate } from "../detect";
import { helmSerializer } from "../serializer";
import { helmAuditCatalog } from "./audit-catalog";
import { postSynthChecks } from "./post-synth";

export const helmAuditLexicon: AuditLexicon = {
  name: "helm",
  detectTemplate,
  postSynthChecks: () => postSynthChecks,
  auditCatalog: () => helmAuditCatalog,
  serializer: helmSerializer,
};
