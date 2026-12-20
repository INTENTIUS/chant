/**
 * A load balancer without access logging: WAW024 (CloudFormation). The
 * setting is a Key/Value entry of `LoadBalancerAttributes`; Terraform holds it
 * in an `access_logs` block, which the one list condition cannot read, so
 * this description carries the CloudFormation face only.
 */
import { describeRule } from "../../rule-description";

export const albAccessLogs = describeRule({
  key: "aws/alb-access-logs",
  cloud: "aws",
  require: { some: "attributes", where: { all: [{ attr: "key", op: "equals", value: "access_logs.s3.enabled" }, { attr: "value", op: "within", value: [true, "true"] }] } },
  faces: {
    cloudformation: {
      id: "WAW024",
      description: "Application Load Balancer does not have access logging enabled",
      level: "warning",
      resources: [
        {
          type: "AWS::ElasticLoadBalancingV2::LoadBalancer",
          attrs: { attributes: { list: "LoadBalancerAttributes", attrs: { key: "Key", value: "Value" } } },
        },
      ],
      unknown: "fail",
      message: 'Load balancer "{name}" does not have access logging enabled — enable access_logs.s3.enabled for audit trails',
    },
  },
});
