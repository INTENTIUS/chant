/**
 * The `aws` set rules whose checks are written by hand or built from a
 * Terraform-only description (`../described/aws.ts`), with the chant rule
 * each one ports (#5679). `rule-sets.ts` builds their catalog entries and
 * set membership from this list; the source checks are the `tf2NN.ts` files
 * beside the other post-synth checks, and the plan policies are exported
 * from `plan-rules/aws`.
 */
import { AWS_SEC } from "@intentius/chant/rule-description/authorities";
import type { SetRule } from "./rule-sets";

export const awsSetRules: readonly SetRule[] = [
  {
    id: "TF210",
    set: "aws",
    description: "S3 public access block leaves a setting off",
    level: "error",
    ports: ["WAW018"],
    catalog: {
      tier: "merge-worthy",
      category: "security",
      title: "S3 public access block leaves a setting off",
      remediation: "Set `block_public_acls`, `block_public_policy`, `ignore_public_acls` and `restrict_public_buckets` to `true`; an omitted setting is `false`.",
      authority: [AWS_SEC],
      relation: "overlaps",
    },
  },
  {
    id: "TF212",
    set: "aws",
    description: "ECS container runs privileged",
    level: "error",
    ports: ["WAW047"],
    catalog: {
      tier: "merge-worthy",
      category: "security",
      title: "ECS container runs privileged",
      remediation: "Remove `privileged = true` from the container definition and add only the Linux capabilities it needs.",
      authority: [AWS_SEC],
      relation: "equivalent",
    },
  },
  {
    id: "TF214",
    set: "aws",
    description: "Cognito user pool client allows the implicit OAuth grant",
    level: "error",
    ports: ["WAW051"],
    catalog: {
      tier: "merge-worthy",
      category: "security",
      title: "Cognito user pool client allows the implicit OAuth grant",
      remediation: "Remove `implicit` from `allowed_oauth_flows` and use the `code` grant.",
      authority: [AWS_SEC],
      relation: "equivalent",
    },
  },
  {
    id: "TF215",
    set: "aws",
    description: "ECS task definition mounts EFS without transit encryption",
    level: "warning",
    ports: ["WAW032"],
    catalog: {
      tier: "merge-worthy",
      category: "security",
      title: "ECS task definition mounts EFS without transit encryption",
      remediation: 'Set `transit_encryption = "ENABLED"` in the volume\'s `efs_volume_configuration`; an omitted value is `DISABLED`.',
      authority: [AWS_SEC],
      relation: "extends",
    },
  },
  {
    id: "TF216",
    set: "aws",
    description: "CloudFront distribution has no WAF web ACL",
    level: "warning",
    ports: ["WAW023"],
    catalog: {
      tier: "report-only",
      category: "best-practice",
      title: "CloudFront distribution has no WAF web ACL",
      remediation: "Set `web_acl_id` to a WAFv2 web ACL ARN.",
      relation: "equivalent",
    },
  },
  {
    id: "TF217",
    set: "aws",
    description: "Cognito user pool does not require MFA",
    level: "warning",
    ports: ["WAW052"],
    catalog: {
      tier: "merge-worthy",
      category: "security",
      title: "Cognito user pool does not require MFA",
      remediation: 'Set `mfa_configuration = "ON"`; the default is `OFF`.',
      authority: [AWS_SEC],
      relation: "overlaps",
    },
  },
  {
    id: "TF218",
    set: "aws",
    description: "HTTP listener does not redirect to HTTPS",
    level: "warning",
    ports: ["WAW044"],
    catalog: {
      tier: "merge-worthy",
      category: "security",
      title: "HTTP listener does not redirect to HTTPS",
      remediation: 'Give the HTTP listener a `default_action` of type `redirect` with `protocol = "HTTPS"`.',
      authority: [AWS_SEC],
      relation: "overlaps",
    },
  },
  {
    id: "TF219",
    set: "aws",
    description: "Application Load Balancer does not write access logs",
    level: "warning",
    ports: ["WAW024"],
    catalog: {
      tier: "report-only",
      category: "best-practice",
      title: "Application Load Balancer does not write access logs",
      remediation: "Add `access_logs { bucket = ..., enabled = true }`; `enabled` defaults to `false`.",
      relation: "overlaps",
    },
  },
  {
    id: "TF220",
    set: "aws",
    description: "ECS container has no log configuration",
    level: "warning",
    ports: ["WAW048"],
    catalog: {
      tier: "report-only",
      category: "best-practice",
      title: "ECS container has no log configuration",
      remediation: "Add a `logConfiguration` to the container definition, for example the `awslogs` driver with a log group.",
      relation: "equivalent",
    },
  },
  {
    id: "TF221",
    set: "aws",
    description: "CloudWatch log group keeps its events forever",
    level: "warning",
    ports: ["WAW055"],
    catalog: {
      tier: "report-only",
      category: "best-practice",
      title: "CloudWatch log group keeps its events forever",
      remediation: "Set `retention_in_days` to a retention period; 0, the default, never expires.",
      relation: "extends",
    },
  },
  {
    id: "TF222",
    set: "aws",
    description: "CloudTrail trail is not logging, or an organization trail covers one Region",
    level: "error",
    ports: ["WAW058"],
    catalog: {
      tier: "merge-worthy",
      category: "security",
      title: "CloudTrail trail is not logging, or an organization trail covers one Region",
      remediation: "Remove `enable_logging = false`, and set `is_multi_region_trail = true` on an organization trail.",
      authority: [AWS_SEC],
      relation: "overlaps",
    },
  },
  {
    id: "TF223",
    set: "aws",
    description: "RDS instance or cluster has no deletion protection",
    level: "warning",
    ports: ["WAW040"],
    catalog: {
      tier: "report-only",
      category: "best-practice",
      title: "RDS instance or cluster has no deletion protection",
      remediation: "Set `deletion_protection = true`; the default is `false`.",
      relation: "overlaps",
    },
  },
];
