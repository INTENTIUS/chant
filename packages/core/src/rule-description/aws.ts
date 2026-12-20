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

export { albAccessLogs, cognitoAdvancedSecurity, dynamodbPointInTimeRecovery, ebsVolumeEncrypted, ecrScanOnPush, ecrTagImmutability, ecsContainerPrivileged, eksAddonServiceAccountRole, kmsKeyRotation, lambdaVpcConfig, listenerTlsPolicy, logGroupRetention, rdsBackupRetention, rdsProxyRequireTls, rdsPubliclyAccessible, rdsStorageEncrypted, snsTopicEncrypted, sqsQueueEncrypted, tgwBlackholeRoute };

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
];
