import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { PRODUCT_COMMAND_PROBES, PRODUCT_CONTRACT, ruling, type ProductDeclaration, type RenderedProduct } from "../contract";
import { fixtureProduct, schemaOf } from "./__fixtures__/product";
import { checkProductConformance, helpEntries, helpExitProblems, importProblems, namesFlag, pinProblems, productCapabilities, runningChant, schemaTakesKey, type ProductCheck } from "./index";
import { describeProductConformance } from "./vitest";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A directory of files, for manifests and source. */
function tree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "chant-conformance-"));
  dirs.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const VERSION = runningChant().version!;
const manifest = (version = VERSION, name = "@intentius/chant"): string => join(tree({ "package.json": JSON.stringify({ dependencies: { [name]: version } }) }), "package.json");
const pinned = (d: ProductDeclaration): ProductDeclaration => ({ ...d, manifests: [manifest()] });

/** The problems of a broken fixture, which all sit under `check`. */
async function brokenIn(check: ProductCheck, d: ProductDeclaration): Promise<string[]> {
  const r = await checkProductConformance(pinned(d));
  expect(r.problems.length, "the suite found nothing").toBeGreaterThan(0);
  expect(r.checks[check]).toEqual(r.problems);
  return r.problems;
}

const conforming = fixtureProduct("plywood");
describeProductConformance({ ...conforming, manifests: [join(tree({ "package.json": JSON.stringify({ dependencies: { "@intentius/chant": VERSION } }) }), "package.json")] });

describe("the contract (#5708)", () => {
  test("each capability has one id, which starts with its area", () => {
    const ids = productCapabilities().map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of productCapabilities()) expect(c.id.startsWith(`${c.area}.`), c.id).toBe(true);
    for (const c of PRODUCT_CONTRACT) if (c.of) expect(ids).toContain(c.of);
  });

  test("an open choice allows what each product does today", () => {
    for (const c of productCapabilities()) {
      for (const ruled of [c.names, c.default]) {
        if (!ruled || !("waiting" in ruled)) continue;
        for (const [product, today] of Object.entries(ruled.today)) {
          const allowed = ruled.allowed.some((a) => a === today || (typeof a === "string" && a.includes("<op>") && String(today).startsWith(a.replace("<op>", ""))));
          expect(allowed, `${c.id}: ${product} is ${String(today)}`).toBe(true);
        }
      }
    }
  });
});

describe("a product that conforms", () => {
  test.each(["plywood", "terragucci"] as const)("%s's fixture has no problems, and no choice of the contract is open", async (product) => {
    const r = await checkProductConformance(pinned(fixtureProduct(product)));
    expect(r.problems).toEqual([]);
    expect(r.waiting).toEqual([]);
    expect(r.gaps.length).toBeGreaterThan(0);
  });

  test("a choice that waits on a ruling is listed, and the product is held to its value today", async () => {
    const capabilities = productCapabilities().map((c) => (c.id === "config.lookup" ? { ...c, default: ruling("next", ["repository", "directory"], { plywood: "repository" }, "next.1") } : c));
    const d = fixtureProduct("plywood");
    const r = await checkProductConformance(pinned(d), { capabilities });
    expect(r.problems).toEqual([]);
    expect(r.waiting).toEqual([expect.stringMatching(/^next\.1 config\.lookup \(.*\): repository today, of repository, directory$/)]);
    const moved = await checkProductConformance(pinned({ ...d, defaults: (config) => ({ ...d.defaults(config), "config.lookup": "directory" }) }), { capabilities });
    expect(moved.problems).toEqual(["config.lookup: the default is directory; the contract records repository for plywood until ruling next.1 is made"]);
  });
});

describe("one broken part per check", () => {
  test("words: two stages under one word, and an approve line that is not the product's", async () => {
    const d = fixtureProduct();
    expect(await brokenIn("words", { ...d, words: { ...d.words, approve: "chant approve {op} {gate}" } })).toEqual([expect.stringMatching(/^verb.approve line: .* does not start with plywood approve$/)]);
    const same = await checkProductConformance(pinned({ ...d, words: { ...d.words, stages: { plan: "up", apply: "up" } } }));
    expect(same.checks.words.some((p) => p.includes('both "up"'))).toBe(true);
  });

  test("support: a capability left out, one the contract does not have, and a gap with no issue", async () => {
    const d = fixtureProduct();
    const { "command.init": _init, ...support } = d.support;
    expect(await brokenIn("support", { ...d, support })).toEqual([expect.stringContaining("command.init (set the repository up) is not declared")]);
    expect(await brokenIn("support", { ...d, support: { ...d.support, "command.dance": { supported: true } } })).toEqual(["command.dance is not a capability of the contract"]);
    expect((await brokenIn("support", { ...d, support: { ...d.support, "config.telemetry.trace_url": { gap: "later" } } })).join()).toContain("names no issue");
    expect((await brokenIn("support", { ...d, support: { ...d.support, "config.telemetry.trace_url": { refused: " " } } })).join()).toContain("refused with no reason");
  });

  test("support: a flag one product alone has is declared by that product, and by no other", async () => {
    const without = (product: "terragucci" | "plywood"): ProductDeclaration => {
      const d = fixtureProduct(product);
      const { "command.config identities project": _project, ...support } = d.support;
      return pinned({ ...d, support });
    };
    const missing = expect.stringContaining("command.config identities project");
    expect((await checkProductConformance(without("terragucci"))).checks.support).toEqual([missing]);
    expect((await checkProductConformance(without("plywood"))).checks.support).toEqual([]);
  });

  test("support: a gap whose check passes, and a refused key or command the product still takes", async () => {
    const d = fixtureProduct();
    expect(await brokenIn("support", { ...d, support: { ...d.support, "command.view": { gap: "#1" } } })).toEqual(["command.view is a gap (#1), and its check passes; declare it supported"]);
    expect(await brokenIn("support", { ...d, support: { ...d.support, "command.image recipe": { refused: "no providers" }, "config.locks.grain": { refused: "whole" } } })).toEqual([
      "command.image recipe is refused (no providers), and the product still takes it",
      "config.locks.grain is refused (whole), and the product still takes it",
    ]);
  });

  test("support: a capability no engine concept forces is not refused, whatever the reason", async () => {
    const d = fixtureProduct("plywood", { help: (h) => h.replace(/^ {2}(view|image recipe).*\n/gm, "") });
    const flags = Object.keys(d.support).filter((id) => id.startsWith("command.view "));
    const support = { ...d.support, ...Object.fromEntries(["command.view", ...flags].map((id) => [id, { refused: "not here" }])), "command.image recipe": { refused: "no providers" }, "config.forges": { refused: "one forge" } };
    const problems = await brokenIn("support", { ...d, support });
    expect(problems).toHaveLength(1 + flags.length);
    expect(problems[0]).toBe("command.view (the members as one graph) is refused (not here), and no engine concept forces it: support it, or name the issue that tracks it as a gap");
  });

  test("support: a product that refuses everything does not conform", async () => {
    const d = fixtureProduct();
    const refused: ProductDeclaration = { ...d, support: Object.fromEntries(Object.keys(d.support).map((id) => [id, { refused: "not here" }])), configSchema: { type: "object", additionalProperties: false }, defaults: () => ({}), cli: async () => ({ code: 42, stdout: "", stderr: "" }), render: () => Promise.reject(new Error("nothing")) };
    const { support } = (await checkProductConformance(pinned(refused))).checks;
    for (const c of productCapabilities()) expect(support.some((p) => p.startsWith(`${c.id} `)), c.id).toBe(!c.engineConcept && !c.optional);
  });

  test.each([
    ["refused", { refused: "not here" }],
    ["a gap", { gap: "#1" }],
  ] as const)("pipeline: with every forge %s, a job declared supported is checked on none, which is a problem", async (_, stand) => {
    const d = fixtureProduct("plywood", {});
    const none: ProductDeclaration = { ...d, support: { ...d.support, "forge.github": stand, "forge.gitlab": stand, "forge.forgejo": stand }, render: () => Promise.reject(new Error("nothing")) };
    const r = await checkProductConformance(pinned(none));
    expect(r.checks.pipeline).toContain("job.plan: the product supports no forge, so there is no pipeline to check it on");
    expect(r.checks.pipeline).toContain("artifact.github workflow: the product supports none of github, so there is no pipeline to check it on");
    for (const c of productCapabilities()) if (["job", "status", "credential"].includes(c.area)) expect(r.checks.pipeline.some((p) => p.startsWith(`${c.id}:`)), c.id).toBe(true);
    // Every forge in a gap leaves nothing in `support`: the gap names its issue.
    expect(r.checks.support.length).toBe("gap" in stand ? 0 : 3);
  });

  test("support: an exception that covers a failed check names an issue", async () => {
    const d = fixtureProduct("plywood", { rendered: (r) => ({ ...r, credentials: { ...r.credentials, plan: "apply" } }) });
    const excused = (reason: string): ProductDeclaration => pinned({ ...d, support: { ...d.support, "credential.plan": { supported: true, except: { github: reason, gitlab: reason, forgejo: reason } } } });
    const r = await checkProductConformance(excused("later"));
    expect(r.problems).toEqual(
      ["github", "gitlab", "forgejo"].flatMap((f) => [`credential.plan: the identity of the plan job on ${f} is apply; the contract says plan`, `credential.plan: the exception for ${f} covers a failed check and names no issue: "later"`]),
    );
    const tracked = await checkProductConformance(excused("INTENTIUS/plywood#1"));
    expect(tracked.problems).toEqual([]);
    expect(tracked.gaps.filter((g) => g.startsWith("credential.plan on"))).toHaveLength(3);
  });

  test("support: an exception for a forge whose check passes, or with no reason", async () => {
    const d = fixtureProduct();
    const withExcept = (reason: string): ProductDeclaration => ({ ...d, support: { ...d.support, "job.plan": { supported: true, except: { gitlab: reason } } } });
    expect((await brokenIn("pipeline", withExcept("#1"))).join()).toContain("remove the exception");
    expect((await brokenIn("pipeline", withExcept(""))).join()).toContain("gives no reason");
    const broken = fixtureProduct("plywood", { rendered: (r, forge) => (forge === "gitlab" ? { ...r, jobs: r.jobs.filter((j) => j !== "plan") } : r) });
    const r = await checkProductConformance(pinned({ ...broken, support: withExcept("INTENTIUS/plywood#1").support }));
    expect(r.problems).toEqual([]);
    expect(r.gaps).toContain("job.plan on gitlab: INTENTIUS/plywood#1");
  });

  test("config: a key the schema lacks, and an older spelling it no longer takes", async () => {
    expect(await brokenIn("config", fixtureProduct("plywood", { without: ["apply.when"] }))).toEqual(["config.apply.when: the config schema does not take apply.when"]);
    expect((await brokenIn("config", fixtureProduct("plywood", { without: ["policy.rego"] }))).join()).toContain("does not take policy.rego, the older spelling plywood reads");
  });

  test("config: a default that is not the contract's", async () => {
    const d = fixtureProduct();
    const withDefault = (v: Record<string, unknown>): ProductDeclaration => ({ ...d, defaults: (config) => ({ ...d.defaults(config), ...v }) });
    expect(await brokenIn("config", withDefault({ gate: "never" }))).toEqual(["config.gate: the default is never; the contract says on-destructive"]);
    expect(await brokenIn("config", withDefault({ "locks.when": "preview" }))).toEqual(["config.locks.when: the default is plan; the contract says apply"]);
    expect(await brokenIn("config", withDefault({ "config.lookup": "directory" }))).toEqual(["config.lookup: the default is directory; the contract says repository"]);
    expect((await brokenIn("config", withDefault({ "apply.merge": undefined }))).join()).toContain("is not known");
  });

  test("a config key's older spelling is held to the schema too", async () => {
    expect(await brokenIn("config", fixtureProduct("terragucci", { without: ["identity.plan_role"] }))).toEqual(["config.identity roles: the config schema does not take identity.plan_role, the older spelling terragucci reads"]);
  });

  test("config: apply.when is release where promotion is set and merge otherwise, and one value for both is a problem", async () => {
    for (const product of ["plywood", "terragucci"] as const) {
      const d = fixtureProduct(product);
      const always = (when: string): ProductDeclaration => ({ ...d, defaults: (config) => ({ ...d.defaults(config), "apply.when": when }) });
      expect(await brokenIn("config", always("merge"))).toEqual(["config.apply.when: the default where promotion is set is merge; the contract says release"]);
      expect(await brokenIn("config", always("release"))).toEqual(["config.apply.when: the default is release; the contract says merge"]);
    }
  });

  test("commands: an audit that writes, and a query that takes SQL alone", async () => {
    const d = fixtureProduct("terragucci");
    expect(await brokenIn("commands", { ...d, defaults: (config) => ({ ...d.defaults(config), "command.audit": "writes" }) })).toEqual(["command.audit: the default is writes; the contract says reads"]);
    expect(await brokenIn("commands", { ...d, defaults: (config) => ({ ...d.defaults(config), "command.query": "sql" }) })).toEqual(["command.query: the default is sql; the contract says table"]);
  });

  test("commands: a command and a flag the help does not list", async () => {
    expect(await brokenIn("commands", fixtureProduct("plywood", { help: (h) => h.replace(/^ {2}estate.*\n/m, "") }))).toEqual(["command.estate: the help does not list plywood estate", "command.estate bucket: the help does not list plywood estate"]);
    expect(await brokenIn("commands", fixtureProduct("plywood", { help: (h) => h.replace("--allow-skip", "--skip") }))).toEqual(["command.promote --allow-skip: the help does not list --allow-skip on plywood promote"]);
    expect(await brokenIn("commands", fixtureProduct("plywood", { help: (h) => h.replace(/^ {2}guard install.*\n/m, "") }))).toEqual(["command.guard install: the help does not list plywood guard install"]);
  });

  test.each([
    ["plywood", "packages", "modules"],
    ["terragucci", "modules", "packages"],
  ] as const)("commands: %s says %s, its engine's word, and %s is not it", async (product, own, other) => {
    const d = fixtureProduct(product, { help: (h) => h.replaceAll(`  ${own}`, `  ${other}`) });
    const problems = await brokenIn("commands", d);
    expect(problems.every((p) => p.startsWith("command.packages") && p.includes(`${product} ${own}`))).toBe(true);
    const r = await checkProductConformance(pinned(fixtureProduct(product)));
    expect(r.waiting.filter((l) => l.includes("packages"))).toEqual([]);
  });

  test("commands: each command the suite runs exits with a code of chant's table", async () => {
    const probes = ["--help", "", "no-such-command", "config check --json"];
    const problems = await brokenIn("commands", fixtureProduct("plywood", { exit: (argv) => (probes.includes(argv.join(" ")) ? undefined : 99) }));
    expect(problems).toHaveLength(Object.keys(PRODUCT_COMMAND_PROBES).length);
    expect(problems).toContain("command.query: plywood query gates exits 99, which chant's table does not hold");
    const seen: string[] = [];
    const d = fixtureProduct("terragucci");
    await checkProductConformance(pinned({ ...d, cli: (argv, o) => (seen.push(argv.join(" ")), d.cli(argv, o)) }));
    expect(seen).toContain("modules");
    expect(seen).not.toContain("init");
  });

  test("exit codes: one outside chant's table, a usage error that is not 1, and help that misnames a code", async () => {
    expect((await brokenIn("exit codes", fixtureProduct("plywood", { exit: (argv) => (argv[0] === "no-such-command" ? 64 : undefined) }))).join()).toContain("exits 64, which chant's table does not hold");
    expect(await brokenIn("exit codes", fixtureProduct("plywood", { exit: (argv) => (argv[0] === "no-such-command" ? 2 : undefined) }))).toEqual(["exit.usage: the exit code of an unknown command is 2; the contract says 1"]);
    expect(await brokenIn("exit codes", fixtureProduct("plywood", { help: (h) => h.replace("2 drift", "2 a usage error") }))).toEqual([`exit.help: the help says exit 2 is "a usage error"; it is drift in chant's table`]);
  });

  test("json: a missing field, a status that is not the code's name, and output that is not JSON", async () => {
    expect(await brokenIn("json", fixtureProduct("plywood", { json: ({ results: _, ...b }) => b }))).toEqual(["json.results: config check --json has no results"]);
    expect(await brokenIn("json", fixtureProduct("plywood", { json: (b) => ({ ...b, status: "usage" }) }))).toEqual(["json.status: config check --json says status is usage; it is failed"]);
    expect(await brokenIn("json", fixtureProduct("plywood", { json: ({ ok: _, ...b }) => b }))).toEqual(["json.ok: whether ok is in the output is false; the contract says true"]);
    expect(await brokenIn("json", fixtureProduct("terragucci", { json: ({ exit: _, ...b }) => b }))).toEqual(["json.exit code: config check --json does not hold exit, the older spelling of exitCode, with the same value"]);
    expect((await brokenIn("json", fixtureProduct("plywood", { json: () => "text" }))).every((p) => p.includes("does not print a JSON object"))).toBe(true);
  });

  test("pipeline: a job name, a status, a file and a credential", async () => {
    const broken = (change: (r: RenderedProduct) => RenderedProduct): Promise<string[]> => brokenIn("pipeline", fixtureProduct("plywood", { rendered: (r, forge) => (forge === "github" ? change(r) : r) }));
    expect(await broken((r) => ({ ...r, jobs: r.jobs.map((j) => (j === "plan-note" ? "note" : j)) }))).toEqual([expect.stringMatching(/^job.plan note on github: no job is named plan-note/)]);
    expect(await broken((r) => ({ ...r, statuses: r.statuses.filter((s) => s !== "plywood/up") }))).toEqual([expect.stringMatching(/^stage.apply on github/), expect.stringMatching(/^status.apply on github: no job posts plywood\/up/)]);
    expect(await broken((r) => ({ ...r, files: { ".github/workflows/ci.yml": Object.values(r.files)[0]!, ...(".chant/pipeline.ts" in r.files ? { ".chant/pipeline.ts": r.files[".chant/pipeline.ts"]! } : {}) } }))).toEqual([expect.stringMatching(/^artifact.github workflow on github: the product does not write .github\/workflows\/plywood.yml/)]);
    expect(await broken((r) => ({ ...r, credentials: { ...r.credentials, plan: "apply" } }))).toEqual(["credential.plan: the identity of the plan job on github is apply; the contract says plan"]);
  });

  test("pipeline: the plan of an apply before merge holds the plan identity", async () => {
    const got = await brokenIn("pipeline", fixtureProduct("terragucci", { rendered: (r) => ({ ...r, credentials: { ...r.credentials, "before-merge-plan": "apply" } }) }));
    expect(got).toContain("credential.plan before merge: the identity of the before-merge-plan job on github is apply; the contract says plan");
  });

  test("release mode: the binding, the waves, the promote job and each stage's own targets", async () => {
    const graph = (change: (text: string) => string) => (r: RenderedProduct): RenderedProduct => (r.files[".chant/pipeline.ts"] ? { ...r, files: { ...r.files, ".chant/pipeline.ts": change(r.files[".chant/pipeline.ts"]) } } : r);
    const broken = (change: (r: RenderedProduct) => RenderedProduct): Promise<string[]> => brokenIn("pipeline", fixtureProduct("terragucci", { rendered: (r, forge) => (forge === "github" ? change(r) : r) }));
    // A pipeline that names no binding runs under per-wave, chant's default.
    expect((await checkProductConformance(pinned(fixtureProduct("terragucci", { rendered: graph((t) => t.replace(',"approval":"per-wave"', "")) })))).problems).toEqual([]);
    expect(await broken(graph((t) => t.replace(',"approval":"per-wave"', ',"approval":"promotion"')))).toEqual([expect.stringMatching(/^stage.release plans on github: .* with per-wave chosen, so a moved plan does not stop the promotion$/)]);
    expect((await broken(graph((t) => t.replace('"through":"waves",', "").replace('"through":"waves"', "")))).join()).toMatch(/stage.release plans on github: .*promote/);
    expect(await broken((r) => ({ ...r, jobs: r.jobs.filter((j) => j !== "promote-prod") }))).toEqual([expect.stringMatching(/^stage.release plans on github: no job is named promote-prod/)]);
    expect(await broken(graph((t) => t.replace("prod/net", "dev/net")))).toEqual(["stage.release targets on github: dev/net is the target of stage dev and stage prod"]);
    expect(await broken(graph((t) => t.replace(',"release":{"component":"net"}', "")))).toEqual([expect.stringMatching(/^stage.release targets on github: dev\/net in stage dev names no release component/)]);
  });

  test("release mode: every approval binding the product can run is rendered", async () => {
    const seen = new Set<unknown>();
    const d = fixtureProduct("terragucci");
    const render: ProductDeclaration["render"] = (forge, s) => (s.applyMode === "release" && seen.add(s.rulings["stage.approval coverage"]), d.render(forge, s));
    expect((await checkProductConformance(pinned({ ...d, render, choices: { "stage.approval coverage": ["per-wave", "pull-request", "promotion"] } }))).problems).toEqual([]);
    expect(seen).toEqual(new Set([undefined, "per-wave", "pull-request", "promotion"]));
    expect(await brokenIn("support", { ...d, choices: { "stage.approval coverage": ["per-wave", "both"] } })).toEqual(['choices names both for stage.approval coverage; promote.approval is per-wave, pull-request, promotion']);
  });

  test("an approval is per-wave by default in every product, a promotion's from its config and a merge's from its words", async () => {
    const d = fixtureProduct("plywood");
    expect(d.words.approval).toBe("per-wave");
    const got = await checkProductConformance(pinned({ ...d, choices: { "stage.merge approval coverage": ["per-wave", "pull-request"] } }));
    expect(got.problems).toEqual([]);
    expect(got.waiting.filter((w) => w.includes("approval coverage"))).toEqual([]);
    const other = { ...d, defaults: (config: Readonly<Record<string, unknown>>) => ({ ...d.defaults(config), "promote.approval": "pull-request" }) };
    expect((await checkProductConformance(pinned(other))).problems.sort()).toEqual([
      'config.promote.approval: the default is pull-request; the contract says per-wave',
      'stage.approval coverage: the default is pull-request; the contract says per-wave',
    ]);
    const words = await checkProductConformance(pinned({ ...d, words: { ...d.words, approval: "pull-request" } }));
    expect(words.problems).toEqual(["stage.merge approval coverage: the default is pull-request; the contract says per-wave"]);
  });

  test("pipeline: a render that throws is a problem, with its message", async () => {
    const d = fixtureProduct();
    const problems = await brokenIn("pipeline", { ...d, render: (forge, s) => (s.applyMode === "release" ? Promise.reject(new Error("no release mode")) : d.render(forge, s)) });
    expect(problems).toContain("stage.apply release: no release mode");
  });

  test("pipeline: an apply on a runtime is started by the job, which holds no apply identity; a product without it declares a gap", async () => {
    const d = fixtureProduct();
    // A product that ignores the scenario's host renders its ordinary pipeline.
    const without: ProductDeclaration = { ...d, render: (forge, { host: _host, ...s }) => d.render(forge, s) };
    const problems = await brokenIn("pipeline", without);
    expect(problems.filter((p) => p.startsWith("stage.apply on a runtime on github"))).toEqual([
      "stage.apply on a runtime on github: no job starts its apply with --on fly",
      "stage.apply on a runtime on github: the apply job's identity is apply; with the apply on fly it is none",
    ]);
    expect(problems.filter((p) => p.startsWith("stage.apply before-merge on a runtime on github"))).toHaveLength(2);
    const gap = { gap: "INTENTIUS/chant#1" };
    expect((await checkProductConformance(pinned({ ...without, support: { ...d.support, "stage.apply on a runtime": gap, "stage.apply before-merge on a runtime": gap, "stage.promote on a runtime": gap } }))).problems).toEqual([]);
    // Once the product offers it, the entry is stale.
    expect((await checkProductConformance(pinned({ ...d, support: { ...d.support, "stage.apply on a runtime": gap } }))).problems).toHaveLength(1);
  });

  test("pipeline: a promoted stage on a runtime has a job that decides, applies under the promotion file and a finish job; a product without it declares a gap", async () => {
    const d = fixtureProduct();
    const merge: ProductDeclaration = { ...d, render: (forge, { host, ...s }) => d.render(forge, s.applyMode === "release" || host === undefined ? s : { ...s, host }) };
    const problems = await brokenIn("pipeline", merge);
    expect(problems.filter((p) => p.includes(" on github"))).toEqual([
      "stage.promote on a runtime on github: no promote job decides with --decide",
      "stage.promote on a runtime on github: no job starts a promoted wave's apply with --on fly and --promotion",
      "stage.promote on a runtime on github: no job ends the promotion with --finish",
      "stage.promote on a runtime on github: the apply job's identity is apply; with the apply on fly it is none",
    ]);
    expect((await checkProductConformance(pinned({ ...merge, support: { ...d.support, "stage.promote on a runtime": { gap: "INTENTIUS/chant#1" } } }))).problems).toEqual([]);
  });

  test("imports: an entry that is not supported, type imports included, and never a specifier inside a string", () => {
    const dir = tree({ "a.ts": 'import type { X } from "@intentius/chant/secret";\nconst s = `import y from "@intentius/chant/quoted"`;\n', "b/c.ts": 'export const z = () => import("@intentius/chant/ci-product");\n' });
    expect(importProblems(dir, ["@intentius/chant/ci-product"])).toEqual(["a.ts imports @intentius/chant/secret, which is not a supported product entry of chant"]);
  });

  test("imports: the suite reads the product's source directory", async () => {
    const sourceDir = tree({ "a.ts": 'import "@intentius/chant/secret";\n' });
    expect(await brokenIn("imports", { ...fixtureProduct(), sourceDir })).toHaveLength(1);
  });

  test("pins: a range, another version than the installed one, none at all, and two products that differ", async () => {
    const running = { name: "@intentius/chant", version: "1.2.3" };
    expect(pinProblems([manifest("1.2.3")], [], running)).toEqual([]);
    expect(pinProblems([manifest("^1.2.3")], [], running).join()).toContain("not one exact version");
    expect(pinProblems([manifest("1.2.2")], [], running).join()).toContain("is pinned at 1.2.2");
    expect(pinProblems([manifest("1.2.2")], [], { ...running, chantLocal: { commit: "abc" } })).toEqual([]);
    expect(pinProblems([manifest("1.0.0", "@intentius/chant-lexicon-github")], [], running)).toEqual(["no manifest pins @intentius/chant"]);
    expect(pinProblems([manifest("1.2.3")], [manifest("1.2.2")], running).join()).toContain("@intentius/chant is 1.2.2 in");
    const r = await checkProductConformance(pinned(fixtureProduct()), { peerManifests: [manifest("0.0.1-other")] });
    expect(r.checks.pins).toHaveLength(1);
  });
});

describe("open choices", () => {
  test("each value the product can run is rendered, and one the ruling does not allow is a problem", async () => {
    const seen: unknown[] = [];
    const d = fixtureProduct();
    const render: ProductDeclaration["render"] = (forge, s) => {
      if (Object.keys(s.rulings).length) seen.push([forge, s.rulings, s.config]);
      return d.render(forge, s);
    };
    const r = await checkProductConformance(pinned({ ...d, render, choices: { "config.locks.when": ["plan", "apply"], "credential.ephemeral": ["apply", "plan-then-apply"] } }));
    expect(r.problems).toEqual([]);
    // A settled default is not waiting, and its other value is rendered all the same.
    expect(seen).toContainEqual(["github", { "config.locks.when": "plan" }, { locks: { when: "plan" } }]);
    expect(seen).toContainEqual(["gitlab", { "credential.ephemeral": "apply" },{ ephemeral: { ttl: "24h" } }]);
    expect(await brokenIn("support", { ...d, choices: { "config.locks.when": ["never"], "config.gate": ["always"] } })).toEqual([
      "choices names never for config.locks.when; the contract allows apply, plan",
      "choices names config.gate, which has one value",
    ]);
  });
});

describe("reading a product", () => {
  test("a schema's references, unions, maps, lists and open objects", () => {
    const schema = {
      $defs: { stage: { type: "object", properties: { gate: { type: "string" }, checks: { type: "array", items: { properties: { kind: {} } } } }, additionalProperties: false } },
      properties: { environments: { additionalProperties: { $ref: "#/$defs/stage" } }, cost: { anyOf: [{ const: true }, { properties: { command: {} }, additionalProperties: false }] }, extra: { type: "object" } },
    };
    for (const key of ["environments.<name>.gate", "environments.<name>.checks[].kind", "cost.command", "extra.anything"]) expect(schemaTakesKey(schema, key), key).toBe(true);
    for (const key of ["environments.<name>.hold", "environments.<name>.checks[].other", "cost.format", "other"]) expect(schemaTakesKey(schema, key), key).toBe(false);
    expect(schemaTakesKey(schemaOf(["ci.approvalRules"]), "approval_rules", { case: "camel", scopes: ["ci"] })).toBe(true);
  });

  test("a help text's commands: at a line's start, after the product's name, and beside another", () => {
    const help = ["  ci [--forge <kind>]", "     [--dry-run]", "  ci --check", "  control import <yml> | list | retire <name>", "  acme pause <env>   stop; acme resume <env> --reason <text> starts"].join("\n");
    expect(helpEntries(help, "acme", "ci")).toEqual(["  ci [--forge <kind>]\n     [--dry-run]", "  ci --check"]);
    expect(helpEntries(help, "acme", "control list")).toHaveLength(1);
    expect(helpEntries(help, "acme", "resume")).toHaveLength(1);
    expect(helpEntries(help, "acme", "control")).toHaveLength(1);
    expect(helpEntries(help, "acme", "list")).toHaveLength(0);
    expect(namesFlag("ci [--forge <kind>]", "--forge")).toBe(true);
    expect(namesFlag("ci [--forge-url <u>]", "--forge")).toBe(false);
  });

  test("a help text with no exit codes, and one that lists a code of its own", () => {
    expect(helpExitProblems("Usage")).toEqual(["the help lists no exit codes"]);
    expect(helpExitProblems("Exit codes: 0 done; 42 lost")).toContain("the help lists exit 42, which chant's table does not hold");
  });
});
