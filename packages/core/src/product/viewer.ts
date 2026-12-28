/**
 * A CI product's `view` command (#5710): behold, started with `npx` at the
 * versions the product pins, serving the repository's graph until Ctrl-C or
 * exporting it to a directory. The product parses its flags, says what
 * behold reads, and names itself in {@link ViewerWords}; this starts the
 * child, waits until it answers, opens the browser, stops it with its whole
 * process group, and turns what behold prints into one line when it fails.
 *
 * behold is no dependency of the product, so a repository that never runs
 * `view` never fetches it. The process, network and signals are injectable
 * ({@link ViewerDeps}), so a test runs no npx.
 */

import { spawn as nodeSpawn } from "node:child_process";

/** behold's own default port. */
export const VIEWER_PORT = 4600;

/** What npx installs, each as `<package>@<version>`. Tested together; a product moves them together. */
export interface ViewerPin {
  behold: string;
  /** The reader's packages installed beside behold: a lexicon, and what it parses with. */
  readers: readonly string[];
}

export interface ViewerWords {
  /** The product: `<product> runs behold@1.2.3`. */
  product: string;
  /** The command each line starts with, such as `acme view`. */
  command: string;
  /** What the pinned readers are, in a refusal, such as `the stack reader`. */
  reader: string;
  /** The end of the line that says behold starts: ` on /repo`, or `, reading s3://b/p for host/o/r`. */
  start: string;
}

export interface ViewerArgs {
  /** The checkout behold draws. */
  root: string;
  /** behold's arguments that say what it reads, after the root. */
  reads?: readonly string[];
  /** Added to the environment behold runs in. */
  env?: Readonly<Record<string, string>>;
  port?: number;
  /** Open the browser once behold answers. Default true. */
  open?: boolean;
  /** Export a static view instead of serving. */
  export?: {
    dir: string;
    /** behold's arguments before `--out <dir>`, and after it. */
    before?: readonly string[];
    after?: readonly string[];
    /** Where else the view goes, for the line that says so. */
    also?: string;
    /** Print the lines behold ends an export with. */
    summary?: boolean;
  };
  /** How to tell that behold serves. Default: `/` answers 2xx. */
  ready?: {
    path: string;
    /** What an answer that is not 2xx says, or undefined for the line that names its status. */
    refused?: (status: number, body: string) => string | undefined;
  };
  /** The product's own reading of what behold printed, before {@link explainViewer}'s. */
  explain?: (text: string) => string | undefined;
}

/** A started child process, as the command sees it. */
export interface ViewerChild {
  /** Called with each chunk the child writes to stdout or stderr. */
  output(fn: (text: string) => void): void;
  /** How it ended: its exit code (null when a signal stopped it), or the error that kept it from starting. */
  exit: Promise<{ code: number | null; error?: NodeJS.ErrnoException }>;
  kill(signal: NodeJS.Signals): void;
}

/** `group`: the child leads its own process group and a signal goes to the whole group, so behold, which npx starts as its own child, stops with it. */
export type ViewerSpawn = (cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; detached?: boolean; group?: boolean }) => ViewerChild;

export interface ViewerDeps {
  spawn: ViewerSpawn;
  /** `text` is read only for {@link ViewerArgs.ready}'s `refused`. */
  fetch: (url: string) => Promise<{ status: number; text?(): Promise<string> }>;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  /** A line for stdout. */
  print(line: string): void;
  /** A line for stderr. */
  warn(line: string): void;
  /** behold's own output once it serves, passed through. */
  forward(text: string): void;
  /** Call `fn` on SIGINT and SIGTERM until the returned function is called. */
  onSignal(fn: (signal: NodeJS.Signals) => void): () => void;
  sleep(ms: number): Promise<void>;
  /** How long to wait for behold to answer; npx may be downloading it. Default 300 s. */
  readyMs?: number;
}

const POLL_MS = 500;

/** `text` as one line, cut to a readable length. */
export function viewerLine(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 400 ? `${line.slice(0, 397)}...` : line;
}

const versionOf = (pin: string): string => pin.slice(pin.lastIndexOf("@") + 1);
const nameOf = (pin: string): string => pin.slice(0, pin.lastIndexOf("@"));
const listed = (items: readonly string[]): string => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]!}`);
const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** npx's arguments for behold: serve, or export with `export`. */
export function viewerArgv(args: ViewerArgs, pin: ViewerPin): string[] {
  const packages = ["--yes", ...[pin.behold, ...pin.readers].flatMap((p) => ["-p", p])];
  const reads = args.reads ?? [];
  const e = args.export;
  if (e) return [...packages, "behold", "export", args.root, ...reads, ...(e.before ?? []), "--out", e.dir, ...(e.after ?? [])];
  return [...packages, "behold", "serve", args.root, ...reads, "--port", String(args.port ?? VIEWER_PORT)];
}

/**
 * Why behold stopped, when the workspace asks for a newer chant than the
 * pinned behold reads with, or undefined. Apart from {@link explainViewer},
 * for a product to call from {@link ViewerArgs.explain}.
 */
export function explainViewerReader(text: string, o: { pin: ViewerPin; words: Pick<ViewerWords, "product"> }): string | undefined {
  const pinned = `behold ${versionOf(o.pin.behold)}, the version ${o.words.product} runs`;
  const newer = "the repo asks for a newer reader than the pinned behold reads";
  const reader = /this declaration needs chant (\S+) or newer to read it, and this is chant ([^\s;,.]+(?:\.[^\s;,.]+)*)/.exec(text);
  if (reader) return `chant.workspace.json asks for chant ${reader[1]} or newer to read it, and ${pinned}, reads with chant ${reader[2]}: ${newer}`;
  if (/\breader-too-old\b/.test(text)) return `chant.workspace.json asks for a newer chant reader than ${pinned}, reads with: ${newer}`;
  if (/this chant writes a newer workspace contract than it knows/.test(text)) return `the repo's chant writes a newer workspace contract than ${pinned}, reads: ${newer}`;
  return undefined;
}

/** The one line that says why behold stopped, from what it printed, or undefined when nothing in it is recognized. */
export function explainViewer(text: string, o: { pin: ViewerPin; words: Pick<ViewerWords, "product" | "reader">; port?: number }): string | undefined {
  const { pin, words } = o;
  const fetchFailed = /No matching version found for (\S+?)\.?(?:\s|$)/.exec(text) ?? /404\s+'?(\S+?)'? is not in this registry/.exec(text);
  if (fetchFailed) return `npx could not fetch ${fetchFailed[1]} from the npm registry; ${words.product} runs ${pin.behold}${pin.readers.length > 0 ? ` with ${listed(pin.readers)}` : ""}`;
  if (pin.readers.length > 0) {
    const missing = new RegExp(`Cannot find (?:package|module) ['"](${pin.readers.map((r) => escaped(nameOf(r))).join("|")})[^'"]*['"]`).exec(text);
    if (missing) return `behold could not load ${missing[1]}, ${words.reader} npx installs beside it (${pin.readers.join(", ")})`;
  }
  if (/EADDRINUSE/.test(text)) return `port ${o.port ?? VIEWER_PORT} is in use; pass --port with a free one`;
  // Any refusal behold prints: `behold <verb>: <error>`, its remedy indented below.
  const said = /^behold (?:serve|export): ([^\n]*)(?:\n {2,}([^\n]*))?/m.exec(text);
  return said ? viewerLine(`${said[1]} ${said[2] ?? ""}`) : undefined;
}

/** What an unrecognized failure prints: behold's last line. */
function lastWords(text: string, code: number | null): string {
  const last = text.split("\n").map((l) => l.trim()).filter(Boolean).pop();
  return viewerLine(`behold exited ${code ?? "on a signal"}${last ? `: ${last}` : ""}`);
}

/** The command and arguments that open `url` in the browser. */
export function viewerOpener(platform: NodeJS.Platform, url: string): [string, string[]] {
  if (platform === "darwin") return ["open", [url]];
  if (platform === "win32") return ["cmd", ["/c", "start", '""', url]];
  return ["xdg-open", [url]];
}

/** Run behold: serve and open the browser until Ctrl-C, or export. Returns the exit code, 0 or 1. */
export async function launchViewer(args: ViewerArgs, { pin, words }: { pin: ViewerPin; words: ViewerWords }, deps: ViewerDeps = nodeViewerDeps()): Promise<number> {
  const say = (line: string): string => `${words.command}: ${line}`;
  const fail = (line: string): number => {
    deps.warn(say(line));
    return 1;
  };
  const port = args.port ?? VIEWER_PORT;
  const url = `http://127.0.0.1:${port}`;
  const version = versionOf(pin.behold);
  const out = args.export;
  if (!out) {
    // Something already answering there would pass for behold.
    try {
      await deps.fetch(`${url}/`);
      return fail(`something already answers on ${url}; stop it or pass --port with a free one`);
    } catch {
      // Nothing there: the port is free.
    }
  }
  const child = deps.spawn("npx", viewerArgv(args, pin), { cwd: args.root, env: args.env ? { ...deps.env, ...args.env } : deps.env, group: true });
  let text = "";
  let serving = false;
  child.output((t) => {
    text = (text + t).slice(-65536);
    if (serving) deps.forward(t);
  });
  type Ended = { code: number | null; error?: NodeJS.ErrnoException };
  let ended: Ended | undefined;
  void child.exit.then((e) => (ended = e));
  let stopped = false;
  const unhook = deps.onSignal((signal) => {
    stopped = true;
    child.kill(signal);
  });
  const explained = (): string | undefined => args.explain?.(text) ?? explainViewer(text, { pin, words, port });
  const ending = (e: Ended): number => {
    if (e.error) return fail(e.error.code === "ENOENT" ? `npx is not on the PATH: ${words.command} runs behold with npx, which comes with Node.js` : `could not start npx: ${e.error.message}`);
    if (stopped || e.code === 0) return 0;
    return fail(explained() ?? lastWords(text, e.code));
  };
  try {
    if (out) {
      deps.print(say(`exporting with behold ${version} to ${out.dir}${out.also ? ` and ${out.also}` : ""}`));
      const e = await child.exit;
      if (out.summary && !e.error && !stopped && e.code === 0) {
        for (const l of text.split("\n").map((x) => x.trimEnd())) if (/^behold export|^ {2}\S/.test(l)) deps.print(l);
      }
      return ending(e);
    }
    deps.print(say(`starting behold ${version} with npx${words.start}`));
    const ready = args.ready ?? { path: "/" };
    const tries = Math.max(1, Math.ceil((deps.readyMs ?? 300_000) / POLL_MS));
    for (let i = 0; ; i++) {
      if (ended) return ending(ended);
      let answer: { status: number; body: string } | undefined;
      try {
        const res = await deps.fetch(`${url}${ready.path}`);
        answer = { status: res.status, body: ready.refused && res.text ? await res.text() : "" };
      } catch {
        // Not listening yet.
      }
      if (answer) {
        if (answer.status >= 200 && answer.status < 300) break;
        child.kill("SIGTERM");
        return fail(ready.refused?.(answer.status, answer.body) ?? `behold answered ${url}${ready.path === "/" ? "" : ready.path} with ${answer.status}`);
      }
      if (i + 1 >= tries) {
        child.kill("SIGTERM");
        return fail(explained() ?? `behold did not answer on ${url} within ${Math.round((tries * POLL_MS) / 1000)} s`);
      }
      await deps.sleep(POLL_MS);
    }
    serving = true;
    deps.print(say(`behold serves ${url}; Ctrl-C stops it`));
    if (args.open !== false) {
      const [cmd, argv] = viewerOpener(deps.platform, url);
      const browser = deps.spawn(cmd, argv, { cwd: args.root, env: deps.env, detached: true });
      void browser.exit.then((e) => {
        if (e.error || e.code) deps.warn(say(`open ${url} in a browser`));
      });
    }
    return ending(await child.exit);
  } finally {
    unhook();
  }
}

/** The real process, network and signals. */
export function nodeViewerDeps(): ViewerDeps {
  return {
    spawn(cmd, args, opts) {
      // A group leader on POSIX; Windows has no process groups to signal.
      const group = opts.group === true && process.platform !== "win32";
      const child = nodeSpawn(cmd, args, {
        cwd: opts.cwd,
        env: opts.env,
        stdio: opts.detached ? "ignore" : ["ignore", "pipe", "pipe"],
        ...(opts.detached || group ? { detached: true } : {}),
        // npx is npx.cmd on Windows, which Node starts only through a shell.
        ...(process.platform === "win32" ? { shell: true } : {}),
      });
      const listeners: ((t: string) => void)[] = [];
      child.stdout?.on("data", (d) => listeners.forEach((f) => f(String(d))));
      child.stderr?.on("data", (d) => listeners.forEach((f) => f(String(d))));
      const exit = new Promise<{ code: number | null; error?: NodeJS.ErrnoException }>((res) => {
        child.on("error", (error) => res({ code: null, error }));
        child.on("close", (code) => res({ code }));
      });
      if (opts.detached) child.unref();
      return {
        output: (fn) => void listeners.push(fn),
        exit,
        kill: (signal) => {
          if (group && child.pid !== undefined) {
            try {
              process.kill(-child.pid, signal);
              return;
            } catch {
              // The group is gone; signal the child alone.
            }
          }
          child.kill(signal);
        },
      };
    },
    fetch: (url) => fetch(url, { signal: AbortSignal.timeout(2000) }),
    env: process.env,
    platform: process.platform,
    print: (line) => console.log(line),
    warn: (line) => console.error(line),
    forward: (text) => void process.stdout.write(text),
    onSignal(fn) {
      const h = (s: NodeJS.Signals): void => fn(s);
      process.on("SIGINT", h);
      process.on("SIGTERM", h);
      return () => {
        process.off("SIGINT", h);
        process.off("SIGTERM", h);
      };
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
}
