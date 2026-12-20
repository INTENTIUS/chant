/**
 * One shape for the lint section of `chant.config.json`: `chant lint`,
 * `chant build` and `chant audit` read the `lint` key and the top-level lint
 * keys of a fragment the same way, and a file that sets one key both ways with
 * different values is refused naming both.
 */
import { describe, expect, test } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "./config";
import { lintSectionOf } from "./config-shape";
import { loadChantConfig } from "../config";
import { readEnabledRules, readEnabledSets, unknownConfiguredPresets } from "../cli/commands/audit";

function project(config: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "chant-lint-shape-"));
  writeFileSync(join(dir, "chant.config.json"), JSON.stringify(config));
  return dir;
}

const SECTION = { rules: { COR004: "warning" as const }, presets: { terraform: "recommended+aws" }, policies: ["./p.ts"] };
const shapes = { "a lint key": { lint: SECTION }, "top-level keys": SECTION };

describe.each(Object.entries(shapes))("chant.config.json with %s", (_name, config) => {
  test("chant lint reads rules, presets and policies", () => {
    const c = loadConfig(project(config));
    expect(c.rules).toEqual(SECTION.rules);
    expect(c.presets).toEqual(SECTION.presets);
    expect(c.policies).toEqual(SECTION.policies);
  });

  test("chant audit reads the enabled rules and rule sets", () => {
    const dir = project(config);
    expect([...readEnabledRules(dir)]).toEqual(["COR004"]);
    expect([...(readEnabledSets(dir).get("terraform") ?? [])].sort()).toEqual(["aws", "recommended"]);
  });

  test("chant build reads the same section", async () => {
    const loaded = await loadChantConfig(project(config));
    expect(loaded.config.lint?.presets).toEqual(SECTION.presets);
    expect(loaded.config.lint?.policies).toEqual(SECTION.policies);
  });
});

describe("a file with both shapes", () => {
  test("keys in one place or the other are merged, and equal values are not a conflict", () => {
    const c = { lint: { rules: { COR004: "off" } }, presets: { terraform: "aws" }, rules: { COR004: "off" } };
    const dir = project(c);
    expect(loadConfig(dir).presets).toEqual({ terraform: "aws" });
    expect(readEnabledSets(dir).get("terraform")).toEqual(new Set(["aws"]));
  });

  test("a key set differently in both is an error naming both, for lint, audit and build", async () => {
    const dir = project({ lint: { presets: { terraform: "aws" } }, presets: { terraform: "gcp" } });
    const named = /"lint\.presets" and top-level "presets" are both set and differ/;
    expect(() => loadConfig(dir)).toThrow(named);
    expect(() => readEnabledSets(dir)).toThrow(named);
    expect(() => readEnabledRules(dir)).toThrow(named);
    expect(() => unknownConfiguredPresets(dir, [])).toThrow(named);
    await expect(loadChantConfig(dir)).rejects.toThrow(named);
  });

  test("lintSectionOf is undefined for a file with no lint keys", () => {
    expect(lintSectionOf({ lexicons: ["aws"] }, "x")).toBeUndefined();
  });
});
