/**
 * An EKS add-on that needs AWS credentials for its service account and has
 * neither an IAM role for it nor an EKS Pod Identity association: WAW031
 * (CloudFormation).
 *
 * Either gives the add-on its credentials: `ServiceAccountRoleArn` (IRSA), or
 * `PodIdentityAssociations` on the add-on, or an
 * `AWS::EKS::PodIdentityAssociation` in the same template for the add-on's
 * service account on the same cluster (#5680):
 * https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-eks-addon.html
 * https://docs.aws.amazon.com/eks/latest/userguide/add-ons-iam.html
 * With neither, the add-on "uses the permissions assigned to the node IAM
 * role" (`ServiceAccountRoleArn`, AWS::EKS::Addon), which the message says
 * (#5692).
 * A standalone association counts only for an add-on whose service account is
 * fixed (below); ADOT's collectors name their own.
 */
import { describeRule, type Condition } from "../../rule-description";

/** Add-ons that need a ServiceAccountRoleArn to work, and why. */
const ADDONS_REQUIRING_IRSA: Record<string, string> = {
  "aws-ebs-csi-driver": "EBS API access to manage volumes",
  "aws-efs-csi-driver": "EFS API access to manage file systems",
  adot: "CloudWatch/X-Ray access for metrics and traces",
  "amazon-cloudwatch-observability": "CloudWatch access for logs and metrics",
};

/** The namespace and service account an add-on's AWS calls run under. */
const ADDON_SERVICE_ACCOUNTS: Record<string, [namespace: string, serviceAccount: string]> = {
  "aws-ebs-csi-driver": ["kube-system", "ebs-csi-controller-sa"],
  "aws-efs-csi-driver": ["kube-system", "efs-csi-controller-sa"],
  "amazon-cloudwatch-observability": ["amazon-cloudwatch", "cloudwatch-agent"],
};

const associationForAddon: Condition = {
  any: Object.entries(ADDON_SERVICE_ACCOUNTS).map(([addon, [namespace, serviceAccount]]) => ({
    all: [
      { attr: "addonName", op: "equals", value: addon },
      { attr: "namespace", op: "equals", value: namespace },
      { attr: "serviceAccount", op: "equals", value: serviceAccount },
    ],
  })),
};

export const eksAddonServiceAccountRole = describeRule({
  key: "aws/eks-addon-service-account-role",
  cloud: "aws",
  when: { attr: "addonName", op: "within", value: Object.keys(ADDONS_REQUIRING_IRSA) },
  require: {
    any: [
      { attr: "roleArn", op: "truthy" },
      { attr: "podIdentity", op: "is_not_empty" },
      { some: "associations", where: associationForAddon },
    ],
  },
  faces: {
    cloudformation: {
      id: "WAW031",
      description: "EKS Addon missing ServiceAccountRoleArn for addons that require IRSA",
      level: "warning",
      resources: [
        {
          type: "AWS::EKS::Addon",
          attrs: {
            addonName: "AddonName",
            roleArn: "ServiceAccountRoleArn",
            podIdentity: "PodIdentityAssociations",
            cluster: "ClusterName",
            associations: {
              related: ["AWS::EKS::PodIdentityAssociation"],
              by: { sameValue: ["cluster", "cluster"] },
              attrs: { cluster: "ClusterName", namespace: "Namespace", serviceAccount: "ServiceAccount" },
            },
          },
        },
      ],
      unknown: "pass",
      message: (m) => {
        const addon = m.value("addonName") as string;
        return `EKS Addon "${m.name}" (${addon}) has no ServiceAccountRoleArn or Pod Identity association — it needs an IRSA role or a Pod Identity association for ${ADDONS_REQUIRING_IRSA[addon]}. Without either, the addon runs with the node IAM role's permissions.`;
      },
    },
  },
});
