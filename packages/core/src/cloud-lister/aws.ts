/**
 * behold#1029: AWS, through Cloud Control `ListResources`, one call (and its
 * pages) per type and region.
 *
 * Cloud Control lists one type at a time, so `types: "*"` lists
 * {@link DEFAULT_AWS_TYPES} and says so in a note; every other type is left
 * without a coverage entry, which reads as not observed. Regions must be
 * named: listing "every region" would need a call outside the allowlist.
 * Global types (IAM, CloudFront, Route 53, Organizations, Global Accelerator)
 * are listed once, from us-east-1, with location `global`.
 * Home-region types (S3 buckets) are listed once too, because their Cloud
 * Control LIST returns the whole account whatever region it runs in; each
 * object is then recorded under the region it lives in ({@link HOME_REGION_TYPES}).
 *
 * A tag filter is applied to the listed objects here, because
 * `ListResources` takes none: a filtered run costs the same calls as a full
 * one (#1029's listing-cost note).
 *
 * The pinned floci (ghcr.io/lex00/floci, source c688f52ee) serves
 * `ListResources` with no paging and answers a type it does not model with an
 * empty list rather than an error, so on floci an empty `listed` entry is
 * weaker evidence than on AWS. See behold#1029's emulator comment.
 */

import { buildResource, describeFailure, pageLimitResponse, listedVerdict, noteTagFilter, withThrottleRetry, type ListerContext } from "./common";
import { resolveAwsCredentials, ListerConfigError, type AwsStaticCredentials, type CredentialChains } from "./credentials";
import { encodeRfc3986, signV4 } from "./sigv4";
import { jsonBody, type TlsOptions, type WireResponse } from "./transport";
import type { CloudId } from "./types";

export interface AwsTarget {
  /** An emulator's endpoint, e.g. `http://localhost:4566`. Absent means AWS's own regional endpoint. */
  endpoint?: string;
  credentials?: AwsStaticCredentials;
  tls?: TlsOptions;
}

/** What `types: "*"` lists: common types Cloud Control lists without a parent identifier. */
export const DEFAULT_AWS_TYPES: readonly string[] = [
  "AWS::CloudFront::Distribution",
  "AWS::DynamoDB::Table",
  "AWS::EC2::Instance",
  "AWS::EC2::InternetGateway",
  "AWS::EC2::LaunchTemplate",
  "AWS::EC2::NatGateway",
  "AWS::EC2::RouteTable",
  "AWS::EC2::SecurityGroup",
  "AWS::EC2::Subnet",
  "AWS::EC2::VPC",
  "AWS::ECR::Repository",
  "AWS::ECS::Cluster",
  "AWS::EKS::Cluster",
  "AWS::ElasticLoadBalancingV2::LoadBalancer",
  "AWS::Events::EventBus",
  "AWS::IAM::InstanceProfile",
  "AWS::IAM::ManagedPolicy",
  "AWS::IAM::OIDCProvider",
  "AWS::IAM::Role",
  "AWS::IAM::User",
  "AWS::KMS::Key",
  "AWS::Lambda::Function",
  "AWS::Logs::LogGroup",
  "AWS::RDS::DBCluster",
  "AWS::RDS::DBInstance",
  "AWS::Route53::HostedZone",
  "AWS::S3::Bucket",
  "AWS::SNS::Topic",
  "AWS::SQS::Queue",
  "AWS::SecretsManager::Secret",
  "AWS::StepFunctions::StateMachine",
];

const GLOBAL_TYPE_PREFIXES = ["AWS::IAM::", "AWS::CloudFront::", "AWS::Route53::", "AWS::Organizations::", "AWS::GlobalAccelerator::"];

export function isGlobalAwsType(type: string): boolean {
  return GLOBAL_TYPE_PREFIXES.some((p) => type.startsWith(p));
}

/**
 * Types whose Cloud Control LIST is account-wide, not region-scoped: every
 * call returns every object in the account, though each object lives in one
 * region. Listed per region, they would be recorded once per region asked
 * for, under a region most of them are not in. They are listed once and
 * placed by {@link resolveBucketRegions}, which today reads S3's two region
 * answers; a second type here needs its own resolver.
 */
const HOME_REGION_TYPES = ["AWS::S3::Bucket"];

export function isHomeRegionAwsType(type: string): boolean {
  return HOME_REGION_TYPES.includes(type);
}

/** Where an object whose home region could not be read is recorded. It has no coverage entry, so it reads as not observed. */
export const UNKNOWN_REGION = "unknown";

const GLOBAL_SIGNING_REGION = "us-east-1";
const MAX_PAGES = 1000;

export function cloudControlUrl(target: AwsTarget, region: string): string {
  if (target.endpoint !== undefined) return new URL("/", target.endpoint).toString();
  return `https://cloudcontrolapi.${region}.amazonaws.com/`;
}

interface AwsError {
  code: string;
  message: string;
}

function awsError(res: WireResponse): AwsError {
  const body = jsonBody(res) as Record<string, unknown> | undefined;
  const raw = String(body?.__type ?? body?.code ?? res.headers["x-amzn-errortype"] ?? "");
  const code = raw.includes("#") ? raw.slice(raw.lastIndexOf("#") + 1) : raw.split(":")[0];
  const message = String(body?.message ?? body?.Message ?? "");
  return { code, message };
}

const CREDENTIAL_CODES = /^(AccessDenied|AccessDeniedException|UnrecognizedClientException|InvalidClientTokenId|ExpiredToken|ExpiredTokenException|InvalidSignatureException|SignatureDoesNotMatch|MissingAuthenticationToken)$/;

function tagsOf(props: Record<string, unknown>): Record<string, string> {
  const raw = props.Tags;
  const out: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const t of raw) {
      if (t && typeof t === "object") {
        const o = t as Record<string, unknown>;
        if (typeof o.Key === "string") out[o.Key] = String(o.Value ?? "");
      }
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) out[k] = String(v ?? "");
  }
  return out;
}

function matchesTagFilter(tags: Record<string, string>, filter: Readonly<Record<string, string>> | undefined): boolean {
  if (!filter) return true;
  return Object.entries(filter).every(([k, v]) => tags[k] === v);
}

const SERVICE_ROLE_PATH = "/aws-service-role/";

/**
 * The evidence for a service-linked IAM role, or undefined for any other
 * object. AWS creates and owns these roles; their path is under
 * `/aws-service-role/`, which shows in the `Path` property and in the role's
 * ARN (`:role/aws-service-role/...`).
 */
function serviceLinkedRoleEvidence(type: string, identifier: string, props: Record<string, unknown>): string | undefined {
  if (type !== "AWS::IAM::Role") return undefined;
  const path = typeof props.Path === "string" ? props.Path : "";
  const arn = typeof props.Arn === "string" ? props.Arn : identifier;
  if (path.startsWith(SERVICE_ROLE_PATH) || arn.includes(`:role${SERVICE_ROLE_PATH}`)) {
    return "its path is /aws-service-role/: a service-linked role, which AWS creates and keeps";
  }
  return undefined;
}

export async function listAws(
  ctx: ListerContext,
  target: AwsTarget,
  chains: CredentialChains,
  retryDelays?: readonly number[],
): Promise<void> {
  const { scope } = ctx;
  if (scope.locations === "*") {
    throw new ListerConfigError("aws needs its regions named: listing every region would need ec2:DescribeRegions, which the lister does not call");
  }
  const credentials = await resolveAwsCredentials(target, chains);
  let types: readonly string[];
  if (scope.types === "*") {
    types = DEFAULT_AWS_TYPES;
    ctx.notes.push({
      code: "default-types",
      message: `Cloud Control lists one type per call, so types "*" listed ${DEFAULT_AWS_TYPES.length} default types; every other type has no coverage entry and reads as not observed. Name the types to list others.`,
    });
  } else {
    types = scope.types;
  }
  noteTagFilter(ctx, "to the listed objects, after a full ListResources per type (Cloud Control takes no tag filter)");

  for (const type of types) {
    if (isHomeRegionAwsType(type)) {
      await listHomeRegionType(ctx, target, credentials, type, retryDelays);
      continue;
    }
    const global = isGlobalAwsType(type);
    const regions = global ? [GLOBAL_SIGNING_REGION] : scope.locations;
    for (const region of regions) {
      const location = global ? "global" : region;
      await listOne(ctx, target, credentials, type, region, location, retryDelays);
    }
  }
}

async function listOne(
  ctx: ListerContext,
  target: AwsTarget,
  credentials: AwsStaticCredentials,
  type: string,
  region: string,
  location: string,
  retryDelays?: readonly number[],
): Promise<void> {
  const out = await fetchListed(ctx, target, credentials, type, region, location, retryDelays);
  if ("failed" in out) {
    recordFailure(ctx, type, location, out.failed);
    return;
  }
  for (const r of out.found) ctx.resources.push(buildResource(ctx, r));
  ctx.coverage.push({ listedType: type, location, ...listedVerdict(ctx.scope) });
}

type Found = Parameters<typeof buildResource>[1];

/** Every page of one ListResources, tag-filtered, or the response that failed. */
async function fetchListed(
  ctx: ListerContext,
  target: AwsTarget,
  credentials: AwsStaticCredentials,
  type: string,
  region: string,
  location: string,
  retryDelays?: readonly number[],
): Promise<{ found: Found[] } | { failed: WireResponse }> {
  const url = cloudControlUrl(target, region);
  let nextToken: string | undefined;
  const found: Found[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = JSON.stringify({ TypeName: type, MaxResults: 100, ...(nextToken ? { NextToken: nextToken } : {}) });
    const send = () => {
      const headers = signV4({
        method: "POST",
        url,
        headers: { "content-type": "application/x-amz-json-1.0", "x-amz-target": "CloudApiService.ListResources" },
        body,
        region,
        service: "cloudcontrolapi",
        credentials,
        now: ctx.now(),
      });
      return ctx.transport.send({ substrate: "aws", method: "POST", url, headers, body });
    };
    const res = await withThrottleRetry(send, (r) => r.status === 429 || (r.status >= 400 && /Throttl/.test(awsError(r).code)), retryDelays);
    const observedAt = ctx.now().toISOString();
    if (res.status >= 400) return { failed: res };
    const parsed = jsonBody(res) as { ResourceDescriptions?: Array<{ Identifier?: string; Properties?: string }>; NextToken?: string } | undefined;
    for (const d of parsed?.ResourceDescriptions ?? []) {
      if (!d.Identifier) continue;
      let props: Record<string, unknown> = {};
      try {
        const p = typeof d.Properties === "string" ? JSON.parse(d.Properties) : d.Properties;
        if (p && typeof p === "object") props = p as Record<string, unknown>;
      } catch {
        props = {};
      }
      const tags = tagsOf(props);
      if (!matchesTagFilter(tags, ctx.scope.tagFilter)) continue;
      const cloudIds: CloudId[] = [];
      if (d.Identifier.startsWith("arn:")) cloudIds.push({ kind: "arn", value: d.Identifier });
      if (typeof props.Arn === "string" && props.Arn.startsWith("arn:")) cloudIds.push({ kind: "arn", value: props.Arn });
      if (type === "AWS::SQS::Queue" && cloudIds.length === 0) {
        const queueArn = sqsQueueArn(ctx.scope.scopeId, location, props, d.Identifier);
        if (queueArn) cloudIds.push({ kind: "arn", value: queueArn });
      }
      cloudIds.push({ kind: "import-id", value: d.Identifier });
      const platformMade = serviceLinkedRoleEvidence(type, d.Identifier, props);
      found.push({
        listedType: type,
        location,
        nativeId: d.Identifier,
        cloudIds,
        tags,
        properties: props,
        observedAt,
        labels: false,
        ...(platformMade ? { objectFacts: { platformMade } } : {}),
      });
    }
    nextToken = parsed?.NextToken || undefined;
    if (!nextToken) return { found };
  }
  return { failed: pageLimitResponse(MAX_PAGES) };
}

/**
 * A home-region type (S3 buckets): one ListResources, from the first region
 * asked for, then each object recorded under its own region.
 *
 * An object whose home region is not among the regions asked for is left out
 * and counted in a note. Coverage is per (type, location), and an entry says
 * everything of that type in that location was observed; an object kept under
 * a location with no entry would sit beside a "not observed" for its own
 * region, and a consumer scoped to the regions asked for would never look
 * there. An object whose region cannot be read is recorded under
 * {@link UNKNOWN_REGION} with a note, and every requested region's coverage
 * becomes `read-failed`, since the object may belong to any of them.
 */
async function listHomeRegionType(
  ctx: ListerContext,
  target: AwsTarget,
  credentials: AwsStaticCredentials,
  type: string,
  retryDelays?: readonly number[],
): Promise<void> {
  const locations = ctx.scope.locations === "*" ? [] : ctx.scope.locations;
  if (locations.length === 0) return;
  const out = await fetchListed(ctx, target, credentials, type, locations[0]!, locations[0]!, retryDelays);
  if ("failed" in out) {
    for (const location of locations) recordFailure(ctx, type, location, out.failed);
    return;
  }
  const homes = await resolveBucketRegions(ctx, target, credentials, out.found.map((f) => f.nativeId), retryDelays);
  const outside = new Map<string, number>();
  let unread = 0;
  for (const f of out.found) {
    const home = homes.get(f.nativeId)!;
    if ("error" in home) {
      unread++;
      ctx.notes.push({
        code: "read-failed",
        listedType: type,
        location: UNKNOWN_REGION,
        message: `the home region of ${type} ${f.nativeId} could not be read (${home.error}); it is recorded under location "${UNKNOWN_REGION}", not under any region asked for`,
      });
      ctx.resources.push(buildResource(ctx, { ...f, location: UNKNOWN_REGION }));
    } else if (locations.includes(home.region)) {
      ctx.resources.push(buildResource(ctx, { ...f, location: home.region }));
    } else {
      outside.set(home.region, (outside.get(home.region) ?? 0) + 1);
    }
  }
  if (outside.size > 0) {
    const where = [...outside].sort(([a], [b]) => (a < b ? -1 : 1)).map(([r, n]) => `${r} (${n})`).join(", ");
    ctx.notes.push({
      code: "out-of-scope",
      listedType: type,
      message: `${type} objects in regions not asked for were left out: ${where}. The listing covers ${locations.join(", ")} only.`,
    });
  }
  for (const location of locations) {
    ctx.coverage.push(
      unread > 0
        ? { listedType: type, location, verdict: "read-failed", detail: `${unread} object(s) could not be placed in a region, so any of them may belong to ${location}` }
        : { listedType: type, location, ...listedVerdict(ctx.scope) },
    );
  }
}

type BucketHome = { region: string } | { error: string };

/** S3's legacy answers: no constraint is us-east-1, and `EU` is eu-west-1. */
export function normalizeBucketRegion(raw: string | undefined): string {
  const r = (raw ?? "").trim();
  if (r === "") return "us-east-1";
  if (r === "EU") return "eu-west-1";
  return r;
}

const xmlText = (xml: string, tag: string): string | undefined => {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`).exec(xml);
  return m ? m[1]!.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&") : undefined;
};

/**
 * Each bucket's home region. One paged ListBuckets names the region of every
 * bucket in the account (its `BucketRegion` field); a bucket it does not name
 * gets one GetBucketLocation. A failed read of one bucket is that bucket's
 * `error`, never the listing's.
 */
async function resolveBucketRegions(
  ctx: ListerContext,
  target: AwsTarget,
  credentials: AwsStaticCredentials,
  names: readonly string[],
  retryDelays?: readonly number[],
): Promise<Map<string, BucketHome>> {
  const base = target.endpoint !== undefined ? new URL("/", target.endpoint).toString() : `https://s3.${GLOBAL_SIGNING_REGION}.amazonaws.com/`;
  const get = async (url: string): Promise<WireResponse> => {
    const send = () => {
      const headers = signV4({ method: "GET", url, headers: {}, body: "", region: GLOBAL_SIGNING_REGION, service: "s3", credentials, now: ctx.now(), contentSha256: true });
      return ctx.transport.send({ substrate: "aws", method: "GET", url, headers });
    };
    return withThrottleRetry(send, (r) => r.status === 429 || (r.status === 503 && /SlowDown/.test(r.body)), retryDelays);
  };
  const failure = (res: WireResponse) => describeFailure(res, xmlText(res.body, "Code"), xmlText(res.body, "Message"));

  const homes = new Map<string, BucketHome>();
  const wanted = new Set(names);
  if (wanted.size === 0) return homes;

  let token: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const q = new URLSearchParams({ "max-buckets": "10000", ...(token ? { "continuation-token": token } : {}) });
    const res = await get(`${base}?${q.toString()}`);
    if (res.status >= 400) break; // the per-bucket reads below say what is missing
    for (const m of res.body.matchAll(/<Bucket>([\s\S]*?)<\/Bucket>/g)) {
      const name = xmlText(m[1]!, "Name");
      const region = xmlText(m[1]!, "BucketRegion");
      if (name !== undefined && region !== undefined && region !== "" && wanted.has(name)) homes.set(name, { region });
    }
    token = xmlText(res.body.replace(/<Buckets>[\s\S]*?<\/Buckets>/, ""), "ContinuationToken");
    if (!token) break;
  }

  for (const name of wanted) {
    if (homes.has(name)) continue;
    const res = await get(`${base}${encodeRfc3986(name)}?location`);
    if (res.status >= 400) {
      homes.set(name, { error: failure(res) });
    } else if (!/<LocationConstraint[\s>/]/.test(res.body)) {
      homes.set(name, { error: "GetBucketLocation answered without a LocationConstraint" });
    } else {
      homes.set(name, { region: normalizeBucketRegion(xmlText(res.body, "LocationConstraint")) });
    }
  }
  return homes;
}

/**
 * A queue's ARN (#5285). Cloud Control lists an SQS queue by its name or its
 * URL and gives no ARN, while a Lambda environment value or a dead-letter
 * policy names the queue by `arn:<partition>:sqs:<region>:<account>:<name>`.
 * The name is the property when the model has one, else the last path segment
 * of the identifier (a queue URL ends in the name). `scopeId` is the account
 * the read was made in.
 */
export function sqsQueueArn(account: string, region: string, props: Record<string, unknown>, identifier: string): string | undefined {
  const name = typeof props.QueueName === "string" && props.QueueName !== "" ? props.QueueName : identifier.split("/").filter(Boolean).pop();
  if (!name || !/^\d{12}$/.test(account)) return undefined;
  const partition = region.startsWith("cn-") ? "aws-cn" : region.startsWith("us-gov-") ? "aws-us-gov" : "aws";
  return `arn:${partition}:sqs:${region}:${account}:${name}`;
}

function recordFailure(ctx: ListerContext, type: string, location: string, res: WireResponse): void {
  const err = awsError(res);
  const detail = describeFailure(res, err.code, err.message);
  if (err.code === "UnsupportedActionException" || err.code === "TypeNotFoundException") {
    ctx.coverage.push({ listedType: type, location, verdict: "unsupported-kind", detail });
    ctx.notes.push({ code: "no-lister", listedType: type, location, message: `Cloud Control cannot list ${type}: ${detail}` });
  } else if (err.code === "InvalidRequestException" && /ResourceModel|parent/i.test(err.message)) {
    ctx.coverage.push({ listedType: type, location, verdict: "unsupported-kind", detail: `type needs a parent identifier: ${detail}` });
    ctx.notes.push({ code: "needs-parent", listedType: type, location, message: `${type} lists only under a parent identifier (a ResourceModel), which an account-wide listing does not have: ${detail}` });
  } else if (res.status === 401 || res.status === 403 || CREDENTIAL_CODES.test(err.code)) {
    ctx.coverage.push({ listedType: type, location, verdict: "no-credentials", detail });
    ctx.notes.push({ code: "no-credentials", listedType: type, location, message: `the credentials cannot call cloudformation:ListResources for ${type}: ${detail}` });
  } else {
    ctx.coverage.push({ listedType: type, location, verdict: "read-failed", detail });
    ctx.notes.push({ code: "read-failed", listedType: type, location, message: `ListResources for ${type} in ${location} failed: ${detail}` });
  }
}
