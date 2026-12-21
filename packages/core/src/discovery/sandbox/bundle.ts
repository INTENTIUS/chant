import type * as esbuild from "esbuild";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import { SOURCE_EXPORT_CONDITIONS } from "../../module-source";
import { importOptionalPeer } from "../../optional-peer";
import { chantPackageSourceTarget } from "../../ts-loader";
import { bundleGuardPlugin } from "./bundle-guard";

/**
 * chant #1045 Phase 2 — bundles the generated sandbox driver (`./driver.ts`)
 * into one self-contained ESM file with esbuild, so the sandboxed child never
 * needs to resolve a module from disk at runtime (see `./driver.ts`'s doc for
 * why that's what lets the permission allowlist stay this narrow).
 *
 * A fresh temp directory per call — not a shared cache directory — keeps
 * concurrent builds (nested stacks, parallel test workers) from racing on the
 * same output path; callers are responsible for cleaning it up (`./run.ts`
 * does, in a `finally`) once the child has reported back.
 */

const HERE = import.meta.dirname;
const require = createRequire(import.meta.url);

/**
 * Packages that must NOT be bundled — see {@link resolveExternalPackages}'s
 * doc for why. Every lexicon that ships a lint rule doing AST-based analysis
 * (`aws`, `azure`, `fly`, `gcp`, `github`, `gitlab`, `helm`, `k8s` all do)
 * imports `typescript` at the top of that rule module, and lexicon plugin
 * objects re-export their lint rules eagerly — so bundling ANY run-fallback
 * file that imports a lexicon package pulls `typescript` in transitively,
 * every time, not just for the rare file that uses the compiler itself.
 *
 * `@cdktn/hcl2json` is here for the same reason and by a longer road. It is
 * an OPTIONAL dependency — `../../terraform/hcl2json.ts` reaches it through
 * `await import(...)` and turns a missing module into an actionable "npm
 * install -D @cdktn/hcl2json" — but esbuild follows a dynamic import as
 * eagerly as a static one, and the package ships a Go `wasm_exec` shim whose
 * `performance` reference does not resolve under `platform: "node"`. So a
 * bundle that merely *reaches* the carve commands fails outright. Reaching
 * them is easy: the fountain lexicon's ACP server dynamically imports
 * `cli/main` to resolve a prompt against chant's verb registry (chant #2125),
 * so every project that imports `@intentius/chant-lexicon-fountain` and needs
 * the run fallback — a `Steward` declaration does, since a composite call
 * cannot fold — pulled the whole CLI, and carve with it, into its sandbox
 * bundle (chant #2129).
 */
const EXTERNAL_PACKAGES = ["typescript", "@cdktn/hcl2json"];

/**
 * Resolve each of {@link EXTERNAL_PACKAGES} to its real, absolute path on
 * disk (from THIS file's own location — the same package.json dependency
 * chant's own `fold-import.ts` already resolves "typescript" through) and
 * return an esbuild plugin that rewrites any import of that bare specifier
 * to the resolved absolute path, marked external.
 *
 * Why external at all: `typescript` is itself a large, over-eager CJS
 * package — its own internal `getNodeSystem()`-style helpers call
 * `require("fs")`/`require("path")` from deep inside factory functions, not
 * from top-level imports esbuild can safely rewrite. Bundled into ESM
 * output, that nested `require` has no real binding and esbuild's shim
 * throws `Dynamic require of "fs" is not supported` — a build that just
 * transitively imports `typescript` never even gets to execute the run-
 * fallback file it was meant for. Left external and resolved to an absolute
 * path, Node loads the REAL `typescript` package directly (no bare-specifier
 * `node_modules` walk needed, so no broader `--allow-fs-read` grant beyond
 * that one resolved path — see `./run.ts`), with its own native `require`
 * intact — no interop shim, no problem.
 *
 * `typescript` is trusted, chant-shipped infrastructure (a dependency of
 * chant itself and every lexicon that lints), never something project
 * source controls the content of, so resolving and exposing it this way
 * doesn't weaken the boundary around untrusted project code.
 */
/**
 * chant #1020 hang fix — process-wide memo for resolving {@link
 * EXTERNAL_PACKAGES} from {@link HERE}. Both are fixed constants (this
 * file's own location, and a hardcoded package list) — the answer can never
 * change for the lifetime of the process, so caching it is exactly as safe
 * as Node's own assumption that a running process's `node_modules` doesn't
 * shift under it. `require.resolve(name, { paths: [HERE] })` is ordinarily
 * cheap, but profiling traced it to the same pathological slowness (upwards
 * of a minute) as `../fold-import.ts`'s `resolveModulePath` — see that
 * file's `bareSpecifierPathCache` doc for the full mechanism: this is the
 * SAME underlying cost (`createRequire`/`require.resolve`'s bare-specifier
 * branch, first call inside a session started right after vitest's
 * `vi.resetModules()`), just reached via `bundleDriver()` (called once per
 * `runFallbackFilesSandboxed()`) instead of a cross-file fold resolution.
 *
 * Parked on `globalThis`, not a plain module-level `const`: unlike
 * `fold-import.ts` (reached only via a STATIC import chain from the test
 * file's own top-level import, so vite-node never re-evaluates it),
 * `./bundle.ts` is reached only through `./run.ts`'s dynamic
 * `await import("./sandbox/run")` (deliberately dynamic — see that file's
 * own doc on why). `vi.resetModules()` DOES re-evaluate a module reached
 * only dynamically, which would re-run this file's whole top level and
 * silently replace a plain module-level cache with a fresh, empty `Map` on
 * every retry — measured to happen intermittently (which call site hits the
 * slow, uncached path first varies run to run), reproducing the exact same
 * multi-minute stall this fix exists to remove. A `globalThis` slot is
 * outside any module's own scope, so it survives being re-evaluated.
 */
function getExternalPackagePathCache(): Map<string, string | undefined> {
  const g = globalThis as { __chantExternalPackagePathCache?: Map<string, string | undefined> };
  return (g.__chantExternalPackagePathCache ??= new Map());
}

/**
 * chant #1020 hang fix — best-effort fast path mirroring
 * `../fold-import.ts`'s `fastResolveBareSpecifier` (see its own doc for the
 * full mechanism and why this is faster than `require.resolve` at all):
 * walks `node_modules` from `fromDir` with plain `existsSync`/`readFileSync`
 * and reads `package.json`'s "main" field by hand (`typescript` ships no
 * "exports" field, just "main" — verified), never throwing. Returns
 * `undefined` for anything it doesn't confidently recognize, so the caller
 * falls back to the slow-but-authoritative `require.resolve`.
 */
function fastResolvePackage(specifier: string, fromDir: string): string | undefined {
  let dir = fromDir;
  for (;;) {
    const packageDir = join(dir, "node_modules", specifier);
    if (existsSync(packageDir)) {
      const pkgJsonPath = join(packageDir, "package.json");
      if (!existsSync(pkgJsonPath)) return undefined;
      let pkg: unknown;
      try {
        pkg = JSON.parse(readFileSync(pkgJsonPath, "utf-8"));
      } catch {
        return undefined;
      }
      if (typeof pkg !== "object" || pkg === null || (pkg as Record<string, unknown>).exports !== undefined) {
        return undefined; // has an "exports" field — not the simple shape this fast path handles
      }
      const main = (pkg as Record<string, unknown>).main;
      const entry = typeof main === "string" ? main : "index.js";
      const resolved = resolvePath(packageDir, entry);
      if (!existsSync(resolved) || !statSync(resolved).isFile()) return undefined;
      try {
        return realpathSync(resolved);
      } catch {
        return undefined;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

function externalTrustedPackagesPlugin(): { plugin: esbuild.Plugin; readPaths: string[] } {
  const readPaths: string[] = [];
  const resolved = new Map<string, string>();
  const pathCache = getExternalPackagePathCache();

  for (const name of EXTERNAL_PACKAGES) {
    try {
      let path = pathCache.get(name);
      if (path === undefined && !pathCache.has(name)) {
        // chant #1020 hang fix — try the same fast, plain-fs node_modules
        // walk `../fold-import.ts`'s `fastResolveBareSpecifier` uses before
        // falling back to `require.resolve`'s pathologically-slow-when-cold
        // path (see this file's own `getExternalPackagePathCache` doc).
        path = fastResolvePackage(name, HERE) ?? require.resolve(name, { paths: [HERE] });
        pathCache.set(name, path);
      }
      if (path === undefined) continue; // cached miss — see the catch below
      resolved.set(name, path);
      readPaths.push(dirname(path));
    } catch {
      pathCache.set(name, undefined);
      // Not installed/resolvable from here — nothing to externalize; a run-
      // fallback file that imports it will simply fail to resolve inside the
      // sandbox, same as any other genuinely missing dependency would.
    }
  }

  const plugin: esbuild.Plugin = {
    name: "chant-sandbox-external-trusted-packages",
    setup(build) {
      for (const [name, path] of resolved) {
        const filter = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
        build.onResolve({ filter }, () => ({ path, external: true }));
      }
    },
  };

  return { plugin, readPaths };
}

/**
 * chant#4591: chant core's exports give an ESM import its compiled
 * `dist/*.js` (the `import` condition), so a product can load the installed
 * chant under plain Node. esbuild always matches `import`. The driver names
 * chant's own modules by their `src/*.ts` path (`chantSourceDir`), so a
 * project's or a compiled lexicon's import of `@intentius/chant` has to land
 * on that same source, or the bundle carries a second copy of core with its
 * own registries and classes. Lexicons are left alone: they bundle from the
 * `dist/*.js` they ship, as before.
 */
function chantCoreSourcePlugin(): esbuild.Plugin {
  return {
    name: "chant-sandbox-core-source",
    setup(build) {
      build.onResolve({ filter: /^@intentius\/chant(?:\/.*)?$/ }, (args) => {
        if (!args.importer) return undefined;
        const target = chantPackageSourceTarget(args.path, args.importer);
        return target === undefined ? undefined : { path: target };
      });
    },
  };
}

export interface BundleResult {
  /** Absolute, REALPATH'd path to the bundled entry file — this and {@link bundleDir} are what the caller grants `--allow-fs-read` to. macOS's `/tmp` is a symlink to `/private/tmp`; an un-canonicalized path here would silently fail to match Node's own (already-canonicalized) permission check. */
  bundlePath: string;
  /** Absolute, REALPATH'd directory containing {@link bundlePath} — remove with `rmSync(bundleDir, { recursive: true, force: true })` once done. */
  bundleDir: string;
  /** Directories the child ALSO needs `--allow-fs-read` for — the resolved locations of {@link EXTERNAL_PACKAGES}, which are deliberately left unbundled (see {@link externalTrustedPackagesPlugin}'s doc). Empty when none of those packages were actually imported. */
  externalReadPaths: string[];
  /** Wall-clock bundling time — chant#1045 asks this be measured and reported, not silently accepted. */
  durationMs: number;
  /** Bundle size in bytes. */
  bytes: number;
}

/** Several drivers bundled in one esbuild run: one self-contained file per driver, in the order given. */
export interface MultiBundleResult extends Omit<BundleResult, "bundlePath" | "bytes"> {
  bundlePaths: string[];
  /** Total size of the bundles in bytes. */
  bytes: number;
}

export interface BundleOptions {
  /**
   * #5659 — the places the bundle may read (`./bundle-guard.ts`): the
   * directories whose files may be bundled, real paths, and what the
   * refusal names. Unset, the bundle reads what esbuild resolves, as the
   * run-fallback and config bundles do.
   */
  guard?: { roots: readonly string[]; what: string; resolveFrom?: string };
  /**
   * Replace every `tsconfig.json` esbuild would find with this one, so no
   * `paths`, `extends` or compiler setting is read from a file next to or
   * above the sources. Unset, esbuild reads them as usual.
   */
  tsconfigRaw?: Record<string, unknown>;
}

/**
 * Bundle `driverSource` (see {@link import("./driver").generateDriverSource})
 * into a single self-contained ESM file.
 */
export async function bundleDriver(driverSource: string, options: BundleOptions = {}): Promise<BundleResult> {
  const { bundlePaths, bundleDir, externalReadPaths, durationMs, bytes } = await bundleDrivers([driverSource], options);
  return { bundlePath: bundlePaths[0]!, bundleDir, externalReadPaths, durationMs, bytes };
}

/**
 * Bundle several driver sources in one esbuild run, each into its own
 * self-contained ESM file (no shared chunks), in one temp directory.
 */
export async function bundleDrivers(driverSources: readonly string[], options: BundleOptions = {}): Promise<MultiBundleResult> {
  const bundleDir = realpathSync(mkdtempSync(join(tmpdir(), "chant-sandbox-")));
  const entryPoints = driverSources.map((source, i) => {
    const name = driverSources.length === 1 ? "driver" : `driver-${i}`;
    const entry = join(bundleDir, `${name}.mts`);
    writeFileSync(entry, source, "utf-8");
    return { in: entry, out: driverSources.length === 1 ? "child" : `child-${i}` };
  });

  const { plugin, readPaths } = externalTrustedPackagesPlugin();
  let esbuildModule: typeof esbuild;
  try {
    esbuildModule = await importOptionalPeer("esbuild", "bundle a TypeScript project", () => import("esbuild"));
  } catch (err) {
    rmSync(bundleDir, { recursive: true, force: true });
    throw err;
  }

  const plugins: esbuild.Plugin[] = [chantCoreSourcePlugin(), plugin];
  if (options.guard) {
    plugins.unshift(bundleGuardPlugin({ roots: options.guard.roots, what: options.guard.what, resolveFrom: options.guard.resolveFrom, bundleDir }));
  }

  const start = performance.now();
  try {
    await esbuildModule.build({
      entryPoints,
      outdir: bundleDir,
      outExtension: { ".js": ".mjs" },
      bundle: true,
      platform: "node",
      format: "esm",
      absWorkingDir: bundleDir,
      logLevel: "silent",
      // #3981 — from source, a lexicon bundles from its src/*.ts, as the
      // unsandboxed build imports it; compiled, from the dist/*.js it ships.
      // Setting `conditions` replaces esbuild's default ["module"], so it is
      // kept, and compiled the option is left out as before.
      ...(SOURCE_EXPORT_CONDITIONS.length > 0 ? { conditions: ["module", ...SOURCE_EXPORT_CONDITIONS] } : {}),
      ...(options.tsconfigRaw ? { tsconfigRaw: options.tsconfigRaw as esbuild.TsconfigRaw } : {}),
      plugins,
    });
  } catch (err) {
    rmSync(bundleDir, { recursive: true, force: true });
    throw err;
  }
  const durationMs = performance.now() - start;
  const bundlePaths = entryPoints.map((e) => join(bundleDir, `${e.out}.mjs`));
  const bytes = bundlePaths.reduce((n, p) => n + statSync(p).size, 0);

  return { bundlePaths, bundleDir, externalReadPaths: readPaths, durationMs, bytes };
}
