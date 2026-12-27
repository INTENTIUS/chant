/**
 * Comment commands on GitLab by polling merge request notes (#4785), against
 * a GitLab API on loopback: who may ask, the ledger and the reply marker that
 * keep a note from being answered twice, the pipeline a command starts with
 * its variables, and the apply job an apply on a merged merge request retries.
 * Ported from terragucci's comment-gitlab.test.ts.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { withTestDir } from "@intentius/chant-test-utils";
import { resolveProductWords } from "./ci-product-words";
import { gitlabForge } from "./pr-forge";
import { gitlabReads } from "./pr-forge-reads";
import {
  actionRequester,
  APPLY_JOBS,
  chantNoteRuns,
  EDITED_NOTE,
  gitlabPipelines,
  ledgerNoteLog,
  memoryNoteLog,
  noteCommandMarker,
  noteEdited,
  pollNoteCommands,
  type ChantNoteJobs,
  type NoteCommandRuns,
  type NoteCommandsOptions,
} from "./ci-note-commands";
import { commentRequester } from "./ci-note-requester";
import { noteCommitArgsOf, noteJobsOf } from "./cli/handlers/pr-notes";
import { parseArgs } from "./cli/parse-args";
import { productPipelineJobs } from "./components/product-pipeline";
import { beforeMergeDigest } from "./op/before-merge";

const NOW = new Date("2026-10-07T12:00:00Z");
const BOT = 900;
const MERGE = "a".repeat(40);
const LATER = "b".repeat(40);
const HEAD = "c".repeat(40);
const recent = (minutes: number): string => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const WORDS = resolveProductWords({ product: "plywood", commands: { preview: "plan", up: "apply", lock: "lock", unlock: "unlock", agent: "agent", fmt: "commit", action: "action" }, verbs: { plan: ["preview", "previewed"], apply: ["update", "updated"] }, noun: ["stack", "stacks"] });

interface Call { method: string; path: string; body?: any }
interface World {
  mrs: any[];
  notes: Record<number, any[]>;
  /** Access levels by user id. */
  members?: Record<number, number>;
  pipelines?: any[];
  jobs?: Record<number, any[]>;
  statuses?: Record<string, any[]>;
  fail?: RegExp;
}

let server: Server;
let base = "";
let world: World;
let calls: Call[] = [];

/** A user's id is its name's length plus 100, so a note needs only a username. */
const uid = (name: string): number => 100 + name.length;
const user = (name: string) => ({ id: uid(name), username: name });

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url!, "http://x");
      const path = url.pathname.replace(/^\/api\/v4/, "");
      const method = req.method!;
      const body = raw ? JSON.parse(raw) : undefined;
      calls.push({ method, path: `${path}${url.search}`, body });
      const send = (b: unknown, status = 200) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(b));
      };
      if (world.fail?.test(`${method} ${path}`)) return send({ message: "boom" }, 500);
      const q = url.searchParams;
      // Lists are one page here.
      if (Number(q.get("page") ?? "1") > 1) return send([]);
      let m: RegExpExecArray | null;
      if (path === "/user") return send({ id: BOT, username: "plywood-bot" });
      if (path === "/users") {
        const name = q.get("username")!;
        return send(Object.values(world.notes).flat().some((n) => n.author?.username === name) ? [user(name)] : []);
      }
      if (path === "/projects/7/merge_requests") return send(world.mrs);
      if ((m = /^\/projects\/7\/members\/all\/(\d+)$/.exec(path))) {
        const level = world.members?.[Number(m[1])];
        return level === undefined ? send({ message: "404 Not found" }, 404) : send({ access_level: level });
      }
      if ((m = /^\/projects\/7\/merge_requests\/(\d+)\/notes\/(\d+)$/.exec(path)) && method === "PUT") {
        const n = (world.notes[Number(m[1])] ?? []).find((x) => x.id === Number(m![2]));
        if (n) n.body = body.body;
        return send(n ?? {});
      }
      if ((m = /^\/projects\/7\/merge_requests\/(\d+)\/notes$/.exec(path))) {
        const iid = Number(m[1]);
        if (method === "POST") {
          const note = { id: 5000 + calls.length, body: body.body, system: false, author: { id: BOT, username: "plywood-bot" }, created_at: NOW.toISOString() };
          (world.notes[iid] ??= []).push(note);
          return send(note, 201);
        }
        return send(world.notes[iid] ?? []);
      }
      if ((m = /^\/projects\/7\/merge_requests\/(\d+)\/pipelines$/.exec(path)) && method === "POST") return send({ id: 77, web_url: "http://gitlab/acme/infra/-/pipelines/77" }, 201);
      if (path === "/projects/7/pipeline" && method === "POST") return send({ id: 78, web_url: "http://gitlab/acme/infra/-/pipelines/78" }, 201);
      if (path === "/projects/7/pipelines") {
        const all = (world.pipelines ?? []).filter((p) => (!q.get("sha") || p.sha === q.get("sha")) && (!q.get("ref") || p.ref === q.get("ref")) && (!q.get("source") || p.source === q.get("source")));
        return send([...all].sort((a, b) => b.id - a.id));
      }
      if ((m = /^\/projects\/7\/pipelines\/(\d+)\/jobs$/.exec(path))) return send(world.jobs?.[Number(m[1])] ?? []);
      if ((m = /^\/projects\/7\/repository\/commits\/([0-9a-f]+)\/statuses$/.exec(path))) return send(world.statuses?.[m[1]!] ?? []);
      if ((m = /^\/projects\/7\/jobs\/(\d+)\/retry$/.exec(path)) && method === "POST") return send({ id: 9000 + Number(m[1]), web_url: `http://gitlab/acme/infra/-/jobs/${9000 + Number(m[1])}` }, 201);
      send({ message: "404 Not found" }, 404);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v4`;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

beforeEach(() => {
  calls = [];
});

const mr = (iid: number, over: Record<string, unknown> = {}) => ({ iid, state: "opened", sha: HEAD, source_branch: `feat-${iid}`, target_branch: "main", source_project_id: 7, target_project_id: 7, updated_at: recent(5), ...over });
const note = (id: number, body: string, by = "alice", over: Record<string, unknown> = {}) => ({ id, body, system: false, author: user(by), created_at: recent(10), updated_at: recent(10), ...over });

async function poll(w: World, o: { jobs?: ChantNoteJobs; runs?: NoteCommandRuns; log?: ReturnType<typeof memoryNoteLog>; minRole?: "developer" | "maintainer"; stops?: NoteCommandsOptions["stops"]; allow?: NoteCommandsOptions["allow"]; teams?: NoteCommandsOptions["teams"]; words?: NoteCommandsOptions["words"]; commitArgs?: NoteCommandsOptions["commitArgs"] } = {}) {
  world = w;
  const opts = { apiBase: base, project: "7", token: "t", host: "gitlab" };
  const log = o.log ?? memoryNoteLog();
  const got = await pollNoteCommands({
    reads: gitlabReads(opts),
    forge: gitlabForge(opts),
    pipelines: gitlabPipelines(opts),
    words: o.words ?? WORDS,
    base: "main",
    runs: o.runs ?? chantNoteRuns(o.jobs ?? {}),
    log,
    now: NOW,
    ...(o.minRole ? { minRole: o.minRole } : {}),
    ...(o.stops ? { stops: o.stops } : {}),
    ...(o.allow ? { allow: o.allow } : {}),
    ...(o.teams ? { teams: o.teams } : {}),
    ...(o.commitArgs ? { commitArgs: o.commitArgs } : {}),
  });
  return { ...got, log };
}

const posts = (what: RegExp) => calls.filter((c) => c.method === "POST" && what.test(c.path));
const replies = (w: World, iid: number) => (w.notes[iid] ?? []).filter((n) => n.author?.id === BOT).map((n) => n.body as string);

describe("pollNoteCommands: plan", () => {
  test("a Developer's plan on an open merge request starts its pipeline, and the reply carries the note's marker", async () => {
    const w: World = { mrs: [mr(3)], notes: { 3: [note(41, "/plywood preview")] }, members: { [uid("alice")]: 30 } };
    const got = await poll(w);
    expect(posts(/\/merge_requests\/3\/pipelines$/)).toHaveLength(1);
    expect(got.outcomes).toMatchObject([{ mr: 3, note: 41, command: "plan", ran: true, replied: true, url: "http://gitlab/acme/infra/-/pipelines/77" }]);
    expect(replies(w, 3)).toEqual([`plywood: started pipeline http://gitlab/acme/infra/-/pipelines/77 to preview !3 again for alice\n\n${noteCommandMarker("plywood", 41)}`]);
    expect(got.log.outcomes.map((r) => [r.mr, r.note])).toEqual([[3, 41]]);
  });

  test("with the comment preview, a pipeline of the default branch starts with CHANT_PREVIEW_PR and the comment", async () => {
    await poll({ mrs: [mr(3)], notes: { 3: [note(41, "/plywood preview --target aws_s3_bucket.b")] }, members: { [uid("alice")]: 30 } }, { jobs: { preview: true } });
    expect(posts(/\/pipeline$/).map((c) => c.body)).toEqual([
      { ref: "main", variables: [{ key: "CHANT_PREVIEW_PR", value: "3", variable_type: "env_var" }, { key: "CHANT_PREVIEW_COMMENT", value: "/plywood preview --target aws_s3_bucket.b", variable_type: "env_var" }] },
    ]);
  });

  test("answers a note once: the ledger keeps it, and without the ledger the reply's marker does", async () => {
    const w: World = { mrs: [mr(3)], notes: { 3: [note(41, "/plywood preview")] }, members: { [uid("alice")]: 30 } };
    const log = memoryNoteLog();
    await poll(w, { log });
    calls = [];
    expect((await poll(w, { log })).outcomes).toEqual([]);
    expect(posts(/pipelines?$/)).toEqual([]);
    // A fresh ledger still finds the job's reply.
    expect((await poll(w)).outcomes).toEqual([]);
    expect(posts(/pipelines?$/)).toEqual([]);
  });

  test("counts only the job's own marker: one a person wrote answers nothing", async () => {
    const w: World = { mrs: [mr(3)], notes: { 3: [note(41, "/plywood preview"), note(42, noteCommandMarker("plywood", 41), "mallory")] }, members: { [uid("alice")]: 30 } };
    expect((await poll(w)).outcomes.map((o) => [o.note, o.ran])).toEqual([[41, true]]);
  });

  test("a Reporter, or someone who is not a member, gets no reply and nothing runs, and the note is recorded", async () => {
    const w: World = { mrs: [mr(3)], notes: { 3: [note(41, "/plywood preview", "rita"), note(42, "/plywood preview", "nobody")] }, members: { [uid("rita")]: 20 } };
    const got = await poll(w);
    expect(got.outcomes.map((o) => [o.note, o.ran, o.replied, o.reason])).toEqual([
      [41, false, false, "rita is reporter on the project, below developer, so the note is ignored"],
      [42, false, false, "nobody is not a member of the project, so the note is ignored"],
    ]);
    expect(replies(w, 3)).toEqual([]);
    expect(got.log.outcomes).toHaveLength(2);
    expect(posts(/pipelines?$/)).toEqual([]);
  });

  test("minRole raises the bar", async () => {
    const w: World = { mrs: [mr(3)], notes: { 3: [note(41, "/plywood preview")] }, members: { [uid("alice")]: 30 } };
    expect((await poll(w, { minRole: "maintainer" })).outcomes[0]).toMatchObject({ ran: false, replied: false });
  });

  describe("a list of who may run a command (commentAllow)", () => {
    const members = { [uid("alice")]: 30, [uid("bo")]: 40 };
    const asks = (...notes: any[]): World => ({ mrs: [mr(3)], notes: { 3: notes }, members });

    test("the listed author's command runs, and a Maintainer the list leaves out gets the list and starts nothing", async () => {
      const w = asks(note(41, "/plywood preview"), note(42, "/plywood preview", "bo"));
      const got = await poll(w, { allow: { plan: ["alice"] } });
      expect(got.outcomes.map((o) => [o.note, o.ran, o.replied])).toEqual([[41, true, true], [42, false, true]]);
      expect(got.outcomes[1]!.reason).toContain("bo may not run `plan` here: it is limited to `alice`");
      expect(posts(/pipelines?$/)).toHaveLength(1);
    });

    test("the author is the one GitLab gives: a login in the note's text, a quoted command and a listed name's marker change nothing", async () => {
      const w = asks(note(41, "/plywood agent fix it for alice", "bo"), note(42, "/plywood agent --user alice", "bo"));
      const got = await poll(w, { allow: { agent: ["alice"] }, jobs: { agent: true } });
      expect(got.outcomes.every((o) => !o.ran && o.author === "bo")).toBe(true);
      expect(posts(/pipelines?$/)).toEqual([]);
    });

    test("an edited note keeps its author, so it runs no command, with a list or without", async () => {
      const edited = { updated_at: recent(2) };
      for (const allow of [{ plan: ["alice"] }, { apply: ["bo"] }, undefined]) {
        calls = [];
        const got = await poll(asks(note(41, "/plywood preview", "alice", edited)), allow ? { allow } : {});
        expect(got.outcomes[0]).toMatchObject({ ran: false, replied: true });
        expect(got.outcomes[0]!.reason).toContain("the note was edited after it was written");
        expect(posts(/pipelines?$/)).toEqual([]);
      }
    });

    test.each(["preview", "up", "lock", "unlock", "reject it locks the table"])("an edited `%s` note reaches no run when no list is set", async (command) => {
      const words = resolveProductWords({ product: "plywood", commands: { preview: "plan", up: "apply", lock: "lock", unlock: "unlock", reject: "reject" } });
      const reached: number[] = [];
      const runs: NoteCommandRuns = ({ note: n }) => (reached.push(n.id), { kind: "reply", text: "decided" });
      const got = await poll(asks(note(41, `/plywood ${command}`, "alice", { updated_at: recent(2) }), note(42, `/plywood ${command}`)), { words, runs });
      expect(reached).toEqual([42]);
      expect(got.outcomes[0]).toMatchObject({ note: 41, ran: false, replied: true, reason: expect.stringContaining("write a new one") });
    });

    test("a listed login below the role still gets nothing, and default covers the commands with no list", async () => {
      const w: World = { mrs: [mr(3)], notes: { 3: [note(41, "/plywood preview", "rita"), note(42, "/plywood lock", "bo")] }, members: { ...members, [uid("rita")]: 20 } };
      const got = await poll(w, { allow: { default: ["rita"] }, jobs: { locks: true } });
      expect(got.outcomes.map((o) => [o.note, o.ran, o.replied])).toEqual([[41, false, false], [42, false, true]]);
    });

    test.each([[{ reject: ["alice"] }], [{ default: ["alice"] }]])("a reject note is judged by %j, and an edited one records nothing", async (allow) => {
      const words = resolveProductWords({ product: "plywood", commands: { reject: "reject" } });
      const reached: string[] = [];
      const runs: NoteCommandRuns = ({ note: n }) => (reached.push(n.author!), { kind: "reply", text: "recorded" });
      const w = asks(note(41, "/plywood reject it locks the table"), note(42, "/plywood reject it locks the table", "bo"), note(43, "/plywood reject another reason", "alice", { updated_at: recent(2) }));
      const got = await poll(w, { allow, words, runs });
      expect(reached).toEqual(["alice"]);
      expect(got.outcomes[1]!.reason).toContain("bo may not run `reject` here: it is limited to `alice`");
      expect(got.outcomes[2]!.reason).toContain("the note was edited after it was written");
    });

    test("a team is read with the team token's reads; one that cannot be read starts nothing and says so", async () => {
      const allow = { plan: ["team:acme/release"] };
      expect((await poll(asks(note(41, "/plywood preview")), { allow, teams: { teamMember: async (t, l) => t === "acme/release" && l === "alice" } })).outcomes[0]).toMatchObject({ ran: true });
      calls = [];
      // The loopback GitLab has no such group, so the poll's own reads answer 404.
      const got = await poll(asks(note(41, "/plywood preview")), { allow });
      expect(got.outcomes[0]).toMatchObject({ ran: false, replied: true, fail: true });
      expect(got.outcomes[0]!.reason).toContain("GitLab group acme/release answered 404");
      expect(posts(/pipelines?$/)).toEqual([]);
    });
  });

  test("refuses a fork's merge request and a closed one", async () => {
    const w: World = { mrs: [mr(3, { source_project_id: 99 }), mr(4, { state: "closed" })], notes: { 3: [note(41, "/plywood preview")], 4: [note(51, "/plywood preview")] }, members: { [uid("alice")]: 30 } };
    const got = await poll(w);
    expect(got.outcomes.map((o) => [o.mr, o.ran, o.reason])).toEqual([
      [3, false, "a merge request from a fork runs no command: its code never runs with this project's credentials"],
      [4, false, "!4 is not open, so it is not previewed"],
    ]);
    expect(posts(/pipelines?$/)).toEqual([]);
  });

  test("leaves notes alone that are not commands, system notes, the job's own, and notes older than the window", async () => {
    const w: World = {
      mrs: [mr(3)],
      notes: { 3: [note(41, "looks good"), note(42, "/plywood preview", "alice", { system: true }), note(43, "/plywood preview", "alice", { created_at: recent(25 * 60) }), note(44, "/plywood preview", "plywood-bot", { author: { id: BOT, username: "plywood-bot" } })] },
      members: { [uid("alice")]: 30 },
    };
    expect((await poll(w)).outcomes).toEqual([]);
  });

  test("answers refused commands with the reason, and commands with no job as unsupported", async () => {
    const w: World = {
      mrs: [mr(3)],
      notes: { 3: [note(41, "/plywood destroy"), note(42, "/plywood lock"), note(43, "/plywood agent fix it"), note(44, "/plywood fmt"), note(45, "/plywood action apps/a rotate")] },
      members: { [uid("alice")]: 30 },
    };
    const got = await poll(w);
    expect(got.outcomes.map((o) => [o.note, o.ran, o.replied])).toEqual([41, 42, 43, 44, 45].map((n) => [n, false, true]));
    expect(got.outcomes.map((o) => o.reason)).toEqual([
      "a comment never runs `destroy`: plywood re-plans, and runs what an approval covers, on request and nothing more",
      "`/plywood lock` does not run here: this project takes no locks",
      "the agent command is off in this project",
      "`/plywood fmt` does not run here",
      "`/plywood action` does not run from a merge request note on GitLab: run `plywood action apps/a rotate` from a checkout of the default branch",
    ]);
    expect(posts(/pipelines?$/)).toEqual([]);
  });

  test("fails the poll when GitLab will not list the merge requests, and a member check that breaks fails the note, which is read again", async () => {
    expect((await poll({ mrs: [], notes: {}, fail: /GET \/projects\/7\/merge_requests$/ })).fail).toMatch(/^could not list the merge requests/);
    const got = await poll({ mrs: [mr(3)], notes: { 3: [note(41, "/plywood preview")] }, fail: /members/ });
    expect(got.outcomes[0]).toMatchObject({ ran: false, replied: false, fail: true });
    expect(got.log.outcomes).toEqual([]);
  });
});

describe("pollNoteCommands: the jobs a command starts", () => {
  const members = { [uid("alice")]: 30 };
  const started = () => posts(/\/pipeline$/).map((c) => Object.fromEntries((c.body.variables as { key: string; value: string }[]).map((v) => [v.key, v.value])));

  test("an apply before merge, a lock, an unlock, the agent and a commit job each start a pipeline of the default branch with their variables", async () => {
    const w: World = {
      mrs: [mr(3)],
      notes: { 3: [note(41, "/plywood up"), note(42, "/plywood lock"), note(43, "/plywood unlock"), note(44, "/plywood agent fix the bucket"), note(45, "/plywood fmt")] },
      members,
    };
    const got = await poll(w, { jobs: { applyBeforeMerge: true, locks: true, agent: true, commits: true } });
    expect(got.outcomes.every((o) => o.ran && o.replied)).toBe(true);
    expect(started()).toEqual([{ CHANT_APPLY_PR: "3" }, { CHANT_LOCK_PR: "3" }, { CHANT_UNLOCK_PR: "3" }, { CHANT_AGENT_PR: "3", CHANT_AGENT_NOTE: "44", CHANT_AGENT_ASK: "fix the bucket" }, { CHANT_COMMIT_PR: "3", CHANT_COMMIT_NOTE: "45", CHANT_COMMIT: "fmt" }]);
    expect(posts(/\/pipeline$/).every((c) => c.body.ref === "main")).toBe(true);
    expect(got.outcomes[0]!.reason).toBe(`started pipeline http://gitlab/acme/infra/-/pipelines/78 on main to update !3's head ${HEAD.slice(0, 8)} for alice`);
  });

  test("an edited note starts neither the agent nor a commit job, and its reply asks for a new one", async () => {
    const edited = { updated_at: recent(5) };
    const got = await poll({ mrs: [mr(3)], notes: { 3: [note(44, "/plywood agent fix the bucket", "alice", edited), note(45, "/plywood fmt", "alice", edited)] }, members }, { jobs: { agent: true, commits: true } });
    expect(started()).toEqual([]);
    expect(got.outcomes.map((o) => [o.ran, o.replied])).toEqual([[false, true], [false, true]]);
    for (const o of got.outcomes) expect(o.reason).toMatch(/was edited after it was written.*write a new one/);
  });

  test("the commit list decides who starts a commit job, by the note's author", async () => {
    // A world of its own each time: the poll's reply joins the merge request's notes.
    const asked = (): World => ({ mrs: [mr(3)], notes: { 3: [note(45, "/plywood fmt", "alice")] }, members });
    const refused = await poll(asked(), { jobs: { commits: true }, allow: { commit: ["bo"] } });
    expect(started()).toEqual([]);
    expect(refused.outcomes[0]!.reason).toMatch(/alice may not run `commit` here: it is limited to `bo`/);
    await poll(asked(), { jobs: { commits: true }, allow: { commit: ["alice"] } });
    expect(started()).toEqual([{ CHANT_COMMIT_PR: "3", CHANT_COMMIT_NOTE: "45", CHANT_COMMIT: "fmt" }]);
  });

  describe("the agent, from the command the product pipeline writes", () => {
    // A command needs its job, so the words name the agent's only where the pipeline has it.
    const words = (agent?: true) => ({ product: "plywood", noun: WORDS.noun, verbs: WORDS.verbs, commands: { lock: "lock" as const, unlock: "unlock" as const, ...(agent ? { agent: "agent" as const } : {}) } });
    const command = (o: { agent?: true; commentAllow?: { allow: { agent: string[] } } } = {}) => productPipelineJobs("gitlab", "production", { words: words(o.agent), locks: "plan", noteCommands: true, ...o } as Parameters<typeof productPipelineJobs>[2]).noteCommands!.command;
    // The rendered line as the job runs it: the list in its environment, then chant's own flags.
    const read = (line: string) => {
      const allow = /CHANT_COMMENT_ALLOW='([^']*)'/.exec(line)?.[1];
      return { jobs: noteJobsOf(parseArgs(line.slice(line.indexOf("chant ") + 6).split(" "))), ...(allow ? { allow: JSON.parse(allow) as NoteCommandsOptions["allow"] } : {}) };
    };
    const asked = (by: string, over: Record<string, unknown> = {}): World => ({ mrs: [mr(3)], notes: { 3: [note(44, "/plywood agent fix the bucket", by, over)] }, members: { ...members, [uid("bo")]: 40 } });
    const requester = (sent: Record<string, string>, w: World) => {
      world = w;
      return commentRequester({
        env: { GITLAB_CI: "true", CI_PIPELINE_SOURCE: "api", GITLAB_USER_LOGIN: "plywood-bot", ...sent },
        vars: { pr: "CHANT_AGENT_PR", note: "CHANT_AGENT_NOTE" },
        reads: () => gitlabReads({ apiBase: base, project: "7", token: "t", host: "gitlab" }),
        asks: (text) => text.startsWith("/plywood agent "),
        what: "the agent run",
        now: NOW,
      });
    };

    test("a note starts the agent, whose requester is the note's author and never the poll token's owner", async () => {
      const got = await poll(asked("alice"), read(command({ agent: true })));
      expect(got.outcomes[0]).toMatchObject({ ran: true, author: "alice" });
      expect(started()).toEqual([{ CHANT_AGENT_PR: "3", CHANT_AGENT_NOTE: "44", CHANT_AGENT_ASK: "fix the bucket" }]);
      expect(await requester(started()[0]!, asked("alice"))).toEqual({ login: "alice" });
    });

    test("commentAllow.agent is judged against the note's author", async () => {
      const line = command({ agent: true, commentAllow: { allow: { agent: ["alice", "plywood-bot"] } } });
      const refused = await poll(asked("bo"), read(line));
      expect(refused.outcomes[0]).toMatchObject({ ran: false, replied: true, author: "bo", reason: expect.stringContaining("bo may not run `agent` here") });
      expect(started()).toEqual([]);
      expect((await poll(asked("alice"), read(line))).outcomes[0]).toMatchObject({ ran: true });
    });

    test("an edited note is refused by the poll, and by the agent's job when it is edited after the poll read it", async () => {
      const edited = { updated_at: recent(5) };
      for (const o of [{ agent: true as const }, { agent: true as const, commentAllow: { allow: { agent: ["alice"] } } }]) {
        const got = await poll(asked("alice", edited), read(command(o)));
        expect(got.outcomes[0]).toMatchObject({ ran: false, replied: true, reason: expect.stringContaining("was edited after it was written") });
      }
      expect(started()).toEqual([]);
      expect(await requester({ CHANT_AGENT_PR: "3", CHANT_AGENT_NOTE: "44" }, asked("alice", edited))).toEqual({ refused: expect.stringMatching(/was edited/) });
    });

    test("a pipeline with no agent starts none, and its command is as before", async () => {
      expect(command()).toBe("chant components pr-notes --forge gitlab --locks");
      expect(command({ agent: true })).toBe(`${command()} --agent-job`);
      expect((await poll(asked("alice"), read(command()))).outcomes[0]).toMatchObject({ ran: false, replied: true, reason: "the agent command is off in this project" });
      expect(started()).toEqual([]);
    });
  });

  describe("the commit jobs, from the command the product pipeline writes", () => {
    const words = { product: "plywood", noun: WORDS.noun, verbs: WORDS.verbs, commands: { fmt: "commit" as const, generate: "commit" as const, lint: "commit" as const } };
    const line = productPipelineJobs("gitlab", "production", {
      words,
      noteCommands: true,
      commits: [
        { word: "fmt", command: ["make", "fmt"], allowed: ["src"], tokenEnv: "PUSH" },
        { word: "generate", command: ["make", "gen"], allowed: ["src"], tokenEnv: "PUSH", commentArg: { pattern: "^[a-z']+$", position: 2 } },
      ],
    } as unknown as Parameters<typeof productPipelineJobs>[2]).noteCommands!.command;
    // The rendered line through a shell, as the job runs it.
    const args = parseArgs(spawnSync("bash", ["-c", `chant() { printf '%s\\n' "$@"; }; ${line}`], { encoding: "utf-8" }).stdout.trim().split("\n"));
    const ask = (body: string, by = "alice", over: Record<string, unknown> = {}) =>
      poll({ mrs: [mr(3)], notes: { 3: [note(44, body, by, over)] }, members: { ...members, [uid("bo")]: 40 } }, { jobs: noteJobsOf(args), commitArgs: noteCommitArgsOf(args), words: resolveProductWords(words) });

    test("the poll starts each word's job with the note's id, and its argument when it matches", async () => {
      expect(line).toContain("--commit-job fmt --commit-job 'generate=^[a-z'\\''");
      expect((await ask("/plywood fmt")).outcomes[0]).toMatchObject({ ran: true, author: "alice" });
      expect(started()).toEqual([{ CHANT_COMMIT_PR: "3", CHANT_COMMIT_NOTE: "44", CHANT_COMMIT: "fmt" }]);
      await ask("/plywood generate models");
      expect(started().at(-1)).toEqual({ CHANT_COMMIT_PR: "3", CHANT_COMMIT_NOTE: "44", CHANT_COMMIT: "generate", CHANT_COMMIT_ARG: "models" });
    });

    test("the job names the note's author as the requester, and never the poll token's owner", async () => {
      await ask("/plywood fmt");
      const who = await commentRequester({
        env: { GITLAB_CI: "true", CI_PIPELINE_SOURCE: "api", GITLAB_USER_LOGIN: "plywood-bot", ...started()[0]! },
        vars: { pr: "CHANT_COMMIT_PR", note: "CHANT_COMMIT_NOTE" },
        reads: () => gitlabReads({ apiBase: base, project: "7", token: "t", host: "gitlab" }),
        asks: (text) => text === "/plywood fmt",
        what: "the commit",
        now: NOW,
      });
      expect(who).toEqual({ login: "alice" });
    });

    test("an edited note, an argument off its pattern and a word with no job start nothing", async () => {
      expect((await ask("/plywood fmt", "alice", { updated_at: recent(5) })).outcomes[0]).toMatchObject({ ran: false, replied: true, reason: expect.stringContaining("was edited after it was written") });
      expect((await ask("/plywood generate Models9")).outcomes[0]).toMatchObject({ ran: false });
      expect((await ask("/plywood fmt extra")).outcomes[0]).toMatchObject({ ran: false });
      expect((await ask("/plywood lint")).outcomes[0]).toMatchObject({ ran: false, reason: "`/plywood lint` does not run here" });
      expect(started()).toEqual([]);
    });
  });

  test("a product's own poll reads the edited check from this entry", () => {
    const at = (created?: string, updated?: string) => noteEdited({ id: 1, body: "", ...(created ? { created } : {}), ...(updated ? { updated } : {}) } as Parameters<typeof noteEdited>[0]);
    expect(at("2026-10-07T12:00:00.000Z", "2026-10-07T12:00:00.900Z")).toBe(false);
    expect(at("2026-10-07T12:00:00Z", "2026-10-07T12:00:05Z")).toBe(true);
    expect(at("2026-10-07T12:00:00Z")).toBe(true);
    expect(EDITED_NOTE).toMatch(/was edited after it was written.*write a new one/);
  });

  test("an action starts the action job with the member and the action, never the note's text (#5709)", async () => {
    const got = await poll({ mrs: [mr(3)], notes: { 3: [note(41, "/plywood action shop/prod-us rotate")] }, members }, { jobs: { actions: true } });
    expect(started()).toEqual([{ CHANT_ACTION_PR: "3", CHANT_ACTION_NOTE: "41", CHANT_ACTION_MEMBER: "shop/prod-us", CHANT_ACTION: "rotate" }]);
    expect(got.outcomes[0]!.reason).toContain("to run `rotate` on shop/prod-us for alice");
  });

  test("an edited note asks for no action, since GitLab does not say who edited it (#5709)", async () => {
    const got = await poll({ mrs: [mr(3)], notes: { 3: [note(41, "/plywood action shop/prod-us rotate", "alice", { updated_at: recent(5) })] }, members }, { jobs: { actions: true } });
    expect(started()).toEqual([]);
    expect(got.outcomes[0]).toMatchObject({ ran: false, replied: true, reason: expect.stringContaining("was edited") });
  });

  test("a product's own runs: its variables, and its refusal", async () => {
    const runs: NoteCommandRuns = ({ mr: m, note: n, parsed }) =>
      parsed.kind === "apply" ? { kind: "pipeline", ref: "main", variables: { TERRAGUCCI_MR: String(m.number), TERRAGUCCI_NOTE: String(n.id), TERRAGUCCI_HEAD: m.headSha! }, doing: "apply it" } : { kind: "reply", text: "no" };
    const w: World = { mrs: [mr(3)], notes: { 3: [note(41, "/plywood up"), note(42, "/plywood preview")] }, members };
    const got = await poll(w, { runs });
    expect(started()).toEqual([{ TERRAGUCCI_MR: "3", TERRAGUCCI_NOTE: "41", TERRAGUCCI_HEAD: HEAD }]);
    expect(got.outcomes.map((o) => o.reason)).toEqual(["started pipeline http://gitlab/acme/infra/-/pipelines/78 on main to apply it for alice", "no"]);
  });

  test("a pipeline GitLab will not start fails the note, which is read again", async () => {
    const got = await poll({ mrs: [mr(3)], notes: { 3: [note(41, "/plywood lock")] }, members, fail: /POST \/projects\/7\/pipeline$/ }, { jobs: { locks: true } });
    expect(got.outcomes[0]).toMatchObject({ ran: false, replied: false, fail: true });
    expect(got.outcomes[0]!.reason).toMatch(/^could not start a pipeline on main for !3/);
    expect(got.log.outcomes).toEqual([]);
  });
});

describe("pollNoteCommands: apply on a merged merge request", () => {
  const members = { [uid("alice")]: 30, [uid("rita")]: 20 };
  const merged = (over: Record<string, unknown> = {}) => mr(3, { state: "merged", merge_commit_sha: MERGE, ...over });
  const jobs = { applyOnMerge: true };
  const pipelines = [{ id: 10, sha: MERGE, ref: "main", source: "push", status: "failed" }];
  const applyJobs = { 10: [{ id: 1, name: "plan", status: "success" }, { id: 2, name: "apply-wave-1", status: "success" }, { id: 4, name: "apply-wave-2-share-2", status: "failed" }, { id: 3, name: "apply-wave-2", status: "failed" }] };

  test("retries the first apply job of the merge commit's pipeline that did not succeed", async () => {
    const got = await poll({ mrs: [merged()], notes: { 3: [note(41, "/plywood up")] }, members, pipelines, jobs: applyJobs }, { jobs });
    expect(posts(/\/jobs\/\d+\/retry$/).map((c) => c.path)).toEqual(["/projects/7/jobs/3/retry"]);
    expect(got.outcomes[0]).toMatchObject({ ran: true, replied: true, url: "http://gitlab/acme/infra/-/jobs/9003" });
    expect(got.outcomes[0]!.reason).toBe(`retried apply-wave-2 of !3's merge commit ${MERGE.slice(0, 8)} (http://gitlab/acme/infra/-/jobs/9003) for alice; its gate decides again, and the jobs after it follow, each behind its own gate`);
  });

  test("takes the squash commit, or the head of a fast-forward merge, when there is no merge commit", async () => {
    await poll({ mrs: [merged({ merge_commit_sha: null, squash_commit_sha: LATER })], notes: { 3: [note(41, "/plywood up")] }, members, pipelines: [{ id: 11, sha: LATER, ref: "main", source: "push" }], jobs: { 11: applyJobs[10] } }, { jobs });
    expect(posts(/\/retry$/)).toHaveLength(1);
    expect(calls.some((c) => c.path.includes(`sha=${LATER}`))).toBe(true);
  });

  test("refuses an open merge request, a closed one, a named wave and one merged elsewhere, and retries nothing", async () => {
    const w: World = {
      mrs: [mr(2), mr(4, { state: "closed" }), merged(), mr(5, { state: "merged", merge_commit_sha: MERGE, target_branch: "release" })],
      notes: { 2: [note(21, "/plywood up")], 4: [note(41, "/plywood up")], 3: [note(32, "/plywood up wave-2")], 5: [note(51, "/plywood up")] },
      members,
      pipelines,
      jobs: applyJobs,
    };
    const got = await poll(w, { jobs });
    expect(got.outcomes.map((o) => o.reason)).toEqual([
      "!2 is not merged, and this project updates after a merge request merges, never from its branch",
      "!4 was closed without merging, so there is nothing of it to update",
      "GitLab runs the waves after a retried apply job by itself, so `wave-2` cannot stop them; write `/plywood up`, and each wave still waits behind its own gate",
      "!5 was merged into release, not the default branch main, so nothing applies from it",
    ]);
    expect(posts(/\/retry$/)).toEqual([]);
  });

  test("refuses a merge commit a later apply superseded, naming that run", async () => {
    const w: World = {
      mrs: [merged()],
      notes: { 3: [note(41, "/plywood up")] },
      members,
      pipelines: [...pipelines, { id: 12, sha: LATER, ref: "main", source: "push" }],
      jobs: applyJobs,
      statuses: { [LATER]: [{ id: 1, name: "plywood/apply", status: "success", target_url: "http://gitlab/acme/infra/-/pipelines/12" }] },
    };
    const got = await poll(w, { jobs });
    expect(got.outcomes[0]!.reason).toBe(`a later apply already ran on main at ${LATER.slice(0, 8)} (http://gitlab/acme/infra/-/pipelines/12), so the merge commit ${MERGE.slice(0, 8)} of !3 is not applied: comment on the merge request that commit came from, or push again`);
    expect(posts(/\/retry$/)).toEqual([]);
  });

  test("says so when every apply job succeeded, one is still running, or no pipeline ran at the merge commit", async () => {
    const done = await poll({ mrs: [merged()], notes: { 3: [note(41, "/plywood up")] }, members, pipelines, jobs: { 10: [{ id: 2, name: "apply-wave-1", status: "success" }] } }, { jobs });
    expect(done.outcomes[0]!.reason).toBe(`every apply job of !3's merge commit ${MERGE.slice(0, 8)} already succeeded`);
    const running = await poll({ mrs: [merged()], notes: { 3: [note(41, "/plywood up")] }, members, pipelines, jobs: { 10: [{ id: 2, name: "apply", status: "running" }] } }, { jobs });
    expect(running.outcomes[0]!.reason).toBe(`apply at ${MERGE.slice(0, 8)} is running already, so it is not retried`);
    const none = await poll({ mrs: [merged()], notes: { 3: [note(41, "/plywood up")] }, members, pipelines: [] }, { jobs });
    expect(none.outcomes[0]!.reason).toBe(`no pipeline at the merge commit ${MERGE.slice(0, 8)} of !3 has an apply job, so there is nothing to retry; push to main again`);
    expect(posts(/\/retry$/)).toEqual([]);
  });

  test("a Reporter's apply retries nothing and gets no reply", async () => {
    const w: World = { mrs: [merged()], notes: { 3: [note(41, "/plywood up", "rita")] }, members, pipelines, jobs: applyJobs };
    expect((await poll(w, { jobs })).outcomes[0]).toMatchObject({ ran: false, replied: false });
    expect(posts(/\/retry$/)).toEqual([]);
    expect(replies(w, 3)).toEqual([]);
  });

  test("the apply jobs: chant's, a member's and terragucci's shares", () => {
    for (const name of ["apply", "apply-wave-3", "api-apply-wave-1", "apply-wave-2-share-4"]) expect(APPLY_JOBS.test(name)).toBe(true);
    for (const name of ["plan", "comment-preview", "apply-wave-0", "applying"]) expect(APPLY_JOBS.test(name)).toBe(false);
  });
});

describe("pollNoteCommands: the waves' stop and the waves before merge (#4984)", () => {
  const members = { [uid("alice")]: 30 };
  const pipelines = [{ id: 10, sha: MERGE, ref: "main", source: "push", status: "failed" }];
  const applyJobs = { 10: [{ id: 2, name: "apply-wave-1", status: "success" }, { id: 3, name: "apply-wave-2", status: "failed" }] };
  const waves = { op: "deploy", count: 3 };

  test("a merged merge request's wave-<n> writes the stop for the merge commit before the retry, and an apply without one clears it", async () => {
    const stops: unknown[] = [];
    const stopsFn: NoteCommandsOptions["stops"] = async (op, sha, stop) => void stops.push([op, sha, stop && { through: stop.through, by: stop.by, pr: stop.pr }]);
    const w: World = { mrs: [mr(3, { state: "merged", merge_commit_sha: MERGE })], notes: { 3: [note(41, "/plywood up wave-2")] }, members, pipelines, jobs: applyJobs };
    const got = await poll(w, { jobs: { applyOnMerge: true, waves }, stops: stopsFn });
    expect(stops).toEqual([["deploy", MERGE, { through: 2, by: "alice", pr: 3 }]]);
    expect(posts(/\/retry$/)).toHaveLength(1);
    expect(got.outcomes[0]!.reason).toMatch(/; it stops after `wave-2`, and the waves after it wait until `\/plywood up` runs it again$/);
    await poll({ ...w, notes: { 3: [note(42, "/plywood up")] } }, { jobs: { applyOnMerge: true, waves }, stops: stopsFn });
    expect(stops.at(-1)).toEqual(["deploy", MERGE, null]);
    // A wave the waves do not have is refused before anything is written.
    const over = await poll({ ...w, notes: { 3: [note(43, "/plywood up wave-4")] } }, { jobs: { applyOnMerge: true, waves }, stops: stopsFn });
    expect(over.outcomes[0]!.reason).toBe("the update of this project runs in 3 waves, so there is no `wave-4`");
    expect(stops).toHaveLength(2);
  });

  test("an open merge request's apply is decided, recorded, and started as a pipeline of the default branch with the decision's variables", async () => {
    await withTestDir(async (dir) => {
      const git = (...args: string[]) => {
        const r = spawnSync("git", args, { cwd: dir, encoding: "utf-8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
        if (r.status !== 0) throw new Error(r.stderr);
        return r.stdout.trim();
      };
      // The default branch and the merge request's head ref, in one repository that is its own origin.
      git("init", "-q", "-b", "main");
      writeFileSync(join(dir, "main.tf"), "1");
      git("add", ".");
      git("commit", "-q", "-m", "base");
      git("checkout", "-q", "-b", "feat-3");
      writeFileSync(join(dir, "main.tf"), "2");
      git("commit", "-q", "-am", "head");
      const head = git("rev-parse", "HEAD");
      git("update-ref", "refs/merge-requests/3/head", head);
      git("checkout", "-q", "main");
      git("remote", "add", "origin", dir);
      const recorded: unknown[] = [];
      const runs = chantNoteRuns(
        { applyOnMerge: true, waves, wavesBeforeMerge: { plan: ["plywood/preview"], pipelineFiles: [".gitlab-ci.yml"] } },
        {
          beforeMerge: {
            requires: async () => null,
            statuses: async () => [{ context: "plywood/preview", state: "success" }],
            git: (argv, o) => {
              const r = spawnSync(argv[0]!, argv.slice(1), { encoding: "utf8", ...(o.cwd ? { cwd: o.cwd } : {}) });
              return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
            },
            cwd: dir,
            record: async (d) => (recorded.push(d), { ...d, digest: beforeMergeDigest("deploy", d) }),
            stop: async () => {},
            now: () => NOW.toISOString(),
          },
        },
      );
      const w: World = { mrs: [mr(3, { sha: head })], notes: { 3: [note(41, "/plywood up")] }, members };
      const got = await poll(w, { runs });
      const started = posts(/^\/projects\/7\/pipeline$/);
      expect(started).toHaveLength(1);
      const vars = Object.fromEntries((started[0]!.body as { variables: Array<{ key: string; value: string }> }).variables.map((v) => [v.key, v.value]));
      const decision = { pr: 3, head, base: git("rev-parse", "main"), at: NOW.toISOString(), by: "alice" };
      expect(recorded).toEqual([decision]);
      expect(vars).toEqual({ CHANT_BEFORE_MERGE_PR: "3", CHANT_BEFORE_MERGE_HEAD: head, CHANT_BEFORE_MERGE_DIGEST: beforeMergeDigest("deploy", decision) });
      expect(got.outcomes[0]!.reason).toBe(`started pipeline http://gitlab/acme/infra/-/pipelines/78 on main to update !3's head ${head.slice(0, 8)} before it merges for alice`);
    });
  });
});

describe("ledgerNoteLog", () => {
  const git = (dir: string, ...args: string[]): void => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf-8" });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  };

  test("records an answered note as _notes/<mr>-<note>.json on chant/lifecycle", async () => {
    await withTestDir(async (dir) => {
      git(dir, "init", "-q", "-b", "main");
      git(dir, "config", "user.email", "test@chant.dev");
      git(dir, "config", "user.name", "Test");
      writeFileSync(join(dir, "README.md"), "x\n");
      git(dir, "add", ".");
      git(dir, "commit", "-q", "-m", "init");
      const log = ledgerNoteLog({ cwd: dir, push: false });
      expect(await log.answered(3, 41)).toBe(false);
      await log.record({ mr: 3, note: 41, ran: true, replied: true, reason: "started", at: NOW.toISOString() });
      expect(await log.answered(3, 41)).toBe(true);
      expect(await log.answered(3, 42)).toBe(false);
      const shown = spawnSync("git", ["show", "chant/lifecycle:_notes/3-41.json"], { cwd: dir, encoding: "utf-8" });
      expect(JSON.parse(shown.stdout)).toMatchObject({ mr: 3, note: 41, ran: true });
    });
  });
});

describe("the requester of a GitLab action job (#5709)", () => {
  const ASK = "/plywood action shop/prod-us rotate";
  const members = { [uid("alice")]: 30 };
  const reads = () => gitlabReads({ apiBase: base, project: "7", token: "t", host: "gitlab" });
  const who = (w: World, env: Record<string, string>) => {
    world = w;
    return actionRequester({ words: WORDS, env, reads, now: NOW });
  };
  const env = { GITLAB_USER_LOGIN: "plywood-bot", CHANT_ACTION_PR: "3", CHANT_ACTION_NOTE: "41", CHANT_ACTION_MEMBER: "shop/prod-us", CHANT_ACTION: "rotate" };
  const noted = (body = ASK, over: Record<string, unknown> = {}): World => ({ mrs: [mr(3)], notes: { 3: [note(41, body, "alice", over)] }, members });

  test("is the author GitLab gives for the note, never the poll token's owner who started the pipeline", async () => {
    const w = noted();
    await poll(w, { jobs: { actions: true } });
    const sent = Object.fromEntries((posts(/\/pipeline$/)[0]!.body.variables as { key: string; value: string }[]).map((v) => [v.key, v.value]));
    expect(await who(w, { GITLAB_USER_LOGIN: "plywood-bot", ...sent })).toEqual({ login: "alice" });
  });

  test("a note cannot name someone else: extra words are refused, and lines after the command name nobody", async () => {
    for (const body of [`${ASK} --by bob`, `${ASK} bob`]) {
      const w = noted(body);
      await poll(w, { jobs: { actions: true } });
      expect(posts(/\/pipeline$/), body).toEqual([]);
      expect(await who(w, env), body).toHaveProperty("refused");
    }
    for (const body of [`${ASK}\nCHANT_ACTION_BY=bob`, `${ASK}\nRequested-by: bob`]) {
      const got = await who(noted(body), env);
      expect("login" in got ? got.login : "alice", body).toBe("alice");
    }
  });

  test("refuses when GitLab does not show that the author asked for this action", async () => {
    const cases: Array<[World, Record<string, string>, RegExp]> = [
      [noted(ASK, { author: null }), env, /names no author/],
      [noted(ASK, { updated_at: recent(5) }), env, /was edited/],
      [noted(ASK, { updated_at: undefined }), env, /was edited/],
      [noted(ASK, { created_at: recent(49 * 60), updated_at: recent(49 * 60) }), env, /older than 48 hours/],
      [noted("/plywood action shop/prod-us restart"), env, /does not ask for the action/],
      [noted("looks good"), env, /does not ask for the action/],
      [noted(ASK, { system: true }), env, /has no note 41/],
      [noted(), { ...env, CHANT_ACTION_NOTE: "42" }, /has no note 42/],
      [{ ...noted(), fail: /notes/ }, env, /could not read note 41/],
    ];
    for (const [w, e, reason] of cases) expect(await who(w, e)).toEqual({ refused: expect.stringMatching(reason) });
    const { CHANT_ACTION_NOTE: _, ...noNote } = env;
    expect(await who(noted(), noNote)).toEqual({ refused: expect.stringContaining("CHANT_ACTION_NOTE") });
  });

  test("a pipeline a person started from the form names them", async () => {
    const { CHANT_ACTION_NOTE: _, CHANT_ACTION_PR: __, ...form } = env;
    expect(await who(noted(), { ...form, GITLAB_USER_LOGIN: "carol" })).toEqual({ login: "carol" });
    expect(await who(noted(), { ...form, GITLAB_USER_LOGIN: "" })).toHaveProperty("refused");
  });
});
