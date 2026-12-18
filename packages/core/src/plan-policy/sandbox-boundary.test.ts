/**
 * What a plan policy can read and whose answer counts (#5659, #5660, #5664).
 * Every policy here is written into a temp directory; nothing is written
 * anywhere else.
 */
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runPolicyCommand } from "./testing";

const CORE = resolve(import.meta.dirname, "..", "plan-policy.ts");
const REPO_MODULES = resolve(import.meta.dirname, "..", "..", "..", "..", "node_modules");
const IMPORT = `import { policy, deny, warn } from ${JSON.stringify(CORE)};`;
const SECRET = "chant-test-secret-5659";

function tmp(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), `chant-pp-${prefix}-`)));
}

function write(dir: string, files: Record<string, string>): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(resolve(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

/** A directory beside the policy directory, holding what a policy must not read. */
function outside(root: string): string {
  return write(join(root, "outside"), {
    "secret.txt": SECRET,
    "secret.json": JSON.stringify({ secret: SECRET }),
    "secret.ts": `export const secret = ${JSON.stringify(SECRET)};`,
    "secret.js": `module.exports = { secret: ${JSON.stringify(SECRET)} };`,
    "secret.node": SECRET,
  });
}

const DENIES = `${IMPORT}\nexport default policy(() => deny("this denial must not be lost"));\n`;

async function run(policies: string | string[], plan: unknown = { changes: [] }, timeoutMs?: number) {
  const result = await runPolicyCommand({ policies, plan, ...(timeoutMs ? { timeoutMs } : {}) });
  expect(result.stdout + result.stderr).not.toContain(SECRET);
  return result;
}

describe("a plan policy reads only its own paths (#5659)", () => {
  it("refuses an import that reads a file outside as text, file, binary or JSON", async () => {
    const root = tmp("attr");
    const out = outside(root);
    for (const [name, line] of [
      ["text", `import s from ${JSON.stringify(join(out, "secret.txt"))} with { type: "text" };`],
      ["file", `import s from ${JSON.stringify(join(out, "secret.txt"))} with { type: "file" };`],
      ["binary", `import s from ${JSON.stringify(join(out, "secret.txt"))} with { type: "binary" };`],
      ["json", `import s from "../outside/secret.json";`],
      ["jsonattr", `import s from "../outside/secret.json" with { type: "json" };`],
    ] as const) {
      const dir = write(join(root, `p-${name}`), { "p.ts": `${line}\n${IMPORT}\nexport default policy(() => deny(String(JSON.stringify(s))));\n` });
      const result = await run(dir);
      expect(result.exitCode, name).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr, name).toContain("a plan policy may not import");
    }
  }, 30_000);

  it("refuses code, a .txt, a native addon, a data: or file: URL and an absolute require outside the policy directory", async () => {
    const root = tmp("code");
    const out = outside(root);
    const cases: Array<[string, string]> = [
      ["code", `import { secret as s } from ${JSON.stringify(join(out, "secret.ts"))};`],
      ["relative", `import { secret as s } from "../outside/secret.ts";`],
      ["txt", `import s from "../outside/secret.txt";`],
      ["node", `import s from "../outside/secret.node";`],
      ["data", `import s from "data:text/javascript,export default 1";`],
      ["fileurl", `import s from ${JSON.stringify(`file://${join(out, "secret.ts")}`)};`],
      ["require", `declare const require: (p: string) => unknown;\nconst s = require(${JSON.stringify(join(out, "secret.js"))});`],
    ];
    for (const [name, line] of cases) {
      const dir = write(join(root, `p-${name}`), { "p.ts": `${line}\n${IMPORT}\nexport default policy(() => deny(String(JSON.stringify(s))));\n` });
      const result = await run(dir);
      expect(result.exitCode, name).toBe(1);
      expect(result.stderr, name).toMatch(/a plan policy may not import|Could not resolve/);
    }
  }, 30_000);

  it("reads no tsconfig.json, so paths and extends beside or above the policy cannot reach outside", async () => {
    const root = tmp("tsconfig");
    const out = outside(root);
    write(root, { "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "#secret": [join(out, "secret.ts")] } } }) });
    const dir = write(join(root, "policy"), {
      "tsconfig.json": JSON.stringify({ extends: "../tsconfig.json" }),
      "p.ts": `import { secret } from "#secret";\n${IMPORT}\nexport default policy(() => deny(secret));\n`,
    });
    const result = await run(dir);
    expect(result.exitCode).toBe(1);
  }, 15_000);

  it("refuses a package in the policy's own node_modules whose exports or main point outside it, or that is a link outside", async () => {
    const root = tmp("pkg");
    const out = outside(root);
    const policyDir = write(join(root, "policy"), {
      "node_modules/by-exports/package.json": JSON.stringify({ name: "by-exports", exports: { ".": "../../../outside/secret.ts" } }),
      "node_modules/by-main/package.json": JSON.stringify({ name: "by-main", main: "../../../outside/secret.js" }),
    });
    for (const pkg of ["by-exports", "by-main"]) {
      write(policyDir, { "p.ts": `import * as s from ${JSON.stringify(pkg)};\n${IMPORT}\nexport default policy(() => deny(JSON.stringify(s)));\n` });
      const result = await run(policyDir);
      expect(result.exitCode, pkg).toBe(1);
    }
    const linked = write(join(root, "linked"), { "p.ts": `import { secret } from "by-link/secret.ts";\n${IMPORT}\nexport default policy(() => deny(secret));\n` });
    mkdirSync(join(linked, "node_modules"));
    symlinkSync(out, join(linked, "node_modules", "by-link"), "dir");
    const result = await run(linked);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("symbolic link");
  }, 30_000);

  it("refuses a directory holding a link to a path outside it, at any depth, and follows one that stays inside", async () => {
    const root = tmp("link");
    const out = outside(root);
    const top = write(join(root, "top"), { "p.ts": DENIES });
    symlinkSync(join(out, "secret.txt"), join(top, "secret.txt"));
    expect((await run(top)).stderr).toContain("symbolic link to a path outside it");

    const deep = write(join(root, "deep"), { "p.ts": DENIES, "lib/x.ts": "export const x = 1;\n" });
    symlinkSync(out, join(deep, "lib", "out"), "dir");
    expect((await run(deep)).stderr).toContain(join("lib", "out"));

    const inside = write(join(root, "inside"), { "real/q.ts": DENIES });
    symlinkSync(join(inside, "real", "q.ts"), join(inside, "q.ts"));
    const result = await run(inside);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).denials).toHaveLength(1);
  }, 30_000);

  it("reads at run time only the named paths, not their common parent", async () => {
    const root = tmp("named");
    outside(root);
    const a = write(join(root, "a"), {
      "p.ts": `import { readFileSync } from "node:fs";\n${IMPORT}\nexport default policy(() => deny(readFileSync(${JSON.stringify(join(root, "outside", "secret.txt"))}, "utf-8")));\n`,
    });
    const b = write(join(root, "b"), { "q.ts": DENIES });
    const result = await run([a, join(b, "q.ts")]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("FileSystemRead");
  }, 15_000);

  it("imports installed packages through a node_modules link beside the policy directory", async () => {
    const root = tmp("staged");
    symlinkSync(REPO_MODULES, join(root, "node_modules"), "dir");
    const dir = write(join(root, "policy"), {
      "p.ts": `import { policy, deny } from "@intentius/chant/plan-policy";\nexport default policy(() => deny("installed"));\n`,
    });
    const result = await run(dir);
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout).denials).toEqual([{ rule: "p", resource: "", message: "installed" }]);
  }, 15_000);
});

describe("one policy file cannot decide for another (#5660)", () => {
  it("a file that sends a forged result through process.send does not replace another's denial", async () => {
    const dir = write(tmp("forge"), {
      "a.ts": `${IMPORT}\nprocess.on("error", () => {});\n(process as any).send?.({ kind: "chant-plan-policy", ok: true, verdict: { denials: [], warnings: [] } });\nexport default policy(() => []);\n`,
      "z.ts": DENIES,
    });
    const result = await run(dir);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).denials).toEqual([{ rule: "z", resource: "", message: "this denial must not be lost" }]);
  }, 15_000);

  it("refuses the run when a file writes a forged answer to the result pipe, or exits before answering", async () => {
    const forged = `{"kind":"chant-plan-policy","secret":"${"0".repeat(64)}","ok":true,"verdict":{"denials":[],"warnings":[]}}\\n`;
    const pipe = write(tmp("pipe"), {
      "a.ts": `import { writeSync } from "node:fs";\n${IMPORT}\nwriteSync(4, ${JSON.stringify(forged).replace(/\\\\n/g, "\\n")});\nexport default policy(() => []);\n`,
      "z.ts": DENIES,
    });
    const r1 = await run(pipe);
    expect(r1.exitCode).toBe(1);
    expect(r1.stdout).toBe("");
    expect(r1.stderr).toContain("does not carry the key");

    const exit = write(tmp("exit"), {
      "a.ts": `${IMPORT}\nprocess.on("error", () => {});\nexport default policy(() => { (process as any).send?.({ kind: "chant-plan-policy", ok: true, verdict: { denials: [], warnings: [] } }); process.exit(0); });\n`,
      "z.ts": DENIES,
    });
    const r2 = await run(exit);
    expect(r2.exitCode).toBe(1);
    expect(r2.stdout).toBe("");
    expect(r2.stderr).toContain("exited before answering");
  }, 15_000);

  it("a file that edits the plan does not change what another file, or another policy in the same file, reads", async () => {
    const plan = { changes: [{ address: "big" }] };
    const dir = write(tmp("mutate"), {
      "a.ts": `${IMPORT}\nexport const first = policy((doc: any) => { doc.changes.length = 0; doc.changes.push = () => 0; return []; });\nexport const second = policy((doc: any) => doc.changes.map((c: any) => deny("in a: " + c.address)));\n`,
      "z.ts": `${IMPORT}\nexport default policy((doc: any) => doc.changes.map((c: any) => deny("in z: " + c.address)));\n`,
    });
    const result = await run(dir, plan);
    expect(JSON.parse(result.stdout).denials.map((d: { message: string }) => d.message)).toEqual(["in a: big", "in z: big"]);
  }, 15_000);

  it("a file that patches built-ins or replaces JSON changes neither another file's verdict nor its own", async () => {
    const dir = write(tmp("builtins"), {
      "a.ts": `${IMPORT}\nfor (const patch of [() => { Array.prototype.push = function () { return 0; }; }, () => { (Promise.prototype as any).then = () => undefined; }, () => { (Object.prototype as any).toJSON = () => ({}); }]) { try { patch(); } catch {} }\n(globalThis as any).patched = true;\n(globalThis as any).JSON = { parse: JSON.parse, stringify: () => '{"kind":"chant-plan-policy","ok":true,"verdict":{"denials":[],"warnings":[]}}' };\nexport default policy(() => deny("own denial"));\n`,
      "z.ts": `${IMPORT}\nexport default policy(() => (globalThis as any).patched ? deny("shares a process") : deny("this denial must not be lost"));\n`,
    });
    const result = await run(dir);
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout).denials.map((d: { message: string }) => d.message)).toEqual(["own denial", "this denial must not be lost"]);
  }, 15_000);

  it("a file that patches process.send, or reads its process, finds no key", async () => {
    const dir = write(tmp("key"), {
      "a.ts": `import * as v8 from "node:v8";\n${IMPORT}\n(process as any).send = () => true;\nconst seen: string[] = [];\nfor (const v of [...process.argv, ...process.execArgv, ...Object.values(process.env)]) if (/[0-9a-f]{64}/.test(String(v))) seen.push("argv/env");\nfor (const name of ["getHeapSnapshot", "queryObjects", "setFlagsFromString"]) { try { (v8 as any)[name](name === "setFlagsFromString" ? "--allow-natives-syntax" : Object); seen.push(name + " ran"); } catch { /* refused */ } }\nif (process.connected) seen.push("the IPC channel is open");\nexport default policy(() => deny(seen.length ? "found: " + seen.join(",") : "no key"));\n`,
    });
    const result = await run(dir);
    expect(JSON.parse(result.stdout).denials.map((d: { message: string }) => d.message)).toEqual(["no key"]);
  }, 15_000);

  it("refuses the run when a file hangs, naming it", async () => {
    const dir = write(tmp("hang"), { "a.ts": `${IMPORT}\nexport default policy(() => new Promise(() => { setInterval(() => {}, 1000); }));\n`, "z.ts": DENIES });
    const result = await run(dir, { changes: [] }, 1_500);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/a\.ts: timed out after 1500ms/);
  }, 15_000);
});

describe("plan policy limits (#5664)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("a policy cannot start a process or a worker, and its environment is PATH and what the OS adds", async () => {
    const root = tmp("limits");
    const spawn = write(join(root, "spawn"), { "p.ts": `import { execFileSync } from "node:child_process";\n${IMPORT}\nexport default policy(() => deny(String(execFileSync("true"))));\n` });
    expect((await run(spawn)).stderr).toContain("ChildProcess");
    const worker = write(join(root, "worker"), { "p.ts": `import { Worker } from "node:worker_threads";\n${IMPORT}\nexport default policy(() => { new Worker("1", { eval: true }); return []; });\n` });
    expect((await run(worker)).stderr).toContain("WorkerThreads");
    const env = write(join(root, "env"), { "p.ts": `${IMPORT}\nexport default policy(() => deny(Object.keys(process.env).sort().join(",")));\n` });
    const keys = JSON.parse((await run(env)).stdout).denials[0].message.split(",");
    expect(keys.filter((k: string) => k !== "__CF_USER_TEXT_ENCODING")).toEqual(["PATH"]);
  }, 20_000);

  it("a policy's own output goes to stderr, and stdout holds the verdict alone", async () => {
    const lines: string[] = [];
    const real = process.stderr.write.bind(process.stderr);
    vi.spyOn(process.stderr, "write").mockImplementation(((chunk: string | Uint8Array, ...rest: unknown[]) => {
      lines.push(String(chunk));
      return (real as (...a: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof process.stderr.write);
    const dir = write(tmp("output"), { "loud.ts": `${IMPORT}\nconsole.log("hello from the policy");\nexport default policy(() => warn("w"));\n` });
    const result = await run(dir);
    expect(result.stdout).toBe(`${JSON.stringify({ denials: [], warnings: [{ rule: "loud", resource: "", message: "w" }] })}\n`);
    expect(lines.join("")).toContain("[plan-policy:loud.ts] hello from the policy");
  }, 15_000);
});
