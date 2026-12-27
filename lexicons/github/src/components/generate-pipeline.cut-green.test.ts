/**
 * The merge's release cut under `release.green: forge-checks` when the
 * pipeline's own run is the only one on the merge commit (#5677): one wave,
 * and the `stale-notes` job in the first stage's workflow. The rendered
 * command's `--own-run-jobs` is read back and handed to the forge's reader.
 */
import { describe, expect, test } from "vitest";
import { asPipelineSpec } from "@intentius/chant/pipeline";
import { generatePipeline, type PipelineGenerateOptions } from "@intentius/chant/pipeline/generate";
import { parseYAML } from "@intentius/chant/yaml";
import { forgeChecksReader } from "../../../../packages/core/src/lifecycle/release-green";
import { renderedInUnreportedRun } from "../../../../packages/core/src/cli/handlers/pipeline";
import { githubPlugin } from "../plugin";
import { forgejoPlugin } from "../../../forgejo/src/plugin";
import { gitlabPlugin } from "../../../gitlab/src/plugin";

const wave = (name: string) => ({ name, runs: [{ target: name }] });
const spec = (waves: string[]) =>
  asPipelineSpec({ name: "shop", defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" } }, stages: [{ name: "dev", waves: waves.map(wave) }, { name: "prod", waves: waves.map(wave) }] } as never);
const staleNotes: NonNullable<PipelineGenerateOptions["staleNotes"]> = { command: "plywood components pr-notes --stale", env: {} };

/** The first stage's file, and the jobs its cut counts. */
async function merge(forge: string, plugin: never, waves: string[], options: PipelineGenerateOptions = {}) {
  const out = await generatePipeline(spec(waves), forge, { staleNotes, ...options }, plugin);
  expect(out.error).toBeUndefined();
  const yaml = out.files![0]!.yaml;
  return { yaml, own: /"--own-run-jobs","([^"]+)"/.exec(yaml)?.[1]?.split(",") ?? [] };
}

/** A forge that reports the run's jobs, the cut's own one still running, and nothing else on the commit. */
function reader(forge: "github" | "forgejo", jobs: string[], cut: string, stale: "success" | "failure" = "success") {
  const state = (job: string) => (job === "stale-notes" ? stale : "success");
  const fetchImpl = (async (url: string) => {
    const body = forge === "github"
      ? url.includes("/check-runs")
        ? { check_runs: jobs.map((name, id) => ({ id, name, status: name === cut ? "in_progress" : "completed", conclusion: name === cut ? null : state(name), details_url: `https://github.com/acme/shop/actions/runs/7/job/${id}` })) }
        : { statuses: [] }
      : { statuses: jobs.map((name, id) => ({ id, context: `shop-dev / ${name} (push)`, status: name === cut ? "pending" : state(name), target_url: `https://code.example/acme/shop/actions/runs/7/jobs/${id}` })) };
    return { ok: true, status: 200, text: async () => JSON.stringify(body) };
  }) as never;
  const env = forge === "github" ? { GITHUB_RUN_ID: "7", GITHUB_JOB: cut } : { FORGEJO_RUN_NUMBER: "7", GITHUB_JOB: cut };
  return forgeChecksReader({ kind: forge, apiBase: "https://forge.example", repo: "acme/shop", host: "h", token: "t", tokenSource: "GITHUB_TOKEN" }, env, fetchImpl);
}

describe.each([["github", githubPlugin], ["forgejo", forgejoPlugin]] as const)("a one-wave merge on %s whose own run is the commit's only one", (forge, plugin) => {
  test("the cut counts the stale-notes job, so the commit is green", async () => {
    const { yaml, own } = await merge(forge, plugin as never, ["a"]);
    const jobs = Object.keys((parseYAML(yaml) as { jobs: Record<string, unknown> }).jobs);
    const cut = jobs.find((j) => j.startsWith("wave-1"))!;
    expect(await reader(forge, jobs, cut)("abc", null, own)).toMatchObject({ green: true, ownRun: ["stale-notes"] });
    expect(await reader(forge, jobs, cut, "failure")("abc", null, own)).toMatchObject({ green: false });
    // With none named, the cut's own run is left out and nothing else speaks for the commit.
    expect(await reader(forge, jobs, cut)("abc", null, [])).toMatchObject({ green: false, ownRunOnly: true });
  });

  test("under the product's name for the job", async () => {
    const { own } = await merge(forge, plugin as never, ["a"], { jobNames: (j) => (j.role === "stale-notes" ? "mark-stale" : undefined) });
    expect(own).toEqual(["mark-stale"]);
  });

  test("a wave before the last, or a product's job, is counted in its place", async () => {
    expect((await merge(forge, plugin as never, ["a", "b"])).own).toEqual(["wave-1-a"]);
  });

  test("without the job the command names none", async () => {
    expect((await merge(forge, plugin as never, ["a"], { staleNotes: undefined })).own).toEqual([]);
  });
});

test("on GitLab, where the job was in the cut's own pipeline before, the command names none", async () => {
  expect((await merge("gitlab", gitlabPlugin as never, ["a"])).own).toEqual([]);
});

test("a run started by hand on Forgejo, which has no commit statuses, names no job of its own", () => {
  const forgejo = { FORGEJO_ACTIONS: "true", GITHUB_ACTIONS: "true" };
  expect(renderedInUnreportedRun({ ...forgejo, GITHUB_EVENT_NAME: "workflow_dispatch" })).toBe(true);
  expect(renderedInUnreportedRun({ ...forgejo, GITHUB_EVENT_NAME: "push" })).toBe(false);
  expect(renderedInUnreportedRun({ GITHUB_ACTIONS: "true", GITHUB_EVENT_NAME: "workflow_dispatch" })).toBe(false);
});
