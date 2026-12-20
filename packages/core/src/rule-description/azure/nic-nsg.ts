/**
 * A network interface with no network security group: AZR028 (ARM). It has no
 * Terraform face: azurerm attaches the group through a separate
 * `azurerm_network_interface_security_group_association` resource, so the
 * condition is a join over two resources.
 */
import { describeRule } from "../../rule-description";

export const nicNsg = describeRule({
  key: "azure/nic-nsg",
  cloud: "azure",
  require: { attr: "networkSecurityGroup", op: "truthy" },
  faces: {
    arm: {
      id: "AZR028",
      description: "Network interface missing NSG — associate an NSG to control network traffic",
      level: "warning",
      resources: [
        { type: "Microsoft.Network/networkInterfaces", attrs: { networkSecurityGroup: "properties.networkSecurityGroup" }, expressionContainersAsAbsent: true },
      ],
      unknown: "pass",
      message: 'Network interface "{name}" does not have an NSG associated — set networkSecurityGroup.id',
    },
  },
});
