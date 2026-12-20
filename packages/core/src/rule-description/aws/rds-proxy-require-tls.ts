/**
 * An RDS proxy that does not require TLS: WAW041 (CloudFormation) and TF205
 * (Terraform, aws set). Unset reads as off (the service default), so absence
 * fails in both formats:
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/db_proxy#require_tls
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const rdsProxyRequireTls = describeRule({
  key: "aws/rds-proxy-require-tls",
  cloud: "aws",
  types: { requireTls: "bool" },
  require: { attr: "requireTls", op: "equals", value: true },
  faces: {
    cloudformation: {
      id: "WAW041",
      description: "RDS Proxy does not require TLS for client connections",
      level: "error",
      resources: [{ type: "AWS::RDS::DBProxy", attrs: { requireTls: "RequireTLS" } }],
      unknown: "pass",
      message: 'RDS Proxy "{name}" does not have RequireTLS: true — clients can connect over plaintext',
    },
    terraform: {
      id: "TF205",
      description: "RDS proxy does not require TLS",
      level: "error",
      resources: [{ type: "aws_db_proxy", attrs: { requireTls: "require_tls" } }],
      message: "does not set `require_tls = true`, so clients can connect to the proxy over plaintext. Set it.",
      notDetermined: "TF205 does not evaluate expressions, so it cannot tell whether this proxy requires TLS.",
      plan: {
        message: "plans a proxy without `require_tls = true`, so clients can connect over plaintext. Set it.",
        notDetermined: "so TF205 cannot tell whether the proxy requires TLS. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "RDS proxy does not require TLS",
        remediation: "Set `require_tls = true` on the proxy.",
        authority: [AWS_SEC],
        relation: "equivalent",
      },
    },
  },
});
