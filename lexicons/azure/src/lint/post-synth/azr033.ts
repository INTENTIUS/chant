/**
 * AZR033: Subscriptions May Leave the Tenant 
 *
 * Flags a Microsoft.Subscription/policies resource that sets
 * blockSubscriptionsLeavingTenant to false — the tenant-level leave-block
 * the landing-zone foundation declares, explicitly weakened.
 * The condition is the rule description `subscriptionLeaveTenantBlocked` (packages/core/src/rule-description/
 * azure/subscription-leave-tenant-blocked.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { subscriptionLeaveTenantBlocked } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr033: PostSynthCheck = {
  id: "AZR033",
  description: "Tenant subscription policy does not block subscriptions from leaving",
  check: armCheck(subscriptionLeaveTenantBlocked, "AZR033"),
};
