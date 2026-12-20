/**
 * A tenant subscription policy that lets subscriptions leave: AZR033 (ARM).
 * Only a literal `false` fails. It has no Terraform face: azurerm has no
 * resource for `Microsoft.Subscription/policies`.
 */
import { describeRule } from "../../rule-description";

export const subscriptionLeaveTenantBlocked = describeRule({
  key: "azure/subscription-leave-tenant-blocked",
  cloud: "azure",
  require: { attr: "blockLeaving", op: "not_equals", value: false },
  faces: {
    arm: {
      id: "AZR033",
      description: "Tenant subscription policy does not block subscriptions from leaving",
      level: "error",
      resources: [
        {
          type: "Microsoft.Subscription/policies",
          attrs: { blockLeaving: "properties.blockSubscriptionsLeavingTenant" },
          expressionContainersAsAbsent: true,
        },
      ],
      unknown: "pass",
      message: 'Subscription tenant policy "{name}" sets blockSubscriptionsLeavingTenant: false — subscriptions can be moved out of the tenant',
    },
  },
});
