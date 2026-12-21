/**
 * An AKS cluster without Kubernetes RBAC: AZR025 (ARM) and TF305 (Terraform,
 * azure set). Kubernetes RBAC is on unless turned off: ARM's `enableRBAC` and
 * azurerm's `role_based_access_control_enabled` both default to `true`, so
 * absence passes; an explicit `false` fails, and in ARM an expression too.
 *
 * https://learn.microsoft.com/en-us/azure/aks/kubernetes-rbac-entra-id
 * ("Kubernetes RBAC is enabled by default during AKS cluster creation.")
 *
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/kubernetes_cluster
 */
import { describeRule } from "../../rule-description";

export const aksRbac = describeRule({
  key: "azure/aks-rbac",
  cloud: "azure",
  types: { rbac: "bool" },
  require: { attr: "rbac", op: "equals", value: true },
  faces: {
    arm: {
      id: "AZR025",
      description: "AKS cluster missing RBAC — enable Kubernetes RBAC for access control",
      level: "warning",
      resources: [{ type: "Microsoft.ContainerService/managedClusters", attrs: { rbac: "properties.enableRBAC" }, defaults: { rbac: true }, expressionContainersAsAbsent: true }],
      unknown: "fail",
      message: 'AKS cluster "{name}" does not have RBAC enabled — set enableRBAC to true, or remove it (the default is true)',
    },
    terraform: {
      id: "TF305",
      description: "AKS cluster has Kubernetes RBAC turned off",
      level: "warning",
      resources: [{ type: "azurerm_kubernetes_cluster", attrs: { rbac: "role_based_access_control_enabled" }, defaults: { rbac: true } }],
      message: "sets `role_based_access_control_enabled = false`, so Kubernetes RBAC is off. Set it to `true`, or remove it: the provider default is `true`.",
      notDetermined: "TF305 does not evaluate expressions, so it cannot tell whether Kubernetes RBAC is on.",
      plan: {
        message: "plans a cluster with `role_based_access_control_enabled = false`, so Kubernetes RBAC is off. Set it to `true`.",
        notDetermined: "so TF305 cannot tell whether Kubernetes RBAC is on. Make the value known at plan time.",
      },
      set: "azure",
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "AKS cluster has Kubernetes RBAC turned off",
        remediation: "Set `role_based_access_control_enabled = true` on the `azurerm_kubernetes_cluster` (`true` unless set).",
        relation: "equivalent",
      },
    },
  },
});
