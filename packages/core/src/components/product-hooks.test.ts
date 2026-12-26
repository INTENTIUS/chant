/** `ci.hooks` in a product's waves spec (#5709), so chant's wave jobs run them. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { assertOpWavesSpec, type OpWaveHook, type OpWavesSpec } from "../op/op-waves";
import { readDeclarationText, rootHooksOf, waveSpecHooksOf, withDeclarationHooks } from "./product-hooks";

const root = mkdtempSync(join(tmpdir(), "chant-product-hooks-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const hook = (name: string, extra: Partial<OpWaveHook> = {}): OpWaveHook => ({ name, command: ["true", name], perRun: true, ...extra });
const HOOKS = {
  check: [{ name: "lint", command: ["true", "lint"] }],
  before: { observe: [hook("creds")], plan: [hook("config")], apply: [hook("freeze")] },
  after: { plan: [hook("scan", { onFailure: "approve" })], gate: [hook("tell")], apply: [hook("smoke")] },
};
const declared = (hooks: unknown, members: unknown[] = [{ name: "shop", dir: ".", kind: "chant" }]) => ({ text: JSON.stringify({ name: "shop", schema: 1, members, ci: { hooks } }), file: "chant.workspace.json" });
const SPEC: OpWavesSpec = {
  name: "tf-apply",
  op: "tf-apply",
  planWave: ["terragucci", "plan-wave", "--runs", "{runs}", "--plans", "{plans}"],
  applyWave: ["terragucci", "apply-wave", "--runs", "{runs}", "--plans", "{plans}"],
  waves: [
    { name: "dev", runs: [{ target: "shop/dev" }, { target: "web/dev" }] },
    { name: "prod", runs: [{ target: "shop/prod" }] },
  ],
};
const dashed = { nameOf: (t: string) => t.replace("/", "-") };

describe("a waves spec's hooks from ci.hooks", () => {
  test("puts each moment where the spec takes it, before the waves, and leaves the check hooks out", () => {
    const spec = withDeclarationHooks(SPEC, declared(HOOKS), root);
    expect(spec.hooks).toEqual({ before: HOOKS.before, after: HOOKS.after });
    expect(Object.keys(spec).slice(-2)).toEqual(["hooks", "waves"]);
    expect(() => assertOpWavesSpec(spec)).not.toThrow();
  });

  test("matches a hook's targets by the run's own target, or by the product's component name", () => {
    const own = { "before-plan": [hook("shop", { targets: ["shop/*"] }), hook("none", { targets: ["db/*"] })] };
    expect(waveSpecHooksOf(own, SPEC)).toEqual({ before: { plan: [hook("shop", { targets: ["shop/dev", "shop/prod"] })] } });
    const named = { "before-plan": [hook("prod", { targets: ["*-prod"] }), hook("keys", { targets: ["shop/*"] })] };
    expect(waveSpecHooksOf(named, SPEC, dashed)).toEqual({ before: { plan: [hook("prod", { targets: ["shop/prod"] })] } });
  });

  test("takes the hooks of the member at the root after the top level's", () => {
    const members = [
      { name: "shop", dir: ".", kind: "chant", ci: { hooks: { before: { plan: [hook("root")] } } } },
      { name: "web", dir: "web", kind: "chant", ci: { hooks: { before: { plan: [hook("web")] } } } },
    ];
    expect(rootHooksOf(declared({ before: { plan: [hook("top")] } }, members), root)["before-plan"]!.map((h) => h.name)).toEqual(["top", "root"]);
  });

  test("keeps apply.runBy, drops a hook no longer declared, and changes nothing without a declaration", () => {
    const old: OpWavesSpec = { ...SPEC, hooks: { before: { plan: [hook("gone")] }, apply: { runBy: "apply" } } };
    expect(withDeclarationHooks(old, declared({}), root).hooks).toEqual({ apply: { runBy: "apply" } });
    expect(withDeclarationHooks({ ...SPEC, hooks: { before: { plan: [hook("gone")] } } }, declared({}), root)).toEqual(SPEC);
    expect(withDeclarationHooks(old, readDeclarationText(root), root)).toBe(old);
  });

  test("refuses with chant's message a hook chant could not run, and reads the declaration's file", () => {
    writeFileSync(join(root, "chant.workspace.jsonc"), declared({ after: { apply: [hook("late", { onFailure: "approve" })] } }).text);
    expect(() => withDeclarationHooks(SPEC, readDeclarationText(root), root)).toThrow(/after the apply there is nothing left to hold/);
  });
});
