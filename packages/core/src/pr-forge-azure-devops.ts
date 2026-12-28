/**
 * The Azure DevOps forge client (#5350), apart from ./pr-forge.ts so the
 * bundles that carry that file under a size ceiling (the pull-request loop's,
 * the review agent's) do not grow for it. Importing this module registers the
 * client, so `forgeClient` and `forgeFromEnv` answer for `azure-devops`;
 * chant's CLI imports it.
 */

import {
  detectForge,
  forgeClient,
  forgeFromEnv,
  forgeTargetFromEnv,
  type ForgeKind,
  type ForgeTargetOptions,
  FORGE_STATUS_STATES,
  FORGE_TOKEN_ORDER,
  ForgeApiError,
  ForgeEnvironmentError,
  forgePrincipalOf,
  threadCalls,
  type MergeResult,
  type PrApproverFilter,
  type PrExcludedApprover,
  type ForgeFetch,
  type ForgeStatusState,
  type ForgeTarget,
  type OpenPullRequest,
  type PrApprovalResult,
  type PrForge,
  type PrRequireResult,
  type PullRequest,
  type ReadCommitStatus,
  type Thread,
  type Threads,
} from "./pr-forge";

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : undefined);
const short = (sha: string | undefined): string => (sha ?? "nothing").slice(0, 8);
const pass = (reason: string): PrRequireResult => ({ passed: true, reason });
const refuse = (reason: string, pending = false): PrRequireResult => ({ passed: false, ...(pending ? { pending: true } : {}), reason });
const moved = (what: string, head: string, now: string | undefined): PrRequireResult => refuse(`${what}'s head is ${short(now)}, not ${short(head)}, the commit this job checked out`);
const notCounted = (r: PrRequireResult): PrApprovalResult => ({ ...r, approvers: [], excluded: [] });
const notFound = (err: unknown): boolean => err instanceof ForgeApiError && err.status === 404;
const byNumber = (a: { number: number }, b: { number: number }): number => a.number - b.number;
const hostOf = (url: string | undefined): string | undefined => {
  if (!url) return undefined;
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return undefined;
  }
};

// The approval and merge verdicts as ./pr-forge.ts words them for the other forges.
function excludedWhy(filter: PrApproverFilter | undefined, login: string): string | undefined {
  for (const e of filter?.exclude ?? []) {
    const who = typeof e === "string" ? e : e.login;
    if (who.toLowerCase() === login.toLowerCase()) return typeof e === "string" ? `${login} is excluded` : e.reason;
  }
  return undefined;
}

const MERGE_REFUSED = new Set([405, 406, 409, 422]);
function approvalVerdict(by: string[], not: PrExcludedApprover[], passLine: string, noneLine: string): PrApprovalResult {
  const fields = { approvers: by, excluded: not };
  if (by.length > 0) return { ...pass(`${passLine} by ${by.join(", ")}`), ...fields };
  return { ...refuse(not.length > 0 ? `${noneLine}: ${not.map((n) => n.reason).join("; ")}` : noneLine), ...fields };
}

async function countApprovers(
  approved: readonly string[],
  authors: ReadonlySet<string>,
  filter: PrApproverFilter | undefined,
  rule: (login: string) => Promise<string | undefined>,
): Promise<{ by: string[]; not: PrExcludedApprover[] }> {
  const by: string[] = [];
  const not: PrExcludedApprover[] = [];
  for (const login of approved) {
    const why = authors.has(login) ? `${login} is one of its authors` : (excludedWhy(filter, login) ?? (filter?.forgeRule ? await rule(login) : undefined));
    if (why) not.push({ login, reason: why });
    else by.push(login);
  }
  return { by, not };
}

function refusedMerge(err: unknown): MergeResult {
  if (err instanceof ForgeApiError && MERGE_REFUSED.has(err.status)) {
    let reason = err.detail;
    try {
      const j = JSON.parse(err.detail) as Record<string, unknown>;
      const m = j.message ?? j.error;
      if (typeof m === "string") reason = m;
    } catch {
      /* not JSON: the raw text is the reason */
    }
    return { merged: false, reason: reason.slice(0, 300) || `the forge refused the merge (${err.status})` };
  }
  throw err;
}

/** What Azure DevOps is sent for a status state: `pending`, `succeeded`, `failed` or `error`. */
const AZURE_STATE: Record<ForgeStatusState, string> = { pending: "pending", running: "pending", success: "succeeded", failed: "failed", failure: "failed", canceled: "error", error: "error" };

/** The state Azure DevOps is sent for chant's `state`. */
export function azureStatusState(state: ForgeStatusState): string {
  const mapped = AZURE_STATE[state];
  if (mapped === undefined) throw new Error(`a commit status state is one of ${FORGE_STATUS_STATES.join(", ")}, not ${JSON.stringify(state)}`);
  return mapped;
}

export interface AzureDevOpsForgeOptions {
  /** `$SYSTEM_COLLECTIONURI`: `https://dev.azure.com/<organization>/`, or a server's collection URL. */
  collectionUri: string;
  /** The project's name or id (`$SYSTEM_TEAMPROJECTID`). */
  project: string;
  /** The repository's id (`$BUILD_REPOSITORY_ID`) or name. */
  repository: string;
  /** The job's `System.AccessToken`, or a personal access token, sent as a bearer token. Without one, nothing is sent. */
  token?: string;
  /** Default `dev.azure.com`. */
  host?: string;
  runUrl?: string;
  fetch?: ForgeFetch;
}

/** An Azure DevOps client. */
export type AzureDevOpsForge = PrForge & {
  kind: "azure-devops";
  /**
   * Whether `login` (an identity's unique name) may contribute to the
   * repository: the Contribute bit of its effective permissions on the
   * repository's token, from the identity's access control entries.
   * Undefined when Azure DevOps knows no such identity.
   */
  contributes(login: string): Promise<boolean | undefined>;
  /**
   * The identity the token acts as, from the collection's connection data:
   * its id, and the name chant gives it. A comment that identity wrote
   * carries that name as its author, so the poll tells its own replies apart.
   */
  self(): Promise<{ id: string; login: string } | undefined>;
  /** The raw call, for the comment poll's reads (./pr-forge-reads.ts): `path` from the collection, with the API version added. */
  get(path: string): Promise<unknown>;
  /** Every page of a list that takes `$top` and `$skip`. */
  list(path: string): Promise<unknown[]>;
  /** Any call, with its own API version when the resource is in preview. */
  send(method: string, path: string, body?: unknown, version?: string): Promise<unknown>;
  /** The repository's path under the collection: `/<project>/_apis/git/repositories/<repository>`. */
  repoPath: string;
  /** A comment's author as chant names it: the token's own identity by {@link self}'s name, anyone else by unique name. */
  authorOf(identity: unknown): Promise<string | undefined>;
};

/** The REST version every Azure DevOps call names (#5350). */
export const AZURE_DEVOPS_API_VERSION = "7.1";

/** The Git Repositories security namespace and its Contribute bit (#5350), which a commenter needs for a comment command to run. */
export const AZURE_DEVOPS_GIT_NAMESPACE = "2e9eb7ed-3c0a-47d4-87c1-0ffdd275fd87";
export const AZURE_DEVOPS_CONTRIBUTE = 4;

/** Reviewer votes (#5350): 10 approved, 5 approved with suggestions, -5 waiting for the author, -10 rejected. */
const VOTE_APPROVED = 5;
const VOTE_WAITING = -5;

/** Azure DevOps has no issues chant keeps: its work items are another kind of record. */
const NO_ISSUES = "Azure DevOps keeps no issues chant can track a finding in; give the finding a comment mode, or post it from a GitHub, GitLab or Forgejo repository";

/** The `{ genre, name }` of an Azure DevOps status from chant's context: `chant/plan` is genre `chant`, name `plan`. */
export function azureStatusContext(context: string): { genre?: string; name: string } {
  const i = context.lastIndexOf("/");
  return i > 0 ? { genre: context.slice(0, i), name: context.slice(i + 1) } : { name: context };
}

/** chant's context back from an Azure DevOps status's `{ genre, name }`. */
function contextOfAzure(c: unknown): string | undefined {
  if (!isObject(c)) return undefined;
  const name = str(c.name);
  if (!name) return undefined;
  const genre = str(c.genre);
  return genre ? `${genre}/${name}` : name;
}

const headsRef = (branch: string): string => (branch.startsWith("refs/") ? branch : `refs/heads/${branch}`);
const branchOf = (ref: string | undefined): string | undefined => (ref === undefined ? undefined : ref.replace(/^refs\/heads\//, ""));
const loginOfIdentity = (v: unknown): string | undefined => (isObject(v) ? (str(v.uniqueName) ?? str(v.displayName)) : undefined);

/**
 * An Azure DevOps client for one Azure Repos repository (#5350), REST
 * version {@link AZURE_DEVOPS_API_VERSION}.
 *
 * - The note is a pull request thread: chant keeps the thread whose first
 *   comment carries the marker, and edits that comment. A system thread
 *   (a vote, a push) is never one.
 * - A status is a commit status, `{ genre, name }` from chant's context
 *   ({@link azureStatusContext}), and the same status on each active pull
 *   request whose head is the commit, which a branch policy's status check
 *   reads.
 * - An approval is a reviewer's vote of 10 (approved) or 5 (approved with
 *   suggestions). A vote of -5 or -10 asks for changes. Azure DevOps keeps a
 *   vote across pushes unless the branch policy resets votes on a new push,
 *   so a pipeline that applies on an approval sets that policy.
 * - A reviewer's login is the identity's `uniqueName`.
 * - Azure DevOps has no issues chant keeps: the tracking issue calls throw.
 */
export function azureDevOpsForge(opts: AzureDevOpsForgeOptions): AzureDevOpsForge {
  const host = (opts.host ?? hostOf(opts.collectionUri) ?? "dev.azure.com").toLowerCase();
  const root = opts.collectionUri.replace(/\/+$/, "");
  const fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as ForgeFetch);
  const headers: Record<string, string> = { ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}), Accept: "application/json" };
  const project = encodeURIComponent(opts.project);
  const repo = `/${project}/_apis/git/repositories/${encodeURIComponent(opts.repository)}`;
  const versioned = (path: string, version = AZURE_DEVOPS_API_VERSION): string => `${path}${path.includes("?") ? "&" : "?"}api-version=${version}`;
  const call = async (method: string, path: string, body?: unknown, version?: string): Promise<unknown> => {
    const url = `${root}${versioned(path, version)}`;
    const res = await fetchImpl(url, {
      method,
      headers: { ...headers, ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) throw new ForgeApiError(method, url, res.status, text);
    return text ? JSON.parse(text) : null;
  };
  const values = (v: unknown): unknown[] => (isObject(v) && Array.isArray(v.value) ? v.value : Array.isArray(v) ? v : []);
  /** Every page of a list that takes `$top` and `$skip`. */
  const list = async (path: string): Promise<unknown[]> => {
    const out: unknown[] = [];
    for (let skip = 0; skip < 5000; skip += 100) {
      const page = values(await call("GET", `${path}${path.includes("?") ? "&" : "?"}$top=100&$skip=${skip}`));
      out.push(...page);
      if (page.length < 100) break;
    }
    return out;
  };
  const prPath = (pr: number) => `${repo}/pullRequests/${pr}`;
  let me: Promise<{ id: string; login: string } | undefined> | undefined;
  const self = (): Promise<{ id: string; login: string } | undefined> => {
    me ??= (async () => {
      const url = `${root}/_apis/connectionData`;
      const res = await fetchImpl(url, { method: "GET", headers });
      const text = await res.text();
      if (!res.ok) throw new ForgeApiError("GET", url, res.status, text);
      const data: unknown = text ? JSON.parse(text) : null;
      const user = isObject(data) ? data.authenticatedUser : undefined;
      const id = isObject(user) ? str(user.id) : undefined;
      if (!isObject(user) || !id) return undefined;
      const account = isObject(user.properties) && isObject(user.properties.Account) ? str(user.properties.Account.$value) : undefined;
      return { id, login: account ?? str(user.providerDisplayName) ?? id };
    })();
    return me;
  };
  const authorWith = (mine: { id: string; login: string } | undefined) => (identity: unknown): string | undefined =>
    mine && isObject(identity) && str(identity.id) === mine.id ? mine.login : loginOfIdentity(identity);
  /** The first comment of each thread on `pr` that a person wrote, by thread id. */
  const firstComments = new Map<number, number>();
  const threadOf = (pr: number, mine?: { id: string; login: string }) => (v: unknown): Thread | undefined => {
    if (!isObject(v) || v.isDeleted === true) return undefined;
    const id = num(v.id);
    const first = Array.isArray(v.comments) ? v.comments.find((c) => isObject(c) && c.isDeleted !== true) : undefined;
    if (id === undefined || !isObject(first)) return undefined;
    // A vote, a push or a status change is the forge's own thread.
    if (first.commentType === "system" || first.commentType === 3) return undefined;
    const cid = num(first.id);
    if (cid !== undefined) firstComments.set(id, cid);
    const author = authorWith(mine)(first.author);
    const created = str(first.publishedDate);
    return { id, body: str(first.content) ?? "", ...(author ? { author } : {}), ...(created ? { created } : {}), url: `${root}/${project}/_git/${encodeURIComponent(opts.repository)}/pullrequest/${pr}?discussionId=${id}` };
  };
  const noIssues = async (): Promise<never> => {
    throw new Error(NO_ISSUES);
  };
  const t: Threads = {
    async comments(pr) {
      const mine = await self().catch(() => undefined);
      return values(await call("GET", `${prPath(pr)}/threads`)).map(threadOf(pr, mine)).filter((x): x is Thread => x !== undefined);
    },
    addComment: async (pr, body) => threadOf(pr, await self().catch(() => undefined))(await call("POST", `${prPath(pr)}/threads`, { comments: [{ parentCommentId: 0, content: body, commentType: 1 }], status: 1 })),
    async editComment(pr, id, body) {
      await call("PATCH", `${prPath(pr)}/threads/${id}/comments/${firstComments.get(id) ?? 1}`, { content: body });
      return undefined;
    },
    openIssues: async () => [],
    openIssue: noIssues,
    editIssue: noIssues,
    closeIssue: noIssues,
    addIssueComment: noIssues,
  };
  const getPr = (pr: number): Promise<unknown> => call("GET", prPath(pr));
  const headOf = (v: unknown): string | undefined => (isObject(v) && isObject(v.lastMergeSourceCommit) ? str(v.lastMergeSourceCommit.commitId) : undefined);
  const pull = (v: unknown): PullRequest | undefined => {
    if (!isObject(v)) return undefined;
    const number = num(v.pullRequestId);
    if (number === undefined) return undefined;
    const base = branchOf(str(v.targetRefName));
    return {
      number,
      title: str(v.title) ?? "",
      body: str(v.description) ?? "",
      head: branchOf(str(v.sourceRefName)) ?? "",
      ...(base ? { base } : {}),
      url: `${root}/${project}/_git/${encodeURIComponent(opts.repository)}/pullrequest/${number}`,
    };
  };
  const statusBody = (state: ForgeStatusState, context: string, description: string, url?: string): Record<string, unknown> => ({
    state: azureStatusState(state),
    description,
    ...(url ? { targetUrl: url } : {}),
    context: azureStatusContext(context),
  });
  const reviewersOf = async (pr: number): Promise<Array<{ login: string; vote: number }>> =>
    values(await call("GET", `${prPath(pr)}/reviewers`))
      .filter((r): r is Record<string, unknown> => isObject(r) && r.isContainer !== true)
      .map((r) => ({ login: loginOfIdentity(r) ?? "", vote: num(r.vote) ?? (typeof r.vote === "number" ? r.vote : 0) }))
      .filter((r) => r.login !== "");
  const authorsOf = async (pr: number): Promise<string[]> => {
    const logins = new Set<string>();
    const opened = await getPr(pr);
    const by = isObject(opened) ? loginOfIdentity(opened.createdBy) : undefined;
    if (by) logins.add(by);
    for (const c of values(await call("GET", `${prPath(pr)}/commits`))) {
      if (!isObject(c)) continue;
      for (const who of [c.author, c.committer]) {
        const email = isObject(who) ? str(who.email) : undefined;
        if (email) logins.add(email.toLowerCase());
      }
    }
    return [...logins].sort();
  };
  const activePulls = (filter = ""): Promise<unknown[]> => list(`${repo}/pullrequests?searchCriteria.status=active${filter}`);
  const fromHere = (v: unknown): boolean => isObject(v) && !isObject(v.forkSource);
  const canContribute = async (login: string): Promise<boolean | undefined> => {
    const ident = await fetchImpl(`${identitiesBase(root)}/_apis/identities?searchFilter=General&filterValue=${encodeURIComponent(login)}&queryMembership=None&api-version=${AZURE_DEVOPS_API_VERSION}`, { method: "GET", headers });
    const text = await ident.text();
    if (!ident.ok) throw new ForgeApiError("GET", "identities", ident.status, text);
    const found = values(text ? JSON.parse(text) : null).find((i) => isObject(i) && str(i.descriptor) !== undefined);
    const descriptor = isObject(found) ? str(found.descriptor) : undefined;
    if (!descriptor) return undefined;
    const repoInfo = await call("GET", repo);
    const projectId = isObject(repoInfo) && isObject(repoInfo.project) ? str(repoInfo.project.id) : undefined;
    const repoId = isObject(repoInfo) ? str(repoInfo.id) : undefined;
    if (!projectId || !repoId) return undefined;
    const acl = await call("GET", `/_apis/accesscontrollists/${AZURE_DEVOPS_GIT_NAMESPACE}?token=${encodeURIComponent(`repoV2/${projectId}/${repoId}`)}&descriptors=${encodeURIComponent(descriptor)}&includeExtendedInfo=true`);
    for (const a of values(acl)) {
      const aces = isObject(a) && isObject(a.acesDictionary) ? Object.values(a.acesDictionary) : [];
      for (const ace of aces) {
        const info = isObject(ace) && isObject(ace.extendedInfo) ? ace.extendedInfo : undefined;
        const allow = (info ? num(info.effectiveAllow) : undefined) ?? (isObject(ace) ? num(ace.allow) : undefined) ?? 0;
        const deny = (info ? num(info.effectiveDeny) : undefined) ?? (isObject(ace) ? num(ace.deny) : undefined) ?? 0;
        if ((deny & AZURE_DEVOPS_CONTRIBUTE) !== 0) return false;
        if ((allow & AZURE_DEVOPS_CONTRIBUTE) !== 0) return true;
      }
    }
    return false;
  };
  const defaultBranch = async (): Promise<string> => {
    const got = await call("GET", repo);
    return branchOf(isObject(got) ? str(got.defaultBranch) : undefined) ?? "main";
  };
  return {
    kind: "azure-devops",
    host,
    contributes: canContribute,
    self,
    get: (path) => call("GET", path),
    list,
    send: call,
    repoPath: repo,
    authorOf: async (identity) => authorWith(await self().catch(() => undefined))(identity),
    ...(opts.runUrl ? { runUrl: opts.runUrl } : {}),
    principalOf: (login) => forgePrincipalOf("azure-devops", host, login),
    ...threadCalls(t),
    trackIssue: noIssues,
    findIssue: noIssues,
    findIssues: noIssues,
    upsertIssue: noIssues,
    addIssueComment: noIssues,
    async setStatus(sha, status) {
      const body = statusBody(status.state, status.context, status.description, status.url);
      await call("POST", `${repo}/commits/${sha}/statuses`, body);
      // A branch policy's status check reads the pull request's own statuses.
      for (const p of await activePulls()) {
        const id = isObject(p) ? num(p.pullRequestId) : undefined;
        if (id !== undefined && headOf(p) === sha) await call("POST", `${prPath(id)}/statuses`, body);
      }
    },
    async approvers(pr) {
      return (await reviewersOf(pr)).filter((r) => r.vote >= VOTE_APPROVED).map((r) => r.login).sort();
    },
    authors: authorsOf,
    async prApproved(pr, head, approvers) {
      const got = await getPr(pr);
      const at = headOf(got);
      if (at !== head) return notCounted(moved(`pull request ${pr}`, head, at));
      const reviewers = await reviewersOf(pr);
      const changes = reviewers.filter((r) => r.vote <= VOTE_WAITING).map((r) => r.login).sort();
      if (changes.length > 0) return notCounted(refuse(`${changes.join(", ")} asked for changes`));
      const authors = new Set(await authorsOf(pr));
      const approved = reviewers.filter((r) => r.vote >= VOTE_APPROVED).map((r) => r.login).sort();
      const rule = async (login: string): Promise<string | undefined> => {
        try {
          return (await canContribute(login)) ? undefined : `${login} may not contribute to the repository`;
        } catch (err) {
          return `could not read ${login}'s access (${err instanceof Error ? err.message : String(err)})`;
        }
      };
      const { by, not } = await countApprovers(approved, authors, approvers, rule);
      return approvalVerdict(by, not, `approved at ${short(head)}`, `no reviewer other than its authors approved it at ${short(head)}`);
    },
    async prMergeable(pr, head) {
      const got = await getPr(pr);
      const at = headOf(got);
      if (at !== head) return moved(`pull request ${pr}`, head, at);
      const m = isObject(got) ? got : {};
      const into = branchOf(str(m.targetRefName)) ?? "its target branch";
      if (m.isDraft === true) return refuse("it is a draft");
      const status = str(m.mergeStatus) ?? "";
      if (status === "conflicts") return refuse(`Azure DevOps reports conflicts with ${into}`);
      if (status === "queued" || status === "notSet" || status === "") return refuse("Azure DevOps has not worked out yet whether it can merge", true);
      if (status !== "succeeded") return refuse(`Azure DevOps says ${status} about merging it`);
      return pass(`it merges into ${into} as it stands`);
    },
    async pullRequestOpen(pr) {
      try {
        const got = await getPr(pr);
        return isObject(got) && got.status === "active";
      } catch (err) {
        if (notFound(err)) return false;
        throw err;
      }
    },
    async pullRequestState(pr) {
      const p = await getPr(pr);
      if (!isObject(p)) return "open";
      return p.status === "completed" ? "merged" : p.status === "abandoned" ? "closed" : "open";
    },
    async pullRequestHead(pr) {
      let got: unknown;
      try {
        got = await getPr(pr);
      } catch (err) {
        if (notFound(err)) return undefined;
        throw err;
      }
      const sha = headOf(got);
      const branch = isObject(got) ? branchOf(str(got.sourceRefName)) : undefined;
      if (!sha || !branch || !isObject(got)) return undefined;
      return { sha, branch, open: got.status === "active", sameRepo: fromHere(got) };
    },
    async pullRequestFor(sha) {
      const got = await call("POST", `${repo}/pullrequestquery`, { queries: [{ type: "lastMergeCommit", items: [sha] }] });
      const results = isObject(got) && Array.isArray(got.results) ? got.results : [];
      const found = isObject(results[0]) ? results[0][sha] : undefined;
      const pick = (Array.isArray(found) ? found : []).find((p) => isObject(p) && p.status === "completed");
      return isObject(pick) ? (num(pick.pullRequestId) ?? null) : null;
    },
    async openPullRequest(spec) {
      const base = spec.base ?? (await defaultBranch());
      const made = await call("POST", `${repo}/pullrequests`, { sourceRefName: headsRef(spec.head), targetRefName: headsRef(base), title: spec.title, description: spec.body, ...(spec.draft ? { isDraft: true } : {}) });
      return pull(made) ?? { number: 0, title: spec.title, body: spec.body, head: spec.head, base };
    },
    async findPullRequest(head) {
      const open = (await activePulls(`&searchCriteria.sourceRefName=${encodeURIComponent(headsRef(head))}`)).filter(fromHere);
      return open.map(pull).filter((p): p is PullRequest => p !== undefined).sort(byNumber)[0];
    },
    async openPullRequests(base) {
      const out: OpenPullRequest[] = [];
      for (const v of await activePulls(`&searchCriteria.targetRefName=${encodeURIComponent(headsRef(base))}`)) {
        if (!isObject(v)) continue;
        const number = num(v.pullRequestId);
        const head = branchOf(str(v.sourceRefName));
        const headSha = headOf(v);
        if (number === undefined || !head || !headSha || branchOf(str(v.targetRefName)) !== base) continue;
        const baseSha = isObject(v.lastMergeTargetCommit) ? str(v.lastMergeTargetCommit.commitId) : undefined;
        const author = loginOfIdentity(v.createdBy);
        out.push({ number, head, headSha, base, ...(baseSha ? { baseSha } : {}), ...(author ? { author } : {}), fork: !fromHere(v) });
      }
      return out.sort(byNumber);
    },
    async branchHead(branch) {
      const refs = values(await call("GET", `${repo}/refs?filter=${encodeURIComponent(`heads/${branch}`)}`));
      const exact = refs.find((r) => isObject(r) && r.name === headsRef(branch));
      return isObject(exact) ? str(exact.objectId) : undefined;
    },
    defaultBranch,
    async commitStatuses(sha) {
      const out: ReadCommitStatus[] = [];
      const seen = new Set<string>();
      // Newest first, as Azure DevOps lists them.
      for (const st of values(await call("GET", `${repo}/commits/${sha}/statuses?latestOnly=true`))) {
        if (!isObject(st)) continue;
        const context = contextOfAzure(st.context);
        if (!context || seen.has(context)) continue;
        seen.add(context);
        const description = str(st.description);
        const targetUrl = str(st.targetUrl);
        out.push({ context, state: str(st.state) ?? "", ...(description ? { description } : {}), ...(targetUrl ? { targetUrl } : {}) });
      }
      return out;
    },
    async editPullRequest(pr, change) {
      return pull(await call("PATCH", prPath(pr), { ...(change.title !== undefined ? { title: change.title } : {}), ...(change.body !== undefined ? { description: change.body } : {}) }));
    },
    async addLabels(pr, labels) {
      for (const name of labels) await call("POST", `${prPath(pr)}/labels`, { name });
    },
    async labels(pr) {
      return values(await call("GET", `${prPath(pr)}/labels`)).map((l) => (isObject(l) ? str(l.name) : undefined)).filter((n): n is string => n !== undefined);
    },
    async mergePullRequest(pr, m) {
      const strategy = { merge: "noFastForward", squash: "squash", rebase: "rebase" }[m.method ?? "merge"];
      const text = m.title !== undefined ? (m.message ? `${m.title}\n\n${m.message}` : m.title) : m.message;
      let res: unknown;
      try {
        res = await call("PATCH", prPath(pr), {
          status: "completed",
          lastMergeSourceCommit: { commitId: m.sha },
          completionOptions: { mergeStrategy: strategy, ...(m.deleteBranch ? { deleteSourceBranch: true } : {}), ...(text !== undefined ? { mergeCommitMessage: text } : {}) },
        });
      } catch (err) {
        return refusedMerge(err);
      }
      if (isObject(res) && res.status === "completed") {
        const sha = isObject(res.lastMergeCommit) ? str(res.lastMergeCommit.commitId) : undefined;
        return { merged: true, ...(sha ? { sha } : {}) };
      }
      return { merged: false, reason: "Azure DevOps queued the completion and has not merged it yet" };
    },
  };
}

/** Where an Azure DevOps organization answers identity reads: `vssps.dev.azure.com/<org>` for `dev.azure.com/<org>`, the collection itself on a server. */
function identitiesBase(collection: string): string {
  const m = /^https:\/\/dev\.azure\.com\/([^/]+)/i.exec(collection);
  return m ? `https://vssps.dev.azure.com/${m[1]}` : collection.replace(/\/+$/, "");
}



/**
 * An Azure Pipelines job on an Azure Repos repository (#5350): the
 * collection URI, the project and the repository's id, from the predefined
 * variables a script step sees (`SYSTEM_COLLECTIONURI`,
 * `SYSTEM_TEAMPROJECTID` or `SYSTEM_TEAMPROJECT`, `BUILD_REPOSITORY_ID`),
 * when `BUILD_REPOSITORY_PROVIDER` is `TfsGit`. A pipeline that builds a
 * GitHub repository is not one: its forge is GitHub. Undefined outside one.
 */
export function azurePipelinesRepoOf(env: Record<string, string | undefined> = process.env): { collectionUri: string; project: string; repository: string } | undefined {
  if (env.BUILD_REPOSITORY_PROVIDER?.trim() !== "TfsGit") return undefined;
  const collectionUri = (env.SYSTEM_COLLECTIONURI ?? env.SYSTEM_TEAMFOUNDATIONCOLLECTIONURI)?.trim();
  const project = (env.SYSTEM_TEAMPROJECTID ?? env.SYSTEM_TEAMPROJECT)?.trim();
  const repository = env.BUILD_REPOSITORY_ID?.trim();
  if (!collectionUri || !project || !repository) return undefined;
  return { collectionUri, project, repository };
}

/** The client for an Azure DevOps target: `<project>/<repository>` under the collection. */
export function azureForgeClient(target: ForgeTarget, fetchImpl?: ForgeFetch): AzureDevOpsForge {
  const cut = target.repo.lastIndexOf("/");
  if (cut <= 0) throw new Error(`an Azure DevOps target names its repository as <project>/<repository>, not ${JSON.stringify(target.repo)}`);
  return azureDevOpsForge({ collectionUri: target.apiBase, project: target.repo.slice(0, cut), repository: target.repo.slice(cut + 1), token: target.token, host: target.host, ...(target.runUrl ? { runUrl: target.runUrl } : {}), ...(fetchImpl ? { fetch: fetchImpl } : {}) });
}

/**
 * Where an Azure Pipelines job posts (#5350): the collection, the project
 * and repository ids, the pull request and its source commit in a build
 * validation run (else `BUILD_SOURCEVERSION`), the run's results page, and
 * the token in {@link FORGE_TOKEN_ORDER}'s Azure DevOps row.
 */
export function azureForgeTarget(env: Record<string, string | undefined> = process.env, opts: ForgeTargetOptions = {}): ForgeTarget {
  const kind = "azure-devops" as const;
  const pick = (...names: string[]): string | undefined => names.map((n) => env[n]?.trim()).find((v) => v !== undefined && v !== "");
  const names = opts.tokenEnv ? [opts.tokenEnv] : FORGE_TOKEN_ORDER[kind];
  const tokenSource = names.find((n) => env[n]?.trim());
  const token = tokenSource ? env[tokenSource]!.trim() : undefined;
  const missing: string[] = [];
  const tokenMissing = `a token (${names.join(", ")})`;
  const requirePr = opts.requirePr === true;
  const at = azurePipelinesRepoOf({ ...env, BUILD_REPOSITORY_PROVIDER: "TfsGit" });
  const pr = num(pick("SYSTEM_PULLREQUEST_PULLREQUESTID"));
  if (!pick("SYSTEM_COLLECTIONURI", "SYSTEM_TEAMFOUNDATIONCOLLECTIONURI")) missing.push("SYSTEM_COLLECTIONURI");
  if (!pick("SYSTEM_TEAMPROJECTID", "SYSTEM_TEAMPROJECT")) missing.push("SYSTEM_TEAMPROJECTID");
  if (!pick("BUILD_REPOSITORY_ID")) missing.push("BUILD_REPOSITORY_ID");
  if (requirePr && !pr) missing.push("SYSTEM_PULLREQUEST_PULLREQUESTID (a build validation run)");
  if (!token) missing.push(`${tokenMissing}; map it into the step with SYSTEM_ACCESSTOKEN: $(System.AccessToken)`);
  if (missing.length > 0 || !at) throw new ForgeEnvironmentError(kind, missing);
  const collection = at.collectionUri.replace(/\/+$/, "");
  const sha = pick("SYSTEM_PULLREQUEST_SOURCECOMMITID", "BUILD_SOURCEVERSION");
  const buildId = pick("BUILD_BUILDID");
  const runUrl = buildId ? `${collection}/${encodeURIComponent(pick("SYSTEM_TEAMPROJECT") ?? at.project)}/_build/results?buildId=${buildId}` : undefined;
  return {
    kind,
    apiBase: collection,
    repo: `${at.project}/${at.repository}`,
    host: hostOf(collection) ?? "dev.azure.com",
    token: token!,
    tokenSource: tokenSource!,
    ...(pr ? { pr } : {}),
    ...(sha ? { sha } : {}),
    ...(runUrl ? { runUrl } : {}),
  };
}

/** {@link forgeFromEnv} for every forge, Azure DevOps among them. */
export function forgeFromAnyEnv(kind: ForgeKind, env: Record<string, string | undefined> = process.env, fetchImpl?: ForgeFetch): PrForge {
  return kind === "azure-devops" ? azureForgeClient(azureForgeTarget(env, { kind }), fetchImpl) : forgeFromEnv(kind, env, fetchImpl);
}

/** {@link forgeTargetFromEnv} for every forge, Azure DevOps among them. */
export function forgeTargetFromAnyEnv(env: Record<string, string | undefined> = process.env, opts: ForgeTargetOptions = {}): ForgeTarget {
  return (opts.kind ?? detectAnyForge(env)) === "azure-devops" ? azureForgeTarget(env, opts) : forgeTargetFromEnv(env, opts);
}

/** {@link forgeClient} for every forge, Azure DevOps among them. */
export function forgeClientOfAny(target: ForgeTarget, fetchImpl?: ForgeFetch): PrForge {
  return target.kind === "azure-devops" ? azureForgeClient(target, fetchImpl) : forgeClient(target, fetchImpl);
}

/** {@link detectForge}, and Azure Pipelines building an Azure Repos repository. */
export function detectAnyForge(env: Record<string, string | undefined> = process.env): ForgeKind | undefined {
  if (env.GITLAB_CI === "true" || env.GITLAB_CI === "1") return "gitlab";
  return azurePipelinesRepoOf(env) ? "azure-devops" : detectForge(env);
}
