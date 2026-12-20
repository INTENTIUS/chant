/**
 * An HTTPS or TLS listener whose SSL policy is not a TLS 1.2+ policy: WAW045
 * (CloudFormation) and TF206 (Terraform, aws set). AWS's predefined TLS 1.2+
 * policies all carry a `-1-2-` or `-1-3-` segment. An unset Terraform
 * `ssl_policy` is `ELBSecurityPolicy-2016-08` (TLS 1.0), which fails:
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs/resources/lb_listener#ssl_policy
 */
import { describeRule } from "../../rule-description";
import { AWS_SEC } from "../authorities";

export const listenerTlsPolicy = describeRule({
  key: "aws/listener-tls-policy",
  cloud: "aws",
  types: { protocol: "string", sslPolicy: "string" },
  when: { attr: "protocol", op: "within", value: ["HTTPS", "TLS"] },
  require: { attr: "sslPolicy", op: "regex_match", value: "-1-2-|-1-3-" },
  faces: {
    cloudformation: {
      id: "WAW045",
      description: "ALB HTTPS/TLS listener does not use a modern (TLS 1.2+) SslPolicy",
      level: "error",
      resources: [{ type: "AWS::ElasticLoadBalancingV2::Listener", attrs: { protocol: "Protocol", sslPolicy: "SslPolicy" } }],
      unknown: "pass",
      message: (m) =>
        `Listener "${m.name}" (${m.value("protocol")}) ${m.value("sslPolicy") ? `uses SslPolicy "${m.value("sslPolicy")}"` : "has no SslPolicy set"} — use a TLS 1.2+ predefined policy (e.g. ELBSecurityPolicy-TLS13-1-2-2021-06)`,
    },
    terraform: {
      id: "TF206",
      description: "HTTPS or TLS listener does not use a TLS 1.2+ SSL policy",
      level: "error",
      resources: ["aws_lb_listener", "aws_alb_listener"].map((type) => ({
        type,
        attrs: { protocol: "protocol", sslPolicy: "ssl_policy" },
        defaults: { sslPolicy: "ELBSecurityPolicy-2016-08" },
      })),
      message: "terminates HTTPS or TLS with an `ssl_policy` that allows TLS 1.0 or 1.1 (the default is `ELBSecurityPolicy-2016-08`). Set a TLS 1.2+ policy such as `ELBSecurityPolicy-TLS13-1-2-2021-06`.",
      notDetermined: "TF206 does not evaluate expressions, so it cannot tell which TLS versions this listener allows.",
      plan: {
        message: "plans an HTTPS or TLS listener with an `ssl_policy` that allows TLS 1.0 or 1.1. Set a TLS 1.2+ policy such as `ELBSecurityPolicy-TLS13-1-2-2021-06`.",
        notDetermined: "so TF206 cannot tell which TLS versions the listener allows. Make the value known at plan time.",
      },
      set: "aws",
      catalog: {
        tier: "merge-worthy",
        category: "security",
        title: "HTTPS or TLS listener does not use a TLS 1.2+ SSL policy",
        remediation: "Set `ssl_policy` to a predefined TLS 1.2+ policy, such as `ELBSecurityPolicy-TLS13-1-2-2021-06`.",
        authority: [AWS_SEC],
        relation: "equivalent",
      },
    },
  },
});
