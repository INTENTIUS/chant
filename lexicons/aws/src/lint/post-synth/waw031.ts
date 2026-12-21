/**
 * WAW031: EKS Addon Missing ServiceAccountRoleArn
 *
 * Certain EKS addons call AWS APIs and need an IAM role for their service
 * account (IRSA, ServiceAccountRoleArn). Without one, the addon runs with the
 * node IAM role's permissions (AWS::EKS::Addon, ServiceAccountRoleArn).
 *
 * Known addons that require IRSA:
 * - aws-ebs-csi-driver (needs EBS API access)
 * - aws-efs-csi-driver (needs EFS API access)
 * - adot (needs CloudWatch/X-Ray access)
 * - amazon-cloudwatch-observability (needs CloudWatch access)
 *
 * An EKS Pod Identity association, on the add-on or as an
 * AWS::EKS::PodIdentityAssociation for its service account, satisfies it too.
 *
 * The condition is the rule description `eksAddonServiceAccountRole`
 * (packages/core/src/rule-description/aws/eks-addon-service-account-role.ts).
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import { eksAddonServiceAccountRole } from "@intentius/chant/rule-description/aws";
import { cloudFormationCheck } from "../described";

export const checkAddonMissingRole = cloudFormationCheck(eksAddonServiceAccountRole, "WAW031");

export const waw031: PostSynthCheck = {
  id: "WAW031",
  description: "EKS Addon missing ServiceAccountRoleArn for addons that require IRSA",
  check: checkAddonMissingRole,
};
