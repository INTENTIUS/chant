/**
 * An enabled ingress allow rule with source range 0.0.0.0/0: WGC109 (Config
 * Connector) and TF405 (Terraform, gcp set). Exact membership of the range
 * list, as the hand-written rule tested it.
 *
 * Both faces judge only a rule that admits traffic: `direction` INGRESS (the
 * default; `""` is accepted by the Terraform provider and means the default),
 * `allow` entries rather than `deny` (exactly one of the two is set), and not
 * `disabled: true`. The gate is the description's `when`, shared by both. On
 * Terraform, `direction` is optional and computed, so a plan shows it unknown
 * when the configuration leaves it unset; the plan face reads that as the
 * default. Only `google_compute_firewall` is covered: the firewall policy rule
 * resources carry their action and direction in other attributes.
 *
 * Config Connector `ComputeFirewall`: `spec.allow` and `spec.deny` are the
 * rule lists, `spec.direction` is INGRESS or EGRESS and defaults to INGRESS,
 * and a `spec.disabled` that is unset leaves the rule enabled:
 * https://cloud.google.com/config-connector/docs/reference/resource-docs/compute/computefirewall
 *
 * Provider docs: https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/compute_firewall
 * (`allow`, `deny`, `direction`, `disabled`, `source_ranges`); schema:
 * https://github.com/hashicorp/terraform-provider-google/blob/main/google/services/compute/resource_compute_firewall.go
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

export const firewallOpenSource = describeRule({
  key: "gcp/firewall-open-source",
  cloud: "gcp",
  types: { disabled: "bool", direction: "string" },
  when: {
    all: [
      { attr: "direction", op: "within", value: ["INGRESS", ""] },
      { attr: "allow", op: "is_not_empty" },
      { not: { attr: "disabled", op: "is_true" } },
    ],
  },
  require: { not: { attr: "sourceRanges", op: "contains_item", value: "0.0.0.0/0" } },
  faces: {
    kcc: {
      id: "WGC109",
      description: "ComputeFirewall with sourceRanges containing 0.0.0.0/0",
      level: "warning",
      resources: [
        {
          type: "ComputeFirewall",
          attrs: { sourceRanges: "sourceRanges", direction: "direction", allow: "allow", disabled: "disabled" },
          defaults: { direction: "INGRESS", disabled: false },
        },
      ],
      unknown: "pass",
      message: 'ComputeFirewall "{name}" is an enabled ingress allow rule that lists 0.0.0.0/0 in sourceRanges — this opens the firewall to the entire internet',
    },
    terraform: {
      id: "TF405",
      description: "Compute firewall source range is 0.0.0.0/0",
      level: "warning",
      resources: [
        {
          type: "google_compute_firewall",
          attrs: { sourceRanges: "source_ranges", direction: "direction", allow: "allow", disabled: "disabled" },
          defaults: { direction: "INGRESS", disabled: false },
          computed: ["direction"],
        },
      ],
      message: "is an enabled ingress allow rule that lists `0.0.0.0/0` in `source_ranges`, so it admits traffic from the whole internet. Restrict it to the ranges that need access.",
      notDetermined: "TF405 does not evaluate expressions, so it cannot tell whether the rule is open to the internet.",
      plan: {
        message: "plans an enabled ingress allow rule with `0.0.0.0/0` in `source_ranges`, so it admits traffic from the whole internet. Restrict it to the ranges that need access.",
        notDetermined: "so TF405 cannot tell whether the rule is open to the internet. Make the value known at plan time.",
      },
      set: "gcp",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Compute firewall source range allows any address",
        remediation: "Restrict `source_ranges` on the `google_compute_firewall` to known sources. Egress rules, deny rules and disabled rules are not judged.",
        authority: [GCP_SEC],
        relation: "equivalent",
      },
    },
  },
});
