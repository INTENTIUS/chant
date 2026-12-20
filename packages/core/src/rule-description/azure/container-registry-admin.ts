/**
 * A container registry with the admin user enabled: AZR027 (ARM) and TF307
 * (Terraform, azure set). Only a literal `true` fails. azurerm's
 * `admin_enabled` defaults to `false`.
 *
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/container_registry
 */
import { describeRule } from "../../rule-description";
import { AZ_SEC } from "../authorities";

export const containerRegistryAdmin = describeRule({
  key: "azure/container-registry-admin",
  cloud: "azure",
  types: { adminEnabled: "bool" },
  require: { attr: "adminEnabled", op: "not_equals", value: true },
  faces: {
    arm: {
      id: "AZR027",
      description: "Container Registry admin user enabled — disable admin and use Azure AD or service principals",
      level: "warning",
      resources: [{ type: "Microsoft.ContainerRegistry/registries", attrs: { adminEnabled: "properties.adminUserEnabled" }, expressionContainersAsAbsent: true }],
      unknown: "pass",
      message: 'Container Registry "{name}" has admin user enabled — disable adminUserEnabled and use Azure AD authentication',
    },
    terraform: {
      id: "TF307",
      description: "Container registry has the admin user enabled",
      level: "warning",
      resources: [{ type: "azurerm_container_registry", attrs: { adminEnabled: "admin_enabled" }, defaults: { adminEnabled: false } }],
      message: "sets `admin_enabled = true`, so the registry has a shared credential that cannot be revoked per user. Set it to `false` and use Microsoft Entra ID or a service principal.",
      notDetermined: "TF307 does not evaluate expressions, so it cannot tell whether the admin user is enabled.",
      plan: {
        message: "plans a registry with `admin_enabled = true`, so it has a shared credential that cannot be revoked per user. Set it to `false`.",
        notDetermined: "so TF307 cannot tell whether the admin user is enabled. Make the value known at plan time.",
      },
      set: "azure",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Container registry has the admin user enabled",
        remediation: "Set `admin_enabled = false` on the `azurerm_container_registry` and use Microsoft Entra ID or a service principal. The provider default is `false`.",
        authority: [AZ_SEC],
        relation: "equivalent",
      },
    },
  },
});
