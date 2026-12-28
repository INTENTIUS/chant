/**
 * A promoted stage whose waves apply on an op runtime, rendered for each
 * forge: which job holds which credential, what each job runs after, and the
 * files handed between them. A stage with no runtime in the same pipeline is
 * rendered as it is without the other's.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { asPipelineSpec } from "@intentius/chant/pipeline";
import { generatePipeline, type PipelineGenerateOptions } from "@intentius/chant/pipeline/generate";
import { parseYAML } from "@intentius/chant/yaml";
import { githubPlugin } from "../plugin";
import { forgejoPlugin } from "../../../forgejo/src/plugin";
import { gitlabPlugin } from "../../../gitlab/src/plugin";

/* eslint-disable @typescript-eslint/no-explicit-any */

const PLUGINS = { github: githubPlugin, forgejo: forgejoPlugin, gitlab: gitlabPlugin } as const;
type Forge = keyof typeof PLUGINS;

const start = { aws: { role: "arn:aws:iam::1:role/start", region: "eu-west-1", audience: "sts.amazonaws.com" } };
const runtime = { name: "fly", profile: "prod", cloud: start, variables: { FLY_API_TOKEN: "start-token" } };
const wave = (target: string, extra: object = {}) => ({ name: target, runs: [{ target }], ...extra });
const spec = (prod: object[], over: Record<string, unknown> = {}) =>
  asPipelineSpec({
    name: "shop",
    defaults: { op: "shop", step: { kind: "pulumi-up", stack: "{target}" } },
    promote: { through: "waves" },
    recheck: { schedule: "0 * * * *" },
    stages: [
      { name: "dev", waves: [wave("dev")] },
      { name: "staging", waves: [wave("staging")] },
      { name: "prod", waves: prod, forgeEnvironment: { name: "production" } },
    ],
    ...over,
  } as never);
const options: PipelineGenerateOptions = {
  identity: { aws: { region: "eu-west-1", rules: [{ plan: "arn:aws:iam::1:role/plan", apply: "arn:aws:iam::1:role/apply" }] } } as never,
  environmentSets: { environments: { dev: {}, staging: {}, prod: { config: { REGION: "stage-config" }, secrets: { API_KEY: { awsSecretsManager: "arn:aws:secretsmanager:us-east-1:222222222222:secret:prod/api" } } } } },
};
const two = [wave("eu", { runtime, shares: 2, runs: [{ target: "eu-1" }, { target: "eu-2" }] }), wave("us", { runtime })];

async function files(forge: Forge, s: ReturnType<typeof spec>, over: PipelineGenerateOptions = {}) {
  const out = await generatePipeline(s, forge, { ...options, ...over }, PLUGINS[forge] as never);
  if (out.error) throw new Error(out.error);
  return out.files!;
}
/** The promote file's jobs, by name. */
async function jobs(forge: Forge, s = spec(two), over: PipelineGenerateOptions = {}): Promise<Record<string, any>> {
  const doc = parseYAML((await files(forge, s, over)).find((f) => f.name.startsWith("shop-promote."))!.yaml) as any;
  return doc.jobs ?? Object.fromEntries(Object.entries(doc).filter(([, v]) => (v as any)?.script));
}

/** What a rendered job can use: the identity it trades for, the stage's variables, the runtime's token. */
const holds = (job: unknown) => {
  const text = JSON.stringify(job);
  return ["role/plan", "role/apply", "role/start", "stage-config", "secret:prod/api", "start-token"].filter((s) => text.includes(s));
};
const NAMES = ["promote-prod-wave-1-eu-decide", "promote-prod-wave-1-eu-share-1", "promote-prod-wave-1-eu-share-2", "promote-prod-wave-2-us-decide", "promote-prod-wave-2-us-share-1", "promote-prod-finish"];

describe.each(["github", "forgejo", "gitlab"] as const)("on %s", (forge) => {
  test("golden", async () => {
    const s = spec([wave("eu", { runtime })]);
    const file = (await files(forge, { ...s, recheck: undefined, stages: s.stages.filter((x) => x.name !== "staging") } as never, { environmentSets: undefined })).find((f) => f.name.startsWith("shop-promote."))!;
    await expect(file.yaml).toMatchFileSnapshot(`./__golden__/pipeline-promote-runtime.${forge}.yml`);
  });

  test("the stage's promote and recheck decide, then each wave decides and applies, then one job finishes", async () => {
    const all = await jobs(forge);
    expect(Object.keys(all)).toEqual(["promote-staging", "recheck-staging", "promote-prod", "recheck-prod", ...NAMES]);
    const command = (name: string) => /chant (components|run) .*/.exec(forge === "gitlab" ? all[name].script.join("\n") : all[name].steps.map((s: any) => s.run ?? "").filter((r: string) => /chant (components|run) /.test(r)).join("\n"))![0];
    expect(command("promote-prod")).toMatch(/--to prod --release "\$CHANT_PROMOTE_RELEASE" --checkout-release --decide$/);
    expect(command("recheck-prod")).toMatch(/--to prod --pending --checkout-release --decide$/);
    const at = "--promotion .chant/op-waves/shop-prod/outcomes/promotion.json";
    expect(NAMES.map(command)).toEqual([
      `chant run wave --spec .chant/op-waves/shop-prod.spec.json --wave 1 --decide ${at}`,
      `chant run wave --spec .chant/op-waves/shop-prod.spec.json --wave 1 --on fly --profile prod --share 1 ${at}`,
      `chant run wave --spec .chant/op-waves/shop-prod.spec.json --wave 1 --on fly --profile prod --share 2 ${at}`,
      `chant run wave --spec .chant/op-waves/shop-prod.spec.json --wave 2 --decide ${at}`,
      `chant run wave --spec .chant/op-waves/shop-prod.spec.json --wave 2 --on fly --profile prod --share 1 ${at}`,
      "chant components promote --to prod --finish",
    ]);
  });

  test("the jobs that decide hold the plan identity, those that start a machine its start credentials alone, and none the apply identity", async () => {
    const all = await jobs(forge);
    const plan = ["role/plan", "stage-config", "secret:prod/api"];
    const starts = ["role/start", "start-token"];
    expect(Object.fromEntries(["promote-prod", "recheck-prod", ...NAMES].map((n) => [n, holds(all[n])]))).toEqual({
      "promote-prod": plan,
      "recheck-prod": plan,
      "promote-prod-wave-1-eu-decide": plan,
      "promote-prod-wave-1-eu-share-1": starts,
      "promote-prod-wave-1-eu-share-2": starts,
      "promote-prod-wave-2-us-decide": plan,
      "promote-prod-wave-2-us-share-1": starts,
      "promote-prod-finish": [],
    });
    expect(holds(all["promote-staging"])).toEqual(["role/apply"]);
  });

  test("the jobs that settle a gate read the review, the ones that start a machine or ask no question do not", async () => {
    const review = { promoteReviewRead: { artifacts: true, ...(forge === "gitlab" ? { tokenSecret: "REVIEW_READ", author: "project_7_bot" } : {}) } };
    const risky = spec(two, { stages: [{ name: "dev", waves: [wave("dev")], gate: { holds: { risk: {} } } }, { name: "staging", waves: [wave("staging")] }, { name: "prod", waves: two, forgeEnvironment: { name: "production" }, gate: { holds: { risk: { approveAbove: 0.3 } } } }] });
    const all = await jobs(forge, risky, review);
    const reading = Object.keys(all).filter((n) => /CHANT_REVIEW_TOKEN|"pull-requests":"read"|"GITHUB_TOKEN"/.test(JSON.stringify(all[n])));
    expect(reading).toEqual(["promote-prod", "recheck-prod", "promote-prod-wave-1-eu-decide", "promote-prod-wave-2-us-decide"].filter((n) => n in all));
    if (forge === "github") expect(all["promote-prod-wave-1-eu-decide"].permissions).toEqual({ contents: "write", "pull-requests": "read", actions: "read", "id-token": "write" });
    if (forge === "gitlab") expect(all["promote-prod"].variables).toMatchObject({ CHANT_REVIEW_TOKEN: "$REVIEW_READ", CHANT_REVIEW_AUTHOR: "project_7_bot" });
    expect(JSON.stringify(await jobs(forge, risky))).not.toMatch(/CHANT_REVIEW_(TOKEN|AUTHOR)|"pull-requests"/);
  });

  test("a wave with no runtime in the same stage applies in the forge's job with the apply identity", async () => {
    const all = await jobs(forge, spec([wave("eu", { runtime }), wave("us")]));
    expect(holds(all["promote-prod-wave-2-us"])).toEqual(["role/apply", "stage-config", "secret:prod/api"]);
    expect(JSON.stringify(all["promote-prod-wave-2-us"])).not.toContain("--on");
  });

  test("a runtime that needs no cloud identity to start a machine gives its jobs none", async () => {
    const share = (await jobs(forge, spec([wave("eu", { runtime: { name: "fly" } })])))["promote-prod-wave-1-eu-share-1"];
    expect(holds(share)).toEqual([]);
    if (forge === "github") expect(share.permissions).toEqual({ contents: "write" });
    if (forge === "gitlab") expect(share.id_tokens).toBeUndefined();
  });

  test("a stage that publishes reads its artifacts with the plan identity in the finish job", async () => {
    const s = spec(two);
    const publishing = { ...s, stages: s.stages.map((x) => (x.name === "prod" ? { ...x, publish: { url: { from: "eu-1", output: "url" } } } : x)) };
    const rendered = await jobs(forge, publishing as never).catch((err: Error) => err);
    if (rendered instanceof Error) throw rendered;
    expect(holds(rendered["promote-prod-finish"])).toEqual(["role/plan", "stage-config", "secret:prod/api"]);
  });

  test("a job group's own profile stands in its job, in a promoted stage and in a merge's waves", async () => {
    const grouped = (target: string) => wave(target, { runtime, runs: [{ target: "a" }, { target: "b" }], jobs: [{ name: "one", runs: ["a"], profile: "acct-a" }, { name: "two", runs: ["b"], profile: "acct-b" }] });
    const s = spec([grouped("eu")]);
    const both = { ...s, stages: s.stages.map((x) => (x.name === "dev" ? { ...x, waves: [grouped("dev")] } : x)) };
    const out = await files(forge, both as never);
    for (const file of [out.find((f) => f.name.startsWith("shop-promote."))!, out.find((f) => !f.name.startsWith("shop-promote.") && f.yaml.includes("--on fly"))!]) {
      expect([...file.yaml.matchAll(/--on fly --profile (\S+) --group (\S+)/g)].map((m) => [m[1], m[2]])).toEqual([["acct-a", "one"], ["acct-b", "two"]]);
    }
  });

  test("a stage with no runtime renders as it does with none in the pipeline", async () => {
    const [hosted, plain] = [await jobs(forge), await jobs(forge, spec([wave("eu"), wave("us")]))];
    for (const name of ["promote-staging", "recheck-staging"]) expect(hosted[name]).toEqual(plain[name]);
    expect(Object.keys(plain)).toEqual(["promote-staging", "recheck-staging", "promote-prod", "recheck-prod"]);
    expect(JSON.stringify(plain)).not.toMatch(/--decide|--finish|promotion\.json/);
  });

  test("a pipeline that applies through no step refuses a runtime on a promoted stage", async () => {
    const s = spec([wave("eu", { runtime })]);
    await expect(files(forge, { ...s, defaults: { ...s.defaults, step: undefined } } as never)).rejects.toThrow();
  });

  test("two jobs of one name are refused", async () => {
    const s = spec([wave("eu", { runtime })]);
    await expect(files(forge, { ...s, stages: [...s.stages, { name: "prod-finish", waves: [wave("x")] }] } as never, { environmentSets: undefined })).rejects.toThrow(/two jobs would be named "promote-prod-finish"/);
  });

  test("under promote.first the control repo is told after the finish job, which keeps the outcomes", async () => {
    const all = await jobs(forge, spec([wave("eu", { runtime })], { promote: { through: "waves", first: true }, control: { repo: "github.com/acme/control", op: "deploy", member: "shop" }, stages: [{ name: "prod", waves: [wave("eu", { runtime })] }] }));
    const needs = all["control-dispatch"].needs;
    expect(forge === "gitlab" ? needs.map((n: any) => n.job) : needs).toEqual(["promote-prod-finish"]);
    const keeps = forge === "gitlab" ? all["promote-prod-finish"].artifacts.paths.join("\n") : all["promote-prod-finish"].steps.at(-1).with.path;
    expect(keeps).toBe(".chant/op-waves/shop-prod/outcomes\n.chant/op-waves/shop-prod.spec.json");
  });
});

describe.each(["github", "forgejo"] as const)("the order on %s", (forge) => {
  test("the first wave runs once a release entered, a later job once those before it succeeded, the finish job always", async () => {
    const all = await jobs(forge);
    const decided = "(needs.promote-prod.outputs.decided == 'true' || needs.recheck-prod.outputs.decided == 'true')";
    expect([all[NAMES[0]!].needs, all[NAMES[0]!].if]).toEqual([["promote-prod", "recheck-prod"], `\${{ !cancelled() && ${decided} }}`]);
    expect([all[NAMES[3]!].needs, all[NAMES[3]!].if]).toEqual([[NAMES[1], NAMES[2]], `\${{ !cancelled() && needs.${NAMES[1]}.result == 'success' && needs.${NAMES[2]}.result == 'success' }}`]);
    expect([all["promote-prod-finish"].needs, all["promote-prod-finish"].if]).toEqual([["promote-prod", "recheck-prod", ...NAMES.slice(0, 5)], `\${{ always() && ${decided} }}`]);
  });

  test("the deciding job says a release entered only when its command wrote the promotion file", async () => {
    const step = (await jobs(forge))["promote-prod"].steps.find((s: any) => s.id === "chant-promote");
    const line = step.run.split("\n").at(-1);
    const dir = mkdtempSync(join(tmpdir(), "promote-decided-"));
    const run = () => spawnSync("sh", ["-e", "-c", line], { cwd: dir, env: { ...process.env, GITHUB_OUTPUT: join(dir, "out") } }).status;
    expect([run(), existsSync(join(dir, "out"))]).toEqual([0, false]);
    mkdirSync(join(dir, ".chant/op-waves/shop-prod/outcomes"), { recursive: true });
    writeFileSync(join(dir, ".chant/op-waves/shop-prod/outcomes/promotion.json"), "{}");
    expect([run(), readFileSync(join(dir, "out"), "utf-8")]).toEqual([0, "decided=true\n"]);
  });

  test("every artifact a job takes was kept by a job it runs after, and no job keeps the plans", async () => {
    const all = await jobs(forge);
    const steps = (name: string, action: string) => all[name].steps.filter((s: any) => String(s.uses).includes(action));
    const kept = new Map(Object.keys(all).flatMap((n) => steps(n, "upload-artifact").map((s: any) => [s.with.name, n] as const)));
    const before = (n: string): string[] => [all[n].needs ?? []].flat().flatMap((d: string) => [d, ...before(d)]);
    for (const n of NAMES) for (const s of steps(n, "download-artifact")) expect([...before(n)]).toContain(kept.get(s.with.name) === "recheck-prod" ? "promote-prod" : kept.get(s.with.name));
    for (const n of Object.keys(all)) for (const s of steps(n, "upload-artifact")) expect(s.with.path.split("\n")).not.toContain(".chant/op-waves/shop-prod");
    expect(steps(NAMES[1]!, "download-artifact").map((s: any) => s.with)).toEqual([
      { name: "chant-promote-prod", path: ".chant/op-waves" },
      { name: "chant-promote-prod-wave-1-eu-decide-decision", path: ".chant/op-waves/shop-prod" },
    ]);
  });
});

describe("on GitLab", () => {
  test("each job takes the artifacts it needs by job, and with no promotion file it ends at once", async () => {
    const all = await jobs("gitlab");
    const deciding = ["promote-prod", "recheck-prod"].map((job) => ({ job, artifacts: true, optional: true }));
    const needs = (n: string) => all[n].needs;
    expect(needs(NAMES[0]!)).toEqual(deciding);
    expect(needs(NAMES[1]!)).toEqual([...deciding, { job: NAMES[0], artifacts: true }]);
    expect(needs(NAMES[3]!)).toEqual([...deciding, { job: NAMES[1], artifacts: true }, { job: NAMES[2], artifacts: true }]);
    expect(needs("promote-prod-finish")).toHaveLength(7);
    expect(all["promote-prod-finish"].rules.map((r: any) => r.when)).toEqual(["always", "always"]);
    expect(all["promote-prod-finish"].rules.map((r: any) => r.if)).toEqual([all["promote-prod"].rules[0].if, all["recheck-prod"].rules[0].if]);
    expect(NAMES.map((n) => all[n].resource_group !== undefined)).toEqual([true, false, false, true, false, true]);
    for (const n of NAMES) expect(spawnSync("bash", ["-e", "-c", all[n].script[0]], { cwd: mkdtempSync(join(tmpdir(), "promote-guard-")), encoding: "utf-8" })).toMatchObject({ status: 0, stdout: "no release entered prod in this pipeline\n" });
  });
});
