/**
 * An RDS instance that is publicly accessible: WAW038 (CloudFormation) and
 * TF200 (Terraform, aws set).
 *
 * Only a literal `true` fails. Absence passes in both formats: the provider
 * default for `publicly_accessible` is `false`. A DB cluster has no such
 * attribute; it is set on the member instance.
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const rdsPubliclyAccessible = describeRule({
  key: "aws/rds-publicly-accessible",
  cloud: "aws",
  types: { publiclyAccessible: "bool" },
  require: { attr: "publiclyAccessible", op: "not_equals", value: true },
  faces: {
    cloudformation: {
      id: "WAW038",
      description: "RDS instance is publicly accessible — keep databases inside the VPC",
      level: "error",
      resources: [{ type: "AWS::RDS::DBInstance", attrs: { publiclyAccessible: "PubliclyAccessible" } }],
      unknown: "pass",
      message: 'RDS instance "{name}" has PubliclyAccessible: true — keep the database inside the VPC, unreachable from the internet',
    },
    terraform: {
      id: "TF200",
      description: "RDS instance is publicly accessible",
      level: "error",
      resources: [{ type: "aws_db_instance", attrs: { publiclyAccessible: "publicly_accessible" }, defaults: { publiclyAccessible: false } }],
      message:
        "sets `publicly_accessible = true`, so the instance gets a public address reachable from the internet. " +
        "Remove the line (the default is `false`) and reach the database through the VPC.",
      notDetermined: "TF200 does not evaluate expressions, so it cannot tell whether this instance is publicly accessible.",
      plan: {
        message: "plans `publicly_accessible = true`, so the instance gets a public address reachable from the internet. Set it to `false`.",
        notDetermined: "so TF200 cannot tell whether the instance is publicly accessible. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "RDS instance is publicly accessible",
        remediation: "Set `publicly_accessible = false` (the default) and reach the database through the VPC.",
        authority: [AWS_SEC],
        relation: "equivalent",
      },
    },
  },
});
