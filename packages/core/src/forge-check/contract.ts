/**
 * The forge check's contract (#4608): each job a pipeline runs, the OIDC
 * token it presents, and the identities it trades that token for, with the
 * branches and statuses the forge should protect. The check compares the
 * live forge, the clouds and Pulumi Cloud with it.
 *
 * A product builds the contract from its own config, or chant builds it
 * from `ci.identity.cloud` with {@link pipelineContract}: per pipeline, a
 * plan job on the pull request, a record job on the default branch with the
 * plan identities, and an apply job on the default branch (or in its forge
 * environment) with the apply identities, as chant's generated pipelines
 * run them (../ci-identity.ts).
 *
 * Subjects, by forge (terragucci's `identities.ts`, lifted here):
 *
 *   GitHub   repo:ORG/REPO:pull_request, repo:ORG/REPO:environment:NAME,
 *            repo:ORG/REPO:ref:refs/heads/BRANCH; issuer
 *            https://token.actions.githubusercontent.com, or
 *            https://<host>/_services/token on GitHub Enterprise Server. A
 *            github.com repository created, renamed or transferred after
 *            2026-07-15 has repo:ORG@<org id>/REPO@<repo id> there
 *   GitLab   project_path:GROUP/PROJECT:ref_type:branch:ref:BRANCH; a merge
 *            request pipeline's ref is its source branch, so the plan job's
 *            subject is a pattern over every branch. A job in a forge
 *            environment also carries `environment`, `environment_protected`
 *            and `ref_protected`. The issuer is the instance's URL.
 *   Forgejo  repo:<owner>-<owner id>/<repo>-<repo id>:ref:refs/heads/BRANCH,
 *            and :pull_request for a pull request; the issuer is
 *            <origin>/api/actions. No claim tells environments apart.
 */

import { applyEnvironmentName, applyStage } from "../ci-apply-stage";
import type { PipelineCloudIdentity, CloudTradeSpec, IdentityCloud } from "../ci-identity";
import { productStatusContext, resolveProductWords, type CiProductWords, type CiProductWordsInput } from "../ci-product-words";
import type { ForgeKind } from "../pr-forge";

/** What a job's OIDC token says about it. */
export interface JobToken {
  issuer: string;
  /** The `sub` claim. With `pattern`, `*` stands for any text. */
  subject: string;
  pattern: boolean;
  /** Claims besides `sub` and `aud` a trust can check: GitLab's environment claims on a job in a forge environment, and GitHub's `ref` on one, since any branch's workflow can name an environment. */
  claims: Record<string, string>;
  /** Parts of `subject` the contract could not know, written `<name>` (Forgejo's numeric ids before the repository is read). */
  placeholders: string[];
}

export interface ForgeCheckRepository {
  /** Lower-cased, such as `github.com`. */
  host: string;
  /** owner/name, or a GitLab project's full path. */
  path: string;
  defaultBranch: string;
  /**
   * The numeric ids the repository's subjects hold: every Forgejo
   * repository's, and on github.com those of a repository with an immutable
   * subject ({@link GITHUB_IMMUTABLE_SINCE}). `readRepository` (./forge.ts)
   * gives them for no other GitHub repository.
   */
  ownerId?: string;
  repoId?: string;
}

/**
 * The day after which github.com gives a repository it creates, renames or
 * transfers a subject with the owner's and the repository's numeric ids,
 * `repo:<owner>@<owner id>/<repo>@<repo id>:...`. An earlier repository keeps
 * `repo:<owner>/<repo>:...` until it opts in. GitHub Enterprise Server has
 * the earlier form alone.
 */
export const GITHUB_IMMUTABLE_SINCE = "2026-07-15";

/** What a GitHub subject starts with, with the ids when `repo` gives both. */
export function githubSubjectBase(repo: Pick<ForgeCheckRepository, "host" | "path" | "ownerId" | "repoId">): string {
  const [owner, name] = repo.path.split("/");
  return repo.host.toLowerCase() === "github.com" && repo.ownerId && repo.repoId ? `repo:${owner}@${repo.ownerId}/${name}@${repo.repoId}` : `repo:${repo.path}`;
}

export interface JobRunner {
  labels: string[];
  /** A GitHub runner group. */
  group?: string;
}

/** One job of the pipeline and the identities it trades for. */
export interface ForgeCheckJob {
  /** As rows name it, such as `production plan` or `prod/web up`. */
  name: string;
  /** Which of the rule's two identities the job takes. */
  identity: "plan" | "apply";
  token: JobToken;
  /** The job applies a pull request's own environment, with an identity of its own. */
  review?: boolean;
  /** The forge environment the job runs in (GitHub and GitLab). */
  forgeEnvironment?: string;
  runner?: JobRunner;
  aws?: { roles: string[]; audience: string };
  gcp?: { provider: string; audience: string; serviceAccounts?: string[] };
  azure?: { clientIds: string[]; audience: string };
  /** Pulumi Cloud (#4549): the access tokens the job trades for, such as `team:deployers`. */
  pulumi?: { organization: string; tokens: string[]; audience: string; apiUrl?: string };
}

export interface ForgeCheckContract {
  forge: ForgeKind;
  repository: ForgeCheckRepository;
  jobs: ForgeCheckJob[];
  /** Branches the forge should protect. Default: the default branch. */
  protectedBranches?: string[];
  /** Status contexts the default branch should require before a merge, such as `plywood/preview`. Default none. */
  requiredStatuses?: string[];
  /** GitLab: the variables the apply jobs read, each of which should be protected and scoped to their forge environment. */
  gitlabVariables?: string[];
  /**
   * GitLab: the variables no job that runs a merge request's code may get,
   * each of which should be protected and scoped to an environment
   * (../ci-gitlab-secrets.ts). An unset one is left out of the check.
   */
  gitlabSecrets?: string[];
  /** The secrets that start an op runtime's machine, each of which the applying job's environment should hold alone. */
  startSecrets?: StartSecrets[];
}

/** The forge's secrets one applying job starts its machine with (`startCredentialNames`, ../ci-apply-stage.ts), and the environment it runs in. */
export interface StartSecrets {
  names: string[];
  environment: string;
}

/** What the forge's repository read adds to a contract: its default branch, full path and the ids its subjects hold. */
export interface LiveRepository {
  defaultBranch?: string;
  path?: string;
  /** Given only when the repository's subjects hold them ({@link ForgeCheckRepository.ownerId}). */
  ownerId?: string;
  repoId?: string;
  /** github.com: the start of the repository's subjects as GitHub answered it, or why it is not known. */
  subject?: { base: string } | { unknown: string };
  /** github.com: the claim keys of a subject template of the repository's own, which replaces the subjects a contract has. */
  subjectKeys?: string[];
}

/** The token's issuer: GitHub's service for github.com and Enterprise Server's own, GitLab's instance, Forgejo's /api/actions. */
export function issuerOf(forge: ForgeKind, host: string): string {
  if (forge === "github") return host.toLowerCase() === "github.com" ? "https://token.actions.githubusercontent.com" : `https://${host}/_services/token`;
  if (forge === "gitlab") return `https://${host}`;
  return `https://${host}/api/actions`;
}

/** Where a job runs: on a pull request, or on a branch (with its forge environment). */
export type JobEvent = { on: "pull-request" } | { on: "branch"; branch?: string; forgeEnvironment?: string };

/** The token a job presents on `forge` for `repo` when it runs on `event`. */
export function jobToken(forge: ForgeKind, repo: ForgeCheckRepository, event: JobEvent): JobToken {
  const issuer = issuerOf(forge, repo.host);
  const placeholders = [...repo.path.matchAll(/<([^>]+)>/g)].map((m) => m[1]!);
  const branch = event.on === "branch" ? (event.branch ?? repo.defaultBranch) : repo.defaultBranch;
  const env = event.on === "branch" ? event.forgeEnvironment : undefined;
  if (forge === "github") {
    const base = githubSubjectBase(repo);
    const subject = event.on === "pull-request" ? `${base}:pull_request` : env ? `${base}:environment:${env.replaceAll(":", "%3A")}` : `${base}:ref:refs/heads/${branch}`;
    return { issuer, subject, pattern: false, claims: env ? { ref: `refs/heads/${branch}` } : {}, placeholders };
  }
  if (forge === "gitlab") {
    const base = `project_path:${repo.path}:ref_type:branch:ref:`;
    if (event.on === "pull-request") return { issuer, subject: `${base}*`, pattern: true, claims: {}, placeholders };
    const claims: Record<string, string> = env ? { environment: env, environment_protected: "true", ref_protected: "true" } : {};
    return { issuer, subject: `${base}${branch}`, pattern: false, claims, placeholders };
  }
  const slash = repo.path.lastIndexOf("/");
  const owner = repo.path.slice(0, slash);
  const name = repo.path.slice(slash + 1);
  const ids = [...(repo.ownerId ? [] : ["owner-id"]), ...(repo.repoId ? [] : ["repo-id"])];
  const base = `repo:${owner}-${repo.ownerId ?? "<owner-id>"}/${name}-${repo.repoId ?? "<repo-id>"}`;
  const subject = event.on === "pull-request" ? `${base}:pull_request` : `${base}:ref:refs/heads/${branch}`;
  return { issuer, subject, pattern: false, claims: {}, placeholders: [...placeholders, ...ids] };
}

const own = <T>(id: T | undefined, targets: Array<Record<string, unknown>> | undefined, key: string): T[] => {
  const out: T[] = [];
  for (const v of [id, ...(targets ?? []).map((t) => t[key] as T | undefined)]) if (v !== undefined && !out.includes(v)) out.push(v);
  return out;
};

/** A job's identities, per cloud, from one side of a resolved trade. */
export function jobIdentities(spec: CloudTradeSpec): Pick<ForgeCheckJob, IdentityCloud> {
  return {
    ...(spec.aws ? { aws: { roles: own(spec.aws.role, spec.aws.targets, "role"), audience: spec.aws.audience } } : {}),
    ...(spec.gcp ? { gcp: { provider: spec.gcp.provider, audience: spec.gcp.audience, serviceAccounts: own(spec.gcp.serviceAccount, spec.gcp.targets, "serviceAccount") } } : {}),
    ...(spec.azure ? { azure: { clientIds: own(spec.azure.clientId, spec.azure.targets, "clientId"), audience: spec.azure.audience } } : {}),
    ...(spec.pulumi
      ? { pulumi: { organization: spec.pulumi.organization, tokens: own(spec.pulumi.token, spec.pulumi.targets, "token"), audience: spec.pulumi.audience, ...(spec.pulumi.apiUrl ? { apiUrl: spec.pulumi.apiUrl } : {}) } }
      : {}),
  };
}

/** One generated pipeline: an environment, and in a workspace a member, with the trades `resolveCloudIdentity` gives it. */
export interface ContractPipeline {
  /** As rows name its jobs: the environment, or `<member>/<environment>`. */
  name: string;
  identity: PipelineCloudIdentity;
  /** The member, whose status contexts carry its name. */
  member?: string;
  /**
   * The forge environment the apply jobs run in (GitHub and GitLab). Default
   * on GitHub: the one the generated jobs declare, `<product>-apply`.
   */
  forgeEnvironment?: string;
  /** The identities of the pull request environments' jobs, when the pipeline renders them: a role of their own. */
  review?: Partial<PipelineCloudIdentity>;
  /** The forge environment those jobs declare on GitHub. Default `<product>-review`. */
  reviewEnvironment?: string;
  /** The apply jobs' runner. */
  applyRunner?: JobRunner;
}

export interface PipelineContractInput {
  forge: ForgeKind;
  repository: ForgeCheckRepository;
  /** chant's generated pipelines. Empty for a product whose jobs are all its own (`jobs`). */
  pipelines: ContractPipeline[];
  /**
   * Jobs a product builds from its own config (#4966), such as terragucci's
   * per-environment stages, after the pipelines' jobs. They add no status
   * of their own: a product whose jobs are all its own names its
   * `requiredStatuses`.
   */
  jobs?: ForgeCheckJob[];
  /** The product's words: the stage words in job names and the default required statuses. */
  words?: CiProductWordsInput | CiProductWords;
  /** Default: the default branch. */
  protectedBranches?: string[];
  /** Default: each pipeline's plan status, such as `chant/plan` or `plywood/preview/<member>`. */
  requiredStatuses?: string[];
  /**
   * The ref gate's status (#4913), added to the required statuses: the one
   * the generated `ref-gate` job sets when the pipeline renders it
   * (`refGateStatus`, `--ref-gate-status`). Read it with `refGateRulesAt`
   * (`@intentius/chant/ref-gate-rules`): its `status` for the default branch,
   * by default `chant/ref-gate`.
   */
  refGateStatus?: string;
  gitlabVariables?: string[];
  /** GitLab: more secrets beside `CHANT_FORGE_TOKEN`, such as the models' keys ({@link ForgeCheckContract.gitlabSecrets}). */
  gitlabSecrets?: string[];
  /** The secrets that start an op runtime's machine, per applying job. `environment` defaults to `<product>-apply`, the one the generated jobs name. */
  startSecrets?: Array<{ names: string[]; environment?: string }>;
}

/**
 * The contract of chant's generated pull-request pipelines: per pipeline,
 * the plan job (pull request, plan identities), the record job (default
 * branch, plan identities) and the apply job (default branch or its forge
 * environment, apply identities). The apply job's token is the one
 * `applyStage` (../ci-apply-stage.ts) gives the generated job: on GitHub it
 * names an environment, on GitLab and Forgejo it has the apply audience. A
 * Forgejo forge has no environments, so `forgeEnvironment` is left out there. A product's own `jobs` follow
 * them, so the required statuses, the ref gate's status and the protected
 * branches are chant's however the jobs were built (#4966).
 */
export function pipelineContract(input: PipelineContractInput): ForgeCheckContract {
  const words = resolveProductWords(input.words);
  const { forge, repository } = input;
  const jobs: ForgeCheckJob[] = [];
  const statuses: string[] = [];
  // A pull request environment's jobs run on pull_request_target, in the target branch's workflow file; GitLab's in the merge request's pipeline.
  const ofReview = (forgeEnvironment?: string): JobEvent => (forge === "gitlab" ? { on: "pull-request" } : { on: "branch", ...(forgeEnvironment ? { forgeEnvironment } : {}) });
  for (const p of input.pipelines) {
    const stage = applyStage(forge, p.identity.apply, { product: words.product, ...(p.forgeEnvironment ? { environment: { name: p.forgeEnvironment } } : {}) });
    const env = forge === "forgejo" ? undefined : stage.environment?.name;
    jobs.push({ name: `${p.name} ${words.stages.plan}`, identity: "plan", token: jobToken(forge, repository, { on: "pull-request" }), ...jobIdentities(p.identity.plan) });
    jobs.push({ name: `${p.name} ${words.stages.record}`, identity: "plan", token: jobToken(forge, repository, { on: "branch" }), ...jobIdentities(p.identity.plan) });
    jobs.push({
      name: `${p.name} ${words.stages.apply}`,
      identity: "apply",
      token: jobToken(forge, repository, { on: "branch", ...(env ? { forgeEnvironment: env } : {}) }),
      ...(env ? { forgeEnvironment: env } : {}),
      ...(p.applyRunner ? { runner: p.applyRunner } : {}),
      ...jobIdentities(stage.cloud!),
    });
    if (p.review?.plan) {
      jobs.push({ name: `${p.name} review ${words.stages.plan}`, identity: "plan", token: jobToken(forge, repository, ofReview()), ...jobIdentities(p.review.plan) });
    }
    if (p.review?.apply) {
      const review = applyStage(forge, p.review.apply, { product: words.product, review: true, ...(p.reviewEnvironment ? { environment: { name: p.reviewEnvironment } } : {}) });
      const named = forge === "github" ? review.environment?.name : undefined;
      const own = { identity: "apply" as const, review: true, ...jobIdentities(review.cloud!) };
      jobs.push({ name: `${p.name} review ${words.stages.apply}`, ...own, token: jobToken(forge, repository, ofReview(named)), ...(named ? { forgeEnvironment: named } : {}) });
    }
    const ctx = productStatusContext(words, "plan", p.member);
    if (!statuses.includes(ctx)) statuses.push(ctx);
  }
  jobs.push(...(input.jobs ?? []));
  const required = [...(input.requiredStatuses ?? statuses)];
  if (input.refGateStatus && !required.includes(input.refGateStatus)) required.push(input.refGateStatus);
  const starts = (input.startSecrets ?? []).filter((s) => s.names.length > 0).map((s): StartSecrets => ({ names: s.names, environment: s.environment ?? applyEnvironmentName(words.product) }));
  return {
    forge,
    repository,
    jobs,
    ...(starts.length > 0 ? { startSecrets: starts } : {}),
    protectedBranches: input.protectedBranches ?? [repository.defaultBranch],
    requiredStatuses: required,
    ...(input.gitlabVariables ? { gitlabVariables: input.gitlabVariables } : {}),
    ...(input.forge === "gitlab" ? { gitlabSecrets: [...new Set(["CHANT_FORGE_TOKEN", ...(input.gitlabSecrets ?? []), ...starts.flatMap((s) => s.names)])] } : {}),
  };
}
