/**
 * What a sandbox bundle may read while it is built (#5659).
 *
 * The bundle is built with esbuild in the parent process, which has no
 * sandbox. Whatever esbuild reads ends up in the bundle, and the child can
 * hand it back in a message or send it over the network. So the build must
 * read nothing the child could not read itself, apart from code chant
 * trusts. This plugin checks every import as it is resolved and every file
 * as it is loaded, and refuses one that leaves those places.
 *
 * The rule, for each import the bundler meets and each file it loads:
 *
 * - A Node built-in (`node:fs`, `fs`) is left to the runtime, where the
 *   permission model governs it.
 * - An import attribute other than `type: "json"` is refused (`text`,
 *   `file`, `binary`, `base64`, `dataurl`, `copy` and any other), and so is a
 *   specifier with a URL scheme other than `node:` (`data:`, `file:`,
 *   `http:`).
 * - The resolved file must be code (`.ts`, `.mts`, `.cts`, `.tsx`, `.js`,
 *   `.mjs`, `.cjs`, `.jsx`) or `.json`; anything else, a native `.node`
 *   addon, a `.txt` or a file with no extension, is refused.
 * - Its real path, with every symbolic link resolved, must be inside one of:
 *   1. a root the caller names (the policy directories, or the project
 *      directory for `lint.policies`);
 *   2. chant's own package, which the generated driver imports by path;
 *   3. the bundle's own directory, which holds the generated driver;
 *   4. an installed package: the directory `node_modules/<name>` a bare
 *      specifier in the bundle names, found by walking up from the importing
 *      file as Node does, real path taken. A package directory found inside
 *      a root must also have its real path inside that root, so a link in a
 *      policy's own `node_modules` cannot point at the rest of the disk.
 *
 * Why the fourth is safe: what a package directory holds is chosen by
 * whoever installed it, not by the code being bundled, and a file is let in
 * only when its real path is inside one; a `main`, `exports`, `browser` or
 * tsconfig `paths` entry that points anywhere else is refused on the real
 * path of the file it names. A link the
 * policy directory itself holds is refused before bundling
 * (`../../plan-policy/files.ts`).
 */
import type * as esbuild from "esbuild";
import { existsSync, lstatSync, readlinkSync, realpathSync } from "node:fs";
import { isBuiltin } from "node:module";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";


const CODE = new Set([".ts", ".mts", ".cts", ".tsx", ".js", ".mjs", ".cjs", ".jsx"]);
const DATA = new Set([".json"]);

/** Whether `path` is `dir` or inside it. Both absolute. */
export function isInside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && rel.split(sep)[0] !== "..");
}

/** `path` with every link resolved. For a path that does not exist: where a dangling link points, or the real parent with the name appended. */
export function realOrResolved(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    if (parent === path) return path;
    const realParent = realOrResolved(parent);
    try {
      if (lstatSync(path).isSymbolicLink()) return realOrResolved(resolve(realParent, readlinkSync(path)));
    } catch {
      // not there at all
    }
    return join(realParent, basename(path));
  }
}

/** chant core's package directory, real path: the directory above `src/` or `dist/` that holds this file. */
function chantPackageRoot(): string {
  let dir = import.meta.dirname;
  for (;;) {
    if (existsSync(join(dir, "package.json")) && (existsSync(join(dir, "src")) || existsSync(join(dir, "dist")))) {
      return realOrResolved(dir);
    }
    const up = dirname(dir);
    if (up === dir) return realOrResolved(resolve(import.meta.dirname, "..", "..", ".."));
    dir = up;
  }
}

/** The package name a bare specifier names: `a` for `a/b`, `@s/a` for `@s/a/b`. */
function packageName(specifier: string): string | undefined {
  const parts = specifier.split("/");
  if (specifier.startsWith("@")) return parts.length >= 2 && parts[1] ? `${parts[0]}/${parts[1]}` : undefined;
  return parts[0] || undefined;
}

/** The `node_modules/<name>` directory Node would load `name` from, walking up from `fromDir`. */
function findPackageDir(name: string, fromDir: string): string | undefined {
  let dir = fromDir;
  for (;;) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(candidate)) return candidate;
    const up = dirname(dir);
    if (up === dir) return undefined;
    dir = up;
  }
}

export interface BundleGuardOptions {
  /** The directories whose code (and `.json`) may be bundled, real paths: the policy directories, or the project directory. */
  roots: readonly string[];
  /** The bundle's own directory, which holds the generated driver. */
  bundleDir: string;
  /** What the refusal names: `"a plan policy"`, `"a lint.policies module"`. */
  what: string;
  /**
   * A directory to resolve `@intentius/chant` and `@intentius/chant-*` from
   * when the walk up from the importing file finds no such package. Only
   * those names, only as a fallback; a package found in the project wins.
   * The package's real path is admitted like any installed package. A
   * directory that does not hold the package is an error naming both.
   */
  resolveFrom?: string;
}

/** The package names `resolveFrom` serves. */
const CHANT_PACKAGE = /^@intentius\/chant(-[a-z0-9-]+)?$/;

/** The esbuild plugin that enforces the rule in this module's doc. Put it first. */
export function bundleGuardPlugin(options: BundleGuardOptions): esbuild.Plugin {
  const roots = options.roots.map(realOrResolved);
  const chantRoot = chantPackageRoot();
  const bundleDir = realOrResolved(options.bundleDir);
  /** Installed package directories reached through a bare specifier, real paths. */
  const packages = new Set<string>();

  const allowedReal = (real: string): boolean =>
    roots.some((r) => isInside(real, r)) ||
    isInside(real, chantRoot) ||
    isInside(real, bundleDir) ||
    [...packages].some((p) => isInside(real, p));

  const refusal = (path: string, importer: string | undefined, why: string): esbuild.Message => ({
    text:
      `${options.what} may not import ${JSON.stringify(path)}` +
      (importer ? ` (from ${importer})` : "") +
      `: ${why}. The bundle may read the policy directories, chant's own modules and installed packages only.`,
  } as esbuild.Message);

  return {
    name: "chant-sandbox-bundle-guard",
    setup(build) {
      // Resolution: refuse what no file check can see (attributes, URLs), and
      // note the package directory a bare specifier is installed in. esbuild
      // itself resolves; the file it settles on is judged when it is loaded.
      build.onResolve({ filter: /.*/ }, (args) => {
        for (const [key, value] of Object.entries(args.with ?? {})) {
          if (key !== "type" || value !== "json") {
            return { errors: [refusal(args.path, args.importer, `the import attribute ${key}: ${JSON.stringify(value)} reads a file as data`)] };
          }
        }
        if (args.kind === "entry-point") return undefined;
        if (/^[A-Za-z][A-Za-z0-9+.-]+:/.test(args.path) && !args.path.startsWith("node:")) {
          return { errors: [refusal(args.path, args.importer, "a URL import is not a file in the policy directory")] };
        }
        if (isBuiltin(args.path) || args.path.startsWith(".") || isAbsolute(args.path)) return undefined;
        const name = packageName(args.path);
        const found = name && args.resolveDir ? findPackageDir(name, args.resolveDir) : undefined;
        if (found === undefined) {
          if (!options.resolveFrom || !name || !CHANT_PACKAGE.test(name) || args.pluginData?.chantResolveFrom) return undefined;
          const fallback = findPackageDir(name, options.resolveFrom);
          if (fallback === undefined) {
            return { errors: [{ text: `${options.what} imports ${JSON.stringify(args.path)}, and ${name} is not installed in ${options.resolveFrom} or above it` } as esbuild.Message] };
          }
          packages.add(realOrResolved(fallback));
          return build.resolve(args.path, { kind: args.kind, importer: args.importer, resolveDir: options.resolveFrom, with: args.with, pluginData: { chantResolveFrom: true } });
        }
        const pkgReal = realOrResolved(found);
        const holder = roots.find((r) => isInside(found, r));
        if (holder !== undefined && !isInside(pkgReal, holder)) {
          return { errors: [refusal(args.path, args.importer, `${found} is a symbolic link to ${pkgReal}, outside the policy directory`)] };
        }
        packages.add(pkgReal);
        return undefined;
      });

      // Loading: the file esbuild resolved must be code or JSON, at a real
      // path inside a place the bundle may read.
      build.onLoad({ filter: /.*/ }, (args) => {
        if (args.namespace !== "file") {
          return { errors: [refusal(args.path, undefined, `it is in the ${args.namespace} namespace, not a file`)] };
        }
        const real = realOrResolved(args.path);
        const ext = extname(real).toLowerCase();
        const json = DATA.has(ext) || args.with?.type === "json";
        if (!CODE.has(ext) && !json) {
          return { errors: [refusal(real, undefined, "it is not a code or JSON file, and any other file would be copied into the bundle as data")] };
        }
        if (!allowedReal(real)) return { errors: [refusal(real, undefined, "it is outside the places a bundle may read")] };
        return undefined;
      });
    },
  };
}
