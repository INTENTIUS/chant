/**
 * The one writer of a job's cloud trust (#5715): what each cloud must hold
 * so it accepts the pipeline's jobs and no other token of the forge.
 *
 *   AWS     an IAM role's trust policy ({@link awsTrustPolicy})
 *   GCP     a workload identity provider's attribute condition
 *           ({@link gcpCondition})
 *   Azure   an app's federated credentials ({@link federatedCredential})
 *   Pulumi  an organization's OIDC issuer grants, as subject and audience
 *
 * The forge check (./trust.ts) compares the live clouds with what these
 * write, and a product prints them (`@intentius/chant/product/trust-policy`):
 * per job it already knows, with the functions above, or for a whole
 * contract with {@link contractTrust}. Nothing here reads a network or a
 * file.
 */

import type { ForgeCheckContract, JobToken } from "./contract";

const unique = <T>(xs: readonly T[]): T[] => [...new Set(xs)];

/** What the writer reads of a job's token: a {@link JobToken}, or a product's own record of the same four facts. */
export type TrustToken = Pick<JobToken, "issuer" | "subject" | "pattern" | "claims">;

/** The issuer as AWS names its OIDC provider and condition keys: the URL without its scheme. */
export const issuerKey = (issuer: string): string => issuer.replace(/^https?:\/\//, "").replace(/\/+$/, "");

/** Whether AWS has a condition key for the `ref` claim of the provider's tokens: github.com's alone. */
export const awsReadsRef = (provider: string): boolean => provider === "token.actions.githubusercontent.com";

/** The partition and account of an IAM role ARN; placeholders when `arn` is not one. */
function arnParts(arn: string | null | undefined): { partition: string; account: string } {
  const m = arn?.match(/^arn:([^:]+):iam::(\d{12}):/);
  return m ? { partition: m[1]!, account: m[2]! } : { partition: "aws", account: "<account-id>" };
}

/**
 * An IAM role's trust policy for the jobs that take it, as a JSON string: a
 * statement per job, AssumeRoleWithWebIdentity from the forge's OIDC
 * provider in the role's account when the token's `aud` and `sub` are that
 * job's (StringLike for a subject pattern). A job in a github.com environment
 * also needs the `ref` of its branch, since any branch's workflow can name an
 * environment; AWS reads that claim for github.com alone, and no other claim
 * of another forge's token. With no `role` the account is written `<account-id>`.
 */
export function awsTrustPolicy(jobs: readonly { token: TrustToken; audience: string }[], role?: string | null): string {
  const { partition, account } = arnParts(role);
  const seen = new Set<string>();
  const statements: unknown[] = [];
  for (const { token, audience } of jobs) {
    const key = issuerKey(token.issuer);
    const ref = awsReadsRef(key) ? token.claims.ref : undefined;
    const condition: Record<string, Record<string, string>> = token.pattern
      ? { StringEquals: { [`${key}:aud`]: audience }, StringLike: { [`${key}:sub`]: token.subject } }
      : { StringEquals: { [`${key}:aud`]: audience, [`${key}:sub`]: token.subject, ...(ref !== undefined ? { [`${key}:ref`]: ref } : {}) } };
    const statement = { Effect: "Allow", Principal: { Federated: `arn:${partition}:iam::${account}:oidc-provider/${key}` }, Action: "sts:AssumeRoleWithWebIdentity", Condition: condition };
    const id = JSON.stringify(statement);
    if (seen.has(id)) continue;
    seen.add(id);
    statements.push(statement);
  }
  return JSON.stringify({ Version: "2012-10-17", Statement: statements });
}

const cel = (s: string): string => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

/**
 * A Workload Identity Federation provider's attribute condition (CEL over
 * `assertion`, the token's claims) for the jobs that take it: each job's
 * subject, or the subject's prefix for a pattern, on GitHub the branch of a
 * job in an environment, and on GitLab its environment, which must be protected, on a protected ref. Several jobs
 * are joined with ||. No job at all is `false`: GCP reads an empty
 * condition as every token of the issuer.
 */
export function gcpCondition(tokens: readonly TrustToken[]): string {
  const one = (token: TrustToken): string => {
    const sub = token.pattern ? `assertion.sub.startsWith(${cel(token.subject.replace(/\*$/, ""))})` : `assertion.sub == ${cel(token.subject)}`;
    const env = token.claims.environment;
    if (token.claims.ref !== undefined) return `${sub} && assertion.ref == ${cel(token.claims.ref)}`;
    return env === undefined ? sub : `${sub} && assertion.environment == ${cel(env)} && assertion.environment_protected == 'true' && assertion.ref_protected == 'true'`;
  };
  const each = unique(tokens.map(one));
  if (each.length === 0) return "false";
  return each.length === 1 ? each[0]! : each.map((c) => `(${c})`).join(" || ");
}

/** The provider attribute that says which stage a token is of: `plan`, `apply` or `review`. */
export const GCP_STAGE_ATTRIBUTE = "attribute.chant_stage";

/** A stage of {@link GCP_STAGE_ATTRIBUTE}. */
export type GcpStage = "plan" | "apply" | "review";

/**
 * The mapping of {@link GCP_STAGE_ATTRIBUTE} (CEL over `assertion`):
 * `apply` for a token with an apply job's own subject, branch and audience,
 * `review` for a pull request environment's, and `plan` for every other.
 * A service account's binding names one value of it, since every job of a
 * provider passes the provider's one condition.
 */
export function gcpStageMapping(jobs: ReadonlyArray<{ token: TrustToken; audience: string; stage: GcpStage }>): string {
  const of = (stage: GcpStage): string => unique(jobs.filter((j) => j.stage === stage).map((j) => `${gcpCondition([j.token])} && assertion.aud == ${cel(j.audience)}`)).map((c, _i, all) => (all.length === 1 ? c : `(${c})`)).join(" || ");
  const [apply, review] = [of("apply"), of("review")];
  return `${apply ? `(${apply}) ? 'apply' : ` : ""}${review ? `(${review}) ? 'review' : ` : ""}'plan'`;
}

/** The member a service account's `roles/iam.workloadIdentityUser` binding names for `stage`. */
export const gcpStageMember = (provider: string, stage: GcpStage): string =>
  `principalSet://iam.googleapis.com/${provider.replace(/\/providers\/[^/]+$/, "")}/${GCP_STAGE_ATTRIBUTE}/${stage}`;

/** The stage of a contract's job. */
export const gcpStageOf = (job: { identity: "plan" | "apply"; review?: boolean }): GcpStage => (job.review ? "review" : job.identity);

export interface FederatedCredential {
  issuer: string;
  /** Null for a subject pattern, which `expression` holds. */
  subject: string | null;
  expression: string | null;
  audiences: string[];
}

/** The federated credential a job's token needs: its subject, or for a pattern an Entra flexible credential's expression. */
export function federatedCredential(token: TrustToken, audience: string): FederatedCredential {
  return { issuer: token.issuer, subject: token.pattern ? null : token.subject, expression: token.pattern ? `claims['sub'] matches ${cel(token.subject)}` : null, audiences: [audience] };
}

export const sameCredential = (a: FederatedCredential, b: FederatedCredential): boolean =>
  a.issuer === b.issuer && a.subject === b.subject && a.expression === b.expression && [...a.audiences].sort().join("\n") === [...b.audiences].sort().join("\n");

/** Each GCP job's token, audience and stage, as {@link gcpStageMapping} takes them. */
export const gcpStages = (jobs: ForgeCheckContract["jobs"]): Array<{ token: JobToken; audience: string; stage: GcpStage }> =>
  jobs.flatMap((j) => (j.gcp ? [{ token: j.token, audience: j.gcp.audience, stage: gcpStageOf(j) }] : []));

function gcpBindings(provider: string, jobs: ForgeCheckContract["jobs"]): Array<{ serviceAccount: string; members: string[] }> {
  const by = new Map<string, string[]>();
  for (const j of jobs) for (const sa of j.gcp?.serviceAccounts ?? []) by.set(sa, unique([...(by.get(sa) ?? []), gcpStageMember(provider, gcpStageOf(j))]));
  return [...by].map(([serviceAccount, members]) => ({ serviceAccount, members }));
}

/** What each cloud must hold for a contract's jobs. `jobs` names the contract's jobs a trust admits. */
export interface ContractTrust {
  /** Each IAM role, with its whole trust policy as a JSON string. */
  aws: Array<{ role: string; jobs: string[]; policy: string }>;
  /**
   * Each workload identity provider, with its whole attribute condition. A
   * provider that the plan and the apply jobs share admits both, and maps
   * {@link GCP_STAGE_ATTRIBUTE} to tell them apart (`mapping`). Each service
   * account grants `roles/iam.workloadIdentityUser` to `members` and to no
   * other member of the pool.
   */
  gcp: Array<{ provider: string; audiences: string[]; jobs: string[]; condition: string; mapping: Record<string, string>; bindings: Array<{ serviceAccount: string; members: string[] }> }>;
  /** Each app's federated credentials. */
  azure: Array<{ clientId: string; jobs: string[]; credentials: FederatedCredential[] }>;
  /** Each Pulumi Cloud access token, with the issuer, subject and audience its policies allow; `*` in a subject stands for any text. */
  pulumi: Array<{ organization: string; token: string; jobs: string[]; allow: Array<{ issuer: string; sub: string; aud: string }> }>;
  /** Parts of a subject the contract could not know, written `<name>` in it: Forgejo's numeric ids before the repository is read. */
  placeholders: string[];
}

/**
 * The trust of a whole contract (`pipelineContract`), an entry per identity.
 * A role has one trust policy, so a role several jobs take admits each of
 * them, as the forge check expects of the live role.
 */
export function contractTrust(contract: Pick<ForgeCheckContract, "jobs">): ContractTrust {
  type Job = ForgeCheckContract["jobs"][number];
  const by = new Map<string, Job[]>();
  const add = (key: string, job: Job): void => {
    by.set(key, [...(by.get(key) ?? []), job]);
  };
  const names = (jobs: readonly Job[]): string[] => unique(jobs.map((j) => j.name));
  const grouped = <T>(keysOf: (j: Job) => string[], entry: (key: string, jobs: Job[]) => T): T[] => {
    by.clear();
    for (const j of contract.jobs) for (const key of unique(keysOf(j))) add(key, j);
    return [...by].map(([key, jobs]) => entry(key, jobs));
  };
  return {
    aws: grouped((j) => j.aws?.roles ?? [], (role, jobs) => ({ role, jobs: names(jobs), policy: awsTrustPolicy(jobs.map((j) => ({ token: j.token, audience: j.aws!.audience })), role) })),
    gcp: grouped((j) => (j.gcp ? [j.gcp.provider] : []), (provider, jobs) => ({ provider, audiences: unique(jobs.map((j) => j.gcp!.audience)), jobs: names(jobs), condition: gcpCondition(jobs.map((j) => j.token)), mapping: { "google.subject": "assertion.sub", [GCP_STAGE_ATTRIBUTE]: gcpStageMapping(gcpStages(jobs)) }, bindings: gcpBindings(provider, jobs) })),
    azure: grouped((j) => j.azure?.clientIds ?? [], (clientId, jobs) => {
      const credentials: FederatedCredential[] = [];
      for (const j of jobs) {
        const c = federatedCredential(j.token, j.azure!.audience);
        if (!credentials.some((h) => sameCredential(h, c))) credentials.push(c);
      }
      return { clientId, jobs: names(jobs), credentials };
    }),
    pulumi: grouped((j) => (j.pulumi?.tokens ?? []).map((t) => JSON.stringify([j.pulumi!.organization, t])), (key, jobs) => {
      const [organization, token] = JSON.parse(key) as [string, string];
      const allow: Array<{ issuer: string; sub: string; aud: string }> = [];
      for (const j of jobs) {
        const a = { issuer: j.token.issuer, sub: j.token.subject, aud: j.pulumi!.audience };
        if (!allow.some((h) => JSON.stringify(h) === JSON.stringify(a))) allow.push(a);
      }
      return { organization, token, jobs: names(jobs), allow };
    }),
    placeholders: unique(contract.jobs.flatMap((j) => j.token.placeholders)),
  };
}
