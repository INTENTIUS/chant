/**
 * AZR026: AKS missing network policy
 *
 * Warns when an AKS cluster has no network policy, or networkPolicy "none".
 * Network policies control pod-to-pod traffic and are essential for
 * microsegmentation and defense in depth.
 * The condition is the rule description `aksNetworkPolicy` (packages/core/src/rule-description/
 * azure/aks-network-policy.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { aksNetworkPolicy } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr026: PostSynthCheck = {
  id: "AZR026",
  description: "AKS cluster missing network policy — configure networkPolicy for pod-to-pod traffic control",
  check: armCheck(aksNetworkPolicy, "AZR026"),
};
