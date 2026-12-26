/**
 * The control dispatch under `promote.first` (#5677): the first stage applies
 * in its promote job, so the control repo is told from there, with the waves'
 * outcome and the commit the release was cut from, as a merge's apply tells
 * it. The shell that adds up the outcomes runs here with a stand-in `chant`.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { asPipelineSpec } from "@intentius/chant/pipeline";
import { generatePipeline, type PipelineGenerateOptions } from "@intentius/chant/pipeline/generate";
import { parseYAML } from "@intentius/chant/yaml";
import { githubPlugin } from "../plugin";
import { forgejoPlugin } from "../../../forgejo/src/plugin";
import { gitlabPlugin } from "../../../gitlab/src/plugin";

const PLUGINS = { github: githubPlugin, forgejo: forgejoPlugin, gitlab: gitlabPlugin } as const;
const control = { repo: "github.com/acme/control", op: "deploy", member: "shop" };

const spec = (over: Record<string, unknown> = {}) =>
  asPipelineSpec({
    name: "shop",
    defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" } },
    promote: { through: "waves", first: true },
    control,
    stages: ["dev", "prod"].map((name) => ({ name, waves: [{ name: "a", runs: [{ target: name }] }] })),
    ...over,
  } as never);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function promoteFile(forge: keyof typeof PLUGINS, s = spec(), options: PipelineGenerateOptions = {}): Promise<any> {
  const out = await generatePipeline(s, forge, options, PLUGINS[forge] as never);
  expect(out.error).toBeUndefined();
  return parseYAML(out.files!.find((f) => f.name.startsWith("shop-promote."))!.yaml);
}

/** Runs `script` with bash where a promote's waves ended (`ran`) or never started, with a `chant` that prints `applied`. */
function shell(script: string, ran: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "promote-control-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "chant"), '#!/bin/sh\n[ -z "${CHANT_CONTROL_TOKEN:-}" ] || exit 9\n[ "$*" = "run wave --spec .chant/op-waves/shop-dev.spec.json --waves-outcome" ] && echo applied\n');
  chmodSync(join(bin, "chant"), 0o755);
  if (ran) {
    mkdirSync(join(dir, ".chant/op-waves/shop-dev/outcomes"), { recursive: true });
    writeFileSync(join(dir, ".chant/op-waves/shop-dev/outcomes/release-commit"), `${"c".repeat(40)}\n`);
  }
  const env = { PATH: `${bin}:${process.env.PATH}`, GITHUB_ENV: join(dir, "env"), GITHUB_OUTPUT: join(dir, "output") };
  const r = spawnSync("bash", ["-c", script], { cwd: dir, encoding: "utf-8", env: { ...env, CHANT_CONTROL_TOKEN: script.includes("unset") ? "secret" : "" } });
  const read = (f: string) => (existsSync(f) ? readFileSync(f, "utf-8") : "");
  return { status: r.status, stdout: r.stdout, env: read(env.GITHUB_ENV), output: read(env.GITHUB_OUTPUT) };
}

describe.each(["github", "forgejo"] as const)("on %s", (forge) => {
  test("a job after the first stage's promote sends the outcome, and only its last step holds the control token", async () => {
    const { jobs } = await promoteFile(forge);
    expect(Object.keys(jobs)).toEqual(["promote-dev", "promote-prod", "control-dispatch"]);
    const job = jobs["control-dispatch"];
    expect(job.needs).toEqual(["promote-dev"]);
    expect(job.if).toBe("${{ !cancelled() && (needs.promote-dev.result != 'skipped') }}");
    expect(job.permissions).toEqual(forge === "github" ? { contents: "read" } : undefined);
    const holds = job.steps.filter((s: unknown) => JSON.stringify(s).includes("secrets.CHANT_CONTROL_TOKEN"));
    expect(holds).toEqual([job.steps.at(-1)]);
    expect(holds[0].env.CHANT_CONTROL_SHA).toBe("${{ steps.chant-outcomes.outputs.commit }}");
    expect(jobs["promote-dev"].steps.at(-1).with.path).toBe(".chant/op-waves/shop-dev/outcomes\n.chant/op-waves/shop-dev.spec.json");
    expect(JSON.stringify(jobs["promote-prod"])).not.toContain("chant-promote-outcomes");
  });

  test("the outcome and the release's commit come from the promote, and one that ran no wave sends nothing", async () => {
    const job = (await promoteFile(forge)).jobs["control-dispatch"];
    const script = job.steps.find((s: { id?: string }) => s.id === "chant-outcomes").run;
    expect(shell(script, true)).toMatchObject({ status: 0, env: "CHANT_CONTROL_OUTCOME=applied\n", output: `commit=${"c".repeat(40)}\n` });
    expect(shell(script, false)).toMatchObject({ status: 0, env: "", output: "" });
    expect(job.steps.at(-1).if).toBe("steps.chant-outcomes.outputs.commit != ''");
  });

  test("a recheck of the first stage is told about too", async () => {
    const { jobs } = await promoteFile(forge, spec({ recheck: { schedule: "0 * * * *" } }));
    expect(jobs["control-dispatch"].needs).toEqual(["promote-dev", "recheck-dev"]);
  });
});

describe("on GitLab", () => {
  test("the job follows the promote however it ended, and every other job drops the control token", async () => {
    const file = await promoteFile("gitlab");
    const job = file["control-dispatch"];
    expect(job.needs).toEqual([{ job: "promote-dev", artifacts: true, optional: true }]);
    expect(job.rules).toEqual([{ if: '$CI_PIPELINE_SOURCE == "web" && $CHANT_PROMOTE_STAGE == "dev"', when: "always" }]);
    expect(file["promote-dev"].artifacts).toMatchObject({ when: "always" });
    expect(file["promote-prod"].artifacts).toBeUndefined();
    for (const name of ["promote-dev", "promote-prod"]) expect(file[name].script[0]).toMatch(/^unset .*CHANT_CONTROL_TOKEN/);
  });

  test("the outcome is added up without the token, and a promote that ran no wave sends nothing", async () => {
    const script: string[] = (await promoteFile("gitlab"))["control-dispatch"].script;
    const lines = [...script.slice(0, 4), 'echo "sent $CHANT_CONTROL_OUTCOME $CHANT_CONTROL_SHA"'].join("\n");
    expect(shell(lines, true)).toMatchObject({ status: 0, stdout: `sent applied ${"c".repeat(40)}\n` });
    expect(shell(lines, false).stdout).not.toContain("sent");
  });
});

describe.each(["github", "forgejo", "gitlab"] as const)("on %s", (forge) => {
  test("a merge that applies the first stage sends it from there, and the promote file has no such job", async () => {
    expect(JSON.stringify(await promoteFile(forge, spec({ promote: { through: "waves" } })))).not.toContain("control-dispatch");
  });
});
