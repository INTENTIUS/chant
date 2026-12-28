/** A job of the default branch that plays one in a merge request's pipeline. No request leaves the process. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import { mergeRequestFileLines, runMergeRequestJob, takeFiles, zipFiles, type MergeRequestJobSpec } from "./ci-merge-request-job";

/** A zip of `files`, each deflated, with a Unix mode. */
function zip(files: Array<{ name: string; data: string; mode?: number }>): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name);
    const raw = Buffer.from(f.data);
    const packed = deflateRawSync(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(name.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt8(3, 5);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt32LE(((f.mode ?? 0o100644) << 16) >>> 0, 38);
    dir.writeUInt32LE(at, 42);
    locals.push(local, name, packed);
    central.push(dir, name);
    at += 30 + name.length + packed.length;
  }
  const c = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(c.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, c, end]);
}

const SPEC: MergeRequestJobSpec = { job: "apply-plan-run", pr: "PR_NUMBER", vars: ["BASE_SHA", "PR_NUMBER"], files: { RECORD: ".chant/record.json" }, out: [".chant/plan"], keep: [".chant/plan/decision.json"] };
const ARCHIVE = zip([
  { name: ".chant/plan/plan.json", data: '{"digest":"d"}' },
  { name: ".chant/plan/decision.json", data: '{"go":true}' },
  { name: ".chant/plan/../../package.json", data: "{}" },
  { name: "../outside", data: "x" },
  { name: ".chant/plan/link", data: "/etc/passwd", mode: 0o120777 },
  { name: "src/index.ts", data: "x" },
]);

function run(statuses: string[], over: { ends?: string } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), "chant-mr-job-"));
  mkdirSync(join(cwd, ".chant"));
  writeFileSync(join(cwd, ".chant/record.json"), "record");
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const row = (status: string) => ({ id: 7, name: "apply-plan-run", status });
  const done = runMergeRequestJob({
    spec: SPEC,
    env: { PR_NUMBER: "12", BASE_SHA: "b".repeat(40), SECRET: "s" },
    cwd,
    api: { base: "https://gitlab.example.com/api/v4", project: "acme/infra", token: "t", header: "PRIVATE-TOKEN" },
    fetch: async (url, init) => {
      const path = url.replace("https://gitlab.example.com/api/v4/projects/acme%2Finfra", "");
      calls.push({ method: init.method, path, ...(init.body ? { body: JSON.parse(init.body) } : {}) });
      const body = path.endsWith("/pipelines") ? { id: 3 } : path.startsWith("/pipelines/3/jobs") ? [{ id: 1, name: "plan", status: "running" }, row(statuses.shift()!)] : row(over.ends ?? "success");
      return { ok: true, status: 200, text: async () => JSON.stringify(body) };
    },
    download: async () => ({ status: 200, bytes: ARCHIVE }),
    log: () => {},
    sleep: async () => {},
    now: () => 0,
    timeoutMs: 1,
  });
  return { cwd, calls, done };
}

describe("runMergeRequestJob", () => {
  test("starts a merge request pipeline, plays the job with the named values alone, and takes the files under out", async () => {
    const { cwd, calls, done } = run(["created", "manual"]);
    expect(await done).toEqual({ job: 7, files: [".chant/plan/plan.json"] });
    expect(calls[0]).toEqual({ method: "POST", path: "/merge_requests/12/pipelines" });
    expect(calls.find((c) => c.path === "/jobs/7/play")!.body).toEqual({
      job_variables_attributes: [{ key: "BASE_SHA", value: "b".repeat(40) }, { key: "PR_NUMBER", value: "12" }, { key: "RECORD", value: Buffer.from("record").toString("base64") }],
    });
    expect(readFileSync(join(cwd, ".chant/plan/plan.json"), "utf8")).toBe('{"digest":"d"}');
    for (const f of [".chant/plan/decision.json", ".chant/plan/link", "package.json", "src/index.ts"]) expect(existsSync(join(cwd, f)), f).toBe(false);
  });

  test("a job that failed, or that the pipeline skipped, fails this one", async () => {
    await expect(run(["manual"], { ends: "failed" }).done).rejects.toThrow("apply-plan-run ended failed");
    await expect(run(["skipped"]).done).rejects.toThrow("skipped in the merge request's pipeline");
  });

  test("the lines of the played job write the files back and drop the variables", () => {
    const cwd = mkdtempSync(join(tmpdir(), "chant-mr-job-"));
    const out = execFileSync("sh", ["-c", [...mergeRequestFileLines({ RECORD: ".chant/a/record.json", NONE: "none" }), 'printf %s "${RECORD:-gone}"'].join("\n")], { cwd, env: { PATH: process.env.PATH ?? "", RECORD: Buffer.from("record").toString("base64") }, encoding: "utf8" });
    expect(out).toBe("gone");
    expect(readFileSync(join(cwd, ".chant/a/record.json"), "utf8")).toBe("record");
    expect(existsSync(join(cwd, "none"))).toBe(false);
  });

  test("an archive that is no zip is refused", () => {
    expect(() => zipFiles(Buffer.from("x".repeat(40)))).toThrow("not a zip archive");
    expect(takeFiles(ARCHIVE, mkdtempSync(join(tmpdir(), "chant-mr-job-")), { out: ["other"] })).toEqual([]);
  });
});
