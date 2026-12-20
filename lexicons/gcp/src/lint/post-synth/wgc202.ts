/**
 * WGC202: GKE cluster without workload identity
 *
 * The condition is the rule description `gkeWorkloadIdentity`
 * (packages/core/src/rule-description/gcp/gke-workload-identity.ts), which also builds the Terraform rule TF406.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { gkeWorkloadIdentity } from "@intentius/chant/rule-description/gcp";
import { configConnectorCheck } from "../described";

export const wgc202: PostSynthCheck = {
  id: "WGC202",
  description: "ContainerCluster without workload identity configuration",
  check: configConnectorCheck(gkeWorkloadIdentity, "WGC202"),
};
