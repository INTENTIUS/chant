/**
 * An output with manifests and no VPC Service Controls perimeter: WGC303
 * (Config Connector). A perimeter is the kind
 * `AccessContextManagerServicePerimeter`, or a kind holding `ServicePerimeter`
 * of an `accesscontextmanager` API version. One finding per output, naming no
 * resource.
 */
import { describeRule, type Condition } from "../../rule-description";

/** A text, or a list holding it as an element; anything else is not read. */
const holds = (attr: string, value: string): Condition => ({ all: [{ attr, op: "is_type", value: ["string", "list"] }, { attr, op: "contains", value }] });

export const servicePerimeterPresent = describeRule({
  key: "gcp/service-perimeter-present",
  cloud: "gcp",
  when: { some: "manifests" },
  require: { some: "manifests", where: { any: [{ attr: "kind", op: "equals", value: "AccessContextManagerServicePerimeter" }, { all: [holds("apiVersion", "accesscontextmanager"), holds("kind", "ServicePerimeter")] }] } },
  faces: {
    kcc: {
      id: "WGC303",
      description: "No AccessContextManager ServicePerimeter found — VPC Service Controls not configured",
      level: "info",
      resources: [],
      output: { manifests: { related: "*", document: true, attrs: { kind: "kind", apiVersion: "apiVersion" } } },
      unknown: "pass",
      message: "No VPC Service Controls perimeter found — consider adding for data exfiltration protection",
    },
  },
});
