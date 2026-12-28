/**
 * Who asked for a run that GitLab's note poll started. GitLab starts no
 * pipeline on a note, so the poll starts it with its own token, and
 * `GITLAB_USER_LOGIN` names that token's owner. The poll sends the note's
 * id with the pipeline. The job reads the note again from GitLab's API, and
 * the author GitLab gives for it is the requester.
 */

import type { ForgeReads, PullRequestNote } from "./pr-forge-reads";

/** How far back the poll reads: merge requests updated, and notes written, in this many minutes. */
export const NOTE_COMMANDS_WINDOW_MINUTES = 24 * 60;

/** The oldest note a job started for a note takes: the poll's window twice, for a job that waited or was retried. */
export const ACTION_NOTE_MAX_MINUTES = 2 * NOTE_COMMANDS_WINDOW_MINUTES;

/** How far apart a note's two times may be before it counts as edited: GitLab writes both when the note is made. */
const NOTE_EDIT_MS = 1000;

const EDITED = "the note was edited after it was written, and GitLab does not say by whom";
/** The reply to an edited note that asks for a run, and why a job started for one does not run. */
export const EDITED_NOTE = `${EDITED}, so nothing runs from it; write a new one`;

/**
 * Whether a GitLab note changed after it was written. A maintainer may edit
 * another person's note, which keeps its author, so an edited note does not
 * show that its author asked. A note without both times counts as edited.
 */
export function noteEdited(note: PullRequestNote): boolean {
  const [created, updated] = [Date.parse(note.created ?? ""), Date.parse(note.updated ?? "")];
  return !(Math.abs(updated - created) <= NOTE_EDIT_MS);
}

/** A GitLab username. */
const GITLAB_LOGIN = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** Opens the reads of a merge request's notes. It throws when the job holds no token. */
export type NoteReads = () => Pick<ForgeReads, "pullRequestNotes">;

export type Requester = { login: string } | { refused: string };

/** The person who started the pipeline, as GitLab names them. */
export function pipelineStarter(env: Record<string, string | undefined>): Requester {
  const login = env.GITLAB_USER_LOGIN?.trim() ?? "";
  return GITLAB_LOGIN.test(login) ? { login } : { refused: "GITLAB_USER_LOGIN does not name who started the pipeline" };
}

/**
 * The author GitLab gives for the note `vars.note` names on the merge
 * request `vars.pr` names, once the note still asks for this job's run
 * (`asks`). Nothing in the note's text names a requester. Anything GitLab
 * leaves open is refused.
 */
export async function noteRequester(o: {
  env: Record<string, string | undefined>;
  vars: { pr: string; note: string };
  reads: NoteReads;
  /** Whether the note's text asks for what this pipeline was started with. */
  asks: (body: string) => boolean;
  /** What the pipeline was started with, as a refusal names it, such as `the action`. */
  what: string;
  /** Why an edited note is refused. Default {@link EDITED_NOTE}. */
  edited?: string;
  now?: Date;
}): Promise<Requester> {
  const mr = o.env[o.vars.pr]?.trim() ?? "";
  const id = o.env[o.vars.note]?.trim() ?? "";
  if (!/^[1-9][0-9]*$/.test(mr) || !/^[1-9][0-9]*$/.test(id)) return { refused: `a pipeline started for a note names its merge request in ${o.vars.pr} and its id in ${o.vars.note}, and this one does not name both` };
  let note: PullRequestNote | undefined;
  try {
    note = (await o.reads().pullRequestNotes(Number(mr))).find((n) => n.id === Number(id));
  } catch (e) {
    return { refused: `could not read note ${id} of !${mr} from GitLab (${(e instanceof Error ? e.message : String(e)).split("\n")[0]})` };
  }
  const at = `note ${id} of !${mr}`;
  if (!note || note.system) return { refused: `GitLab has no ${at} that a person wrote` };
  if (!note.author || !GITLAB_LOGIN.test(note.author)) return { refused: `GitLab names no author for ${at}` };
  if (noteEdited(note)) return { refused: `${at}: ${o.edited ?? EDITED_NOTE}` };
  if (Date.parse(note.created!) < (o.now ?? new Date()).getTime() - ACTION_NOTE_MAX_MINUTES * 60_000) return { refused: `${at} is older than ${ACTION_NOTE_MAX_MINUTES / 60} hours; write a new one` };
  if (!o.asks(note.body)) return { refused: `${at} does not ask for ${o.what} this pipeline was started with` };
  return { login: note.author };
}

/**
 * Who asked for a comment job (the agent's, a commit job's). With the note's
 * id, its author ({@link noteRequester}). Without one, the person who
 * started the pipeline from GitLab's form (`CI_PIPELINE_SOURCE` is `web`). A
 * pipeline an API call or a trigger started names a token's owner, so
 * without a note it is refused.
 */
export async function commentRequester(o: Omit<Parameters<typeof noteRequester>[0], "reads"> & { reads?: NoteReads }): Promise<Requester> {
  if ((o.env[o.vars.note]?.trim() ?? "") !== "") {
    if (!o.reads) return { refused: "this job cannot read the merge request's notes, so nobody is named as the requester" };
    return noteRequester({ ...o, reads: o.reads });
  }
  if (o.env.CI_PIPELINE_SOURCE !== "web") return { refused: `a pipeline that nobody started from the form names the note that asked in ${o.vars.note}, and this one names none` };
  return pipelineStarter(o.env);
}
