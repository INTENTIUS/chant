/**
 * Runs a job in a merge request's own pipeline for a job of the default
 * branch's, on GitLab. A pipeline of the default branch holds the project's
 * protected variables, and a process of the merge request's code can read the
 * environment the job started with, whatever the script unset. So a job that
 * needs that code run only starts it:
 *
 *   the merge request's pipeline  a manual job, `<job>-run`, with the source
 *                                 branch's subject and no protected variable
 *   the default branch's          `chant ci merge-request-job`, which plays
 *                                 that job with the values it needs, waits,
 *                                 and takes its artifact's files
 *
 * The merge request writes its own pipeline's file, so the files come back as
 * data: only regular files under `out`, none of `keep`, within a size. What
 * reads them decides as it did when the code ran in its own job.
 *
 * GitLab lets no `CI_JOB_TOKEN` start a pipeline or play a job, so this takes
 * the forge token the default branch's jobs hold (`api` scope).
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve, sep } from "node:path";
import { gzipSync, inflateRawSync } from "node:zlib";
import { ForgeApiError, type ForgeFetch } from "./pr-forge";

/** The variable a starting job's settings are in: a {@link MergeRequestJobSpec} as JSON. */
export const MERGE_REQUEST_JOB_ENV = "CHANT_MERGE_REQUEST_JOB";

/** The merge request pipeline's job that runs `job`'s part of the change's code. */
export const mergeRequestJobName = (job: string): string => `${job}-run`;

export interface MergeRequestJobSpec {
  /** The job to play. */
  job: string;
  /** The variable holding the merge request's iid. */
  pr: string;
  /** Variables handed on with the values they have here. */
  vars?: string[];
  /** Files handed on, base64 in a variable each: the variable's name to the path. A file that is not there is left out. */
  files?: Record<string, string>;
  /** Directories handed on with the files in them, packed in a variable each: the variable's name to the path. Their files are this job's own, so none is taken back. */
  dirs?: Record<string, string>;
  /** The directories and files, `*` in a name for any, that are taken from the artifact. */
  out: string[];
  /** Files under them that are not taken: this job's own. */
  keep?: string[];
  /** The artifact's file the played job left its exit code in ({@link mergeRequestExitLine}). The starting job ends with it. */
  exit?: string;
}

/** The line that writes the files {@link MergeRequestJobSpec.files} handed on, at the top of the job that is played. */
export const mergeRequestFileLines = (files: Record<string, string>): string[] =>
  Object.entries(files).map(([name, path]) => `if [ -n "\${${name}:-}" ]; then mkdir -p ${posix.dirname(path)}; printf %s "$${name}" | base64 -d > ${path}; fi; unset ${name}`);

/** The line that unpacks the directories {@link MergeRequestJobSpec.dirs} handed on, before any of the change's code runs. */
export const mergeRequestDirLines = (dirs: Record<string, string>): string[] =>
  Object.keys(dirs).map(
    (name) =>
      `if [ -n "\${${name}:-}" ]; then node -e 'const fs=require("fs"),path=require("path");for(const [f,d] of Object.entries(JSON.parse(require("zlib").gunzipSync(Buffer.from(process.env.${name},"base64")).toString()))){fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,Buffer.from(d,"base64"))}'; fi; unset ${name}`,
  );

/** The file {@link mergeRequestExitLine} writes for `job`, which goes in its artifact. */
export const mergeRequestExitFile = (job: string): string => `.chant/merge-request-job/${job}.exit`;

/** The line that keeps a played job's exit code, since GitLab's API gives only that it failed. */
export const mergeRequestExitLine = (file: string): string => `mkdir -p "$CI_PROJECT_DIR/${posix.dirname(file)}"; trap 'printf %s "$?" > "$CI_PROJECT_DIR/${file}"' EXIT`;

export interface MergeRequestJobInput {
  spec: MergeRequestJobSpec;
  env: Record<string, string | undefined>;
  /** Where files are read and written. */
  cwd: string;
  api: { base: string; project: string; token: string; header: string };
  fetch: ForgeFetch;
  /** The artifact's bytes, since a {@link ForgeFetch} answers text. */
  download: (url: string, headers: Record<string, string>) => Promise<{ status: number; bytes: Uint8Array }>;
  log: (line: string) => void;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  /** How long to wait for the job, in milliseconds. */
  timeoutMs: number;
}

const DONE = new Set(["success", "failed", "canceled", "skipped"]);
const POLL_MS = 5000;
/** The most an artifact may hold, unpacked. */
const ARTIFACT_LIMIT = 64 << 20;
/** The most one variable carries: Linux starts no process with a longer one. */
const VARIABLE_LIMIT = 120_000;
/** How often a pipeline that a newer one of the same merge request cancelled is started again. */
const STARTS = 3;

/** The files under `dir`, as paths from `cwd`, links left out. */
function filesUnder(cwd: string, dir: string): string[] {
  const at = resolve(cwd, dir);
  if (!existsSync(at)) return [];
  return readdirSync(at, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(cwd, posix.join(dir, e.name)) : e.isFile() ? [posix.join(dir, e.name)] : []));
}

type JobRow = { id: number; name: string; status: string; web_url?: string };

/**
 * Play the job, wait for it, and take its files. Answers with the job's exit
 * code when it left one, and throws with the reason when it did not run to an end.
 */
export async function runMergeRequestJob(i: MergeRequestJobInput): Promise<{ job: number; files: string[]; exit: number }> {
  const { env } = i;
  // A path may name a variable of this job, such as the wave's number.
  const expand = (path: string): string => path.replace(/\$(\w+)/g, (all, name: string) => env[name] ?? all);
  const paths = (of: Record<string, string> | undefined): Record<string, string> => Object.fromEntries(Object.entries(of ?? {}).map(([k, v]) => [k, expand(v)]));
  const dirs = Object.entries(paths(i.spec.dirs)).map(([key, dir]) => ({ key, files: filesUnder(i.cwd, posix.normalize(dir)) }));
  const spec = { ...i.spec, files: paths(i.spec.files), out: i.spec.out.map(expand), keep: [...(i.spec.keep ?? []).map(expand), ...dirs.flatMap((d) => d.files)] };
  const iid = env[spec.pr] ?? "";
  if (!/^[1-9][0-9]*$/.test(iid)) throw new Error(`${spec.pr} is not a merge request's number`);
  const root = `${i.api.base.replace(/\/+$/, "")}/projects/${encodeURIComponent(decodeURIComponent(i.api.project))}`;
  const headers = { "Content-Type": "application/json", [i.api.header]: i.api.token };
  const call = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    const url = `${root}${path}`;
    const res = await i.fetch(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const text = await res.text();
    if (!res.ok) throw new ForgeApiError(method, url, res.status, text);
    return text ? JSON.parse(text) : undefined;
  };
  const jobIn = async (pipeline: number): Promise<JobRow | undefined> => {
    const rows = (await call("GET", `/pipelines/${pipeline}/jobs?per_page=100`)) as JobRow[];
    return rows.find((r) => r.name === spec.job);
  };
  const until = i.now() + i.timeoutMs;
  const wait = async (what: string): Promise<void> => {
    if (i.now() > until) throw new Error(`gave up waiting for ${what}`);
    await i.sleep(POLL_MS);
  };

  // A played job takes no other values when it runs again, so each run has a pipeline of its own.
  const start = async (): Promise<number> => {
    const started = (await call("POST", `/merge_requests/${iid}/pipelines`)) as { id: number; web_url?: string };
    i.log(`started merge request pipeline ${started.web_url ?? started.id} for ${spec.job}`);
    return started.id;
  };
  let starts = 1;
  let pipeline = await start();
  let job = await jobIn(pipeline);
  while (!job || job.status !== "manual") {
    if (job?.status === "canceled" && starts < STARTS) {
      starts++;
      pipeline = await start();
      job = await jobIn(pipeline);
      continue;
    }
    if (job && DONE.has(job.status)) throw new Error(`${spec.job} is ${job.status} in the merge request's pipeline, so it cannot be started`);
    await wait(`${spec.job} to be ready in the merge request's pipeline (its branch needs the pipeline file that has the job)`);
    job = await jobIn(pipeline);
  }
  const packed = dirs.flatMap(({ key, files }) => {
    if (files.length === 0) return [];
    const value = gzipSync(JSON.stringify(Object.fromEntries(files.map((f) => [f, readFileSync(resolve(i.cwd, f)).toString("base64")])))).toString("base64");
    if (value.length > VARIABLE_LIMIT) throw new Error(`the files ${spec.job} needs (${key}) are larger than a job variable carries`);
    return [{ key, value }];
  });
  const files = Object.entries(spec.files).flatMap(([key, path]) => {
    const file = resolve(i.cwd, path);
    return existsSync(file) ? [{ key, value: readFileSync(file).toString("base64") }] : [];
  });
  const values = (spec.vars ?? []).flatMap((key) => (env[key] !== undefined ? [{ key, value: env[key]! }] : []));
  await call("POST", `/jobs/${job.id}/play`, { job_variables_attributes: [...values, ...files, ...packed] });
  i.log(`running ${job.web_url ?? spec.job}`);
  let status = "pending";
  while (!DONE.has(status)) {
    await wait(`${spec.job} to end`);
    status = ((await call("GET", `/jobs/${job.id}`)) as JobRow).status;
  }
  const got = await i.download(`${root}/jobs/${job.id}/artifacts`, { [i.api.header]: i.api.token });
  if (got.status !== 200 && got.status !== 404) throw new Error(`could not read ${spec.job}'s artifact (${got.status})`);
  const taken = got.status === 200 ? takeFiles(got.bytes, i.cwd, spec) : [];
  if (status === "success") return { job: job.id, files: taken, exit: 0 };
  const ended = `${spec.job} ended ${status}${job.web_url ? `: ${job.web_url}` : ""}`;
  const left = status === "failed" && spec.exit !== undefined && got.status === 200 ? zipFiles(got.bytes).find((f) => f.name === expand(spec.exit!))?.data.toString() : undefined;
  if (left === undefined || !/^[1-9][0-9]{0,2}$/.test(left) || Number(left) > 255) throw new Error(ended);
  i.log(`${ended} with exit ${left}`);
  return { job: job.id, files: taken, exit: Number(left) };
}

/** Whether `path` is `out`, is under it, or matches the `*` in it. */
function under(path: string, out: string): boolean {
  const pattern = posix.normalize(out).replace(/\/+$/, "").split("*").map((t) => t.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*");
  return new RegExp(`^${pattern}(/|$)`).test(path);
}

/** Write the archive's files that are under `out` and not in `keep`. */
export function takeFiles(zip: Uint8Array, cwd: string, spec: Pick<MergeRequestJobSpec, "out" | "keep">): string[] {
  const taken: string[] = [];
  const keep = new Set((spec.keep ?? []).map((p) => posix.normalize(p)));
  const root = resolve(cwd);
  for (const { name, data } of zipFiles(zip)) {
    const path = posix.normalize(name);
    if (path.startsWith("/") || path.startsWith("..") || path.includes("\\") || path.includes("\0") || keep.has(path)) continue;
    if (/^\.git(\/|$)/.test(path) || !spec.out.some((o) => under(path, o))) continue;
    const file = join(root, path);
    if (!file.startsWith(root + sep)) continue;
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data);
    taken.push(path);
  }
  return taken;
}

/** The regular files of a zip archive, read from its central directory. */
export function zipFiles(bytes: Uint8Array): Array<{ name: string; data: Buffer }> {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = b.length - 22;
  while (end >= 0 && b.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("the artifact is not a zip archive");
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  let left = ARTIFACT_LIMIT;
  const out: Array<{ name: string; data: Buffer }> = [];
  for (let n = 0; n < count; n++) {
    if (b.readUInt32LE(at) !== 0x02014b50) throw new Error("the artifact's zip directory is damaged");
    const [madeBy, method, packed, size] = [b.readUInt8(at + 5), b.readUInt16LE(at + 10), b.readUInt32LE(at + 20), b.readUInt32LE(at + 24)];
    const [nameLen, extra, comment] = [b.readUInt16LE(at + 28), b.readUInt16LE(at + 30), b.readUInt16LE(at + 32)];
    const mode = b.readUInt32LE(at + 38) >>> 16;
    const local = b.readUInt32LE(at + 42);
    const name = b.toString("utf8", at + 46, at + 46 + nameLen);
    at += 46 + nameLen + extra + comment;
    // A directory, and on Unix anything but a regular file, such as a link.
    if (name.endsWith("/") || (madeBy === 3 && (mode & 0o170000) !== 0 && (mode & 0o170000) !== 0o100000)) continue;
    if (method !== 0 && method !== 8) throw new Error(`the artifact's ${name} is packed in a way chant does not read`);
    left -= size;
    if (left < 0) throw new Error("the artifact is larger than chant takes");
    const from = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const raw = b.subarray(from, from + packed);
    out.push({ name, data: method === 0 ? Buffer.from(raw) : inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) }) });
  }
  return out;
}

/** The settings from a job's variables. */
export function mergeRequestJobSpec(env: Record<string, string | undefined>): MergeRequestJobSpec {
  const spec = JSON.parse(env[MERGE_REQUEST_JOB_ENV] ?? "null") as MergeRequestJobSpec | null;
  if (!spec || typeof spec.job !== "string" || typeof spec.pr !== "string" || !Array.isArray(spec.out)) throw new Error(`${MERGE_REQUEST_JOB_ENV} does not say which job to start`);
  return spec;
}

/** Run the job {@link MERGE_REQUEST_JOB_ENV} names, with the job's own forge token. Answers with its exit code. */
export async function startMergeRequestJob(env: Record<string, string | undefined>, log: (line: string) => void): Promise<number> {
  const { forgeTargetFromEnv } = await import("./pr-forge");
  const spec = mergeRequestJobSpec(env);
  const target = forgeTargetFromEnv(env, { kind: "gitlab" });
  if (target.tokenHeader === "JOB-TOKEN") throw new Error("a job token starts no merge request pipeline: set CHANT_FORGE_TOKEN to a token with the api scope, protected and masked");
  const { exit } = await runMergeRequestJob({
    spec,
    env,
    cwd: env.CI_PROJECT_DIR ?? process.cwd(),
    api: { base: target.apiBase, project: target.repo, token: target.token, header: target.tokenHeader ?? "PRIVATE-TOKEN" },
    fetch: globalThis.fetch as unknown as ForgeFetch,
    download: async (url, headers) => {
      // The archive may be on another host, which gets no token.
      let res = await fetch(url, { headers, redirect: "manual" });
      const to = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && to) res = await fetch(new URL(to, url));
      return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
    },
    log,
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    now: () => Date.now(),
    timeoutMs: 6 * 60 * 60_000,
  });
  return exit;
}
