/**
 * `@intentius/chant-lexicon-forgejo/lint/browser`: what `auditFolder` and
 * `lintEntities` (`@intentius/chant/audit/browser`) take from this lexicon,
 * with no Node import. The members are the plugin's (`../plugin.ts`).
 *
 * A Forgejo workflow is checked with the github lexicon's rules too, so pass
 * `githubAuditLexicon` beside this one.
 */

import type { AuditLexicon } from "@intentius/chant/audit/browser";
import { detectTemplate } from "../detect";
import { forgejoSerializer } from "../serializer";
import { forgejoAuditCatalog } from "./audit-catalog";
import { postSynthChecks } from "./post-synth";

export const forgejoAuditLexicon: AuditLexicon = {
  name: "forgejo",
  detectTemplate,
  postSynthChecks: () => postSynthChecks,
  auditCatalog: () => forgejoAuditCatalog,
  serializer: forgejoSerializer,
};
