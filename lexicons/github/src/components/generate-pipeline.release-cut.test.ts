/**
 * The release cut of a pipeline whose merge applies nothing (`promote.first`,
 * #5677): one job on each forge, running the command core's hook gives, with
 * the permissions `forge-checks` reads with.
 */
import { describe, expect, test } from "vitest";
import { asPipelineSpec, releaseCutHook } from "@intentius/chant/pipeline";
import { generatePipeline, type PipelineGenerateOptions } from "@intentius/chant/pipeline/generate";
import { parseYAML } from "@intentius/chant/yaml";
import { githubPlugin } from "../plugin";
import { forgejoPlugin } from "../../../forgejo/src/plugin";
import { gitlabPlugin } from "../../../gitlab/src/plugin";

const PLUGINS = { github: githubPlugin, forgejo: forgejoPlugin, gitlab: gitlabPlugin } as const;
type Forge = keyof typeof PLUGINS;

const spec = (over: Record<string, unknown> = {}, defaults: Record<string, unknown> = {}) =>
  asPipelineSpec({
    name: "shop",
    defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" }, ...defaults },
    promote: { through: "waves", first: true },
    stages: ["dev", "prod"].map((name) => ({ name, waves: [{ name: "a", runs: [{ target: name }] }] })),
    ...over,
  } as never);

const files = async (forge: Forge, s = spec(), options: PipelineGenerateOptions = {}) => generatePipeline(s, forge, options, PLUGINS[forge] as never);
const cutFile = async (forge: Forge, s = spec(), options: PipelineGenerateOptions = {}) => {
  const out = await files(forge, s, options);
  expect(out.error).toBeUndefined();
  return out.files!.find((f) => f.name.startsWith("shop-release."));
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const doc = (yaml: string) => parseYAML(yaml) as any;

describe.each(["github", "forgejo"] as const)("the release workflow on %s", (forge) => {
  test("a merge starts one job that runs core's cut command with the full history and the job token", async () => {
    const file = await cutFile(forge);
    expect(file!.name).toBe("shop-release.yml");
    const wf = doc(file!.yaml);
    expect(wf.on).toEqual({ push: { branches: ["main"] } });
    expect(wf.concurrency).toEqual({ group: "shop-release", "cancel-in-progress": false });
    expect(Object.keys(wf.jobs)).toEqual(["release-cut"]);
    const steps = wf.jobs["release-cut"].steps;
    expect(steps[0].with).toEqual({ "fetch-depth": 0 });
    expect(steps.at(-1)).toMatchObject({ run: releaseCutHook(spec())!.command.join(" "), env: { GITHUB_TOKEN: "${{ github.token }}" } });
    // Forgejo's runner reads no permissions.
    expect(wf.permissions).toEqual(forge === "github" ? { contents: "write", actions: "read", checks: "read", statuses: "read" } : undefined);
  });

  test("it takes the pipeline's branches and runner, the product's image and install lines, and release's words", async () => {
    const s = spec({ release: { label: "next", first: "1.0.0", bin: ["npx", "--no-install", "plywood"] } }, { branches: ["trunk"], runner: "big" });
    const wf = doc((await cutFile(forge, s, { image: "node:24", beforeScript: ["npm ci"] }))!.yaml);
    expect(wf.on.push.branches).toEqual(["trunk"]);
    const job = wf.jobs["release-cut"];
    expect(job).toMatchObject({ "runs-on": "big", container: "node:24" });
    expect(job.steps.slice(1).map((x: { run: string }) => x.run)).toEqual(["npm ci", "npx --no-install plywood release cut next --first 1.0.0 --yes --wait-checks"]);
  });

  test("with defaultBranch another branch's push neither cuts nor replaces a waiting cut", async () => {
    const wf = doc((await cutFile(forge, spec({}, { defaultBranch: true })))!.yaml);
    expect(wf.jobs["release-cut"].if).toContain("github.event.repository.default_branch");
    expect(wf.concurrency.group).toBe("shop-release-${{ github.ref }}");
  });

  test("own-run jobs are refused, since the workflow has the one job", async () => {
    expect((await files(forge, spec(), { releaseCut: { ownRunJobs: ["record"] } })).error).toContain("releaseCut.ownRunJobs");
  });
});

test("on GitLab the cut is the merge pipeline's last job, and counts the jobs the product names", async () => {
  const file = await cutFile("gitlab", spec(), { releaseCut: { ownRunJobs: ["shop-record"] } });
  expect(file!.name).toBe("shop-release.gitlab-ci.yml");
  expect(doc(file!.yaml)["release-cut"]).toMatchObject({
    stage: ".post",
    resource_group: "shop-release",
    variables: { GIT_DEPTH: "0" },
    rules: [{ if: '$CI_PIPELINE_SOURCE == "push" && $CI_COMMIT_BRANCH == "main"' }],
    script: ["chant release cut auto --first 0.1.0 --yes --wait-checks --own-run-jobs shop-record"],
  });
});

describe.each(["github", "forgejo", "gitlab"] as const)("on %s", (forge) => {
  test("release.cut: false, and a merge that applies the first stage, have no such file", async () => {
    expect(await cutFile(forge, spec({ release: { cut: false } }))).toBeUndefined();
    expect(await cutFile(forge, spec({ promote: { through: "waves" } }))).toBeUndefined();
  });
});
