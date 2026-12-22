/**
 * TF313: Network interface no network security group covers. The Terraform
 * port of AZR028, in the `azure` rule set (#5679), written by hand.
 *
 * The condition, the catalog entry and the plan face are in
 * `../../hand-written/nic-nsg.ts`. This is the source face: within one
 * module, an `azurerm_network_interface` is covered when an
 * `azurerm_network_interface_security_group_association` names it in
 * `network_interface_id`, or when each `ip_configuration.subnet_id` names an
 * `azurerm_subnet` that an `azurerm_subnet_network_security_group_association`
 * names in `subnet_id`. A reference that cannot be followed (a variable, a
 * module output, a data source, a literal id of a subnet managed elsewhere)
 * leaves the NIC `Not determined` unless a NIC association settles it.
 *
 * Off until a person turns the `azure` set on (`lint.presets.terraform: "azure"`).
 */

import type { PostSynthCheck, PostSynthContext, PostSynthDiagnostic } from "@intentius/chant/lint/post-synth";
import { scopeOfKey } from "../../hcl/portable/parse";
import { coverOf, NIC, NIC_ASSOC, NIC_NSG, SUBNET, SUBNET_ASSOC, type SubnetCover } from "../../hand-written/nic-nsg";
import { nestedBodies } from "./blocks";
import { resourcesOfType } from "./flat-attributes";
import { linksTo, nameOf, sourceLink } from "./links";

export const tf313: PostSynthCheck = {
  id: "TF313",
  description: NIC_NSG.description,
  auditOptIn: true,
  ruleSet: "azure",

  check(ctx: PostSynthContext): PostSynthDiagnostic[] {
    const out: PostSynthDiagnostic[] = [];
    const nicAssocs = resourcesOfType(ctx, NIC_ASSOC).map((a) => ({ scope: scopeOfKey(a.key), address: a.address, link: sourceLink(a.body, "network_interface_id", NIC) }));
    const subnetAssocs = resourcesOfType(ctx, SUBNET_ASSOC).map((a) => ({ scope: scopeOfKey(a.key), address: a.address, link: sourceLink(a.body, "subnet_id", SUBNET) }));
    const subnets = resourcesOfType(ctx, SUBNET);
    for (const nic of resourcesOfType(ctx, NIC)) {
      const scope = scopeOfKey(nic.key);
      const mineNic = nicAssocs.filter((a) => a.scope === scope);
      const mineSubnet = subnetAssocs.filter((a) => a.scope === scope);
      const associated = mineNic.some((a) => linksTo(a.link, nic));
      const nicUnresolved = mineNic.flatMap((a) => (a.link.kind === "unresolved" ? [`the \`network_interface_id\` of ${a.address}: ${a.link.why}`] : []));
      const subnetUnresolved = mineSubnet.flatMap((a) => (a.link.kind === "unresolved" ? [`the \`subnet_id\` of ${a.address}: ${a.link.why}`] : []));
      let covers: SubnetCover[] | { unknown: string };
      if (nestedBodies(nic.body, "dynamic").some((d) => d.ip_configuration !== undefined)) covers = { unknown: "`ip_configuration` comes from a `dynamic` block" };
      else {
        covers = nestedBodies(nic.body, "ip_configuration").map((ip, i): SubnetCover => {
          const link = sourceLink(ip, "subnet_id", SUBNET);
          if (link.kind === "unresolved") return { state: "unknown", why: `\`ip_configuration[${i}]\`: ${link.why}` };
          if (link.kind === "none") return { state: "unknown", why: `\`ip_configuration[${i}]\` names no subnet` };
          const subnet = link.kind === "to" ? subnets.find((s) => scopeOfKey(s.key) === scope && nameOf(s) === link.name) : undefined;
          if (!subnet) {
            if (link.kind === "literal" && mineSubnet.some((a) => a.link.kind === "literal" && a.link.value.toLowerCase() === link.value.toLowerCase())) return { state: "covered" };
            return { state: "unknown", why: `\`ip_configuration[${i}].subnet_id\` names a subnet this module does not manage` };
          }
          if (mineSubnet.some((a) => linksTo(a.link, subnet))) return { state: "covered" };
          if (subnetUnresolved.length > 0) return { state: "unknown", why: subnetUnresolved[0]! };
          return { state: "bare", subnet: subnet.address };
        });
      }
      const c = coverOf(associated, nicUnresolved, covers);
      if (c.state === "bare") {
        out.push({
          checkId: "TF313",
          severity: NIC_NSG.level,
          message: `"${nic.address}" is covered by no network security group: ${c.why}. Associate one with the NIC or its subnet.`,
          entity: nic.key,
          lexicon: "terraform",
        });
      } else if (c.state === "unknown") {
        out.push({
          checkId: "TF313",
          severity: "info",
          message: `Not determined: "${nic.address}" ${c.why[0]}${c.why.length > 1 ? ` (and ${c.why.length - 1} more)` : ""}. TF313 does not evaluate expressions, so it cannot tell whether a network security group covers it.`,
          entity: nic.key,
          lexicon: "terraform",
        });
      }
    }
    return out;
  },
};
