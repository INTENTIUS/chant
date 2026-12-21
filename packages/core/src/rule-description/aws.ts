/**
 * The aws rule descriptions (#5679). `@intentius/chant/rule-description/aws`.
 * Add a moved rule's description here; the terraform lexicon builds its
 * `aws` rule set from every description in {@link awsRules} that has a
 * Terraform face in that set.
 */
import type { RuleDescription } from "../rule-description";
import { ebsVolumeEncrypted } from "./aws/ebs-volume-encrypted";
import { kmsKeyRotation } from "./aws/kms-key-rotation";
import { rdsPubliclyAccessible } from "./aws/rds-publicly-accessible";
import { rdsStorageEncrypted } from "./aws/rds-storage-encrypted";
import { lambdaVpcConfig } from "./aws/lambda-vpc-config";
import { albAccessLogs } from "./aws/alb-access-logs";
import { snsTopicEncrypted } from "./aws/sns-topic-encrypted";
import { sqsQueueEncrypted } from "./aws/sqs-queue-encrypted";
import { dynamodbPointInTimeRecovery } from "./aws/dynamodb-point-in-time-recovery";
import { eksAddonServiceAccountRole } from "./aws/eks-addon-service-account-role";
import { rdsBackupRetention } from "./aws/rds-backup-retention";
import { rdsProxyRequireTls } from "./aws/rds-proxy-require-tls";
import { listenerTlsPolicy } from "./aws/listener-tls-policy";
import { ecsContainerPrivileged } from "./aws/ecs-container-privileged";
import { cognitoAdvancedSecurity } from "./aws/cognito-advanced-security";
import { ecrScanOnPush } from "./aws/ecr-scan-on-push";
import { ecrTagImmutability } from "./aws/ecr-tag-immutability";
import { logGroupRetention } from "./aws/log-group-retention";
import { tgwBlackholeRoute } from "./aws/tgw-blackhole-route";
import { lambdaDeprecatedRuntime, lambdaRuntimeStatus } from "./aws/lambda-deprecated-runtime";
import { taggableResourceTags } from "./aws/taggable-resource-tags";
import { s3PublicAccessBlock } from "./aws/s3-public-access-block";
import { securityGroupSensitiveIngress, securityGroupBroadIngress } from "./aws/security-group-ingress";
import { iamWildcardAction } from "./aws/iam-wildcard-action";
import { cloudfrontWebAcl } from "./aws/cloudfront-web-acl";
import { ecsEfsTransitEncryption } from "./aws/ecs-efs-transit-encryption";
import { rdsDeletionProtection } from "./aws/rds-deletion-protection";
import { albHttpRedirect } from "./aws/alb-http-redirect";
import { ecsPlaintextSecret } from "./aws/ecs-plaintext-secret";
import { ecsLogConfiguration } from "./aws/ecs-log-configuration";
import { cognitoImplicitGrant } from "./aws/cognito-implicit-grant";
import { cognitoMfaRequired } from "./aws/cognito-mfa-required";
import { scpDeniesNothing } from "./aws/scp-denies-nothing";
import { scpAttached } from "./aws/scp-attached";
import { s3BucketTlsPolicy } from "./aws/s3-bucket-tls-policy";
import { cloudtrailAuditTrail } from "./aws/cloudtrail-audit-trail";
import { iamPolicyUnattached } from "./aws/iam-policy-unattached";
import { subnetCidrInVpc } from "./aws/subnet-cidr-in-vpc";
import { vpnGatewayRedundancy } from "./aws/vpn-gateway-redundancy";
import { tgwRouteTableWiring } from "./aws/tgw-route-table-wiring";
import { subnetDefaultRoute } from "./aws/subnet-default-route";

export { albAccessLogs, albHttpRedirect, cloudfrontWebAcl, cloudtrailAuditTrail, cognitoAdvancedSecurity, cognitoImplicitGrant, cognitoMfaRequired, dynamodbPointInTimeRecovery, ebsVolumeEncrypted, ecrScanOnPush, ecrTagImmutability, ecsContainerPrivileged, ecsEfsTransitEncryption, ecsLogConfiguration, ecsPlaintextSecret, eksAddonServiceAccountRole, iamPolicyUnattached, iamWildcardAction, kmsKeyRotation, lambdaDeprecatedRuntime, lambdaVpcConfig, listenerTlsPolicy, logGroupRetention, rdsBackupRetention, rdsDeletionProtection, rdsProxyRequireTls, rdsPubliclyAccessible, rdsStorageEncrypted, s3BucketTlsPolicy, s3PublicAccessBlock, scpAttached, scpDeniesNothing, securityGroupBroadIngress, securityGroupSensitiveIngress, snsTopicEncrypted, sqsQueueEncrypted, subnetCidrInVpc, subnetDefaultRoute, taggableResourceTags, tgwBlackholeRoute, tgwRouteTableWiring, vpnGatewayRedundancy };

/** The Lambda runtime table WAW011 reads; the aws lexicon's generator writes it into the lexicon too. */
export { lambdaRuntimeStatus };

export const awsRules: readonly RuleDescription[] = [
  ebsVolumeEncrypted,
  rdsPubliclyAccessible,
  kmsKeyRotation,
  rdsStorageEncrypted,
  lambdaVpcConfig,
  albAccessLogs,
  snsTopicEncrypted,
  sqsQueueEncrypted,
  dynamodbPointInTimeRecovery,
  eksAddonServiceAccountRole,
  rdsBackupRetention,
  rdsProxyRequireTls,
  listenerTlsPolicy,
  ecsContainerPrivileged,
  cognitoAdvancedSecurity,
  ecrScanOnPush,
  ecrTagImmutability,
  logGroupRetention,
  tgwBlackholeRoute,
  lambdaDeprecatedRuntime,
  taggableResourceTags,
  s3PublicAccessBlock,
  securityGroupSensitiveIngress,
  securityGroupBroadIngress,
  iamWildcardAction,
  cloudfrontWebAcl,
  ecsEfsTransitEncryption,
  rdsDeletionProtection,
  albHttpRedirect,
  ecsPlaintextSecret,
  ecsLogConfiguration,
  cognitoImplicitGrant,
  cognitoMfaRequired,
  scpDeniesNothing,
  scpAttached,
  s3BucketTlsPolicy,
  cloudtrailAuditTrail,
  iamPolicyUnattached,
  subnetCidrInVpc,
  vpnGatewayRedundancy,
  tgwRouteTableWiring,
  subnetDefaultRoute,
];
