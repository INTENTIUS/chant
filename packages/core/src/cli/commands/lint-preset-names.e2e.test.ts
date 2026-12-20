import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { lintCommand, BUILD_FAILURE_RULE_ID } from "./lint";

/**
 * An unknown `lint.presets` name stops `chant lint` with an error that names
 * it, rather than running every rule. The terraform lexicon ships the presets.
 */
describe("chant lint with an unknown lint.presets name", () => {
  const repoNodeModules = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../../../../node_modules");
  let root: string;
  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "chant-presets-")));
    mkdirSync(join(root, "src"), { recursive: true });
    symlinkSync(repoNodeModules, join(root, "node_modules"), "dir");
    writeFileSync(join(root, "src", "main.ts"), "export const x = 1;\n");
    process.env.NO_COLOR = "1";
  });
  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    delete process.env.NO_COLOR;
  });
  const lint = (preset: string) => {
    writeFileSync(join(root, "chant.config.ts"), `export default ${JSON.stringify({ lexicons: ["terraform"], lint: { presets: { terraform: preset } } })};\n`);
    return lintCommand({ path: root, format: "stylish" });
  };

  test.each(["typo", "aws+typo"])("%s is an error naming the name, the lexicon and its presets", async (preset) => {
    const r = await lint(preset);
    expect(r.success).toBe(false);
    const d = r.diagnostics.find((x) => x.ruleId === BUILD_FAILURE_RULE_ID);
    expect(d, r.output).toBeDefined();
    expect(d!.message).toContain('unknown preset "typo" for lexicon "terraform"');
    expect(d!.message).toContain("recommended, all, aws, azure, gcp, checkov");
  });

  test("a known union does not error", async () => {
    const r = await lint("recommended+aws");
    expect(r.diagnostics.find((x) => x.message.includes("unknown preset"))).toBeUndefined();
  });
});
