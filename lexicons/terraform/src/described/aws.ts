/**
 * Terraform-only rule descriptions for the `aws` rule set (#5679): ports of
 * aws rules whose CloudFormation check is still hand-written, or whose
 * CloudFormation condition differs from the one that is right in Terraform.
 *
 * Each description carries a Terraform face and no template face. The face
 * has no `set`: its set membership, catalog entry and the chant rule it ports
 * are in `../lint/set-rules-aws.ts`, so `rule-sets.ts` credits the original
 * rule even though the description does not carry it.
 *
 * Attribute names and defaults are from the AWS provider's documentation,
 * https://registry.terraform.io/providers/hashicorp/aws/latest/docs (read as
 * https://raw.githubusercontent.com/hashicorp/terraform-provider-aws/main/website/docs/r/<name>.html.markdown).
 *
 * Like `./plan.ts`, this module imports only `@intentius/chant` subpaths, so a
 * plan rule built from it bundles into the sandboxed policy child.
 */
import { describeRule, type MessageArgs } from "@intentius/chant/rule-description";

const PUBLIC_ACCESS_FLAGS = {
  blockPublicAcls: "block_public_acls",
  blockPublicPolicy: "block_public_policy",
  ignorePublicAcls: "ignore_public_acls",
  restrictPublicBuckets: "restrict_public_buckets",
} as const;

const offFlags = (m: MessageArgs): string =>
  Object.entries(PUBLIC_ACCESS_FLAGS)
    .filter(([logical]) => m.value(logical) === false)
    .map(([, name]) => `\`${name}\``)
    .join(", ");

/**
 * TF210, the port of WAW018. Each of the four flags defaults to `false` on
 * both resources, so an omitted flag is off ("Defaults to `false`.",
 * s3_bucket_public_access_block and s3_account_public_access_block). A
 * bucket with no `aws_s3_bucket_public_access_block` is not a finding: S3
 * turns Block Public Access on for every new bucket
 * (https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html,
 * https://aws.amazon.com/about-aws/whats-new/2022/12/amazon-s3-automatically-enable-block-public-access-disable-access-control-lists-buckets-april-2023/).
 */
export const s3PublicAccessBlock = describeRule({
  key: "aws/s3-public-access-block-terraform",
  cloud: "aws",
  types: { blockPublicAcls: "bool", blockPublicPolicy: "bool", ignorePublicAcls: "bool", restrictPublicBuckets: "bool" },
  require: { all: Object.keys(PUBLIC_ACCESS_FLAGS).map((attr) => ({ attr, op: "equals" as const, value: true })) },
  faces: {
    terraform: {
      id: "TF210",
      description: "S3 public access block leaves a setting off",
      level: "error",
      resources: ["aws_s3_bucket_public_access_block", "aws_s3_account_public_access_block"].map((type) => ({
        type,
        attrs: { ...PUBLIC_ACCESS_FLAGS },
        defaults: { blockPublicAcls: false, blockPublicPolicy: false, ignorePublicAcls: false, restrictPublicBuckets: false },
      })),
      message: (m) => `leaves ${offFlags(m)} off, so a public ACL or bucket policy can expose objects. Set all four settings to \`true\` (an omitted setting is \`false\`).`,
      notDetermined: "TF210 does not evaluate expressions, so it cannot tell whether every public access setting is on.",
      plan: {
        message: (m) => `plans ${offFlags(m)} off, so a public ACL or bucket policy can expose objects. Set all four settings to \`true\`.`,
        notDetermined: "so TF210 cannot tell whether every public access setting is on. Make the value known at plan time.",
      },
    },
  },
});

/** TF214, the port of WAW051. `allowed_oauth_flows` (cognito_user_pool_client). */
export const cognitoImplicitFlow = describeRule({
  key: "aws/cognito-implicit-flow-terraform",
  cloud: "aws",
  require: { attr: "flows", op: "not_contains", value: "implicit" },
  faces: {
    terraform: {
      id: "TF214",
      description: "Cognito user pool client allows the implicit OAuth grant",
      level: "error",
      resources: [{ type: "aws_cognito_user_pool_client", attrs: { flows: "allowed_oauth_flows" } }],
      message: "lists `implicit` in `allowed_oauth_flows`, which returns tokens in the browser's URL. Use the `code` grant.",
      notDetermined: "TF214 does not evaluate expressions, so it cannot tell whether the client allows the implicit grant.",
      plan: {
        message: "plans `implicit` in `allowed_oauth_flows`, which returns tokens in the browser's URL. Use the `code` grant.",
        notDetermined: "so TF214 cannot tell whether the client allows the implicit grant. Make the value known at plan time.",
      },
    },
  },
});

const volumeName = (m: MessageArgs): string => (typeof m.value("name") === "string" ? `"${m.value("name")}"` : `${m.index}`);

/**
 * TF215, the port of WAW032. `volume.efs_volume_configuration.transit_encryption`
 * (ecs_task_definition): "If this parameter is omitted, the default value of
 * `DISABLED` is used." WAW032 flags only a literal `DISABLED`; here an
 * omitted value is off too.
 */
export const efsTransitEncryption = describeRule({
  key: "aws/efs-transit-encryption-terraform",
  cloud: "aws",
  each: "volumes",
  when: { attr: "efs", op: "is_not_empty" },
  require: { attr: "transit", op: "equals", value: "ENABLED" },
  faces: {
    terraform: {
      id: "TF215",
      description: "ECS task definition mounts EFS without transit encryption",
      level: "warning",
      resources: [
        {
          type: "aws_ecs_task_definition",
          attrs: { volumes: { list: "volume", attrs: { name: "name", efs: "efs_volume_configuration", transit: "efs_volume_configuration.transit_encryption" } } },
        },
      ],
      message: (m) => `volume ${volumeName(m)} mounts EFS without transit encryption (an omitted \`transit_encryption\` is \`DISABLED\`). Set \`transit_encryption = "ENABLED"\`.`,
      notDetermined: "TF215 does not evaluate expressions, so it cannot tell whether the EFS volume encrypts data in transit.",
      plan: {
        message: (m) => `volume ${volumeName(m)} mounts EFS without transit encryption. Set \`transit_encryption = "ENABLED"\`.`,
        notDetermined: "so TF215 cannot tell whether the EFS volume encrypts data in transit. Make the value known at plan time.",
      },
    },
  },
});

/**
 * TF216, the port of WAW023. `web_acl_id` (cloudfront_distribution) is the
 * only way to attach a web ACL to a distribution: wafv2_web_acl_association
 * says not to use it for CloudFront.
 */
export const cloudfrontWebAcl = describeRule({
  key: "aws/cloudfront-web-acl-terraform",
  cloud: "aws",
  require: { attr: "webAcl", op: "exists" },
  faces: {
    terraform: {
      id: "TF216",
      description: "CloudFront distribution has no WAF web ACL",
      level: "warning",
      resources: [{ type: "aws_cloudfront_distribution", attrs: { webAcl: "web_acl_id" } }],
      message: "has no `web_acl_id`, so no WAF web ACL filters its requests. Set `web_acl_id` to a WAFv2 web ACL ARN.",
      notDetermined: "TF216 does not evaluate expressions, so it cannot tell whether the distribution has a web ACL.",
      plan: {
        message: "plans no `web_acl_id`, so no WAF web ACL filters its requests. Set `web_acl_id` to a WAFv2 web ACL ARN.",
        notDetermined: "so TF216 cannot tell whether the distribution has a web ACL. Make the value known at plan time.",
      },
    },
  },
});

/** TF217, the port of WAW052. `mfa_configuration` (cognito_user_pool): "Defaults of `OFF`." */
export const cognitoMfa = describeRule({
  key: "aws/cognito-mfa-terraform",
  cloud: "aws",
  require: { attr: "mfa", op: "equals", value: "ON" },
  faces: {
    terraform: {
      id: "TF217",
      description: "Cognito user pool does not require MFA",
      level: "warning",
      resources: [{ type: "aws_cognito_user_pool", attrs: { mfa: "mfa_configuration" }, defaults: { mfa: "OFF" } }],
      message: (m) => `has \`mfa_configuration = "${String(m.value("mfa"))}"\`, so users can sign in with a password alone. Set \`mfa_configuration = "ON"\` (the default is \`OFF\`).`,
      notDetermined: "TF217 does not evaluate expressions, so it cannot tell whether the pool requires MFA.",
      plan: {
        message: (m) => `plans \`mfa_configuration = "${String(m.value("mfa"))}"\`, so users can sign in with a password alone. Set \`mfa_configuration = "ON"\`.`,
        notDetermined: "so TF217 cannot tell whether the pool requires MFA. Make the value known at plan time.",
      },
    },
  },
});

/**
 * TF218, the port of WAW044. `protocol` (lb_listener) is optional and
 * computed; "For Application Load Balancers, valid values are `HTTP` and
 * `HTTPS`, with a default of `HTTP`", so an omitted protocol is not
 * determined on source (the listener may belong to a Gateway Load Balancer,
 * which has none). `redirect.protocol` "Defaults to `#{protocol}`", which
 * keeps HTTP.
 */
export const httpListenerRedirect = describeRule({
  key: "aws/http-listener-redirect-terraform",
  cloud: "aws",
  when: { attr: "protocol", op: "equals_ignore_case", value: "HTTP" },
  require: { some: "actions", where: { all: [{ attr: "type", op: "equals", value: "redirect" }, { attr: "redirectProtocol", op: "equals_ignore_case", value: "HTTPS" }] } },
  faces: {
    terraform: {
      id: "TF218",
      description: "HTTP listener does not redirect to HTTPS",
      level: "warning",
      resources: ["aws_lb_listener", "aws_alb_listener"].map((type) => ({
        type,
        attrs: { protocol: "protocol", actions: { list: "default_action", attrs: { type: "type", redirectProtocol: "redirect.protocol" } } },
        absent: {
          protocol: {
            why: "`protocol` is not set, and an Application Load Balancer listener defaults to HTTP",
            tail: "TF218 does not evaluate expressions or follow `load_balancer_arn` to the load balancer's type, so it cannot tell whether this listener serves HTTP.",
          },
        },
      })),
      message: "listens on HTTP and its default action does not redirect to HTTPS, so clients can send requests in clear text. Add a `default_action` of type `redirect` with `protocol = \"HTTPS\"`.",
      notDetermined: "TF218 does not evaluate expressions, so it cannot tell whether this listener redirects HTTP to HTTPS.",
      plan: {
        message: "listens on HTTP and its default action does not redirect to HTTPS, so clients can send requests in clear text. Add a `default_action` of type `redirect` with `protocol = \"HTTPS\"`.",
        notDetermined: "so TF218 cannot tell whether this listener redirects HTTP to HTTPS. Make the value known at plan time.",
      },
    },
  },
});

/**
 * TF219, the port of WAW024. `load_balancer_type` (lb): "The default value is
 * `application`." `access_logs.enabled`: "Defaults to `false`, even when
 * `bucket` is specified." WAW024 also flags Network and Gateway Load
 * Balancers; this rule judges Application Load Balancers only.
 */
export const albAccessLogsTerraform = describeRule({
  key: "aws/alb-access-logs-terraform",
  cloud: "aws",
  types: { logs: "bool" },
  when: { attr: "type", op: "equals", value: "application" },
  require: { attr: "logs", op: "equals", value: true },
  faces: {
    terraform: {
      id: "TF219",
      description: "Application Load Balancer does not write access logs",
      level: "warning",
      resources: ["aws_lb", "aws_alb"].map((type) => ({
        type,
        attrs: { type: "load_balancer_type", logs: "access_logs.enabled" },
        defaults: { type: "application", logs: false },
      })),
      message: "does not write access logs (`access_logs.enabled` defaults to `false`, even with a `bucket`). Add `access_logs { bucket = ..., enabled = true }`.",
      notDetermined: "TF219 does not evaluate expressions, so it cannot tell whether this load balancer writes access logs.",
      plan: {
        message: "plans no access logs. Add `access_logs { bucket = ..., enabled = true }`.",
        notDetermined: "so TF219 cannot tell whether this load balancer writes access logs. Make the value known at plan time.",
      },
    },
  },
});

/**
 * TF221, the port of WAW055. `retention_in_days` (cloudwatch_log_group):
 * "If you select 0, the events in the log group are always retained and never
 * expire"; the provider default is 0. "If `log_group_class` is set to
 * `DELIVERY`, this argument is ignored and `retention_in_days` is forcibly set
 * to 2", so a `DELIVERY` group is exempt.
 */
export const logGroupRetentionTerraform = describeRule({
  key: "aws/log-group-retention-terraform",
  cloud: "aws",
  types: { retention: "number" },
  when: { attr: "class", op: "not_equals", value: "DELIVERY" },
  require: { attr: "retention", op: "not_equals", value: 0 },
  faces: {
    terraform: {
      id: "TF221",
      description: "CloudWatch log group keeps its events forever",
      level: "warning",
      resources: [{ type: "aws_cloudwatch_log_group", attrs: { retention: "retention_in_days", class: "log_group_class" }, defaults: { retention: 0 } }],
      message: "keeps its events forever (`retention_in_days` is 0 or unset). Set `retention_in_days` to a retention period.",
      notDetermined: "TF221 does not evaluate expressions, so it cannot tell whether the log group expires its events.",
      plan: {
        message: "plans `retention_in_days = 0`, which keeps its events forever. Set a retention period.",
        notDetermined: "so TF221 cannot tell whether the log group expires its events. Make the value known at plan time.",
      },
    },
  },
});

const trailProblem = (m: MessageArgs): string =>
  m.value("logging") === false
    ? "has `enable_logging = false`, so it records nothing"
    : "is an organization trail with `is_multi_region_trail` off, so it misses activity in every other Region";

/**
 * TF222, the port of WAW058's first two checks. cloudtrail: `enable_logging`
 * "Defaults to `true`", `is_multi_region_trail` and `is_organization_trail`
 * "Defaults to `false`". WAW058's third check (an organization with no trail
 * at all) is not ported: the trail is usually in another root.
 */
export const cloudtrailLogging = describeRule({
  key: "aws/cloudtrail-logging-terraform",
  cloud: "aws",
  types: { logging: "bool", organization: "bool", multiRegion: "bool" },
  require: {
    all: [
      { attr: "logging", op: "not_equals", value: false },
      { any: [{ attr: "organization", op: "not_equals", value: true }, { attr: "multiRegion", op: "equals", value: true }] },
    ],
  },
  faces: {
    terraform: {
      id: "TF222",
      description: "CloudTrail trail is not logging, or an organization trail covers one Region",
      level: "error",
      resources: [
        {
          type: "aws_cloudtrail",
          attrs: { logging: "enable_logging", organization: "is_organization_trail", multiRegion: "is_multi_region_trail" },
          defaults: { logging: true, organization: false, multiRegion: false },
        },
      ],
      message: (m) => `${trailProblem(m)}. Remove \`enable_logging = false\` and set \`is_multi_region_trail = true\` on an organization trail.`,
      notDetermined: "TF222 does not evaluate expressions, so it cannot tell whether the trail logs every Region.",
      plan: {
        message: (m) => `${trailProblem(m)}. Remove \`enable_logging = false\` and set \`is_multi_region_trail = true\` on an organization trail.`,
        notDetermined: "so TF222 cannot tell whether the trail logs every Region. Make the value known at plan time.",
      },
    },
  },
});

/**
 * TF223, the port of WAW040. `deletion_protection` on db_instance and
 * rds_cluster: "The default is `false`." WAW040 is an error on a production
 * tier and a warning elsewhere; Terraform has no tier, so this is a warning.
 */
export const rdsDeletionProtection = describeRule({
  key: "aws/rds-deletion-protection-terraform",
  cloud: "aws",
  types: { protection: "bool" },
  require: { attr: "protection", op: "equals", value: true },
  faces: {
    terraform: {
      id: "TF223",
      description: "RDS instance or cluster has no deletion protection",
      level: "warning",
      resources: ["aws_db_instance", "aws_rds_cluster"].map((type) => ({ type, attrs: { protection: "deletion_protection" }, defaults: { protection: false } })),
      message: "can be deleted by a destroy or a replacement (`deletion_protection` is off; the default is `false`). Set `deletion_protection = true`.",
      notDetermined: "TF223 does not evaluate expressions, so it cannot tell whether the database has deletion protection.",
      plan: {
        message: "plans `deletion_protection` off, so a destroy or a replacement can delete the database. Set `deletion_protection = true`.",
        notDetermined: "so TF223 cannot tell whether the database has deletion protection. Make the value known at plan time.",
      },
    },
  },
});

/**
 * TF225, the port of WAW039 for `aws_db_instance` (TF204 covers
 * `aws_rds_cluster`). `backup_retention_period` is optional and computed in
 * the provider; an unset value takes the RDS API default, "Default: 1"
 * (https://docs.aws.amazon.com/AmazonRDS/latest/APIReference/API_CreateDBInstance.html),
 * so only an explicit `0` fails. A read replica (`replicate_source_db` set)
 * is exempt: its backups follow its source. The plan policy is written by
 * hand (`../plan-rules/aws-hand-written.ts`), because on a plan an unset
 * computed value is known only after apply.
 */
export const dbInstanceBackupRetention = describeRule({
  key: "aws/db-instance-backup-retention-terraform",
  cloud: "aws",
  types: { retention: "number" },
  when: { attr: "replicaOf", op: "not_exists" },
  require: { attr: "retention", op: "not_equals", value: 0 },
  faces: {
    terraform: {
      id: "TF225",
      description: "RDS instance has automated backups turned off",
      level: "error",
      resources: [{ type: "aws_db_instance", attrs: { retention: "backup_retention_period", replicaOf: "replicate_source_db" }, defaults: { retention: 1 } }],
      message: "sets `backup_retention_period = 0`, which turns automated backups off. Set a retention of 1 to 35 days, or remove the line (RDS then keeps 1 day).",
      notDetermined: "TF225 does not evaluate expressions, so it cannot tell whether this instance keeps backups.",
      plan: {
        message: "plans `backup_retention_period = 0`, which turns automated backups off. Set a retention of 1 to 35 days.",
        notDetermined: "so TF225 cannot tell whether the instance keeps backups. Make the value known at plan time.",
      },
    },
  },
});

/**
 * Lambda runtimes AWS lists as deprecated, read from
 * https://docs.aws.amazon.com/lambda/latest/dg/lambda-runtimes.html on
 * 2026-12-20 (the "Deprecated runtimes" table, rows whose deprecation has
 * happened). A runtime only scheduled for deprecation is not listed.
 */
export const DEPRECATED_LAMBDA_RUNTIMES: readonly string[] = [
  "nodejs20.x",
  "ruby3.2",
  "python3.9",
  "nodejs18.x",
  "dotnet6",
  "python3.8",
  "nodejs16.x",
  "dotnet7",
  "java8",
  "go1.x",
  "provided",
  "ruby2.7",
  "nodejs14.x",
  "python3.7",
  "dotnetcore3.1",
  "nodejs12.x",
  "python3.6",
  "dotnet5.0",
  "dotnetcore2.1",
  "nodejs10.x",
  "ruby2.5",
  "python2.7",
  "nodejs8.10",
  "nodejs4.3",
  "nodejs4.3-edge",
  "nodejs6.10",
  "dotnetcore1.0",
  "dotnetcore2.0",
  "nodejs",
];

/** TF226, the port of WAW011 for deprecated runtimes. `runtime` (lambda_function). */
export const lambdaDeprecatedRuntime = describeRule({
  key: "aws/lambda-deprecated-runtime-terraform",
  cloud: "aws",
  require: { attr: "runtime", op: "not_within", value: [...DEPRECATED_LAMBDA_RUNTIMES] },
  faces: {
    terraform: {
      id: "TF226",
      description: "Lambda function uses a deprecated runtime",
      level: "error",
      resources: [{ type: "aws_lambda_function", attrs: { runtime: "runtime" } }],
      message: (m) => `uses \`runtime = "${String(m.value("runtime"))}"\`, which AWS has deprecated: it no longer gets security patches. Move to a supported runtime.`,
      notDetermined: "TF226 does not evaluate expressions, so it cannot tell whether the runtime is deprecated.",
      plan: {
        message: (m) => `plans \`runtime = "${String(m.value("runtime"))}"\`, which AWS has deprecated. Move to a supported runtime.`,
        notDetermined: "so TF226 cannot tell whether the runtime is deprecated. Make the value known at plan time.",
      },
    },
  },
});
