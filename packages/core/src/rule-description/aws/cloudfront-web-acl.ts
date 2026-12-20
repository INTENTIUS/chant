/**
 * A CloudFront distribution with no WAF web ACL: WAW023 (CloudFormation).
 *
 * Only a `DistributionConfig` that is an object (or a list, or an intrinsic)
 * is judged, and only the `WebACLId` key's presence counts: an intrinsic
 * there is a web ACL. An intrinsic `DistributionConfig` has no such key.
 */
import { describeRule } from "../../rule-description";

export const cloudfrontWebAcl = describeRule({
  key: "aws/cloudfront-web-acl",
  cloud: "aws",
  when: { attr: "distributionConfig", op: "is_type", value: ["map", "list"] },
  require: { attr: "webAclId", op: "exists" },
  faces: {
    cloudformation: {
      id: "WAW023",
      description: "CloudFront distribution has no WAF web ACL — consider attaching one for protection",
      level: "warning",
      resources: [
        {
          type: "AWS::CloudFront::Distribution",
          attrs: { distributionConfig: "DistributionConfig", webAclId: "DistributionConfig.WebACLId" },
          expressionContainersAsAbsent: true,
        },
      ],
      unknown: "fail",
      message: 'CloudFront distribution "{name}" has no WebACLId — consider attaching a WAF web ACL for protection',
    },
  },
});
