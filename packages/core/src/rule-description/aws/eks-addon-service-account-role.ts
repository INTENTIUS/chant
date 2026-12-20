/**
 * An EKS add-on that needs an IAM role for its service account and has none:
 * WAW031 (CloudFormation). The rule ignores EKS Pod Identity, which also
 * satisfies the add-on, so a Terraform face would flag add-ons that are fine;
 * this description carries the CloudFormation face only.
 */
import { describeRule } from "../../rule-description";

/** Add-ons that need a ServiceAccountRoleArn to work, and why. */
const ADDONS_REQUIRING_IRSA: Record<string, string> = {
  "aws-ebs-csi-driver": "EBS API access to manage volumes",
  "aws-efs-csi-driver": "EFS API access to manage file systems",
  adot: "CloudWatch/X-Ray access for metrics and traces",
  "amazon-cloudwatch-observability": "CloudWatch access for logs and metrics",
};

export const eksAddonServiceAccountRole = describeRule({
  key: "aws/eks-addon-service-account-role",
  cloud: "aws",
  when: { attr: "addonName", op: "within", value: Object.keys(ADDONS_REQUIRING_IRSA) },
  require: { attr: "roleArn", op: "truthy" },
  faces: {
    cloudformation: {
      id: "WAW031",
      description: "EKS Addon missing ServiceAccountRoleArn for addons that require IRSA",
      level: "warning",
      resources: [{ type: "AWS::EKS::Addon", attrs: { addonName: "AddonName", roleArn: "ServiceAccountRoleArn" } }],
      unknown: "pass",
      message: (m) => {
        const addon = m.value("addonName") as string;
        return `EKS Addon "${m.name}" (${addon}) has no ServiceAccountRoleArn — it needs an IRSA role for ${ADDONS_REQUIRING_IRSA[addon]}. Without it, the addon will hang in CREATING status.`;
      },
    },
  },
});
