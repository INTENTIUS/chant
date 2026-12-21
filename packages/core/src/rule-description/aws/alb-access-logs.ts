/**
 * An Application Load Balancer without access logging: WAW024
 * (CloudFormation). `Type` defaults to `application`; a Network or Gateway
 * Load Balancer is not judged, as TF219 judges Application Load Balancers
 * only (#5680):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-elasticloadbalancingv2-loadbalancer.html
 * The setting is a Key/Value entry of `LoadBalancerAttributes`; Terraform
 * holds it in an `access_logs` block, which the one list condition cannot
 * read, so TF219 is its own description in the terraform lexicon.
 */
import { describeRule } from "../../rule-description";

export const albAccessLogs = describeRule({
  key: "aws/alb-access-logs",
  cloud: "aws",
  when: { attr: "type", op: "equals", value: "application" },
  require: { some: "attributes", where: { all: [{ attr: "key", op: "equals", value: "access_logs.s3.enabled" }, { attr: "value", op: "within", value: [true, "true"] }] } },
  faces: {
    cloudformation: {
      id: "WAW024",
      description: "Application Load Balancer does not have access logging enabled",
      level: "warning",
      resources: [
        {
          type: "AWS::ElasticLoadBalancingV2::LoadBalancer",
          defaults: { type: "application" },
          attrs: { type: "Type", attributes: { list: "LoadBalancerAttributes", attrs: { key: "Key", value: "Value" } } },
        },
      ],
      unknown: "fail",
      message: 'Application Load Balancer "{name}" does not have access logging enabled — enable access_logs.s3.enabled for audit trails',
    },
  },
});
