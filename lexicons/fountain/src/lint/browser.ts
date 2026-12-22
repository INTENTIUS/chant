/**
 * `@intentius/chant-lexicon-fountain/lint/browser`: what `auditFolder` and
 * `lintEntities` (`@intentius/chant/audit/browser`) take from this lexicon,
 * with no Node import. The members are the plugin's (`../plugin.ts`).
 */

import type { AuditLexicon } from "@intentius/chant/audit/browser";
import { detectFountainTemplate } from "../detect";
import { fountainSerializer } from "../serializer";
import { fountainAuditCatalog } from "./audit-catalog";
import { postSynthChecks } from "./post-synth";
import { fountainAuditEntities } from "../audit-entities";

export const fountainAuditLexicon: AuditLexicon = {
  name: "fountain",
  detectTemplate: detectFountainTemplate,
  postSynthChecks: () => postSynthChecks,
  auditCatalog: () => fountainAuditCatalog,
  auditEntities: (content) => fountainAuditEntities(content),
  serializer: fountainSerializer,
};
