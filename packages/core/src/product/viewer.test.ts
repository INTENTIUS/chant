import { describe, expect, test } from "vitest";
import { explainViewer, explainViewerReader, launchViewer, viewerArgv, viewerOpener, type ViewerArgs, type ViewerDeps, type ViewerPin } from "./viewer";

const pin: ViewerPin = { behold: "@intentius/behold@1.2.3", readers: ["@acme/reader@^1.0.0", "@acme/parse@^2.0.0"] };
const words = { product: "acme", command: "acme view", reader: "the acme reader", start: " on /repo" };

type End = { code: number | null; error?: NodeJS.ErrnoException };

/** A viewer whose behold prints `text` and ends as `end`, answering `answers` in turn (`undefined`: not listening). */
function rig(o: { text?: string; end?: End | "runs"; answers?: ({ status: number; body?: string } | undefined)[]; readyMs?: number } = {}) {
  const log = { print: [] as string[], warn: [] as string[], spawned: [] as { cmd: string; args: string[]; env: NodeJS.ProcessEnv }[], killed: [] as string[], urls: [] as string[], unhooked: 0 };
  const answers = [...(o.answers ?? [])];
  let signal: ((s: NodeJS.Signals) => void) | undefined;
  let finish: (e: End) => void = () => {};
  const deps: ViewerDeps = {
    spawn: (cmd, args, opts) => {
      log.spawned.push({ cmd, args, env: opts.env });
      if (cmd !== "npx") return { output: () => {}, exit: Promise.resolve({ code: 0 }), kill: () => {} };
      const exit = new Promise<End>((r) => (finish = r));
      if (o.end !== "runs") finish(o.end ?? { code: 0 });
      return { output: (fn) => o.text && fn(o.text), exit, kill: (s) => (log.killed.push(s), finish({ code: null })) };
    },
    fetch: async (url) => {
      log.urls.push(url);
      const a = log.urls.length === 1 && !log.spawned.length ? undefined : answers.shift();
      if (!a) throw new Error("refused");
      return { status: a.status, text: async () => a.body ?? "" };
    },
    env: { HOME: "/h" },
    platform: "linux",
    print: (l) => log.print.push(l),
    warn: (l) => log.warn.push(l),
    forward: () => {},
    onSignal: (fn) => ((signal = fn), () => void log.unhooked++),
    sleep: async () => {},
    ...(o.readyMs !== undefined ? { readyMs: o.readyMs } : {}),
  };
  return { deps, log, stop: () => signal!("SIGINT"), finish: (e: End) => finish(e) };
}

const serve: ViewerArgs = { root: "/repo" };

describe("viewerArgv", () => {
  test("serves, and exports with the product's arguments around --out", () => {
    const packages = ["--yes", "-p", pin.behold, "-p", pin.readers[0], "-p", pin.readers[1]];
    expect(viewerArgv(serve, pin)).toEqual([...packages, "behold", "serve", "/repo", "--port", "4600"]);
    expect(viewerArgv({ root: "/repo", reads: ["--from", "s3://b"], export: { dir: "/out", before: ["--no-source"], after: ["--publish", "s3://b/v"] } }, pin)).toEqual([
      ...packages, "behold", "export", "/repo", "--from", "s3://b", "--no-source", "--out", "/out", "--publish", "s3://b/v",
    ]);
  });
});

describe("launchViewer", () => {
  test("waits for behold, opens the browser, and ends 0 on Ctrl-C", async () => {
    const r = rig({ end: "runs", answers: [undefined, { status: 200 }] });
    const run = launchViewer({ ...serve, env: { X: "1" } }, { pin, words }, r.deps);
    await new Promise((res) => setTimeout(res, 5));
    r.stop();
    expect(await run).toBe(0);
    expect(r.log.print).toEqual(["acme view: starting behold 1.2.3 with npx on /repo", "acme view: behold serves http://127.0.0.1:4600; Ctrl-C stops it"]);
    expect(r.log.spawned.map((s) => s.cmd)).toEqual(["npx", "xdg-open"]);
    expect(r.log.spawned[0]!.env).toEqual({ HOME: "/h", X: "1" });
    expect(r.log.killed).toEqual(["SIGINT"]);
    expect(r.log.unhooked).toBe(1);
  });

  test("open: false opens nothing", async () => {
    const r = rig({ end: "runs", answers: [{ status: 200 }] });
    const run = launchViewer({ ...serve, open: false }, { pin, words }, r.deps);
    await new Promise((res) => setTimeout(res, 5));
    r.finish({ code: 0 });
    expect(await run).toBe(0);
    expect(r.log.spawned).toHaveLength(1);
  });

  test("a port that already answers starts nothing", async () => {
    const r = rig();
    r.deps.fetch = async () => ({ status: 200 });
    expect(await launchViewer({ ...serve, port: 5000 }, { pin, words }, r.deps)).toBe(1);
    expect(r.log.spawned).toEqual([]);
    expect(r.log.warn[0]).toBe("acme view: something already answers on http://127.0.0.1:5000; stop it or pass --port with a free one");
  });

  test("the product's own ready path reads the refusal's body", async () => {
    const answers = [{ status: 422, body: "no bucket" }];
    const own = rig({ end: "runs", answers: [...answers] });
    const ready = { path: "/api/x", refused: (status: number, body: string) => (status === 422 ? body : undefined) };
    expect(await launchViewer({ ...serve, ready }, { pin, words }, own.deps)).toBe(1);
    expect(own.log.urls.at(-1)).toBe("http://127.0.0.1:4600/api/x");
    expect(own.log.warn).toEqual(["acme view: no bucket"]);
    expect(own.log.killed).toEqual(["SIGTERM"]);
    const plain = rig({ end: "runs", answers: [...answers] });
    await launchViewer(serve, { pin, words }, plain.deps);
    expect(plain.log.warn).toEqual(["acme view: behold answered http://127.0.0.1:4600 with 422"]);
  });

  test("behold that never answers is stopped", async () => {
    const r = rig({ end: "runs", readyMs: 1000 });
    expect(await launchViewer(serve, { pin, words }, r.deps)).toBe(1);
    expect(r.log.killed).toEqual(["SIGTERM"]);
    expect(r.log.warn).toEqual(["acme view: behold did not answer on http://127.0.0.1:4600 within 1 s"]);
  });

  test("no npx, a refusal, the product's own reading, and the last line", async () => {
    const said = async (o: Parameters<typeof rig>[0], args: Partial<ViewerArgs> = {}) => {
      const r = rig(o);
      expect(await launchViewer({ ...serve, ...args }, { pin, words }, r.deps)).toBe(1);
      return r.log.warn[0];
    };
    expect(await said({ end: { code: null, error: Object.assign(new Error("x"), { code: "ENOENT" }) } })).toBe("acme view: npx is not on the PATH: acme view runs behold with npx, which comes with Node.js");
    expect(await said({ end: { code: 1 }, text: "behold serve: no graph\n  run build first\n" })).toBe("acme view: no graph run build first");
    expect(await said({ end: { code: 1 }, text: "behold serve: no graph\n" }, { explain: () => "mine" })).toBe("acme view: mine");
    expect(await said({ end: { code: 7 }, text: "a\nboom\n" })).toBe("acme view: behold exited 7: boom");
  });

  test("an export says where it goes, and prints behold's summary only when asked", async () => {
    const text = "noise\nbehold export: 4 nodes\n  /out/index.html\n";
    const quiet = rig({ text });
    expect(await launchViewer({ root: "/repo", export: { dir: "/out" } }, { pin, words }, quiet.deps)).toBe(0);
    expect(quiet.log.print).toEqual(["acme view: exporting with behold 1.2.3 to /out"]);
    expect(quiet.log.urls).toEqual([]);
    const loud = rig({ text });
    await launchViewer({ root: "/repo", export: { dir: "/out", also: "s3://b/v", summary: true } }, { pin, words }, loud.deps);
    expect(loud.log.print).toEqual(["acme view: exporting with behold 1.2.3 to /out and s3://b/v", "behold export: 4 nodes", "  /out/index.html"]);
  });
});

test("explainViewer names the pins", () => {
  expect(explainViewer("No matching version found for @acme/reader@^1.0.0.", { pin, words })).toBe("npx could not fetch @acme/reader@^1.0.0 from the npm registry; acme runs @intentius/behold@1.2.3 with @acme/reader@^1.0.0 and @acme/parse@^2.0.0");
  expect(explainViewer("Cannot find package '@acme/parse/x' imported", { pin, words })).toBe("behold could not load @acme/parse, the acme reader npx installs beside it (@acme/reader@^1.0.0, @acme/parse@^2.0.0)");
  expect(explainViewer("listen EADDRINUSE", { pin, words, port: 1 })).toBe("port 1 is in use; pass --port with a free one");
  expect(explainViewer("nothing known", { pin, words })).toBeUndefined();
});

test("explainViewerReader", () => {
  expect(explainViewerReader("this declaration needs chant 0.200.0 or newer to read it, and this is chant 0.124.1; stop", { pin, words })).toBe(
    "chant.workspace.json asks for chant 0.200.0 or newer to read it, and behold 1.2.3, the version acme runs, reads with chant 0.124.1: the repo asks for a newer reader than the pinned behold reads",
  );
  expect(explainViewerReader("fine", { pin, words })).toBeUndefined();
});

test("viewerOpener", () => {
  expect(viewerOpener("darwin", "u")).toEqual(["open", ["u"]]);
  expect(viewerOpener("win32", "u")[0]).toBe("cmd");
});
