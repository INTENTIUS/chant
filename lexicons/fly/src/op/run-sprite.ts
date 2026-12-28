/**
 * A Sprite as the host of op runs: the {@link RunMachineHost} the runtime in
 * ./sprites-runtime.ts is built on, over the Sprites client the activities use.
 *
 * It is the interface the fly, k8s and aws hosts implement, with one Sprite
 * in place of a machine per run. What that changes:
 *
 * - **start** makes the Sprite the first time and wakes it after that. It
 *   starts the run as a detached process and returns (./sprite-scripts.ts).
 * - **One run at a time on the whole Sprite**, of any op and repository, since
 *   runs share its disk. A second one is refused. The lock is on the Sprite,
 *   so it holds between clients on different machines.
 * - **list** and **wait** read what the runs left on the Sprite's disk. Asking
 *   wakes a sleeping Sprite.
 * - **remove** deletes the run's files. The Sprite stays.
 *
 * With `state.checkpoint` the Sprite goes back to a named checkpoint before
 * the run. A restore restarts the Sprite and ends whatever runs on it, so it
 * is done under a reservation: the lock, taken for this run beforehand. A
 * reservation ends with the restart. A start that gets in between then has the
 * Sprite, and this one is refused.
 *
 * Every request names the Sprites 2 API, whatever `SPRITES_API_VERSION` says.
 */

import { createHash } from "node:crypto";
import { isForgeTokenVar, RunMachineExistsError, shellQuote, type RunIdentity, type RunMachine, type RunMachineExit, type RunMachineHost, type RunMachineSpec } from "@intentius/chant/op/host";
import type { SpritesProfile } from "../config";
import { listCheckpoints, pickCheckpointByComment, runSpriteCommand, spriteCheckpoint, spriteRestore, type SpriteExecResult, type SpritesHttp } from "./activities/sprites";
import { SPRITES_2_API_VERSION } from "./activities/sprites-api-version";
import { refuseLongLived } from "./sprite-credentials";
import { ANSWER, BOOT, FORGET, LAUNCH, LIST, READ, READ_WAIT_S, RELEASE, RESERVE, runScriptOf, setupScript, STDIN_END, STOP, SUPERVISE } from "./sprite-scripts";

/** Bytes read by one command. */
const READ_BYTES = 256 * 1024;
/** An offset past any output: a read from here waits for the end and returns nothing. */
const PAST_THE_END = 2 ** 50;

export interface RunSpriteOptions {
  /** The Sprites API's base URL, without a trailing slash. */
  base: string;
  token?: string;
  http: SpritesHttp;
  /** The Sprite's name. */
  sprite: string;
  image?: string;
  size?: SpritesProfile["size"];
  /** Bash that prepares the Sprite, run again when its text changes. */
  setup?: string;
  /** `disk` keeps everything between runs; a checkpoint's comment restores the newest one with it before each run. */
  state?: SpritesProfile["state"];
  /** The network policy the Sprite must have. Undefined leaves the one it has. */
  networkPolicy?: SpritesProfile["networkPolicy"];
  /** Credentials for one run, asked for as it starts. */
  credentials?: () => Promise<Record<string, string>>;
  /** Wait between two attempts after a failure. Default 1500 ms. */
  pollMs?: number;
  /** How long requests may fail before giving up. Default 10 minutes. */
  patienceMs?: number;
  /** How long one short command may take, waking the Sprite included. Default 3 minutes. */
  commandMs?: number;
  /** Half seconds a read waits on the Sprite. Default {@link READ_WAIT_S} seconds' worth. */
  readWaits?: number;
}

/** A run's name on the Sprite: its id may hold any character. */
export const runKey = (runId: string): string => createHash("sha256").update(runId).digest("hex").slice(0, 16);

/** What a script answered: the words after {@link ANSWER}, and all that follows that line. */
interface Answer {
  word: string;
  detail: string;
  rest: string;
}

function answerOf(result: SpriteExecResult, sprite: string): Answer {
  const at = result.stdout.startsWith(ANSWER) ? 0 : result.stdout.indexOf(`\n${ANSWER}`) + 1;
  if (at === 0 && !result.stdout.startsWith(ANSWER)) {
    throw new Error(`Sprite ${sprite} did not answer (exit ${result.exitCode}): ${(result.stderr || result.stdout).trim().slice(-500) || "no output"}`);
  }
  const end = result.stdout.indexOf("\n", at);
  const [word, ...detail] = result.stdout.slice(at + ANSWER.length, end).split(" ");
  return { word, detail: detail.join(" "), rest: result.stdout.slice(end + 1) };
}

const LOST: RunMachineExit = { kind: "lost", reason: "the Sprite stopped or restarted, and the run's processes ended with it" };

function exitOf({ word, detail }: Pick<Answer, "word" | "detail">): RunMachineExit | undefined {
  if (word === "exit") return { kind: "exited", exitCode: Number(detail) };
  if (word === "lost") return LOST;
  if (word === "gone") return { kind: "lost", reason: "the Sprite no longer has the run's files; it was restored, or another client cleared them" };
  return undefined;
}

function identityOf(text: string): RunIdentity | undefined {
  try {
    const run = JSON.parse(text) as Partial<RunIdentity> | null;
    return run?.repo && run.op && run.runId && run.startedAt ? (run as RunIdentity) : undefined;
  } catch {
    return undefined;
  }
}

/** JSON with every object's keys in order, to compare a policy with the one the API returns. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

const pauseFor = (ms: number, signal?: AbortSignal): Promise<void> => new Promise((done) => {
  if (signal?.aborted) return done();
  const wake = () => { clearTimeout(timer); signal?.removeEventListener("abort", wake); done(); };
  const timer = setTimeout(wake, ms);
  signal?.addEventListener("abort", wake, { once: true });
});

/** The Sprite is not there. */
class NoSpriteError extends Error {}

export function runSprite(opts: RunSpriteOptions): RunMachineHost {
  const { base, http, sprite } = opts;
  const checkpoint = typeof opts.state === "object" ? opts.state.checkpoint : undefined;
  const pollMs = opts.pollMs ?? 1_500;
  const patienceMs = opts.patienceMs ?? 600_000;
  const commandMs = opts.commandMs ?? 180_000;
  const readWaits = opts.readWaits ?? READ_WAIT_S * 2;
  const url = `${base}/v1/sprites/${encodeURIComponent(sprite)}`;
  const target = { id: sprite, endpoint: base, token: opts.token };
  const digest = opts.setup ? createHash("sha256").update(opts.setup).digest("hex").slice(0, 16) : "";

  const failed = (what: string, res: { status: number; text: string }): Error => new Error(`${what} failed (${res.status}): ${res.text.slice(0, 500)}`);

  /** Run one of ./sprite-scripts.ts. `input` follows the script on stdin, each item ended by a NUL. */
  const ask = async (script: string, args: (string | number)[], input: string[] = [], signal?: AbortSignal, timeoutMs = commandMs): Promise<Answer> => {
    const result = await runSpriteCommand({
      ...target,
      argv: [...BOOT, ...args.map(String)],
      label: "chant op run",
      stdin: [script, ...input].map((item) => `${item}\0`).join(""),
      speaks: SPRITES_2_API_VERSION,
      timeoutMs,
    }, signal);
    return answerOf(result, sprite);
  };

  const exists = async (): Promise<boolean> => {
    const res = await http("GET", url);
    if (res.status === 404) return false;
    if (res.status >= 300) throw failed(`reading Sprite ${sprite}`, res);
    return true;
  };

  /** Why the Sprite could not be taken. */
  const refusal = (answer: Answer, spec: RunMachineSpec): Error => {
    if (answer.word === "missing") return new Error(`sprites runtime: Sprite ${sprite} has no \`${answer.detail}\`. Use an image that has bash, git, Node, coreutils and util-linux.`);
    if (answer.word === "no-lease") {
      return new Error(
        `sprites runtime: \`sprite-env keep-awake\` failed on Sprite ${sprite}, so the Sprite could fall asleep during the run; nothing was started. ` +
          "The runtime needs a Sprites 2 Sprite. An organization that has used Sprites 1 makes its new Sprites there until an admin turns on Sprites 2 in the organization's settings; " +
          `do that and delete this Sprite, and the next run makes a new one.${answer.rest.trim() ? ` It said: ${answer.rest.trim()}` : ""}`,
      );
    }
    if (answer.word !== "busy") return new Error(`sprites runtime: starting the run on Sprite ${sprite} failed: ${[answer.word, answer.detail].filter(Boolean).join(" ")}`);
    const other = identityOf(answer.rest);
    if (!other) return new Error(`sprites runtime: Sprite ${sprite} is being prepared for another run. One run at a time: try again when it has ended.`);
    if (other.op === spec.run.op && other.repo === spec.run.repo) return new RunMachineExistsError(spec.name);
    return new Error(
      `sprites runtime: Sprite ${sprite} is running op "${other.op}" of ${other.repo} (run ${other.runId}). ` +
        `One run at a time on a Sprite: wait for it, cancel it from its repository with \`chant run cancel ${other.op} --on sprites --force\`, or name another Sprite in the profile.`,
    );
  };

  const reserve = async (spec: RunMachineSpec): Promise<void> => {
    const answer = await ask(RESERVE, [runKey(spec.run.runId)]);
    if (answer.word !== "reserved") throw refusal(answer, spec);
  };

  /** Make the Sprite. False when another client has just made it. */
  const create = async (): Promise<boolean> => {
    const { cpus, memoryGb, diskGb } = opts.size ?? {};
    const res = await http("POST", `${base}/v1/sprites`, {
      name: sprite,
      config: {
        // Stopped rather than suspended when idle: a suspended Sprite's memory is saved, and a run's credentials were in it.
        auto_idle: "warm",
        ...(opts.image ? { image_url: opts.image } : {}),
        ...(cpus ? { max_cpus: cpus } : {}),
        ...(memoryGb ? { max_ram_gb: memoryGb } : {}),
        ...(diskGb ? { max_disk_gb: diskGb } : {}),
      },
    });
    if (res.status === 409 && res.text.includes("already_exists")) return false;
    if (res.status >= 300) throw failed(`sprites runtime: making Sprite ${sprite}`, res);
    return true;
  };

  const readPolicy = async (): Promise<unknown[]> => {
    const res = await http("GET", `${url}/policy/network`);
    if (res.status >= 300) throw failed(`reading the network policy of Sprite ${sprite}`, res);
    return (JSON.parse(res.text) as { rules?: unknown[] }).rules ?? [];
  };

  /** The first checkpoint of a Sprite this start made: its setup, and nothing of any run. */
  const checkpointNew = async (): Promise<void> => {
    if (opts.setup) {
      const script = `${setupScript(shellQuote(opts.setup), digest)}\nprintf '${ANSWER}ready\\n'`;
      await ask(script, [], [], undefined, 3_600_000).catch((err: unknown) => {
        throw new Error(`sprites runtime: preparing the new Sprite ${sprite} failed, so it has no checkpoint "${checkpoint}". Delete the Sprite and run again. ${err instanceof Error ? err.message : String(err)}`);
      });
    }
    await spriteCheckpoint({ ...target, comment: checkpoint }, undefined, http);
  };

  const launch = async (spec: RunMachineSpec, env: Record<string, string>, fresh: boolean): Promise<void> => {
    const entrypoint = spec.command[spec.command.length - 1];
    const script = runScriptOf(Object.keys(spec.env), opts.setup ? setupScript(shellQuote(opts.setup), digest) : undefined, entrypoint);
    const key = runKey(spec.run.runId);
    const input = [SUPERVISE, JSON.stringify(spec.run), script, ...Object.entries(env).map(([name, value]) => `${name}=${value}`), STDIN_END];
    let answer: Answer;
    try {
      answer = await ask(LAUNCH, [key, fresh ? "fresh" : "keep"], input);
    } catch (err) {
      // The run may have started and the answer been lost.
      const now = await ask(READ, [key, PAST_THE_END, 0, 0]).catch(() => undefined);
      if (!now || now.word === "gone") throw err;
      return;
    }
    if (answer.word !== "started") throw refusal(answer, spec);
  };

  /** Read run `key` from `offset`, again and again through failures, until `take` returns something. */
  const follow = async <T>(key: string, offset: () => number, most: number, take: (answer: Answer) => T | undefined, signal?: AbortSignal): Promise<T | undefined> => {
    let failingSince: number | undefined;
    while (!signal?.aborted) {
      const asked = Date.now();
      try {
        const answer = await ask(READ, [key, offset(), most, readWaits], [], signal);
        failingSince = undefined;
        const taken = take(answer);
        if (taken !== undefined) return taken;
        // The Sprite held the question, unless it answered at once with output.
        if (answer.rest !== "" || Date.now() - asked >= pollMs) continue;
      } catch (err) {
        if (signal?.aborted) return undefined;
        if (!(await exists().catch(() => true))) throw new NoSpriteError(`Sprite ${sprite} no longer exists`);
        failingSince ??= asked;
        if (Date.now() - failingSince >= patienceMs) throw err;
      }
      await pauseFor(pollMs, signal);
    }
    return undefined;
  };

  return {
    async start(spec) {
      // First, so that a run without its credentials changes nothing on the Sprite.
      const own = Object.entries((await opts.credentials?.()) ?? {}).filter(([name]) => !spec.change || !isForgeTokenVar(name));
      const env = { ...spec.env, ...Object.fromEntries(own), ...spec.secretEnv };
      refuseLongLived(env);
      const isNew = !(await exists()) && (await create());
      const key = runKey(spec.run.runId);
      let fresh = false;
      let reserved = false;
      try {
        if (opts.networkPolicy && canonical(await readPolicy()) !== canonical(opts.networkPolicy)) {
          // The first rules a Sprite gets restart it, so not under another run.
          await reserve(spec);
          reserved = true;
          const res = await http("POST", `${url}/policy/network`, { rules: opts.networkPolicy });
          if (res.status >= 300) throw failed(`setting the network policy of Sprite ${sprite}`, res);
        }
        if (checkpoint !== undefined) {
          if (isNew) await checkpointNew();
          else {
            const found = pickCheckpointByComment(await listCheckpoints(target, undefined, http), checkpoint);
            if (!found) {
              throw new Error(
                `sprites runtime: Sprite ${sprite} has no checkpoint with the comment "${checkpoint}", and earlier work may be on its disk. ` +
                  "Bring it to a clean state and checkpoint it with that comment, or delete it and the next run makes it anew.",
              );
            }
            await reserve(spec);
            reserved = true;
            await spriteRestore({ ...target, checkpoint: found.id }, undefined, http);
            fresh = true;
          }
        }
        await launch(spec, env, fresh);
      } catch (err) {
        if (reserved) await ask(RELEASE, [key]).catch(() => {});
        throw err;
      }
      return { id: sprite, run: spec.run };
    },

    async list() {
      if (!(await exists())) return [];
      const out: RunMachine[] = [];
      for (const line of (await ask(LIST, [])).rest.split("\n")) {
        const tab = line.indexOf("\t");
        const run = tab > 0 ? identityOf(line.slice(tab + 1)) : undefined;
        if (!run) continue;
        const [word, detail = ""] = line.slice(0, tab).split(" ");
        const exit = exitOf({ word, detail });
        out.push({ id: sprite, run, ...(exit ? { exit } : {}) });
      }
      return out;
    },

    async wait({ run }) {
      try {
        return (await follow(runKey(run.runId), () => PAST_THE_END, 0, exitOf))!;
      } catch (err) {
        if (err instanceof NoSpriteError) return { kind: "lost", reason: "the Sprite was deleted" };
        throw err;
      }
    },

    async output({ run }, { write, signal }) {
      const decoder = new TextDecoder();
      let offset = 0;
      await follow(runKey(run.runId), () => offset, READ_BYTES, (answer) => {
        const bytes = Buffer.from(answer.rest, "base64");
        offset += bytes.length;
        if (bytes.length > 0) write(decoder.decode(bytes, { stream: true }));
        // An ended run is read until there is nothing left.
        return bytes.length === 0 && answer.word !== "running" ? true : undefined;
      }, signal);
    },

    async stop({ run }) {
      await ask(STOP, [runKey(run.runId)]);
    },

    async remove({ run }) {
      if (await exists()) await ask(FORGET, [runKey(run.runId)]);
    },
  };
}
