/**
 * The aws rule set over a plan (#5679): every Terraform rule in the `aws` set
 * as a plan policy, built from its rule description.
 *
 * ```ts
 * // policy/aws.ts
 * export * from "@intentius/chant-lexicon-terraform/plan-rules/aws";
 * ```
 *
 * TF030 and TF036, which are in the `recommended` preset rather than a set,
 * stay in `@intentius/chant-lexicon-terraform/plan-rules`.
 */
import { cognitoAdvancedSecurity, dynamodbPointInTimeRecovery, ecrScanOnPush, kmsKeyRotation, lambdaVpcConfig, listenerTlsPolicy, rdsBackupRetention, rdsProxyRequireTls, rdsPubliclyAccessible, tgwBlackholeRoute } from "@intentius/chant/rule-description/aws";
import { terraformPlanRule } from "../described/plan";

export const TF200 = terraformPlanRule(rdsPubliclyAccessible, "TF200");
export const TF201 = terraformPlanRule(kmsKeyRotation, "TF201");
export const TF202 = terraformPlanRule(lambdaVpcConfig, "TF202");
export const TF203 = terraformPlanRule(dynamodbPointInTimeRecovery, "TF203");
export const TF204 = terraformPlanRule(rdsBackupRetention, "TF204");
export const TF205 = terraformPlanRule(rdsProxyRequireTls, "TF205");
export const TF206 = terraformPlanRule(listenerTlsPolicy, "TF206");
export const TF207 = terraformPlanRule(cognitoAdvancedSecurity, "TF207");
export const TF208 = terraformPlanRule(ecrScanOnPush, "TF208");
export const TF209 = terraformPlanRule(tgwBlackholeRoute, "TF209");
