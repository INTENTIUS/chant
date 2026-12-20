/**
 * A GKE cluster without Workload Identity: WGC202 (Config Connector) and
 * TF406 (Terraform, gcp set). Any workload pool passes. Autopilot clusters
 * enable Workload Identity themselves; the condition does not exempt them, in
 * either format.
 *
 * Provider docs: https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/container_cluster#workload_identity_config
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

export const gkeWorkloadIdentity = describeRule({
  key: "gcp/gke-workload-identity",
  cloud: "gcp",
  types: { workloadPool: "string" },
  require: { attr: "workloadPool", op: "truthy" },
  faces: {
    kcc: {
      id: "WGC202",
      description: "ContainerCluster without workload identity configuration",
      level: "warning",
      resources: [{ type: "ContainerCluster", attrs: { workloadPool: "workloadIdentityConfig.workloadPool" } }],
      unknown: "pass",
      message: 'ContainerCluster "{name}" does not have workload identity configured — recommended for secure pod-to-GCP authentication',
    },
    terraform: {
      id: "TF406",
      description: "GKE cluster without Workload Identity",
      level: "warning",
      resources: [{ type: "google_container_cluster", attrs: { workloadPool: "workload_identity_config.workload_pool" } }],
      message: "sets no `workload_identity_config.workload_pool`, so pods reach Google APIs with the node's service account. Set the pool, such as `\"<project>.svc.id.goog\"`.",
      notDetermined: "TF406 does not evaluate expressions, so it cannot tell whether the cluster uses Workload Identity.",
      plan: {
        message: "plans a cluster with no `workload_identity_config.workload_pool`, so pods reach Google APIs with the node's service account. Set the pool.",
        notDetermined: "so TF406 cannot tell whether the cluster uses Workload Identity. Make the value known at plan time.",
      },
      set: "gcp",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "GKE cluster without Workload Identity",
        remediation: "Set `workload_identity_config { workload_pool = \"<project>.svc.id.goog\" }` on the `google_container_cluster`.",
        authority: [GCP_SEC],
        relation: "equivalent",
      },
    },
  },
});
