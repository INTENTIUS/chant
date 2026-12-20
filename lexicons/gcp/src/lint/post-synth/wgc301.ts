/**
 * WGC301: No audit logging config (IAMAuditConfig) in output
 *
 * The condition is the rule description `auditConfigPresent`
 * (packages/core/src/rule-description/gcp/audit-config-present.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { auditConfigPresent } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc301: PostSynthCheck = {
  id: "WGC301",
  description: "No IAMAuditConfig resource found in output — audit logging may not be configured",
  check: configConnectorCheck(auditConfigPresent, "WGC301"),
};
