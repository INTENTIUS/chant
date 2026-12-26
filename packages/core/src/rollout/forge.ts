/**
 * What a rollout asks a project's forge: the newest pull request from a
 * wave's branch in any state, opening one, the checks on the commit a merge
 * made, and who skipped a soak.
 */
import { activeProductWords, type CiProductWords } from "../ci-product-words";
import { forgeClient, type ForgeFetch, type ForgeTarget } from "../pr-forge";
import { forgeReadsFor } from "../pr-forge-reads";

export interface WavePullRequest {
  url: string;
  state: "open" | "merged" | "closed";
  body: string;
  /** The commit the merge made on the base branch, once merged. */
  mergeCommit?: string;
  /** Once merged: when the pull request last changed (ISO 8601), which the soak counts from. */
  mergedAt?: string;
}

/** A person's `/<product> skip-soak` on a wave's pull request. */
export interface SoakSkip {
  by: string;
  url?: string;
}

/** A pull request from a rollout's branch, as the list of the repository's pull requests gives it. */
export interface ListedPullRequest {
  branch: string;
  url: string;
  title: string;
  state: "open" | "merged" | "closed";
  body: string;
}

export interface CommitCheck {
  name: string;
  state: "success" | "pending" | "failure";
}

export interface RolloutForge {
  /** The default branch, which every wave's pull request targets. */
  defaultBranch(): Promise<string>;
  /** The newest pull request whose head is `branch`, in any state, or null. */
  findPullRequest(branch: string): Promise<WavePullRequest | null>;
  /** Open a pull request, or return the open one from `head`, and give its URL. */
  createPullRequest(pr: { base: string; head: string; title: string; body: string }): Promise<string>;
  /** Every check on a commit, the newest of each name. */
  commitChecks(sha: string): Promise<CommitCheck[]>;
  /** The pull requests in any state whose branch starts with `prefix`, newest update first. */
  listPullRequests(prefix: string): Promise<ListedPullRequest[]>;
  /** The open drift issue, for a soak that checks drift. */
  openDriftIssue?(): Promise<{ url: string; body: string } | undefined>;
  /** Who skipped the soak on the newest pull request from `branch`, oldest first. */
  soakSkips?(branch: string): Promise<SoakSkip[]>;
}

/** How many pull requests a list reads, newest update first: a wave that merged since the last run is among them. */
const LIST_LIMIT = 500;

/** Permissions that may skip a soak: the ones that may push to the repository. */
const MAY_SKIP = new Set(["admin", "owner", "maintain", "write", "developer", "maintainer"]);

const DONE_WELL = new Set(["success", "neutral", "skipped"]);
const DONE_BADLY = new Set(["failure", "failed", "error", "cancelled", "canceled", "timed_out", "action_required", "startup_failure", "stale", "warning"]);
const checkState = (s: string | undefined): CommitCheck["state"] => (DONE_WELL.has(s ?? "") ? "success" : DONE_BADLY.has(s ?? "") ? "failure" : "pending");

/** The comment that skips a soak, in the product's name. */
export const skipSoakCommand = (words: Pick<CiProductWords, "product"> = activeProductWords()): string => `/${words.product} skip-soak`;

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface RolloutForgeOptions {
  fetch?: ForgeFetch;
  words?: CiProductWords;
  /** Narrows who may skip a soak beyond write access, such as a product's own list for the command. A refusal's reason is logged. */
  maySkip?: (login: string) => Promise<{ ok: true } | { ok: false; reason: string }>;
  /** The marker of the drift issue, where the product keeps one. */
  driftMarker?: string;
  log?: (line: string) => void;
}

/** A project's forge, through chant's client and reads. */
export function rolloutForge(target: ForgeTarget, options: RolloutForgeOptions = {}): RolloutForge {
  const words = options.words ?? activeProductWords();
  const client = forgeClient(target, options.fetch);
  const reads = forgeReadsFor(target, options.fetch);
  const log = options.log ?? ((l: string) => console.error(l));
  const newest = async (branch: string) => (await reads.pullRequestsFrom(branch, { limit: LIST_LIMIT }))[0];
  const marker = options.driftMarker;
  return {
    defaultBranch: async () => (await client.defaultBranch?.()) ?? "main",

    async findPullRequest(branch) {
      const pr = await newest(branch);
      if (!pr) return null;
      return { url: pr.url ?? "", state: pr.state, body: pr.body, ...(pr.mergeCommit ? { mergeCommit: pr.mergeCommit } : {}), ...(pr.state === "merged" && pr.updated ? { mergedAt: pr.updated } : {}) };
    },

    async createPullRequest(pr) {
      const open = await client.findPullRequest(pr.head);
      return (open ?? (await client.openPullRequest(pr))).url ?? "";
    },

    async commitChecks(sha) {
      const runs = (await reads.checkRuns(sha)).map((r): CommitCheck => ({ name: r.name, state: r.status !== "completed" ? "pending" : DONE_WELL.has(r.conclusion ?? "") ? "success" : "failure" }));
      const statuses = (await client.commitStatuses?.(sha)) ?? [];
      return [...runs, ...statuses.map((s): CommitCheck => ({ name: s.context, state: checkState(s.state) }))];
    },

    async listPullRequests(prefix) {
      const listed = await reads.pullRequestsFrom(prefix, { prefix: true, limit: LIST_LIMIT });
      return listed.map((pr) => ({ branch: pr.head, url: pr.url ?? "", title: pr.title, state: pr.state, body: pr.body }));
    },

    ...(marker !== undefined
      ? {
          async openDriftIssue() {
            const issue = await client.findIssue(marker, { match: "anywhere" });
            return issue ? { url: issue.url ?? "", body: issue.body } : undefined;
          },
        }
      : {}),

    async soakSkips(branch) {
      const pr = await newest(branch);
      if (!pr) return [];
      const command = new RegExp(`^\\s*${escaped(skipSoakCommand(words)).replace(" ", "\\s+")}\\s*$`, "m");
      const out: SoakSkip[] = [];
      const may = new Map<string, boolean>();
      for (const note of await reads.pullRequestNotes(pr.number)) {
        if (note.system || !note.author || !command.test(note.body)) continue;
        // GitLab lets a maintainer edit another person's note, and the author stays: an edited note says nobody.
        if (note.updated !== undefined && note.created !== undefined && note.updated !== note.created) {
          log(`the skip-soak note under ${note.author}'s name was edited after it was posted, so it is not counted; post a new one`);
          continue;
        }
        if (!may.has(note.author)) {
          let ok = MAY_SKIP.has((await reads.permission(note.author)) ?? "");
          if (ok && options.maySkip) {
            const listed = await options.maySkip(note.author);
            if (!listed.ok) log(`skip-soak by ${note.author} is not counted: ${listed.reason}`);
            ok = listed.ok;
          }
          may.set(note.author, ok);
        }
        if (may.get(note.author)) out.push({ by: note.author, ...(pr.url ? { url: pr.url } : {}) });
      }
      return out;
    },
  };
}

/**
 * Whether a root has applied on a merge commit. A check of its own,
 * `<apply>/<root>`, decides when there is one. Otherwise the
 * `<product>/<apply>` status the apply jobs write decides, since it turns
 * success only once the last wave has applied. Without it every apply job
 * counts: `<apply>` or `<apply>-wave-<n>`, which Forgejo reports as
 * `<workflow> / <job> (push)`. `<apply>` is the product's word for the
 * stage, such as `up`.
 */
export function appliedState(checks: readonly CommitCheck[], root: string, words: Pick<CiProductWords, "product" | "stages"> = activeProductWords()): CommitCheck["state"] {
  const apply = words.stages.apply;
  const own = checks.find((c) => c.name === `${apply}/${root}`) ?? checks.find((c) => c.name === `${words.product}/${apply}`);
  if (own) return own.state;
  const job = new RegExp(`(^|/ )${escaped(apply)}(-wave-\\d+)?( \\(|$)`);
  const jobs = checks.filter((c) => job.test(c.name));
  if (jobs.some((j) => j.state === "failure")) return "failure";
  return jobs.length === 0 || jobs.some((j) => j.state === "pending") ? "pending" : "success";
}
