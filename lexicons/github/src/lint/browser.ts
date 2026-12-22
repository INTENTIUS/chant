/**
 * `@intentius/chant-lexicon-github/lint/browser`: what `auditFolder` and
 * `lintEntities` (`@intentius/chant/audit/browser`) take from this lexicon,
 * with no Node import. The members are the plugin's (`../plugin.ts`).
 */

import type { AuditLexicon } from "@intentius/chant/audit/browser";
import { detectTemplate } from "../detect";
import { githubSerializer } from "../serializer";
import { githubAuditCatalog } from "./audit-catalog";
import { postSynthChecks } from "./post-synth";

export const githubAuditLexicon: AuditLexicon = {
  name: "github",
  detectTemplate,
  postSynthChecks: () => postSynthChecks,
  auditCatalog: () => githubAuditCatalog,
  serializer: githubSerializer,
};
