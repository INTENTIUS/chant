/**
 * An output with manifests and no `Service` of the serviceusage API: WGC302
 * (Config Connector). One finding per output, naming no resource.
 */
import { describeRule, type Condition } from "../../rule-description";

/** A text, or a list holding it as an element; anything else is not read. */
const holds = (attr: string, value: string): Condition => ({ all: [{ attr, op: "is_type", value: ["string", "list"] }, { attr, op: "contains", value }] });

export const serviceUsagePresent = describeRule({
  key: "gcp/service-usage-present",
  cloud: "gcp",
  when: { some: "manifests" },
  require: { some: "manifests", where: { all: [{ attr: "kind", op: "equals", value: "Service" }, holds("apiVersion", "serviceusage.cnrm")] } },
  faces: {
    kcc: {
      id: "WGC302",
      description: "No Service resource found — GCP APIs may not be explicitly enabled",
      level: "info",
      resources: [],
      output: { manifests: { related: "*", document: true, attrs: { kind: "kind", apiVersion: "apiVersion" } } },
      unknown: "pass",
      message: "No Service (serviceusage) resource found — consider explicitly enabling required GCP APIs",
    },
  },
});
