import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deny, definePlanPolicy, isPlanVerdict, policy, warn, UnknownPlanValueError } from "../plan-policy";
import { resolvePolicyFiles } from "./files";
import { checkPlan, runPolicyCommand } from "./testing";

const RAW = join(import.meta.dirname, "__fixtures__", "raw");

describe("plan policies in core, engine-neutral", () => {
  it("runs an untyped policy file through the command", async () => {
    const result = await runPolicyCommand({ policies: RAW, plan: { changes: [1, 2, 3] } });
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      denials: [{ rule: "too-many-changes", resource: "", message: "3 changes, at most 2" }],
      warnings: [{ rule: "noted", resource: "thing.one", message: "a change" }],
    });
  }, 60_000);

  it("prints both arrays when nothing is found", async () => {
    const result = await runPolicyCommand({ policies: join(RAW, "changes.ts"), plan: { changes: [] } });
    expect(result.exitCode).toBe(0);
    const printed = JSON.parse(result.stdout);
    expect(printed.denials).toEqual([]);
    expect(printed.warnings).toHaveLength(1);
    expect(isPlanVerdict(printed)).toBe(true);
  }, 60_000);

  it("refuses input that is not a JSON object, and a path that does not exist", async () => {
    expect((await runPolicyCommand({ policies: RAW, plan: "[1]" })).stderr).toContain("not a JSON object");
    expect((await runPolicyCommand({ policies: RAW, plan: "{" })).stderr).toContain("stdin is not JSON");
    const missing = await runPolicyCommand({ policies: join(RAW, "nope"), plan: {} });
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("does not exist");
  });

  it("an adapter gives a policy its own plan, and a value known only after apply refuses", async () => {
    const typed = definePlanPolicy({
      name: "typed",
      engine: "test",
      adapt: (doc) => ({ size: (doc as { size: number }).size }),
      evaluate: (plan) => (plan.size > 1 ? deny("too big", "thing.a") : null),
    });
    expect(await checkPlan(typed, { size: 2 })).toEqual({ denials: [{ rule: "typed", resource: "thing.a", message: "too big" }], warnings: [] });

    const reader = policy("reader", () => {
      throw new UnknownPlanValueError("thing.a", "after.size");
    });
    await expect(checkPlan(reader, {})).rejects.toThrow("reader (<test>): thing.a: after.size is known only after apply");
  });

  it("names the field that is wrong in a finding (#5664)", async () => {
    expect(() => deny("x", { rule: 5 as never })).toThrow("deny(): rule must be a non-empty string, not number 5");
    expect(() => warn("x", { resource: { address: 7 } as never })).toThrow("warn(): resource must be a resource address or a resource change with a string address, not an object");
    expect(() => deny("x", { address: 7 } as never)).toThrow(/deny\(\): the resource must be/);
    expect(() => deny("x", 5 as never)).toThrow(/second argument/);
    const forged = policy("forged", () => ({ [Symbol.for("chant.planPolicyFinding")]: true, level: "deny", message: 5 }) as never);
    await expect(checkPlan(forged, {})).rejects.toThrow("returned a finding whose message is number 5, not a string");
  });

  it("checkPlan names an unnamed policy after the file, as the command does (#5664)", async () => {
    const unnamed = policy(() => deny("x"));
    expect((await checkPlan(unnamed, {}, { file: "./policy/t3-micro.ts" })).denials[0]!.rule).toBe("t3-micro");
    expect((await checkPlan({ default: unnamed }, {}, { file: "/p/t3-micro.mts" })).denials[0]!.rule).toBe("t3-micro");
    expect((await checkPlan(unnamed, {})).denials[0]!.rule).toBe("policy");
  });

  it("each policy reads its own copy of the plan, in process too (#5660)", async () => {
    const plan = { changes: [1, 2, 3] };
    const eats = policy("eats", (doc) => {
      (doc as { changes: unknown[] }).changes.length = 0;
      return null;
    });
    const counts = policy("counts", (doc) => deny(`${(doc as { changes: unknown[] }).changes.length}`));
    expect((await checkPlan([eats, counts], plan)).denials).toEqual([{ rule: "counts", resource: "", message: "3" }]);
    expect(plan.changes).toHaveLength(3);
  });

  it("the empty-stdin refusal names no engine (#5664)", async () => {
    const none = await runPolicyCommand({ policies: RAW, plan: "  " });
    expect(none.exitCode).toBe(1);
    expect(none.stderr).toBe("chant plan policy: no plan on stdin: pipe in the plan as one JSON document\n");
  });

  it("refuses a policy that returns something other than findings", async () => {
    const bad = policy("bad", () => ["not a finding"] as never);
    await expect(checkPlan(bad, {})).rejects.toThrow(/returned "not a finding"/);
    expect(() => deny("")).toThrow(/needs a message/);
    expect(warn("w", { address: "a.b" })).toMatchObject({ level: "warn", resource: "a.b" });
  });
});

describe("the published build", () => {
  it("leaves the plan policy fixtures out (#5664)", () => {
    const config = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "tsconfig.build.json"), "utf-8")) as { exclude: string[] };
    expect(config.exclude).toContain("src/plan-policy/__fixtures__/**");
  });
});

describe("resolvePolicyFiles", () => {
  it("takes the top-level policy files of a directory, sorted, without tests, declarations or subdirectories", () => {
    const dir = mkdtempSync(join(tmpdir(), "chant-plan-policy-files-"));
    for (const f of ["b.ts", "a.mjs", "a.test.ts", "x.d.ts", "notes.md"]) writeFileSync(join(dir, f), "");
    mkdirSync(join(dir, "lib"));
    writeFileSync(join(dir, "lib", "c.ts"), "");
    expect(resolvePolicyFiles([dir, join(dir, "b.ts")]).map((f) => f.slice(dir.length + 1))).toEqual(["a.mjs", "b.ts"]);
    expect(() => resolvePolicyFiles([join(dir, "lib", "..", "notes.md")])).toThrow(/not a policy file/);
    expect(() => resolvePolicyFiles([])).toThrow(/at least one/);
    const empty = mkdtempSync(join(tmpdir(), "chant-plan-policy-empty-"));
    expect(() => resolvePolicyFiles([empty])).toThrow(/holds no policy files/);
  });

  it("refuses a .cts or .cjs policy file, named or in a directory, rather than run it (#5664)", () => {
    const dir = mkdtempSync(join(tmpdir(), "chant-plan-policy-cjs-"));
    writeFileSync(join(dir, "a.ts"), "");
    writeFileSync(join(dir, "b.cjs"), "");
    expect(() => resolvePolicyFiles([dir])).toThrow("holds b.cjs, a CommonJS file; a policy is a .ts, .mts, .js or .mjs file");
    const named = mkdtempSync(join(tmpdir(), "chant-plan-policy-cts-"));
    writeFileSync(join(named, "p.cts"), "");
    expect(() => resolvePolicyFiles([join(named, "p.cts")])).toThrow(/is a CommonJS file/);
    mkdirSync(join(named, "lib"));
    writeFileSync(join(named, "lib", "helper.cjs"), "");
    writeFileSync(join(named, "q.mts"), "");
    expect(() => resolvePolicyFiles([named])).toThrow(/p\.cts, a CommonJS file/);
  });
});
