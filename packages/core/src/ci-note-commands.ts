/**
 * Comment commands on GitLab by polling merge request notes (#4785, moved
 * from terragucci's comment-gitlab.ts).
 *
 * GitLab starts no pipeline for a merge request note. So a scheduled
 * pipeline of the default branch runs {@link pollNoteCommands}: it lists the
 * merge requests updated in the last day, reads their notes through chant's
 * forge reads, and answers each note addressed to the product once.
 *
 * - A note is read against the product's words (`parseProductComment`): the
 *   product supplies its command words, and chant's grammar refuses the rest.
 * - Its author must hold `minRole` or more on the project (Developer by
 *   default). Anyone else gets no reply and nothing runs, as on GitHub. With
 *   `allow`, the list for the command must hold the author too; one it leaves
 *   out gets a reply that names the list.
 * - Each note is answered once: the note's id is recorded on the ledger
 *   ({@link NoteLog}, `_notes/<mr>-<note>.json` on `chant/lifecycle` in
 *   {@link ledgerNoteLog}), and the reply carries the note's marker, so a
 *   poll that runs twice answers once.
 * - What a command runs is the product's ({@link NoteCommandRuns}): a
 *   pipeline of a branch started with the command's variables, a new merge
 *   request pipeline, the retry of the first apply job that did not succeed
 *   at a merged merge request's merge commit, or a reply alone.
 *   {@link chantNoteRuns} answers for the jobs chant's own GitLab pipeline
 *   writes (`CHANT_PREVIEW_PR`, `CHANT_APPLY_PR`, `CHANT_LOCK_PR`,
 *   `CHANT_UNLOCK_PR`, `CHANT_AGENT_PR`, `CHANT_COMMIT_PR`).
 *
 * The job runs nothing it reads: it calls GitLab's API with the project's
 * token and holds no cloud credentials.
 */

import { GITLAB_AGENT_ASK_VAR, GITLAB_AGENT_PR_VAR } from "./ci-agent";
import { COMMENT_ALLOW_COMMANDS, commentAllowList, decideCommentAllow, type CommentAllow, type CommentAllowReads } from "./ci-comment-allow";
import { GITLAB_COMMIT_ARG_VAR,GITLAB_COMMIT_PR_VAR, GITLAB_COMMIT_WORD_VAR } from "./ci-commit";
import { parseProductComment, PRODUCT_ACTION_ENV, productStatusContext, type CiProductCommand, type CiProductWords, type ParsedProductComment } from "./ci-product-words";
import { commandLine, commentTerms, forkReply, memberReply, notRunReply, rejectNotRecorded } from "./ci-comment-replies";
import { GITLAB_ACTION_NOTE_VAR, GITLAB_ACTION_PR_VAR, GITLAB_APPLY_PR_VAR, GITLAB_LOCK_PR_VAR, GITLAB_PREVIEW_PR_VAR, GITLAB_UNLOCK_PR_VAR, PREVIEW_COMMENT_ENV } from "./components/pr-pipeline";
import { azureDevOpsForge } from "./pr-forge-azure-devops";
import { ForgeApiError, type ForgeFetch, type ForgeKind, type GitlabForgeOptions, type PrForge } from "./pr-forge";
import type { ForgeReads, PullRequestDetail, PullRequestNote, RunJob, WorkflowRun } from "./pr-forge-reads";
import type { DecideBeforeMergeInput, WavesBeforeMergeJobs } from "./op/before-merge-decide";

export { GITLAB_NOTE_COMMANDS_VAR } from "./components/pr-pipeline";

/** How far back the poll reads: merge requests updated, and notes written, in this many minutes. */
export const NOTE_COMMANDS_WINDOW_MINUTES = 24 * 60;

/** How many pipelines of the default branch after the merge commit's are read for a later apply. */
export const NOTE_COMMANDS_NEWER_PIPELINES = 50;

/** GitLab's roles, least first, as `ForgeReads.permission` names them. */
export const GITLAB_ROLES = ["minimal", "guest", "planner", "reporter", "developer", "maintainer", "owner"] as const;

/** The permissions the Azure DevOps reads name (#5350), lowest first: a command needs `contribute`. */
export const AZURE_DEVOPS_ROLES = ["read", "contribute"] as const;

/** The marker a reply carries, naming the note it answers: `<!-- <product>:note=<id> -->`, terragucci's own. */
export function noteCommandMarker(product: string, id: number): string {
  return `<!-- ${product}:note=${id} -->`;
}

/** A pipeline the poll started, or the job it retried. */
export interface StartedRun {
  id?: number;
  url?: string;
}

/** The GitLab writes the poll makes, with the token that may make them. */
export interface GitlabPipelines {
  /** `POST /projects/:id/pipeline`: a pipeline of `ref` with `variables`. */
  start(ref: string, variables: Readonly<Record<string, string>>): Promise<StartedRun>;
  /** `POST /projects/:id/merge_requests/:iid/pipelines`: a new merge request pipeline, which takes no variables. */
  startMergeRequest(iid: number): Promise<StartedRun>;
  /** `POST /projects/:id/jobs/:job/retry`. */
  retryJob(job: number): Promise<StartedRun>;
}

/** The writes for a GitLab client's options. */
export function gitlabPipelines(opts: GitlabForgeOptions): GitlabPipelines {
  const fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as ForgeFetch);
  const root = opts.apiBase.replace(/\/+$/, "");
  const project = `/projects/${encodeURIComponent(decodeURIComponent(opts.project))}`;
  const headers = { "Content-Type": "application/json", ...(opts.token ? { [opts.tokenHeader ?? "PRIVATE-TOKEN"]: opts.token } : {}) };
  const post = async (path: string, body?: unknown): Promise<StartedRun> => {
    const url = `${root}${project}${path}`;
    const res = await fetchImpl(url, { method: "POST", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    if (!res.ok) throw new ForgeApiError("POST", url, res.status, text);
    let v: unknown;
    try {
      v = text ? JSON.parse(text) : null;
    } catch {
      v = null;
    }
    const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
    return { ...(typeof o.id === "number" ? { id: o.id } : {}), ...(typeof o.web_url === "string" && /^https?:\/\//.test(o.web_url) ? { url: o.web_url } : {}) };
  };
  return {
    start: (ref, variables) => post("/pipeline", { ref, variables: Object.entries(variables).map(([key, value]) => ({ key, value, variable_type: "env_var" })) }),
    startMergeRequest: (iid) => post(`/merge_requests/${iid}/pipelines`),
    retryJob: (job) => post(`/jobs/${job}/retry`),
  };
}

/** The build policy's type in Azure DevOps (#5350): its evaluations are what a requeue starts a build for. */
export const AZURE_BUILD_POLICY_TYPE = "0609b952-1397-4640-95ec-e00a01b2c241";

/**
 * The writes the poll makes on Azure DevOps (#5350). A plan comment runs the
 * pull request's build validation again: the poll requeues each build policy
 * evaluation of the pull request, and Azure DevOps queues a new run of the
 * pipeline for it. Azure Pipelines starts no run of a branch with variables
 * here, and retries no job, so those throw.
 */
export function azureDevOpsPipelines(opts: { collectionUri: string; project: string; repository: string; token?: string; fetch?: ForgeFetch }): GitlabPipelines {
  const client = azureDevOpsForge(opts);
  const project = `/${encodeURIComponent(opts.project)}`;
  const none = (what: string) => async (): Promise<never> => {
    throw new Error(`the Azure DevOps poll ${what}`);
  };
  return {
    start: none("starts no run of a branch with variables"),
    retryJob: none("retries no job"),
    async startMergeRequest(pr) {
      const got = await client.get(`${client.repoPath}`);
      const projectId = typeof got === "object" && got !== null && typeof (got as { project?: { id?: unknown } }).project?.id === "string" ? (got as { project: { id: string } }).project.id : undefined;
      if (!projectId) throw new Error("Azure DevOps did not say which project the repository is in");
      const artifact = `vstfs:///CodeReview/CodeReviewId/${projectId}/${pr}`;
      const listed = await client.send("GET", `${project}/_apis/policy/evaluations?artifactId=${encodeURIComponent(artifact)}`, undefined, "7.1-preview.1");
      const evaluations = (typeof listed === "object" && listed !== null && Array.isArray((listed as { value?: unknown }).value) ? (listed as { value: unknown[] }).value : []) as Array<Record<string, unknown>>;
      const builds = evaluations.filter((e) => {
        const type = (e.configuration as { type?: { id?: unknown } } | undefined)?.type?.id;
        const enabled = (e.configuration as { isEnabled?: unknown } | undefined)?.isEnabled !== false;
        return type === AZURE_BUILD_POLICY_TYPE && enabled && e.status !== "notApplicable" && typeof e.evaluationId === "string";
      });
      if (builds.length === 0) throw new Error(`pull request ${pr} has no build validation policy to run again; add one on its target branch`);
      for (const e of builds) await client.send("PATCH", `${project}/_apis/policy/evaluations/${encodeURIComponent(e.evaluationId as string)}`, undefined, "7.1-preview.1");
      return { url: `${opts.collectionUri.replace(/\/+$/, "")}/${project.slice(1)}/_git/${encodeURIComponent(opts.repository)}/pullrequest/${pr}` };
    },
  };
}

/** A command the poll read, from an author with the role it needs. */
export interface NoteCommand {
  mr: PullRequestDetail;
  note: PullRequestNote;
  /** The command, never `refused`: a refusal is answered with its reason first. */
  parsed: Exclude<ParsedProductComment, { kind: "refused" }>;
  /** The author's role on the project. */
  role: string;
  /** The default branch. */
  base: string;
  words: CiProductWords;
}

/** What a command runs. */
export type NoteRun =
  /** A pipeline of `ref` started with `variables`; `doing` finishes the reply's "started pipeline <url> to ...". */
  | { kind: "pipeline"; ref: string; variables: Record<string, string>; doing: string; with?: GitlabPipelines }
  /** A new merge request pipeline of the note's merge request. */
  | { kind: "merge-request-pipeline"; doing: string }
  /**
   * The retry of the first job `jobs` matches that did not succeed, in the
   * newest push pipeline at `sha` (a merged merge request's merge commit)
   * that has such a job. Refused when a later commit of the default branch
   * already carries the product's apply status.
   */
  | {
      kind: "retry";
      sha: string;
      jobs?: RegExp;
      /**
       * With the waves' op (#4984, the GitLab half of #4979's stop): the
       * stop written for `sha` on `chant/lifecycle` just before the retry,
       * the last wave that runs, or null to clear an earlier one.
       */
      stop?: { op: string; through: number | null };
    }
  /** A reply, and nothing runs. */
  | { kind: "reply"; text: string }
  /** Something broke: the note gets no reply and is read again next poll. */
  | { kind: "fail"; reason: string };

/** The product's answer to a command. */
export type NoteCommandRuns = (c: NoteCommand) => NoteRun | Promise<NoteRun>;

/** What the poll did with one note. */
export interface NoteOutcome {
  mr: number;
  note: number;
  author?: string;
  /** The command's kind, when the note parsed as one. */
  command?: string;
  /** True when a pipeline was started or a job retried. */
  ran: boolean;
  /** False when the note got no reply (an author without the role, or a failure). */
  replied: boolean;
  /** True when something broke (a forge answer), not because the note asked for nothing. */
  fail?: boolean;
  reason: string;
  /** The pipeline or job started. */
  url?: string;
  /** When the poll answered it (ISO 8601). */
  at: string;
}

/** Where the poll keeps the notes it answered. */
export interface NoteLog {
  answered(mr: number, note: number): Promise<boolean>;
  /** Called once a note is answered: replied to, ignored for its author, or run. A failure that ran nothing is not recorded, so the next poll reads it again. */
  record(outcome: NoteOutcome): Promise<void>;
}

/** A log in memory, for tests and a dry run. */
export function memoryNoteLog(seen: NoteOutcome[] = []): NoteLog & { outcomes: NoteOutcome[] } {
  return {
    outcomes: seen,
    answered: async (mr, note) => seen.some((o) => o.mr === mr && o.note === note),
    record: async (o) => void seen.push(o),
  };
}

export interface NoteCommandsOptions {
  reads: ForgeReads;
  /** chant's client, holding the job's token: it posts the replies and reads the statuses. */
  forge: PrForge;
  /** The writes, with the token that may start pipelines on the default branch. */
  pipelines: GitlabPipelines;
  words: CiProductWords;
  /** The default branch. */
  base: string;
  runs: NoteCommandRuns;
  log: NoteLog;
  /** The least role that may ask. Default `developer`. */
  minRole?: string;
  /** Who may run each command beyond {@link minRole} (./ci-comment-allow.ts). An edited note runs no command a list covers. */
  allow?: CommentAllow;
  /** The reads that answer for a team in {@link allow}. Default: {@link reads}. */
  teams?: CommentAllowReads;
  /** The forge's roles, lowest first. Default {@link GITLAB_ROLES}; {@link AZURE_DEVOPS_ROLES} on Azure DevOps (#5350). */
  roles?: readonly string[];
  /** The poll's clock. Default: now. */
  now?: Date;
  windowMinutes?: number;
  /** The job's environment, for the words' aliases. */
  env?: Record<string, string | undefined>;
  /** The commit words that take an argument, as `parseProductComment` takes them. */
  commitArgs?: Readonly<Record<string, RegExp>>;
  /** Writes a retry's wave stop for op `op` at `sha`, or clears it (#4984). Absent: a retry that carries a stop is refused. */
  stops?: (op: string, sha: string, stop: { through: number; at: string; by?: string; pr?: number } | null) => Promise<void>;
}

export interface NotePoll {
  outcomes: NoteOutcome[];
  /** Set when the poll could not list the merge requests or a merge request's notes. */
  fail?: string;
}

const short = (sha: string): string => sha.slice(0, 8);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e)).split("\n")[0]!;

/** Read, answer and record every new command note of the merge requests updated in the window. */
export async function pollNoteCommands(o: NoteCommandsOptions): Promise<NotePoll> {
  const now = o.now ?? new Date();
  const since = new Date(now.getTime() - (o.windowMinutes ?? NOTE_COMMANDS_WINDOW_MINUTES) * 60_000).toISOString();
  const at = now.toISOString();
  const roles = o.roles ?? GITLAB_ROLES;
  const least = roles.indexOf(o.minRole ?? (o.roles ? roles[roles.length - 1]! : "developer"));
  let me: { login: string; id?: number } | undefined;
  let mrs: PullRequestDetail[];
  try {
    me = await o.reads.tokenUser();
    mrs = await o.reads.pullRequestsUpdated(since);
  } catch (e) {
    return { outcomes: [], fail: `could not list the merge requests (${message(e)})` };
  }
  if (!me) return { outcomes: [], fail: `${o.reads.kind === "azure-devops" ? "Azure DevOps" : "GitLab"} did not say which user the job's token acts as, so no reply can be told apart` };
  const mine = (n: PullRequestNote): boolean => (me!.id !== undefined && n.authorId === me!.id) || n.author === me!.login;
  const marker = new RegExp(`<!-- ${o.words.product.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:note=(\\d+) -->`, "g");
  const outcomes: NoteOutcome[] = [];
  let unrecorded: string | undefined;
  for (const mr of mrs) {
    let notes: PullRequestNote[];
    try {
      notes = await o.reads.pullRequestNotes(mr.number);
    } catch (e) {
      return { outcomes, fail: `could not read the notes of !${mr.number} (${message(e)})${unrecorded ? `; and ${unrecorded}` : ""}` };
    }
    // Only the job's own replies mark a note answered: anyone else writing the marker answers nothing.
    const replied = new Set<number>();
    for (const n of notes) if (mine(n)) for (const m of n.body.matchAll(marker)) replied.add(Number(m[1]));
    const asks = notes
      .filter((n) => !n.system && !mine(n) && !replied.has(n.id) && n.created !== undefined && Date.parse(n.created) >= Date.parse(since))
      .filter((n) => parseProductComment(o.words, n.body, o.env ?? {}, o.commitArgs ?? {}) !== undefined)
      .sort((a, b) => Date.parse(a.created!) - Date.parse(b.created!) || a.id - b.id);
    for (const note of asks) {
      if (await o.log.answered(mr.number, note.id)) continue;
      const out = await answer(o, mr, note, least, at, me.login);
      if (out.ran || out.replied || !out.fail) {
        try {
          await o.log.record(out);
        } catch (e) {
          // The reply's marker still answers the note once.
          unrecorded = `could not record note ${note.id} of !${mr.number} on the ledger (${message(e)})`;
        }
      }
      outcomes.push(out);
    }
  }
  return { outcomes, ...(unrecorded ? { fail: unrecorded } : {}) };
}

async function answer(o: NoteCommandsOptions, mr: PullRequestDetail, note: PullRequestNote, least: number, at: string, me: string): Promise<NoteOutcome> {
  const parsed = parseProductComment(o.words, note.body, o.env ?? {}, o.commitArgs ?? {})!;
  const base = { mr: mr.number, note: note.id, ...(note.author ? { author: note.author } : {}), ...(parsed.kind !== "refused" ? { command: parsed.kind } : {}), at };
  const marker = noteCommandMarker(o.words.product, note.id);
  const reply = async (text: string, ran = false, url?: string): Promise<NoteOutcome> => {
    const done = { ...base, ran, ...(url ? { url } : {}) };
    try {
      // One reply per note, found again by its marker.
      await o.forge.upsertComment(mr.number, marker, `${o.words.product}: ${text}\n\n${marker}`, { match: "anywhere", author: me });
    } catch (e) {
      return { ...done, replied: false, fail: true, reason: `${text}; and the reply failed (${message(e)})` };
    }
    return { ...done, replied: true, reason: text };
  };
  const broke = (reason: string): NoteOutcome => ({ ...base, ran: false, replied: false, fail: true, reason });
  const silent = (reason: string): NoteOutcome => ({ ...base, ran: false, replied: false, reason });

  // Who asked comes first: someone below the role gets no reply and nothing runs.
  if (!note.author) return silent("the note has no usable author");
  let role: string | undefined;
  try {
    role = await o.reads.permission(note.author);
  } catch (e) {
    return broke(`could not read ${note.author}'s access, so nothing runs (${message(e)})`);
  }
  if (role === undefined) return silent(`${note.author} is not a member of the project, so the note is ignored`);
  const roles = o.roles ?? GITLAB_ROLES;
  const level = roles.indexOf(role);
  if (level < least) return silent(`${note.author} is ${role} on the ${o.reads.kind === "azure-devops" ? "repository" : "project"}, below ${roles[least]}, so the note is ignored`);
  if (parsed.kind === "refused") return reply(parsed.reason);

  // The pipeline's list for the command, checked against the author GitLab gives for the note. Nothing in the note's text names one.
  const limited = COMMENT_ALLOW_COMMANDS.find((c) => c === parsed.kind);
  if (limited && commentAllowList(o.allow, limited)) {
    if (noteEdited(note)) return reply(EDITED_LIMITED);
    let decision;
    try {
      decision = await decideCommentAllow(o.allow, limited, note.author, o.teams ?? o.reads);
    } catch (e) {
      return broke(`could not check who may run \`${limited}\` (${message(e)}), so nothing runs`);
    }
    if (!decision.ok) {
      const done = await reply(decision.reason);
      return decision.fail ? { ...done, fail: true } : done;
    }
  }

  let run: NoteRun;
  try {
    run = await o.runs({ mr, note, parsed, role, base: o.base, words: o.words });
  } catch (e) {
    return broke(`could not decide what ${note.author}'s command runs (${message(e)})`);
  }
  const link = (r: StartedRun): string => (r.url ? ` ${r.url}` : "");
  switch (run.kind) {
    case "reply":
      return reply(run.text);
    case "fail":
      return broke(run.reason);
    case "pipeline": {
      let started: StartedRun;
      try {
        started = await (run.with ?? o.pipelines).start(run.ref, run.variables);
      } catch (e) {
        return broke(`could not start a pipeline on ${run.ref} for !${mr.number} (${message(e)})`);
      }
      return reply(`started pipeline${link(started)} on ${run.ref} to ${run.doing} for ${note.author}`, true, started.url);
    }
    case "merge-request-pipeline": {
      let started: StartedRun;
      try {
        started = await o.pipelines.startMergeRequest(mr.number);
      } catch (e) {
        return broke(`could not start a pipeline for !${mr.number} (${message(e)})`);
      }
      return reply(`started pipeline${link(started)} to ${run.doing} for ${note.author}`, true, started.url);
    }
    case "retry": {
      // #4984: the stop goes on chant/lifecycle just before the retry, so every wave job after it reads it.
      const stop = run.stop;
      if (stop && !o.stops) return broke("the retry carries a wave stop, and this poll cannot write one");
      const retry = gitlabRetry(o.pipelines);
      const author = note.author;
      const rerun: ApplyRerun = stop
        ? async (pipeline, jobs, ctx) => {
            try {
              await o.stops!(stop.op, run.sha, stop.through === null ? null : { through: stop.through, at, by: author, pr: mr.number });
            } catch (e) {
              return { kind: "fail", reason: `could not write the wave stop for ${short(run.sha)}, so nothing was retried (${message(e)})` };
            }
            return retry(pipeline, jobs, ctx);
          }
        : retry;
      const done = await retryApply(o, "gitlab", mr, note.author, run, rerun);
      if (done.kind === "ran" && stop?.through !== null && stop?.through !== undefined) {
        return reply(`${done.text}; it stops after \`wave-${stop.through}\`, and the waves after it wait until ${commandLine(o.words, "apply")} runs it again`, true, done.url);
      }
      if (done.kind === "fail") return broke(done.reason);
      return reply(done.text, done.kind === "ran", done.kind === "ran" ? done.url : undefined);
    }
  }
}

/** chant's apply jobs and terragucci's: `apply`, `apply-wave-<n>` and `apply-wave-<n>-share-<m>`, a member's prefixed with its name. */
export const APPLY_JOBS = /^(?:[a-z0-9][a-z0-9-]*-)?apply(?:-wave-([1-9][0-9]*)(?:-share-([1-9][0-9]*))?)?$/;

const NOT_DONE = new Set(["created", "pending", "running", "waiting_for_resource", "preparing", "scheduled"]);

/** What starting a merge commit's apply again came to: a reply alone, a run started (`ran`), or a forge answer that broke it. */
export type ApplyRetried = { kind: "reply"; text: string } | { kind: "ran"; text: string; url?: string } | { kind: "fail"; reason: string };

/** What {@link ApplyRerun} is told: the merge commit, the pull request's name in a reply, who asked, and the default branch. */
export interface ApplyRerunContext {
  sha: string;
  /** `!12`, or `pull request 12`. */
  at: string;
  user: string;
  base: string;
  /** The pattern the apply jobs matched, whose groups are the wave and the share. */
  pattern: RegExp;
}

/**
 * How a forge starts a merge commit's apply again (#4946), once
 * {@link retryApply} found the push run at the commit with apply jobs and no
 * later apply. GitLab retries the first apply job that did not succeed
 * ({@link gitlabRetry}); GitHub and Forgejo answer in ./ci-comment-commands.ts.
 */
export type ApplyRerun = (run: WorkflowRun, jobs: RunJob[], c: ApplyRerunContext) => Promise<ApplyRetried>;

/** What {@link retryApply} reads with. */
export interface ApplyRetryReads {
  reads: ForgeReads;
  /** chant's client: it reads the later commits' statuses. */
  forge: Pick<PrForge, "commitStatuses">;
  words: CiProductWords;
  /** The default branch. */
  base: string;
}

/**
 * Start a merged pull request's apply again (#4785; shared with GitHub and
 * Forgejo in #4946): the newest push run at the merge commit that has an
 * apply job, refused when a later commit of the default branch already
 * carries the product's apply status, since going back to this one would
 * undo it. `rerun` is the forge's own start.
 */
export async function retryApply(o: ApplyRetryReads, forgeKind: ForgeKind, mr: PullRequestDetail, user: string, run: Extract<NoteRun, { kind: "retry" }>, rerun: ApplyRerun): Promise<ApplyRetried> {
  const { sha } = run;
  const pattern = run.jobs ?? APPLY_JOBS;
  const t = commentTerms(forgeKind);
  const at = t.at(mr.number);
  const gitlab = forgeKind === "gitlab";
  const runWord = gitlab ? "pipeline" : "workflow run";
  const reply = (text: string): ApplyRetried => ({ kind: "reply", text });
  // The newest push pipeline at the merge commit with an apply job: a branch pipeline, or a ci/green tag's.
  let pipeline: WorkflowRun | undefined;
  let jobs: RunJob[] = [];
  let newer: WorkflowRun[];
  try {
    for (const p of await o.reads.headRuns(sha, { event: "push" })) {
      const js = (await o.reads.runJobs(p.id)).filter((j) => pattern.test(j.name));
      if (js.length > 0) {
        pipeline = p;
        jobs = js;
        break;
      }
    }
    if (!pipeline) return reply(`no ${runWord} at the merge commit ${short(sha)} of ${at} has an apply job, so there is nothing to ${gitlab ? "retry" : "run again"}; push to ${o.base} again`);
    newer = await o.reads.branchRuns(o.base, { event: "push", limit: NOTE_COMMANDS_NEWER_PIPELINES });
  } catch (e) {
    return { kind: "fail", reason: `could not read the ${runWord}s at ${short(sha)} (${message(e)})` };
  }
  // A later commit whose apply started applied a newer tree: going back to this one would undo it.
  const applyContext = productStatusContext(o.words, "apply");
  const later = [...new Set(newer.filter((p) => p.id > pipeline!.id && p.headSha !== sha).map((p) => p.headSha))];
  for (const c of later) {
    let applied: { targetUrl?: string } | undefined;
    try {
      applied = (await o.forge.commitStatuses?.(c))?.find((s) => s.context === applyContext);
    } catch (e) {
      return { kind: "fail", reason: `could not read the statuses of ${short(c)} (${message(e)})` };
    }
    if (applied) {
      const link = applied.targetUrl && /^https?:\/\//.test(applied.targetUrl) ? ` (${applied.targetUrl})` : "";
      return reply(`a later apply already ran on ${o.base} at ${short(c)}${link}, so the merge commit ${short(sha)} of ${at} is not applied: comment on the ${t.request} that commit came from, or push again`);
    }
  }
  return rerun(pipeline, jobs, { sha, at, user, base: o.base, pattern });
}

/** GitLab's start: retry the first apply job, by wave and share, that did not succeed; the jobs after it follow by themselves. */
export function gitlabRetry(pipelines: Pick<GitlabPipelines, "retryJob">): ApplyRerun {
  return async (pipeline, jobs, { sha, at, user, base, pattern }) => {
    const reply = (text: string): ApplyRetried => ({ kind: "reply", text });
    const order = (j: RunJob): [number, number] => {
      const m = pattern.exec(j.name);
      return [m?.[1] ? Number(m[1]) : 0, m?.[2] ? Number(m[2]) : 0];
    };
    const sorted = [...jobs].sort((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1]);
    const next = sorted.find((j) => j.status !== "success");
    if (!next) return reply(`every apply job of ${at}'s merge commit ${short(sha)} already succeeded`);
    if (NOT_DONE.has(next.status)) return reply(`${next.name} at ${short(sha)} is ${next.status} already, so it is not retried`);
    if (next.status !== "failed" && next.status !== "canceled") {
      return reply(`${next.name} at ${short(sha)} was ${next.status}, and GitLab retries only a failed or canceled job; push to ${base} again`);
    }
    let retried: StartedRun;
    try {
      retried = await pipelines.retryJob(next.id);
    } catch (e) {
      return { kind: "fail", reason: `could not retry ${next.name} of pipeline ${pipeline.id} (${message(e)})` };
    }
    const link = retried.url ? ` (${retried.url})` : "";
    return { kind: "ran", text: `retried ${next.name} of ${at}'s merge commit ${short(sha)}${link} for ${user}; its gate decides again, and the jobs after it follow, each behind its own gate`, ...(retried.url ? { url: retried.url } : {}) };
  };
}

/** How far apart a note's two times may be before it counts as edited: GitLab writes both when the note is made. */
const NOTE_EDIT_MS = 1000;
const EDITED_ACTION = "the note was edited after it was written, and GitLab does not say by whom, so it asks for no action; write a new one";
const EDITED_LIMITED = "the note was edited after it was written, and GitLab does not say by whom, so a command limited to some people does not run from it; write a new one";

/**
 * Whether a GitLab note changed after it was written. A maintainer may edit
 * another person's note, which keeps its author, so an edited note does not
 * show that its author asked. A note without both times counts as edited.
 */
function noteEdited(note: PullRequestNote): boolean {
  const [created, updated] = [Date.parse(note.created ?? ""), Date.parse(note.updated ?? "")];
  return !(Math.abs(updated - created) <= NOTE_EDIT_MS);
}

/** The oldest note an action job takes: the poll's window twice, for a job that waited or was retried. */
export const ACTION_NOTE_MAX_MINUTES = 2 * NOTE_COMMANDS_WINDOW_MINUTES;

/** A GitLab username. */
const GITLAB_LOGIN = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/**
 * Who asked for the action a GitLab action job runs (#5709). With
 * `CHANT_ACTION_NOTE`, the author GitLab gives for that note of the merge
 * request in `CHANT_ACTION_PR`, once the note is read again and still asks
 * for the job's member and action. With neither, a person started the
 * pipeline, and `GITLAB_USER_LOGIN` names them. Nothing in the note's text
 * names a requester. Anything GitLab leaves open is refused.
 */
export async function actionRequester(o: { words: CiProductWords; env: Record<string, string | undefined>; reads: () => Pick<ForgeReads, "pullRequestNotes">; now?: Date }): Promise<{ login: string } | { refused: string }> {
  const { env, words } = o;
  const mr = env[GITLAB_ACTION_PR_VAR]?.trim() ?? "";
  const id = env[GITLAB_ACTION_NOTE_VAR]?.trim() ?? "";
  if (mr === "" && id === "") {
    const login = env.GITLAB_USER_LOGIN?.trim() ?? "";
    return GITLAB_LOGIN.test(login) ? { login } : { refused: "GITLAB_USER_LOGIN does not name who started the pipeline" };
  }
  if (!/^[1-9][0-9]*$/.test(mr) || !/^[1-9][0-9]*$/.test(id)) return { refused: `a pipeline started for a note names its merge request in ${GITLAB_ACTION_PR_VAR} and its id in ${GITLAB_ACTION_NOTE_VAR}, and this one does not name both` };
  let note: PullRequestNote | undefined;
  try {
    note = (await o.reads().pullRequestNotes(Number(mr))).find((n) => n.id === Number(id));
  } catch (e) {
    return { refused: `could not read note ${id} of !${mr} from GitLab (${message(e)})` };
  }
  const at = `note ${id} of !${mr}`;
  if (!note || note.system) return { refused: `GitLab has no ${at} that a person wrote` };
  if (!note.author || !GITLAB_LOGIN.test(note.author)) return { refused: `GitLab names no author for ${at}` };
  if (noteEdited(note)) return { refused: `${at}: ${EDITED_ACTION}` };
  if (Date.parse(note.created!) < (o.now ?? new Date()).getTime() - ACTION_NOTE_MAX_MINUTES * 60_000) return { refused: `${at} is older than ${ACTION_NOTE_MAX_MINUTES / 60} hours; write a new one` };
  const parsed = parseProductComment(words, note.body, env);
  if (parsed?.kind !== "action" || parsed.member !== env[PRODUCT_ACTION_ENV.member] || parsed.address !== env[PRODUCT_ACTION_ENV.action]) return { refused: `${at} does not ask for the action this pipeline was started with` };
  return { login: note.author };
}

/** The jobs chant's GitLab pipeline has, which {@link chantNoteRuns} starts. */
export interface ChantNoteJobs {
  /** The comment preview (`--preview-comment`): a plan starts it with `CHANT_PREVIEW_PR`. Without it a plan starts a merge request pipeline. */
  preview?: boolean;
  /** The apply before merge (`--apply-before-merge`), started with `CHANT_APPLY_PR`. */
  applyBeforeMerge?: boolean;
  /** The apply on merge (`--apply-on-merge`, waves): an apply on a merged merge request retries its first apply job that did not succeed. */
  applyOnMerge?: boolean;
  /** The lock and unlock jobs (`ci.locks: plan`), started with `CHANT_LOCK_PR` and `CHANT_UNLOCK_PR`. */
  locks?: boolean;
  /** The action job (#5709, `--action-job`), started with `CHANT_ACTION_MEMBER`, `CHANT_ACTION`, `CHANT_ACTION_PR` and `CHANT_ACTION_NOTE`. */
  actions?: boolean;
  /** The agent's jobs, started with `CHANT_AGENT_PR` and `CHANT_AGENT_ASK`. */
  agent?: boolean;
  /** The commit jobs, started with `CHANT_COMMIT_PR`, `CHANT_COMMIT` and `CHANT_COMMIT_ARG`. */
  commits?: boolean;
  /**
   * The members the pipeline was written with (#4946), such as terragucci's
   * roots: a plan or an action naming any other gets the words' `member`
   * reply, and nothing starts. Absent: any member a comment may name.
   */
  members?: readonly string[];
  /**
   * The waves on merge (#4984, as the comment job's #4979): their op and
   * count. With them a merged merge request's `wave-<n>` writes a stop for
   * the merge commit before the retry, and an apply without a wave clears
   * it; without them a `wave-<n>` is refused, as before.
   */
  waves?: { op: string; count: number };
  /**
   * The waves before merge (#4984), with `waves`: an open merge request's
   * apply is decided here (./op/before-merge-decide.ts), recorded on
   * `chant/lifecycle`, and runs in a pipeline of the default branch started
   * with `CHANT_BEFORE_MERGE_PR`, `CHANT_BEFORE_MERGE_HEAD` and
   * `CHANT_BEFORE_MERGE_DIGEST`.
   */
  wavesBeforeMerge?: WavesBeforeMergeJobs;
}

/** What {@link chantNoteRuns} reads and writes with besides the jobs (#4984). */
export interface ChantNoteRunsOptions {
  /** With `jobs.wavesBeforeMerge`: what the decision before merge reads and writes with. */
  beforeMerge?: Pick<DecideBeforeMergeInput, "requires" | "statuses" | "git" | "cwd" | "lock" | "unlock" | "record" | "stop" | "now">;
  /** What a reject note is recorded with (#5354), under the note author's GitLab identity. Absent: the reply names the reject line. */
  reject?: import("./ci-comment-reject").CommentReject;
}

/**
 * What a command runs in chant's own GitLab pipeline, for the jobs it has.
 * A command no job runs gets the words' reply for it (`words.replies`,
 * #4946), else chant's.
 */
export function chantNoteRuns(jobs: ChantNoteJobs, opts: ChantNoteRunsOptions = {}): NoteCommandRuns {
  return ({ mr, note, parsed, base, words }): NoteRun | Promise<NoteRun> => {
    const iid = String(mr.number);
    const at = `!${mr.number}`;
    const line = (kind: CiProductCommand): string => commandLine(words, kind);
    // #4946: a member outside the pipeline's is refused before anything starts, a fork's included.
    const member = parsed.kind === "plan" || parsed.kind === "action" ? parsed.member : undefined;
    if (member !== undefined && jobs.members && !jobs.members.includes(member)) return { kind: "reply", text: memberReply(words, member, jobs.members, "gitlab") };
    if (!mr.sameRepo) return { kind: "reply", text: forkReply(words, "gitlab") };
    const open = mr.state === "open";
    const intoBase = mr.base === undefined || mr.base === base;
    // #4946: the product's sentence for an apply no job answers, in place of chant's, which say what the merge does.
    if (parsed.kind === "apply" && !jobs.applyBeforeMerge && !jobs.applyOnMerge && !jobs.wavesBeforeMerge && words.replies?.apply !== undefined) return { kind: "reply", text: words.replies.apply };
    switch (parsed.kind) {
      case "plan":
        if (!open) return { kind: "reply", text: `${at} is not open, so it is not ${words.verbs.plan[1]}` };
        if (jobs.preview) return { kind: "pipeline", ref: base, variables: { [GITLAB_PREVIEW_PR_VAR]: iid, [PREVIEW_COMMENT_ENV]: note.body.trim() }, doing: `${words.verbs.plan[0]} ${at}'s head again` };
        return { kind: "merge-request-pipeline", doing: `${words.verbs.plan[0]} ${at} again` };
      case "apply":
        if (open) {
          // #4984: the waves before merge decide here, and the pipeline they start runs the decided head.
          if (jobs.wavesBeforeMerge && jobs.waves && opts.beforeMerge && !jobs.applyBeforeMerge) return wavesBeforeMergeRun(jobs, opts.beforeMerge, { mr, note, parsed, base, words });
          if (!jobs.applyBeforeMerge) return { kind: "reply", text: `${at} is not merged, and this project ${words.verbs.apply[0]}s after a merge request merges, never from its branch` };
          if (!intoBase) return { kind: "reply", text: `${at} targets ${mr.base}, not the default branch ${base}, so it is not ${words.verbs.apply[1]}` };
          return { kind: "pipeline", ref: base, variables: { [GITLAB_APPLY_PR_VAR]: iid }, doing: `${words.verbs.apply[0]} ${at}'s head${mr.headSha ? ` ${short(mr.headSha)}` : ""}` };
        }
        if (mr.state === "closed") return { kind: "reply", text: `${at} was closed without merging, so there is nothing of it to ${words.verbs.apply[0]}` };
        if (!jobs.applyOnMerge) {
          return { kind: "reply", text: jobs.applyBeforeMerge ? `${at} is merged, and this project ${words.verbs.apply[0]}s a merge request before it merges, so there is nothing of it left to ${words.verbs.apply[0]}` : `${at} is merged, and a merge here records the plan: a release deploys it` };
        }
        // #4984: with the waves' op, a wave-<n> writes a stop for the merge commit before the retry, as on GitHub and Forgejo.
        if (parsed.wave !== undefined && !jobs.waves) return { kind: "reply", text: `GitLab runs the waves after a retried apply job by itself, so \`wave-${parsed.wave}\` cannot stop them; write ${line("apply")}, and each wave still waits behind its own gate` };
        if (parsed.wave !== undefined && jobs.waves && parsed.wave > jobs.waves.count) return { kind: "reply", text: `the ${words.verbs.apply[0]} of this project runs in ${jobs.waves.count} wave${jobs.waves.count === 1 ? "" : "s"}, so there is no \`wave-${parsed.wave}\`` };
        if (!intoBase) return { kind: "reply", text: `${at} was merged into ${mr.base}, not the default branch ${base}, so nothing applies from it` };
        if (!mr.mergeCommit) return { kind: "fail", reason: `${at} has no merge commit` };
        return { kind: "retry", sha: mr.mergeCommit, ...(jobs.waves ? { stop: { op: jobs.waves.op, through: parsed.wave !== undefined && parsed.wave < jobs.waves.count ? parsed.wave : null } } : {}) };
      case "lock":
      case "unlock": {
        // #5061: the waves before merge with the reach line and no plan locks: the poll locks and unlocks here.
        const bm = opts.beforeMerge;
        if (!jobs.locks && jobs.wavesBeforeMerge?.locks !== undefined && bm?.lock && bm.unlock) {
          const { lock, unlock } = bm;
          return import("./op/before-merge-decide").then(async ({ decideLocksBeforeMerge }) => {
            const done = await decideLocksBeforeMerge({ forge: "gitlab", pr: mr, user: note.author ?? "", base, kind: parsed.kind as "lock" | "unlock", words, git: bm.git, ...(bm.cwd ? { cwd: bm.cwd } : {}), lock, unlock });
            return done.kind === "fail" ? { kind: "fail" as const, reason: done.reason } : { kind: "reply" as const, text: done.text };
          });
        }
        if (!jobs.locks) return { kind: "reply", text: notRunReply(words, parsed.kind, "gitlab") };
        if (parsed.kind === "lock" && !open) return { kind: "reply", text: `${at} is not open, so it takes no lock` };
        return { kind: "pipeline", ref: base, variables: { [parsed.kind === "lock" ? GITLAB_LOCK_PR_VAR : GITLAB_UNLOCK_PR_VAR]: iid }, doing: `${parsed.kind} the ${words.noun[1]} of ${at}` };
      }
      case "agent":
        if (!jobs.agent) return { kind: "reply", text: notRunReply(words, "agent", "gitlab") };
        if (!open) return { kind: "reply", text: `${at} is not open, so the agent does not run` };
        if (mr.head === base) return { kind: "reply", text: `${at}'s source branch is the default branch, and an agent never pushes there` };
        return { kind: "pipeline", ref: base, variables: { [GITLAB_AGENT_PR_VAR]: iid, [GITLAB_AGENT_ASK_VAR]: parsed.ask }, doing: `run the agent on ${at}` };
      case "commit":
        if (!jobs.commits) return { kind: "reply", text: `\`/${words.product} ${parsed.word}\` does not run here` };
        if (!open) return { kind: "reply", text: `${at} is not open, so \`/${words.product} ${parsed.word}\` does not run` };
        return { kind: "pipeline", ref: base, variables: { [GITLAB_COMMIT_PR_VAR]: iid, [GITLAB_COMMIT_WORD_VAR]: parsed.word, ...(parsed.arg !== undefined ? { [GITLAB_COMMIT_ARG_VAR]: parsed.arg } : {}) }, doing: `run \`${parsed.word}\` on ${at}` };
      case "reject": {
        // #5354: the poll checked the author's role before this; the stage's approval mode decides whether a note's identity counts.
        const reject = opts.reject;
        if (!reject) return { kind: "reply", text: rejectNotRecorded(words, "gitlab") };
        const { reason, stage } = parsed;
        return import("./ci-comment-reject").then(async ({ decideCommentReject }) => {
          const done = await decideCommentReject({ reject, words, user: note.author ?? "", reason, ...(stage !== undefined ? { stage } : {}) });
          return done.kind === "fail" ? { kind: "fail" as const, reason: done.reason } : { kind: "reply" as const, text: done.text };
        });
      }
      case "action":
        // #5709: the action runs from the default branch, whatever the merge request's state; its own gate holds it.
        // The note's id goes with it: the job reads the note's author from GitLab, who is the requester.
        if (jobs.actions && noteEdited(note)) return { kind: "reply", text: EDITED_ACTION };
        if (jobs.actions) return { kind: "pipeline", ref: base, variables: { [GITLAB_ACTION_PR_VAR]: iid, [GITLAB_ACTION_NOTE_VAR]: String(note.id), [PRODUCT_ACTION_ENV.member]: parsed.member, [PRODUCT_ACTION_ENV.action]: parsed.address }, doing: `run \`${parsed.address}\` on ${parsed.member}` };
        return { kind: "reply", text: `${line("action")} does not run from a merge request note on GitLab: run \`${words.bin ?? words.product} action ${parsed.member} ${parsed.address}\` from a checkout of the default branch` };
    }
  };
}

/**
 * An open merge request's apply under the waves before merge (#4984): the
 * decision records the head, and the run is a pipeline of the default branch
 * started with the decision's three variables, which the wave jobs' guard
 * checks against the record.
 */
async function wavesBeforeMergeRun(jobs: ChantNoteJobs, deps: NonNullable<ChantNoteRunsOptions["beforeMerge"]>, c: Omit<NoteCommand, "role">): Promise<NoteRun> {
  const parsed = c.parsed as Extract<NoteCommand["parsed"], { kind: "apply" }>;
  const { decideWavesBeforeMerge } = await import("./op/before-merge-decide");
  const { BEFORE_MERGE_DIGEST_ENV, BEFORE_MERGE_HEAD_ENV, BEFORE_MERGE_PR_ENV } = await import("./op/before-merge");
  let variables: Record<string, string> | undefined;
  const done = await decideWavesBeforeMerge({
    ...deps,
    forge: "gitlab",
    pr: c.mr,
    user: c.note.author ?? "",
    base: c.base,
    ...(parsed.wave !== undefined ? { wave: parsed.wave } : {}),
    op: jobs.waves!.op,
    count: jobs.waves!.count,
    jobs: jobs.wavesBeforeMerge!,
    words: c.words,
    // The poll starts the pipeline once the decision is recorded, and its reply links it.
    start: async (r) => {
      variables = { [BEFORE_MERGE_PR_ENV]: String(r.pr), [BEFORE_MERGE_HEAD_ENV]: r.head, [BEFORE_MERGE_DIGEST_ENV]: r.digest };
      return {};
    },
  });
  if (done.kind !== "ran") return done.kind === "fail" ? { kind: "fail", reason: done.reason } : { kind: "reply", text: done.text };
  const through = parsed.wave !== undefined && parsed.wave < jobs.waves!.count ? ` through wave ${parsed.wave}` : "";
  return { kind: "pipeline", ref: c.base, variables: variables!, doing: `${c.words.verbs.apply[0]} !${c.mr.number}'s head ${short(c.mr.headSha ?? "")}${through} before it merges` };
}

/**
 * What a comment runs in chant's Azure Pipelines pull request loop (#5350).
 * A plan comment on an open pull request runs its build validation again;
 * an apply gets the sentence for a loop that records on merge, where a
 * release deploys; a reject is recorded as on GitLab. Every other command
 * gets the words' reply for it, else chant's.
 */
export function azureNoteRuns(opts: Pick<ChantNoteRunsOptions, "reject"> & { members?: readonly string[] } = {}): NoteCommandRuns {
  return ({ mr, note, parsed, words }): NoteRun | Promise<NoteRun> => {
    const at = `pull request ${mr.number}`;
    const member = parsed.kind === "plan" || parsed.kind === "action" ? parsed.member : undefined;
    if (member !== undefined && opts.members && !opts.members.includes(member)) return { kind: "reply", text: memberReply(words, member, opts.members, "azure-devops") };
    if (!mr.sameRepo) return { kind: "reply", text: forkReply(words, "azure-devops") };
    const open = mr.state === "open";
    switch (parsed.kind) {
      case "plan":
        if (!open) return { kind: "reply", text: `${at} is not open, so it is not ${words.verbs.plan[1]}` };
        return { kind: "merge-request-pipeline", doing: `${words.verbs.plan[0]} ${at} again` };
      case "apply":
        if (words.replies?.apply !== undefined) return { kind: "reply", text: words.replies.apply };
        if (open) return { kind: "reply", text: `${at} is not merged, and this repository records a pull request's plan when it merges: a release deploys it` };
        if (mr.state === "closed") return { kind: "reply", text: `${at} was abandoned, so there is nothing of it to ${words.verbs.apply[0]}` };
        return { kind: "reply", text: `${at} is merged, and a merge here records the plan: a release deploys it` };
      case "reject": {
        const reject = opts.reject;
        if (!reject) return { kind: "reply", text: rejectNotRecorded(words, "azure-devops") };
        const { reason, stage } = parsed;
        return import("./ci-comment-reject").then(async ({ decideCommentReject }) => {
          const done = await decideCommentReject({ reject, words, user: note.author ?? "", reason, ...(stage !== undefined ? { stage } : {}) });
          return done.kind === "fail" ? { kind: "fail" as const, reason: done.reason } : { kind: "reply" as const, text: done.text };
        });
      }
      case "commit":
        return { kind: "reply", text: `\`/${words.product} ${parsed.word}\` does not run here` };
      case "lock":
      case "unlock":
      case "agent":
      case "action":
        return { kind: "reply", text: notRunReply(words, parsed.kind, "azure-devops") };
    }
  };
}

/** The directory on `chant/lifecycle` that keeps the notes the poll answered. */
export const NOTES_DIR = "_notes";

/** A note's file in {@link NOTES_DIR}. */
export function noteFile(mr: number, note: number): string {
  return `${mr}-${note}.json`;
}

/**
 * The notes the poll answered, kept on the local `chant/lifecycle` of `cwd`:
 * one file per note, `_notes/<mr>-<note>.json`, written and pushed as each
 * note is answered. The caller fetches the branch first. `push: false`
 * writes the local branch alone.
 */
export function ledgerNoteLog(opts: { cwd?: string; push?: boolean } = {}): NoteLog {
  return {
    async answered(mr, note) {
      const { readBlobFromPath } = await import("./lifecycle/git");
      return (await readBlobFromPath(NOTES_DIR, noteFile(mr, note), opts)) !== null;
    },
    async record(outcome) {
      const { ledgerDir, pushLifecycleRebasing, readPathSha, writeLedgerFiles } = await import("./lifecycle/git");
      const file = noteFile(outcome.mr, outcome.note);
      const dir = await ledgerDir(NOTES_DIR, opts);
      const prior = await readPathSha(NOTES_DIR, file, opts);
      await writeLedgerFiles([{ path: `${dir}/${file}`, content: `${JSON.stringify(outcome)}\n`, expectPriorSha: prior }], `Note ${outcome.note} on !${outcome.mr}`, opts);
      if (opts.push === false) return;
      const pushed = await pushLifecycleRebasing(opts);
      if (pushWarned(pushed)) throw new Error(`answered note ${outcome.note} on !${outcome.mr}, and could not push chant/lifecycle (${pushed.pushWarning})`);
    },
  };
}

const pushWarned = (p: { pushed: boolean; pushWarning?: string }): p is { pushed: boolean; pushWarning: string } => !p.pushed && p.pushWarning !== undefined;
