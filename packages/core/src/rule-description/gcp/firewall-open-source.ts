/**
 * A firewall rule with source range 0.0.0.0/0: WGC109 (Config Connector) and
 * TF405 (Terraform, gcp set). Exact membership of the range list, as the
 * hand-written rule tested it; direction, allow or deny and ports are not read.
 * Only `google_compute_firewall` is covered: the firewall policy rule
 * resources carry an action and a direction the condition does not state.
 *
 * Provider docs: https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/compute_firewall
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

export const firewallOpenSource = describeRule({
  key: "gcp/firewall-open-source",
  cloud: "gcp",
  require: { not: { attr: "sourceRanges", op: "contains_item", value: "0.0.0.0/0" } },
  faces: {
    kcc: {
      id: "WGC109",
      description: "ComputeFirewall with sourceRanges containing 0.0.0.0/0",
      level: "warning",
      resources: [{ type: "ComputeFirewall", attrs: { sourceRanges: "sourceRanges" } }],
      unknown: "pass",
      message: 'ComputeFirewall "{name}" allows traffic from 0.0.0.0/0 — this opens the firewall to the entire internet',
    },
    terraform: {
      id: "TF405",
      description: "Compute firewall source range is 0.0.0.0/0",
      level: "warning",
      resources: [{ type: "google_compute_firewall", attrs: { sourceRanges: "source_ranges" } }],
      message: "lists `0.0.0.0/0` in `source_ranges`, so the rule matches traffic from the whole internet. Restrict it to the ranges that need access.",
      notDetermined: "TF405 does not evaluate expressions, so it cannot tell whether the rule is open to the internet.",
      plan: {
        message: "plans `0.0.0.0/0` in `source_ranges`, so the rule matches traffic from the whole internet. Restrict it to the ranges that need access.",
        notDetermined: "so TF405 cannot tell whether the rule is open to the internet. Make the value known at plan time.",
      },
      set: "gcp",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Compute firewall source range is 0.0.0.0/0",
        remediation: "Restrict `source_ranges` on the `google_compute_firewall` to known sources.",
        authority: [GCP_SEC],
        relation: "equivalent",
      },
    },
  },
});
