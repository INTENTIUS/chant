/**
 * The products import the installed, pinned chant at run time (chant#4591).
 * plywood and terragucci mark `@intentius/chant*` external in their CLI
 * bundles, so every subpath they load must resolve, under plain Node and no
 * TypeScript loader, to compiled JS. Node does not strip types under
 * node_modules, so the core exports carry an `import` condition on `dist/*.js`
 * beside `@intentius/chant-source` and `default`, as `./notify` did first (#3803).
 *
 * The list is {@link SUPPORTED_PRODUCT_SUBPATHS} (chant#5711). This packs core
 * and every lexicon it names, terraform and pulumi among them, the way a
 * release does (each prepack builds dist/), unpacks them into a scratch
 * project's node_modules,
 * links the rest of the repository's installed dependencies beside them, and
 * imports each subpath with `node` and nothing else. A compiled lexicon
 * imports core too, so the lexicon rows also prove core's root and subpaths
 * reach dist/.
 *
 * End to end because `npm pack` runs both package builds.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { transformSync } from "esbuild";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { SUPPORTED_PRODUCT_SUBPATHS, TYPES_ONLY_PRODUCT_SUBPATHS } from "./product/subpaths";

const coreRoot = resolve(import.meta.dirname, "..");
const repoRoot = resolve(coreRoot, "..", "..");

const CORE = "@intentius/chant";
/** The lexicons the list names, each packed beside core. */
const LEXICONS = [...new Set(SUPPORTED_PRODUCT_SUBPATHS.map((s) => s.split("/")[1]!).filter((n) => n.startsWith("chant-lexicon-")))].sort();
const PACKAGES = [CORE, ...LEXICONS.map((n) => `@intentius/${n}`)];

let scratch: string;
let consumer: string;

/** Packs `dir` into `scratch` and unpacks it at `consumer/node_modules/<name>`. */
function packInto(dir: string, name: string): void {
  const out = execFileSync("npm", ["pack", "--json", "--pack-destination", scratch], { cwd: dir, encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] });
  // A prepack that prints does so before npm's JSON, which opens on a line of its own.
  const packed = JSON.parse(out.slice(out.search(/^\[$/m))) as { filename: string }[];
  const into = join(consumer, "node_modules", name);
  mkdirSync(into, { recursive: true });
  execFileSync("tar", ["-xzf", join(scratch, packed[0].filename), "-C", into, "--strip-components=1"]);
}

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), "chant-product-subpaths-"));
  consumer = join(scratch, "consumer");
  mkdirSync(join(consumer, "node_modules", "@intentius"), { recursive: true });
  packInto(coreRoot, CORE);
  const lexiconRoot = (name: string): string => join(repoRoot, "lexicons", name.slice("chant-lexicon-".length));
  for (const name of LEXICONS) packInto(lexiconRoot(name), `@intentius/${name}`);
  // Third-party dependencies come from the repository's install: the
  // hoisted ones beside the packages, each package's nested ones under it.
  for (const name of readdirSync(join(repoRoot, "node_modules"))) {
    if (name === "@intentius" || name.startsWith(".")) continue;
    symlinkSync(join(repoRoot, "node_modules", name), join(consumer, "node_modules", name), "dir");
  }
  for (const [root, name] of [[coreRoot, CORE], ...LEXICONS.map((n) => [lexiconRoot(n), `@intentius/${n}`])] as const) {
    const nested = join(root!, "node_modules");
    if (existsSync(nested)) symlinkSync(nested, join(consumer, "node_modules", name!, "node_modules"), "dir");
  }
}, 1_800_000);

afterAll(() => {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

/** Imports each specifier under plain node in the consumer project, with no loader. */
function importEach(specifiers: readonly string[]): { specifier: string; from?: string; exports?: number; error?: string }[] {
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  const source = `
    const out = [];
    for (const specifier of ${JSON.stringify(specifiers)}) {
      try {
        const m = await import(specifier);
        out.push({ specifier, from: import.meta.resolve(specifier), exports: Object.keys(m).length });
      } catch (e) {
        out.push({ specifier, error: String(e?.message ?? e).split("\\n")[0] });
      }
    }
    console.log(JSON.stringify(out));
  `;
  return JSON.parse(execFileSync(process.execPath, ["--input-type=module", "-e", source], { cwd: consumer, env, encoding: "utf-8" }));
}

/** Every .js and .mjs file under `dir`. */
function compiledFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : compiledFiles(path);
    return /\.m?js$/.test(name) ? [path] : [];
  });
}

describe("product subpaths under plain Node (chant#4591)", () => {
  test("every compiled module in every tarball parses", () => {
    // A product's bundler parses every module an import reaches, dynamic ones
    // too. tsc-alias once rewrote a regex shaped like an import and left a
    // file Node could not parse (chud-lexicon-exit.js).
    const unparsed: string[] = [];
    for (const pkg of PACKAGES) {
      for (const file of compiledFiles(join(consumer, "node_modules", pkg, "dist"))) {
        try {
          transformSync(readFileSync(file, "utf-8"), { format: "esm", loader: "js", logLevel: "silent" });
        } catch (e) {
          unparsed.push(`${file}: ${(e as { errors?: { text: string }[] }).errors?.[0]?.text ?? String(e)}`);
        }
      }
    }
    expect(unparsed).toEqual([]);
  });


  test("every listed subpath imports from its package's dist/, with core from dist/ under it", () => {
    const results = importEach(SUPPORTED_PRODUCT_SUBPATHS);
    expect(results.filter((r) => r.error)).toEqual([]);
    for (const r of results) {
      const pkg = r.specifier.split("/").slice(0, 2).join("/");
      expect(r.from, r.specifier).toContain(`/node_modules/${pkg}/dist/`);
      expect(r.from, r.specifier).toMatch(/\.js$/);
      if (pkg === CORE && !TYPES_ONLY_PRODUCT_SUBPATHS.includes(r.specifier)) expect(r.exports, r.specifier).toBeGreaterThan(0);
    }
  });
});
