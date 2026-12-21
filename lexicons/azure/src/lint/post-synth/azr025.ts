/**
 * AZR025: AKS missing RBAC
 *
 * Warns when an AKS cluster sets enableRBAC to false (unset, it is true).
 * RBAC provides fine-grained access control for Kubernetes
 * resources within the cluster.
 * The condition is the rule description `aksRbac` (packages/core/src/rule-description/
 * azure/aks-rbac.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { aksRbac } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr025: PostSynthCheck = {
  id: "AZR025",
  description: "AKS cluster missing RBAC — enable Kubernetes RBAC for access control",
  check: armCheck(aksRbac, "AZR025"),
};
