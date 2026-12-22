// The specifiers a page carries for a chant project bundle for a browser with no Node built-in,
// and the generated ones are what `scripts/generate-authoring-entries.ts` writes today.
import { existsSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { AUTHORING_LEXICONS, authoringEntry, graphHooksEntry, TARGETS } from "../../../../scripts/generate-authoring-entries";
import { bundleForPage, REPO, type BrowserBundle } from "../../../../test/browser-project-harness";

/** Specifier to its ceiling in KB, minified: the measured size and a tenth. */
const CARRIED: Record<string, number> = {
  "@intentius/chant/browser-project": 71,
  "@intentius/chant/authoring": 46,
  "@intentius/chant/op/authoring": 56,
  "@intentius/chant/components/authoring": 3,
  "@intentius/chant/components/component": 3,
  "@intentius/chant/params": 1,
  "@intentius/chant/runtime": 14,
  "@intentius/chant/stack-output": 6,
  "@intentius/chant/lexicon-output": 6,
  "@intentius/chant/child-project": 6,
};

describe("what a page carries", () => {
  const bundles = new Map<string, BrowserBundle>();
  beforeAll(async () => {
    const specifiers = [
      ...Object.keys(CARRIED),
      ...AUTHORING_LEXICONS.flatMap((l) => [`@intentius/chant-lexicon-${l}/authoring`, `@intentius/chant-lexicon-${l}/graph-hooks`]),
      "@intentius/chant-lexicon-sql/postgres-authoring",
      "@intentius/chant-lexicon-sql/clickhouse-authoring",
    ];
    await Promise.all(specifiers.map(async (s) => bundles.set(s, await bundleForPage(`export * from ${JSON.stringify(s)};`, { minify: true }))));
  }, 120_000);

  it("reaches no Node built-in", () => {
    expect([...bundles].flatMap(([s, b]) => b.node.map((n) => `${s}: ${n}`))).toEqual([]);
  });

  it("core's entries stay near their measured size", () => {
    const over = Object.entries(CARRIED).flatMap(([s, kb]) => (bundles.get(s)!.size / 1024 > kb ? [`${s} is ${(bundles.get(s)!.size / 1024).toFixed(1)} KB, over ${kb}`] : []));
    expect(over).toEqual([]);
  });
});

describe("the generated entries", () => {
  const stale: string[] = [];
  beforeAll(async () => {
    for (const name of TARGETS) {
      const lexicon = (AUTHORING_LEXICONS as readonly string[]).includes(name);
      for (const f of [await authoringEntry(name), ...(lexicon ? [graphHooksEntry(name)] : [])]) {
        if (f && (!existsSync(f.file) || readFileSync(f.file, "utf-8") !== f.text)) stale.push(relative(REPO, f.file));
      }
    }
  }, 300_000);

  it("are up to date (npx tsx scripts/generate-authoring-entries.ts)", () => {
    expect(stale).toEqual([]);
  });
});
