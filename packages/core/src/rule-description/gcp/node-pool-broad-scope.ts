/**
 * A GKE node pool with the `cloud-platform` OAuth scope on the default
 * Compute Engine service account: TF409 (Terraform, gcp set), a port of
 * WGC203, which has its own description (`node-pool-cloud-platform-scope.ts`).
 *
 * WGC203 flags any scope containing the text `cloud-platform` (so also
 * `cloud-platform.read-only`), whatever the service account. Google's
 * guidance is the `cloud-platform` scope with a narrowly granted service
 * account, so TF409 fires only on the combination that grants broad access:
 * the scope itself (the alias `cloud-platform` or its URL) and the default
 * service account (`service_account` unset or `"default"`), which holds the
 * project Editor role unless that was removed.
 *
 * A reference to another object's attribute (`google_service_account.x.email`)
 * is never the keyword `default`.
 *
 * `oauth_scopes` and `service_account` are optional and computed (and so is
 * `node_config`), so a plan shows them unknown when the configuration leaves
 * them unset; the plan face reads that as unset. Only
 * `google_container_node_pool` is read, as WGC203 reads only
 * `ContainerNodePool`.
 *
 * https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/container_node_pool
 * https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/container_cluster#oauth_scopes
 * (and #service_account: "If not specified, the "default" service account is used.")
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

export const nodePoolBroadScope = describeRule({
  key: "gcp/node-pool-broad-scope",
  cloud: "gcp",
  types: { serviceAccount: "string" },
  require: {
    not: {
      all: [
        { any: [{ attr: "scopes", op: "contains_item", value: "https://www.googleapis.com/auth/cloud-platform" }, { attr: "scopes", op: "contains_item", value: "cloud-platform" }] },
        { any: [{ attr: "serviceAccount", op: "not_exists" }, { attr: "serviceAccount", op: "equals", value: "default" }] },
      ],
    },
  },
  faces: {
    terraform: {
      id: "TF409",
      description: "GKE node pool with the cloud-platform scope on the default service account",
      level: "warning",
      resources: [
        {
          type: "google_container_node_pool",
          attrs: { scopes: "node_config.oauth_scopes", serviceAccount: "node_config.service_account" },
          computed: ["scopes", "serviceAccount"],
          referenceExcludes: { serviceAccount: ["default"] },
        },
      ],
      message: "gives its nodes the `cloud-platform` scope with the default Compute Engine service account, so every pod on them can use that account's project-wide roles. Set `node_config.service_account` to an account granted only what the nodes need.",
      notDetermined: "TF409 does not evaluate expressions, so it cannot tell whether the nodes have the cloud-platform scope on the default service account.",
      plan: {
        message: "plans nodes with the `cloud-platform` scope on the default Compute Engine service account, so every pod on them can use that account's project-wide roles. Set `node_config.service_account` to an account granted only what the nodes need.",
        notDetermined: "so TF409 cannot tell whether the nodes have the cloud-platform scope on the default service account. Make the value known at plan time.",
      },
      set: "gcp",
      ports: ["WGC203"],
      catalog: {
        tier: "report-only",
        category: "security",
        title: "GKE node pool with the cloud-platform scope on the default service account",
        remediation: "Set `node_config.service_account` on the `google_container_node_pool` to a dedicated service account with only the roles the nodes need, or narrow `node_config.oauth_scopes`.",
        authority: [GCP_SEC],
        relation: "overlaps",
      },
    },
  },
});
