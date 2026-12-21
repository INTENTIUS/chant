/**
 * A network interface no network security group covers: AZR028 (ARM).
 *
 * A NIC passes when it has its own `networkSecurityGroup`, or when every
 * subnet of the template its `ipConfigurations` name has one. A subnet is a
 * `Microsoft.Network/virtualNetworks/subnets` resource or a subnet a virtual
 * network declares inline. A subnet the template does not hold (managed
 * elsewhere) may have its group there, so it does not fail the NIC; a subnet
 * id that is an expression the reader does not resolve leaves the NIC
 * unjudged unless a subnet of the template already fails it.
 *
 * TF313 judges the same condition in Terraform, by hand: azurerm attaches the
 * groups through separate association resources.
 *
 * https://learn.microsoft.com/en-us/azure/virtual-network/network-security-group-how-it-works
 * ("you can associate a network security group with each virtual network
 * subnet and network interface in a virtual machine")
 */
import { describeRule } from "../../rule-description";

export const nicNsg = describeRule({
  key: "azure/nic-nsg",
  cloud: "azure",
  require: {
    any: [
      { attr: "networkSecurityGroup", op: "truthy" },
      { every: "subnets", where: { attr: "subnetNsg", op: "truthy" } },
    ],
  },
  faces: {
    arm: {
      id: "AZR028",
      description: "Network interface no NSG covers — associate an NSG with the NIC or its subnet",
      level: "warning",
      resources: [
        {
          type: "Microsoft.Network/networkInterfaces",
          attrs: {
            networkSecurityGroup: "properties.networkSecurityGroup",
            ipConfigurations: "properties.ipConfigurations",
            subnets: {
              related: ["Microsoft.Network/virtualNetworks/subnets"],
              by: { refersTo: "ipConfigurations" },
              attrs: { subnetNsg: "properties.networkSecurityGroup" },
              expressionContainersAsAbsent: true,
            },
          },
          expressionContainersAsAbsent: true,
        },
      ],
      unknown: "pass",
      message: (m) => {
        const bare = (m.related?.("subnets") ?? []).filter((s) => !s.value("subnetNsg")).map((s) => s.name);
        return `Network interface "${m.name}" has no NSG, nor does its subnet ${bare.join(", ")} — set networkSecurityGroup.id on the NIC or the subnet`;
      },
    },
  },
});
