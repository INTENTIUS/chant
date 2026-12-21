/**
 * An AKS cluster with no network policy: AZR026 (ARM) and TF306 (Terraform,
 * azure set). An unset value or `none` (any case) fails in both formats; any
 * other engine passes. azurerm accepts no `none`, so the Terraform face reads
 * the same condition.
 *
 * https://learn.microsoft.com/en-us/azure/templates/microsoft.containerservice/managedclusters
 * (`networkPolicy`: `azure`, `calico`, `cilium`, `none`)
 * https://learn.microsoft.com/en-us/azure/aks/use-network-policies
 * (`--network-policy none` uninstalls the engine; policies are no longer enforced)
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/kubernetes_cluster
 * (`network_profile.network_policy`: `calico`, `azure` or `cilium`).
 */
import { describeRule } from "../../rule-description";

export const aksNetworkPolicy = describeRule({
  key: "azure/aks-network-policy",
  cloud: "azure",
  types: { networkPolicy: "string" },
  require: { all: [{ attr: "networkPolicy", op: "truthy" }, { attr: "networkPolicy", op: "not_equals_ignore_case", value: "none" }] },
  faces: {
    arm: {
      id: "AZR026",
      description: "AKS cluster missing network policy — configure networkPolicy for pod-to-pod traffic control",
      level: "warning",
      resources: [
        { type: "Microsoft.ContainerService/managedClusters", attrs: { networkPolicy: "properties.networkProfile.networkPolicy" }, expressionContainersAsAbsent: true },
      ],
      unknown: "pass",
      message: 'AKS cluster "{name}" does not have a network policy configured — set networkProfile.networkPolicy to "azure" or "calico"',
    },
    terraform: {
      id: "TF306",
      description: "AKS cluster has no network policy",
      level: "warning",
      resources: [{ type: "azurerm_kubernetes_cluster", attrs: { networkPolicy: "network_profile.network_policy" } }],
      message: "sets no `network_profile.network_policy`, so pods can reach each other without restriction. Set it to `calico`, `azure` or `cilium`.",
      notDetermined: "TF306 does not evaluate expressions, so it cannot tell whether the cluster has a network policy.",
      plan: {
        message: "plans a cluster with no `network_profile.network_policy`, so pods can reach each other without restriction. Set it to `calico`, `azure` or `cilium`.",
        notDetermined: "so TF306 cannot tell whether the cluster has a network policy. Make the value known at plan time.",
      },
      set: "azure",
      catalog: {
        tier: "report-only",
        category: "best-practice",
        title: "AKS cluster has no network policy",
        remediation: "Set `network_profile { network_policy = \"calico\" }` (or `azure` or `cilium`) on the `azurerm_kubernetes_cluster`.",
        relation: "equivalent",
      },
    },
  },
});
