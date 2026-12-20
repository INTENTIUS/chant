/**
 * An IAM audit config that captures nothing, or exempts members from a log
 * type: WGC503 (Config Connector).
 *
 * A config whose `auditLogConfigs` is not a list with at least one entry is
 * one finding; otherwise each entry with a non-empty `exemptedMembers` list
 * is one finding (the part), naming its `logType`, or `audit` when it has
 * none. An entry that is not a mapping, such as a null entry, has no
 * `exemptedMembers` and passes.
 *
 * TF412, the Terraform port, is its own description,
 * `audit-config-exemptions.ts`.
 */
import { describeRule, type RuleDescription } from "../../rule-description";

const ID = "WGC503";
const DESCRIPTION = "IAMAuditConfig captures nothing or exempts members — the audit sink is scoped down";

const exemptions: RuleDescription = {
  key: "gcp/audit-config-captures/exemptions",
  cloud: "gcp",
  each: "configs",
  require: { not: { all: [{ attr: "exempted", op: "is_list" }, { attr: "exempted", op: "is_not_empty" }] } },
  faces: {
    kcc: {
      id: ID,
      description: DESCRIPTION,
      level: "error",
      resources: [{ type: "IAMAuditConfig", attrs: { configs: { list: "auditLogConfigs", attrs: { exempted: "exemptedMembers", logType: "logType" } } } }],
      unknown: "pass",
      requireSpec: false,
      message: (m) => `IAMAuditConfig "${m.name}" exempts members from ${String(m.value("logType") ?? "audit")} logging — audit evidence is scoped down`,
    },
  },
};

export const auditConfigCaptures = describeRule({
  key: "gcp/audit-config-captures",
  cloud: "gcp",
  require: { all: [{ attr: "configs", op: "is_list" }, { attr: "configs", op: "is_not_empty" }] },
  faces: {
    kcc: {
      id: ID,
      description: DESCRIPTION,
      level: "error",
      resources: [{ type: "IAMAuditConfig", attrs: { configs: "auditLogConfigs" } }],
      unknown: "pass",
      requireSpec: false,
      message: (m) => `IAMAuditConfig "${m.name}" has no auditLogConfigs — the audit sink is declared but captures nothing`,
    },
  },
  parts: [exemptions],
});
