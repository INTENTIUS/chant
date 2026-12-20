/**
 * A GKE node pool with an OAuth scope naming `cloud-platform`: WGC203 (Config
 * Connector). Any scope whose text holds `cloud-platform` fails, so
 * `cloud-platform.read-only` too, whatever the service account; a scope
 * written as a mapping or list is read as its JSON text.
 *
 * TF409, the Terraform port, fires only on the `cloud-platform` scope with
 * the default service account and is its own description,
 * `node-pool-broad-scope.ts`.
 */
import { describeRule } from "../../rule-description";

export const nodePoolCloudPlatformScope = describeRule({
  key: "gcp/node-pool-cloud-platform-scope",
  cloud: "gcp",
  require: { none: "scopes", where: { attr: "scope", op: "text_contains", value: "cloud-platform" } },
  faces: {
    kcc: {
      id: "WGC203",
      description: "ContainerNodePool using overly broad cloud-platform OAuth scope",
      level: "warning",
      resources: [{ type: "ContainerNodePool", attrs: { scopes: { list: "nodeConfig.oauthScopes", attrs: { scope: "" } } } }],
      unknown: "pass",
      message: (m) =>
        `ContainerNodePool "${m.name}" uses cloud-platform OAuth scope — this grants overly broad access; prefer workload identity with fine-grained IAM`,
    },
  },
});
