/**
 * TF313: an Azure network interface no network security group covers. The
 * Terraform port of AZR028, in the `azure` rule set (#5679), written by hand:
 * azurerm attaches a group through separate association resources, so the
 * rule is a join.
 *
 * AZR028 fires on a NIC without its own `networkSecurityGroup`, even when the
 * NIC's subnet has one. TF313 states the condition correctly: a NIC is
 * covered when an `azurerm_network_interface_security_group_association`
 * names it, or when every subnet of its `ip_configuration` blocks has an
 * `azurerm_subnet_network_security_group_association`. A subnet managed
 * elsewhere (a literal id, a data source, a variable) may have its group
 * there, so such a NIC is not determined unless a NIC association settles it.
 *
 * This module holds the catalog entry, the verdict and the plan face; the
 * source face is `../lint/post-synth/tf313.ts`.
 *
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/network_interface_security_group_association
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/subnet_network_security_group_association
 * https://registry.terraform.io/providers/hashicorp/azurerm/latest/docs/resources/network_interface#subnet_id
 */

import type { PlanPolicy } from "@intentius/chant/plan-policy";
import { AZ_SEC } from "@intentius/chant/rule-description/authorities";
import { policy, warn, type PlanFinding, type ResourceChange, type TerraformPlan } from "../plan-policy";
import type { HandWrittenSetRule } from "../lint/rule-sets";
import { blockCount, planLink } from "./links";

export const NIC_NSG: HandWrittenSetRule = {
  id: "TF313",
  set: "azure",
  description: "Network interface no network security group covers",
  level: "warning",
  ports: ["AZR028"],
  catalog: {
    tier: "report-only",
    category: "security",
    title: "Network interface no network security group covers",
    remediation:
      "Associate a network security group with the NIC (`azurerm_network_interface_security_group_association`) or with its subnet (`azurerm_subnet_network_security_group_association`).",
    authority: [AZ_SEC],
    relation: "extends",
  },
};

export const NIC = "azurerm_network_interface";
export const SUBNET = "azurerm_subnet";
export const NIC_ASSOC = "azurerm_network_interface_security_group_association";
export const SUBNET_ASSOC = "azurerm_subnet_network_security_group_association";

/** One subnet of a NIC: covered by a group, not covered, or why it cannot be told. */
export type SubnetCover = { state: "covered" } | { state: "bare"; subnet: string } | { state: "unknown"; why: string };

export type Cover = { state: "covered" } | { state: "bare"; why: string } | { state: "unknown"; why: string[] };

/**
 * One NIC's verdict. `nicAssociated`: a NIC association names it. `nicUnresolved`:
 * why some NIC associations could not be followed. `subnets`: each
 * `ip_configuration`'s subnet, or `undefined` when the blocks cannot be listed.
 */
export function coverOf(nicAssociated: boolean, nicUnresolved: string[], subnets: SubnetCover[] | { unknown: string }): Cover {
  if (nicAssociated) return { state: "covered" };
  const list = Array.isArray(subnets) ? subnets : [];
  if (Array.isArray(subnets) && subnets.length > 0 && subnets.every((s) => s.state === "covered")) return { state: "covered" };
  const why = [...nicUnresolved, ...(Array.isArray(subnets) ? [] : [subnets.unknown]), ...list.flatMap((s) => (s.state === "unknown" ? [s.why] : []))];
  if (why.length > 0) return { state: "unknown", why };
  const bare = list.find((s) => s.state === "bare");
  return { state: "bare", why: bare && bare.state === "bare" ? `neither the NIC nor its subnet ${bare.subnet} has a network security group association` : "no network security group association names it" };
}

/** TF313 over a plan: the NICs that exist after the plan applies. */
export const TF313: PlanPolicy<TerraformPlan> = policy("TF313", (plan) => {
  const out: PlanFinding[] = [];
  const nicLinks = plan.resources(NIC_ASSOC).map((a) => ({ a, link: planLink(plan, a, ["network_interface_id"], NIC) }));
  const subnetLinks = plan.resources(SUBNET_ASSOC).map((a) => ({ a, link: planLink(plan, a, ["subnet_id"], SUBNET) }));
  const covered = new Set<ResourceChange>(subnetLinks.flatMap((x) => (x.link.kind === "to" ? x.link.targets : [])));
  const subnetUnresolved = subnetLinks.flatMap((x) => (x.link.kind === "unresolved" ? [`the \`subnet_id\` of ${x.a.address}: ${x.link.why}`] : []));
  for (const nic of plan.resources(NIC)) {
    const associated = nicLinks.some((x) => x.link.kind === "to" && x.link.targets.includes(nic));
    const nicUnresolved = nicLinks.flatMap((x) => (x.link.kind === "unresolved" ? [`the \`network_interface_id\` of ${x.a.address}: ${x.link.why}`] : []));
    const n = blockCount(nic, "ip_configuration");
    let subnets: SubnetCover[] | { unknown: string };
    if (n === undefined) subnets = { unknown: "`ip_configuration` is known only after apply" };
    else {
      subnets = [];
      for (let i = 0; i < n; i++) {
        const link = planLink(plan, nic, ["ip_configuration", i, "subnet_id"], SUBNET);
        if (link.kind === "unresolved") subnets.push({ state: "unknown", why: link.why });
        else if (link.kind === "none") subnets.push({ state: "unknown", why: `\`ip_configuration[${i}].subnet_id\` names a subnet this plan does not manage` });
        else if (link.targets.every((t) => covered.has(t))) subnets.push({ state: "covered" });
        else if (subnetUnresolved.length > 0) subnets.push({ state: "unknown", why: subnetUnresolved[0]! });
        else subnets.push({ state: "bare", subnet: link.targets[0]!.address });
      }
    }
    const c = coverOf(associated, nicUnresolved, subnets);
    if (c.state === "bare") out.push(warn(`${nic.address} plans a network interface no network security group covers: ${c.why}. Associate one with the NIC or its subnet.`, nic));
    else if (c.state === "unknown") out.push(warn(`Not determined at plan time: ${nic.address}: ${c.why.join("; ")}, so TF313 cannot tell whether a network security group covers it. Make the value known at plan time.`, nic));
  }
  return out;
});
