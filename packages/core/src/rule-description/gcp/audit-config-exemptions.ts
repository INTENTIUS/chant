/**
 * A Cloud Audit Logs config that exempts members: TF412 (Terraform, gcp set),
 * a port of WGC503, which has its own description
 * (`audit-config-captures.ts`). A config
 * with an `exempted_members` entry in any `audit_log_config` fails: those
 * identities' calls are not logged. A config with no `audit_log_config`
 * fails too, as WGC503's "captures nothing"; the provider requires the block,
 * so that reads only when it comes from a `dynamic` block with no entries.
 *
 * `auditConfigs` inside `google_*_iam_policy` JSON is not read.
 *
 * https://registry.terraform.io/providers/hashicorp/google/latest/docs/resources/google_project_iam#google_project_iam_audit_config
 * (and `google_folder_iam`, `google_organization_iam`).
 */
import { describeRule } from "../../rule-description";
import { GCP_SEC } from "../authorities";

const TYPES = ["google_project_iam_audit_config", "google_folder_iam_audit_config", "google_organization_iam_audit_config"];

export const auditConfigExemptions = describeRule({
  key: "gcp/audit-config-exemptions",
  cloud: "gcp",
  require: {
    all: [
      { some: "configs", where: { attr: "logType", op: "exists" } },
      { none: "configs", where: { attr: "exempted", op: "is_not_empty" } },
    ],
  },
  faces: {
    terraform: {
      id: "TF412",
      description: "Cloud Audit Logs config exempts members or logs nothing",
      level: "error",
      resources: TYPES.map((type) => ({
        type,
        attrs: { configs: { list: "audit_log_config", attrs: { logType: "log_type", exempted: "exempted_members" } } },
      })),
      message: "exempts members in `audit_log_config.exempted_members`, or has no `audit_log_config`, so some calls leave no audit record. Remove the exemptions.",
      notDetermined: "TF412 does not evaluate expressions, so it cannot tell whether the config exempts members.",
      plan: {
        message: "plans `audit_log_config.exempted_members`, or no `audit_log_config`, so some calls leave no audit record. Remove the exemptions.",
        notDetermined: "so TF412 cannot tell whether the config exempts members. Make the value known at plan time.",
      },
      set: "gcp",
      ports: ["WGC503"],
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "Cloud Audit Logs config exempts members or logs nothing",
        remediation: "Remove `exempted_members` from each `audit_log_config` of the `google_*_iam_audit_config`.",
        authority: [GCP_SEC],
        relation: "equivalent",
      },
    },
  },
});
