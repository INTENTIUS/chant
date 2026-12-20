/**
 * AZR028: Network interface missing NSG
 *
 * Warns when a Network Interface does not have a Network Security Group
 * associated. NSGs provide essential firewall rules to control inbound
 * and outbound traffic.
 * The condition is the rule description `nicNsg` (packages/core/src/rule-description/
 * azure/nic-nsg.ts), which also builds the Terraform rule of the azure set where there is one.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { nicNsg } from "@intentius/chant/rule-description/azure";
import { armCheck } from "../described";

export const azr028: PostSynthCheck = {
  id: "AZR028",
  description: "Network interface missing NSG — associate an NSG to control network traffic",
  check: armCheck(nicNsg, "AZR028"),
};
