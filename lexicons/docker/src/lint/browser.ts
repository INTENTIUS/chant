/**
 * `@intentius/chant-lexicon-docker/lint/browser`: what `auditFolder` and
 * `lintEntities` (`@intentius/chant/audit/browser`) take from this lexicon,
 * with no Node import. The members are the plugin's (`../plugin.ts`).
 */

import type { AuditLexicon } from "@intentius/chant/audit/browser";
import { detectTemplate } from "../detect";
import { dockerSerializer } from "../serializer";
import { dockerAuditCatalog } from "./audit-catalog";
import { postSynthChecks } from "./post-synth";
import { dockerLintPresets } from "./presets";

export const dockerAuditLexicon: AuditLexicon = {
  name: "docker",
  detectTemplate,
  postSynthChecks: () => postSynthChecks,
  auditCatalog: () => dockerAuditCatalog,
  lintPresets: dockerLintPresets,
  serializer: dockerSerializer,
};
