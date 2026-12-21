/**
 * The aws rule set over a plan (#5679): every Terraform rule in the `aws` set
 * as a plan policy: built from its rule description, or written by hand
 * where a description cannot state the rule (TF211, TF212, TF213, TF220, TF224, TF225).
 *
 * ```ts
 * // policy/aws.ts
 * export * from "@intentius/chant-lexicon-terraform/plan-rules/aws";
 * ```
 *
 * TF030 and TF036, which are in the `recommended` preset rather than a set,
 * stay in `@intentius/chant-lexicon-terraform/plan-rules`.
 */
import { cognitoAdvancedSecurity, dynamodbPointInTimeRecovery, ecrScanOnPush, kmsKeyRotation, lambdaVpcConfig, listenerTlsPolicy, rdsBackupRetention, rdsProxyRequireTls, rdsPubliclyAccessible, s3PublicAccessBlock, tgwBlackholeRoute } from "@intentius/chant/rule-description/aws";
import { albAccessLogsTerraform, cloudfrontWebAcl, lambdaDeprecatedRuntime, cloudtrailLogging, cognitoImplicitFlow, cognitoMfa, efsTransitEncryption, httpListenerRedirect, logGroupRetentionTerraform, rdsDeletionProtection } from "../described/aws";
import { sameRegionInPlan } from "../described/aws-region";
import { terraformPlanRule } from "../described/plan";

export const TF200 = terraformPlanRule(rdsPubliclyAccessible, "TF200");
export const TF201 = terraformPlanRule(kmsKeyRotation, "TF201");
export const TF202 = terraformPlanRule(lambdaVpcConfig, "TF202");
export const TF203 = terraformPlanRule(dynamodbPointInTimeRecovery, "TF203");
export const TF204 = terraformPlanRule(rdsBackupRetention, "TF204");
export const TF205 = terraformPlanRule(rdsProxyRequireTls, "TF205");
export const TF206 = terraformPlanRule(listenerTlsPolicy, "TF206");
export const TF207 = terraformPlanRule(cognitoAdvancedSecurity, "TF207");
/** TF208 reads `aws_ecr_registry_scanning_configuration` on the repository's Region. */
export const TF208 = terraformPlanRule(ecrScanOnPush, "TF208", { related: sameRegionInPlan });
export const TF209 = terraformPlanRule(tgwBlackholeRoute, "TF209");
export const TF210 = terraformPlanRule(s3PublicAccessBlock, "TF210");
export const TF214 = terraformPlanRule(cognitoImplicitFlow, "TF214");
export const TF215 = terraformPlanRule(efsTransitEncryption, "TF215");
export const TF216 = terraformPlanRule(cloudfrontWebAcl, "TF216");
export const TF217 = terraformPlanRule(cognitoMfa, "TF217");
export const TF218 = terraformPlanRule(httpListenerRedirect, "TF218");
export const TF219 = terraformPlanRule(albAccessLogsTerraform, "TF219");
export const TF221 = terraformPlanRule(logGroupRetentionTerraform, "TF221");
export const TF222 = terraformPlanRule(cloudtrailLogging, "TF222");
export const TF223 = terraformPlanRule(rdsDeletionProtection, "TF223");
export { TF211, TF212, TF213, TF220, TF224, TF225 } from "./aws-hand-written";
export const TF226 = terraformPlanRule(lambdaDeprecatedRuntime, "TF226");
