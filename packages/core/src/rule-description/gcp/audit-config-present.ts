/**
 * An output with manifests and no `IAMAuditConfig`: WGC301 (Config Connector).
 * One finding per output, naming no resource.
 */
import { describeRule } from "../../rule-description";

export const auditConfigPresent = describeRule({
  key: "gcp/audit-config-present",
  cloud: "gcp",
  when: { some: "manifests" },
  require: { some: "manifests", where: { attr: "kind", op: "equals", value: "IAMAuditConfig" } },
  faces: {
    kcc: {
      id: "WGC301",
      description: "No IAMAuditConfig resource found in output — audit logging may not be configured",
      level: "info",
      resources: [],
      output: { manifests: { related: "*", document: true, attrs: { kind: "kind", apiVersion: "apiVersion" } } },
      unknown: "pass",
      message: "No IAMAuditConfig resource found — consider adding audit logging for compliance",
    },
  },
});
