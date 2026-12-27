/**
 * The stale marking in a promotion pipeline (#5709): `staleNotes` of
 * `generatePipeline` puts the job in the first stage's waves workflow, once,
 * on each forge.
 */
import { describe, expect, test } from "vitest";
import { asPipelineSpec } from "@intentius/chant/pipeline";
import { generatePipeline, type PipelineGenerateOptions } from "@intentius/chant/pipeline/generate";
import { parseYAML } from "@intentius/chant/yaml";
import { githubPlugin } from "../plugin";
import { forgejoPlugin } from "../../../forgejo/src/plugin";
import { gitlabPlugin } from "../../../gitlab/src/plugin";

const wave = (name: string) => ({ name, runs: [{ target: name }] });
const declared = (first?: boolean) =>
  asPipelineSpec({
    name: "shop",
    defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" } },
    release: { bin: ["npx", "--no-install", "plywood"] },
    ...(first ? { promote: { first: true } } : {}),
    stages: ["dev", "staging", "prod"].map((name) => ({ name, waves: [wave(name)] })),
  } as never);
const staleNotes: NonNullable<PipelineGenerateOptions["staleNotes"]> = { command: "plywood components pr-notes --stale --member shop", env: { TIP_SHA: "tip" } };
const forges = [["github", githubPlugin], ["forgejo", forgejoPlugin], ["gitlab", gitlabPlugin]] as const;

describe.each(forges)("staleNotes in a promotion pipeline on %s", (forge, plugin) => {
  const jobsOf = (yaml: string): Record<string, unknown> => {
    const doc = parseYAML(yaml) as Record<string, unknown>;
    return forge === "gitlab" ? doc : (doc.jobs as Record<string, unknown>);
  };

  test("the job is in the first stage's workflow alone, with the release cut's render kept", async () => {
    const out = await generatePipeline(declared(), forge, { staleNotes }, plugin);
    expect(out.error).toBeUndefined();
    const holders = out.files!.filter((f) => Object.keys(jobsOf(f.yaml)).includes("stale-notes"));
    expect(holders.map((f) => f.name)).toEqual([out.files![0]!.name]);
    expect(JSON.stringify(jobsOf(holders[0]!.yaml)["stale-notes"])).toContain(staleNotes.command);
    expect(out.jobs!.length).toBeGreaterThan(0);
  });

  test("without it no file has the job", async () => {
    const out = await generatePipeline(declared(), forge, {}, plugin);
    expect(out.files!.some((f) => f.yaml.includes("stale-notes"))).toBe(false);
  });

  test("a pipeline whose merge applies nothing has no workflow for it", async () => {
    const out = await generatePipeline(declared(true), forge, { staleNotes }, plugin);
    expect(out.success).toBe(false);
    expect(out.error).toMatch(/staleNotes .*promote\.first/);
  });
});
