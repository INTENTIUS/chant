/**
 * WGC503: Audit Logging Dropped or Scoped Down
 *
 * Flags IAMAuditConfig resources that capture nothing (no auditLogConfigs)
 * or that carve identities out of the audit trail via exemptedMembers.
 * WGC301 reports the absence of any IAMAuditConfig as hygiene; this check
 * covers the declared-but-weakened sink, which is merge-worthy.
 *
 * The condition is the rule description `auditConfigCaptures`
 * (packages/core/src/rule-description/gcp/audit-config-captures.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { auditConfigCaptures } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc503: PostSynthCheck = {
  id: "WGC503",
  description: "IAMAuditConfig captures nothing or exempts members — the audit sink is scoped down",
  check: configConnectorCheck(auditConfigCaptures, "WGC503"),
};
