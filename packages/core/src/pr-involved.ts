/**
 * Who took part in a pull request: its author, each commit's author and
 * committer, and the accounts that pushed those commits. An approval by any
 * of them is their own.
 *
 * A commit's author and committer are fields the person who pushes it
 * chooses. The forge itself records who pushed: GitHub in the repository's
 * activity, Forgejo in its activity feed, GitLab in the source project's push
 * events. Where the forge does not say, a commit it ties to no account
 * leaves the list open, and `blocked` says so: no approval counts then.
 *
 * Apart from ./pr-forge.ts, so the note and report scripts a product bundles
 * do not carry it.
 */
import type { PrForge } from "./pr-forge";

export interface PrInvolved {
  /** The logins, sorted, without repeats. */
  logins: string[];
  /** Why the list may miss someone. */
  blocked?: string;
}

/** One push to a branch: who pushed, and the commits it moved the branch from and to. */
interface BranchPush {
  who: string;
  before?: string;
  after: string;
}

interface Read {
  people: Set<string>;
  /** The pull request's commits, and the ones with a person the forge ties to no account. */
  commits: Set<string>;
  unresolved: Set<string>;
  head?: string;
  blocked?: string;
  pushes: () => Promise<BranchPush[]>;
}

/** How many pages of a feed that covers the whole repository are read to find one branch's pushes. */
const FEED_PAGES = 10;

/** How many commits GitHub lists for a pull request. */
const GITHUB_COMMITS = 250;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);
const at = (v: unknown, ...keys: string[]): unknown => keys.reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), v);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

interface Api {
  get(path: string): Promise<unknown>;
  repo: string;
}

/** Every page of a list, up to `pages`. A page shorter than `size` is the last. */
async function paged(api: Api, path: string, size: number, sized: (page: number) => string, pages = 100): Promise<unknown[]> {
  const out: unknown[] = [];
  for (let page = 1; page <= pages; page++) {
    const got = list(await api.get(`${path}${path.includes("?") ? "&" : "?"}${sized(page)}`));
    out.push(...got);
    if (got.length < size) break;
  }
  return out;
}

const push = (who: unknown, before: unknown, after: unknown): BranchPush[] => {
  const [w, b, a] = [str(who), str(before), str(after)];
  return w && a ? [{ who: w, after: a, ...(b ? { before: b } : {}) }] : [];
};

async function readGithubShaped(api: Api, kind: "github" | "forgejo", pr: number): Promise<Read> {
  const size = kind === "github" ? 100 : 50;
  const sized = (page: number) => (kind === "github" ? `per_page=100&page=${page}` : `limit=50&page=${page}`);
  const opened = await api.get(`${api.repo}/pulls/${pr}`);
  const people = new Set<string>();
  const add = (v: unknown): boolean => {
    const login = str(at(v, "login"));
    if (login) people.add(login);
    return login !== undefined;
  };
  add(at(opened, "user"));
  const commits = new Set<string>();
  const unresolved = new Set<string>();
  const listed = await paged(api, `${api.repo}/pulls/${pr}/commits`, size, sized);
  for (const c of listed) {
    const sha = str(at(c, "sha"));
    if (sha) commits.add(sha);
    const known = [add(at(c, "author")), add(at(c, "committer"))];
    if (known.includes(false)) unresolved.add(sha ?? "a commit");
  }
  const head = str(at(opened, "head", "sha"));
  const branch = str(at(opened, "head", "ref"));
  const full = str(at(opened, "head", "repo", "full_name"));
  const from = full ? `/repos/${full}` : api.repo;
  const pushes = async (): Promise<BranchPush[]> => {
    if (!branch) return [];
    if (kind === "github") {
      return list(await api.get(`${from}/activity?ref=${encodeURIComponent(`refs/heads/${branch}`)}&per_page=100`)).flatMap((a) => push(at(a, "actor", "login"), at(a, "before"), at(a, "after")));
    }
    return (await paged(api, `${from}/activities/feeds`, size, sized, FEED_PAGES)).flatMap((a) => {
      const ref = at(a, "ref_name");
      if (at(a, "op_type") !== "commit_repo" || (ref !== branch && ref !== `refs/heads/${branch}`)) return [];
      let content: unknown;
      try {
        content = JSON.parse(str(at(a, "content")) ?? "");
      } catch {
        return [];
      }
      // The compare URL ends in <before>...<after>.
      const before = /([0-9a-f]{40,64})\.\.\.[0-9a-f]{40,64}$/.exec(str(at(content, "CompareURL")) ?? "")?.[1];
      return push(at(a, "act_user", "login"), before, at(content, "HeadCommit", "Sha1"));
    });
  };
  // A longer pull request can hold an author nobody sees.
  const blocked = kind === "github" && listed.length >= GITHUB_COMMITS && !(head && commits.has(head)) ? "it has more commits than GitHub lists, so not every author is known" : undefined;
  return { people, commits, unresolved, pushes, ...(head ? { head } : {}), ...(blocked ? { blocked } : {}) };
}

async function readGitlab(api: Api, mr: number): Promise<Read> {
  const sized = (page: number) => `per_page=100&page=${page}`;
  const merge = await api.get(`${api.repo}/merge_requests/${mr}`);
  const people = new Set<string>();
  const author = str(at(merge, "author", "username"));
  if (author) people.add(author);
  const commits = new Set<string>();
  const unresolved = new Set<string>();
  const emails = new Map<string, Set<string>>();
  for (const c of await paged(api, `${api.repo}/merge_requests/${mr}/commits`, 100, sized)) {
    const sha = str(at(c, "id"));
    if (sha) commits.add(sha);
    for (const field of ["author_email", "committer_email"]) {
      const email = str(at(c, field))?.toLowerCase();
      if (email) emails.set(email, (emails.get(email) ?? new Set()).add(sha ?? "a commit"));
    }
  }
  for (const [email, shas] of emails) {
    const found = list(await api.get(`/users?search=${encodeURIComponent(email)}`)).flatMap((u) => str(at(u, "username")) ?? []);
    for (const login of found) people.add(login);
    if (found.length === 0) for (const sha of shas) unresolved.add(sha);
  }
  const head = str(at(merge, "sha"));
  const branch = str(at(merge, "source_branch"));
  const source = at(merge, "source_project_id");
  const from = typeof source === "number" ? `/projects/${source}` : api.repo;
  const pushes = async (): Promise<BranchPush[]> =>
    branch
      ? (await paged(api, `${from}/events?action=pushed`, 100, sized, FEED_PAGES)).flatMap((e) =>
          at(e, "push_data", "ref") === branch ? push(at(e, "author_username") ?? at(e, "author", "username"), at(e, "push_data", "commit_from"), at(e, "push_data", "commit_to")) : [],
        )
      : [];
  return { people, commits, unresolved, pushes, ...(head ? { head } : {}) };
}

/**
 * Who took part in pull request `pr`. The pushes are followed back from its
 * head until one that started outside the pull request; a missing one leaves
 * the pusher unknown. A client with no {@link PrForge.api} gives its
 * {@link PrForge.authors}.
 */
export async function pullRequestInvolved(forge: Pick<PrForge, "kind"> & Partial<Pick<PrForge, "authors" | "api" | "repo">>, pr: number): Promise<PrInvolved> {
  const { kind, repo } = forge;
  if (!forge.api || !repo || (kind !== "github" && kind !== "forgejo" && kind !== "gitlab")) return { logins: [...((await forge.authors?.(pr)) ?? [])].sort() };
  const call = forge.api;
  const api: Api = { get: (path) => call.call("GET", path), repo };
  const read = kind === "gitlab" ? await readGitlab(api, pr) : await readGithubShaped(api, kind, pr);
  const { people, commits, unresolved, head } = read;
  let known = false;
  let why = "";
  try {
    const all = await read.pushes();
    for (const p of all) if (p.after === head || commits.has(p.after)) people.add(p.who);
    const seen = new Set<string>();
    for (let sha = head; sha && !seen.has(sha); ) {
      seen.add(sha);
      const found: BranchPush | undefined = all.find((p) => p.after === sha);
      if (!found) break;
      if (!found.before || !commits.has(found.before)) {
        known = true;
        break;
      }
      sha = found.before;
    }
  } catch (err) {
    why = ` (${err instanceof Error ? err.message.slice(0, 200) : String(err)})`;
  }
  const logins = [...people].sort();
  if (read.blocked) return { logins, blocked: read.blocked };
  if (known || unresolved.size === 0) return { logins };
  const which = [...unresolved].map((s) => s.slice(0, 8)).join(", ");
  return { logins, blocked: `${kind} ties ${which} to no account and did not say who pushed it${why}, so an approval could be its author's own` };
}
