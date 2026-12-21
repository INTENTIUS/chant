/**
 * AZR028: Network interface no NSG covers
 *
 * Warns when a Network Interface has no Network Security Group and a subnet
 * of the template it uses has none either. NSGs provide essential firewall
 * rules to control inbound and outbound traffic.
 * The condition is the rule description `nicNsg` (packages/core/src/rule-description/
 * azure/nic-nsg.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { nicNsg } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr028: PostSynthCheck = {
  id: "AZR028",
  description: "Network interface no NSG covers — associate an NSG with the NIC or its subnet",
  check: armCheck(nicNsg, "AZR028"),
};
