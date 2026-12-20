/**
 * An HTTP load balancer listener that does not redirect to HTTPS: WAW044
 * (CloudFormation). Only a literal `Protocol: HTTP` is judged. It passes when
 * a `DefaultActions` entry is a `redirect` whose `RedirectConfig.Protocol` is
 * `HTTPS`; an intrinsic anywhere in the actions is not such a redirect. A
 * warning, and an error on the full/production tier (#917).
 */
import { describeRule } from "../../rule-description";

export const albHttpRedirect = describeRule({
  key: "aws/alb-http-redirect",
  cloud: "aws",
  when: { attr: "protocol", op: "equals", value: "HTTP" },
  require: {
    some: "actions",
    where: { all: [{ attr: "type", op: "equals", value: "redirect" }, { attr: "redirectProtocol", op: "equals", value: "HTTPS" }] },
  },
  faces: {
    cloudformation: {
      id: "WAW044",
      description: "ALB HTTP listener does not redirect to HTTPS (full tier)",
      level: "warning",
      fullTierLevel: "error",
      resources: [
        {
          type: "AWS::ElasticLoadBalancingV2::Listener",
          attrs: { protocol: "Protocol", actions: { list: "DefaultActions", attrs: { type: "Type", redirectProtocol: "RedirectConfig.Protocol" } } },
          expressionAsAbsent: ["protocol"],
        },
      ],
      unknown: "fail",
      message: 'Listener "{name}" is HTTP and does not redirect to HTTPS — add a redirect DefaultAction (Protocol: HTTPS) on the full/production tier',
    },
  },
});
