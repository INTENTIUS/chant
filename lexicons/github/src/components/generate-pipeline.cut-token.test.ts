/**
 * The merge's release cut can ask the forge for the commit's checks (#5677):
 * under `forge-checks`, the default `release.green`, it needs a token, and in
 * a private repository the scopes the checks are read with.
 */
import { describe, expect, test } from "vitest";
import { asPipelineSpec } from "@intentius/chant/pipeline";
import { generatePipeline, type PipelineGenerateOptions } from "@intentius/chant/pipeline/generate";
import { parseYAML } from "@intentius/chant/yaml";
import { githubPlugin } from "../plugin";
import { forgejoPlugin } from "../../../forgejo/src/plugin";
import { gitlabPlugin } from "../../../gitlab/src/plugin";

const PLUGINS = { github: githubPlugin, forgejo: forgejoPlugin, gitlab: gitlabPlugin } as const;
const READS = { contents: "write", actions: "read", checks: "read", statuses: "read" };

const spec = (over: Record<string, unknown> = {}, wave: Record<string, unknown> = {}) =>
  asPipelineSpec({
    name: "shop",
    defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" } },
    stages: [{ name: "dev", waves: [{ name: "a", runs: [{ target: "dev" }], ...wave }] }],
    ...over,
  } as never);

/** The first wave's job, and the variables its command step sets. */
async function waveJob(forge: keyof typeof PLUGINS, s = spec(), options: PipelineGenerateOptions = {}) {
  const out = await generatePipeline(s, forge, options, PLUGINS[forge] as never);
  expect(out.error).toBeUndefined();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const job = (parseYAML(out.files![0]!.yaml) as any).jobs["wave-1-a"];
  const step = job.steps.find((x: { run?: string }) => x.run?.includes("run wave"));
  return { job, env: (step.env ?? {}) as Record<string, string> };
}

describe.each(["github", "forgejo"] as const)("the wave that cuts the release on %s", (forge) => {
  test("holds the job's token, and on GitHub the scopes the checks are read with", async () => {
    const { job, env } = await waveJob(forge);
    expect(env.GITHUB_TOKEN).toBe("${{ github.token }}");
    expect(job.permissions).toEqual(forge === "github" ? READS : undefined);
  });

  test("a product's own permissions stand beside them, and win", async () => {
    const { job } = await waveJob(forge, spec(), { commandToken: { permissions: { "pull-requests": "write", statuses: "write" } } });
    if (forge === "github") expect(job.permissions).toEqual({ ...READS, "pull-requests": "write", statuses: "write" });
  });

  test("a wave with a forge token of its own keeps it, and a merge that cuts nothing gets none", async () => {
    expect((await waveJob(forge, spec({}, { variables: { GITHUB_TOKEN: "${{ secrets.BOT }}" } }))).env.GITHUB_TOKEN).toBeUndefined();
    expect((await waveJob(forge, spec({ release: { cut: false } }))).env.GITHUB_TOKEN).toBeUndefined();
  });
});

test("GitLab's jobs read a CI/CD variable, so nothing is added", async () => {
  expect((await generatePipeline(spec(), "gitlab", {}, gitlabPlugin as never)).success).toBe(true);
});
