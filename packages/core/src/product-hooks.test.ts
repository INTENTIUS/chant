/**
 * The hooks a CI product relies on are implemented or refused, never left
 * unsaid (chant#5712). Every optional member of `LexiconPlugin` may be
 * missing, so nothing else reports one a product needs.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { AUDIT_LEXICONS } from "./audit/discover-core";
import { loadLexiconFromDir } from "./cli/commands/check-lexicon-plugin";
import { PRODUCT_LEXICON_HOOKS, productHookProblems, type LexiconPlugin, type ProductHooks } from "./lexicon";

const refused = { refused: "the engine has no such thing" };
const all = (support: ProductHooks[keyof ProductHooks]): ProductHooks => Object.fromEntries(PRODUCT_LEXICON_HOOKS.map((h) => [h, support])) as ProductHooks;
const plugin = (members: Record<string, unknown>): LexiconPlugin => ({ name: "engine", ...members }) as unknown as LexiconPlugin;
const noModule = () => false;

describe("productHookProblems", () => {
  test("a lexicon that declares no productHooks is not behind a product, so nothing is asked of it", () => {
    expect(productHookProblems(plugin({}), noModule)).toEqual([]);
  });

  test("every hook refused with a reason is right for a lexicon that has none", () => {
    expect(productHookProblems(plugin({ productHooks: all(refused) }), noModule)).toEqual([]);
  });

  test("a hook that is neither fails, and is named", () => {
    const { checkSteps: _left, ...rest } = all(refused);
    expect(productHookProblems(plugin({ productHooks: rest }), noModule)).toEqual([expect.stringMatching(/^engine: checkSteps is neither implemented nor refused/)]);
  });

  test("a hook or module declared implemented must be there", () => {
    const productHooks = { ...all(refused), readDrift: "implemented", "./plan-policy": "implemented" };
    expect(productHookProblems(plugin({ productHooks }), noModule)).toEqual(["engine: readDrift is declared implemented and is not there", "engine: ./plan-policy is declared implemented and is not there"]);
    expect(productHookProblems(plugin({ productHooks, readDrift: async () => ({}) }), (m) => m === "./plan-policy")).toEqual([]);
  });

  test("a refused hook must not be there, and must say why", () => {
    const productHooks = { ...all(refused), ciSetup: { refused: " " } };
    expect(productHookProblems(plugin({ productHooks, prEnvTemplate: () => undefined }), noModule)).toEqual([
      "engine: ciSetup is refused with no reason; name the engine concept that rules it out",
      "engine: prEnvTemplate is refused and is there",
    ]);
  });

  test("a name that is no hook fails", () => {
    expect(productHookProblems(plugin({ productHooks: { ...all(refused), checkStep: "implemented" } }), noModule)).toEqual(["engine: checkStep is not one of PRODUCT_LEXICON_HOOKS"]);
  });
});

describe("the lexicons in this repository", () => {
  const root = join(__dirname, "../../../lexicons");

  test("terraform and pulumi are behind a product, each says every hook, and chant audit covers each", async () => {
    const declaring: string[] = [];
    const problems: string[] = [];
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = join(root, entry.name);
      const { plugin: loaded } = await loadLexiconFromDir(dir);
      if (!loaded?.productHooks) continue;
      declaring.push(entry.name);
      problems.push(...productHookProblems(loaded, (subpath) => existsSync(join(dir, "src", `${subpath}.ts`))));
    }
    expect(problems).toEqual([]);
    expect(declaring.sort()).toEqual(["pulumi", "terraform"]);
    expect(AUDIT_LEXICONS).toEqual(expect.arrayContaining(declaring));
  }, 60_000);
});
