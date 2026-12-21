/**
 * A web or function app with no managed identity: AZR020 (ARM) and TF302
 * (Terraform, azure set). The identity type must be set and not `None`: no
 * `identity`, one with no `type`, or `type: "None"` (any case) fails. azurerm
 * accepts no `None`, so the Terraform face reads the same condition.
 *
 * https://learn.microsoft.com/en-us/azure/templates/microsoft.web/sites
 * (`ManagedServiceIdentity.type`: `None`, `SystemAssigned`, `UserAssigned`,
 * `SystemAssigned, UserAssigned`).
 *
 * Attributes: the `identity` block's `type` on the four azurerm app resources,
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/linux_web_app
 * (and `windows_web_app`, `linux_function_app`, `windows_function_app`).
 */
import { describeRule } from "../../rule-description";

const APP_TYPES = ["azurerm_linux_web_app", "azurerm_windows_web_app", "azurerm_linux_function_app", "azurerm_windows_function_app"];

export const webAppIdentity = describeRule({
  key: "azure/web-app-identity",
  cloud: "azure",
  types: { identityType: "string" },
  require: { all: [{ attr: "identityType", op: "truthy" }, { attr: "identityType", op: "not_equals_ignore_case", value: "None" }] },
  faces: {
    arm: {
      id: "AZR020",
      description: "App Service missing managed identity — enable SystemAssigned or UserAssigned identity",
      level: "warning",
      resources: [{ type: "Microsoft.Web/sites", attrs: { identityType: "identity.type" }, expressionContainersAsAbsent: true }],
      unknown: "pass",
      message: 'App Service "{name}" does not have managed identity configured — set identity.type to "SystemAssigned" or "UserAssigned"',
    },
    terraform: {
      id: "TF302",
      description: "Web or function app has no managed identity",
      level: "warning",
      resources: APP_TYPES.map((type) => ({ type, attrs: { identityType: "identity.type" } })),
      message: 'has no `identity` block, so the app cannot use a managed identity to reach other Azure services. Add `identity { type = "SystemAssigned" }`.',
      notDetermined: "TF302 does not evaluate expressions, so it cannot tell whether the app has a managed identity.",
      plan: {
        message: 'plans an app with no `identity` block, so it cannot use a managed identity to reach other Azure services. Add `identity { type = "SystemAssigned" }`.',
        notDetermined: "so TF302 cannot tell whether the app has a managed identity. Make the value known at plan time.",
      },
      set: "azure",
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "Web or function app has no managed identity",
        remediation: 'Add `identity { type = "SystemAssigned" }` to the app, so it reaches other Azure services without stored credentials.',
        relation: "equivalent",
      },
    },
  },
});
