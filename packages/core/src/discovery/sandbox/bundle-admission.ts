/**
 * The bundle guard's admission rules as pure functions (#5659, behold#1319).
 *
 * `bundle-guard.ts` applies them to an esbuild build in Node. A browser that
 * bundles a person's TypeScript policy with `esbuild-wasm` applies the same
 * rules, from `@intentius/chant/plan-policy/admission`. This module imports
 * nothing, so a browser bundle reaches no Node built-in: what the rules need
 * from the host (whether a name is a built-in, the real path of a file, the
 * package directories found so far) is passed in.
 *
 * Paths are absolute, with links already resolved by the caller. `\` and `/`
 * both separate path segments.
 */

/** Extensions of code a bundle may read. */
export const CODE_EXTENSIONS: ReadonlySet<string> = new Set([".ts", ".mts", ".cts", ".tsx", ".js", ".mjs", ".cjs", ".jsx"]);
/** Extensions of data a bundle may read. */
export const DATA_EXTENSIONS: ReadonlySet<string> = new Set([".json"]);

/** What the host says about one import as the bundler meets it. */
export interface ImportContext {
  /** esbuild's import kind. `"entry-point"` is the bundle's own entry. */
  kind: string;
  /** The import attributes: `{ type: "json" }` for `with { type: "json" }`. */
  attributes?: Readonly<Record<string, string>>;
  /** Whether a bare name is a Node built-in (`node:module`'s `isBuiltin`). Without it only the `node:` scheme counts. */
  isBuiltin?: (specifier: string) => boolean;
}

export type ImportVerdict =
  | { admitted: true; kind: "entry" | "builtin" | "path" | "package"; packageName?: string }
  | { admitted: false; reason: string };

/** The package name a bare specifier names: `a` for `a/b`, `@s/a` for `@s/a/b`. */
export function packageNameOf(specifier: string): string | undefined {
  const parts = specifier.split("/");
  if (specifier.startsWith("@")) return parts.length >= 2 && parts[1] ? `${parts[0]}/${parts[1]}` : undefined;
  return parts[0] || undefined;
}

function isAbsolutePath(path: string): boolean {
  return path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(path);
}

/**
 * Whether an import is admitted at resolution, and if not why. Judges the
 * specifier and its attributes only; the file it resolves to is judged by
 * {@link admitFile}, and a link from a package directory is the host's check.
 * `importer` is accepted so a verdict can be asked about in the importer's
 * terms; the decision does not depend on it.
 */
export function admitImport(specifier: string, _importer: string | undefined, context: ImportContext): ImportVerdict {
  for (const [key, value] of Object.entries(context.attributes ?? {})) {
    if (key !== "type" || value !== "json") {
      return { admitted: false, reason: `the import attribute ${key}: ${JSON.stringify(value)} reads a file as data` };
    }
  }
  if (context.kind === "entry-point") return { admitted: true, kind: "entry" };
  if (/^[A-Za-z][A-Za-z0-9+.-]+:/.test(specifier) && !specifier.startsWith("node:")) {
    return { admitted: false, reason: "a URL import is not a file in the policy directory" };
  }
  if (specifier.startsWith("node:") || context.isBuiltin?.(specifier)) return { admitted: true, kind: "builtin" };
  if (specifier.startsWith(".") || isAbsolutePath(specifier)) return { admitted: true, kind: "path" };
  return { admitted: true, kind: "package", packageName: packageNameOf(specifier) };
}

function segments(path: string): string[] {
  return path.split(/[\\/]+/).filter((s) => s !== "");
}

/** Whether `path` is `dir` or inside it. Both absolute and already resolved. */
export function isPathInside(path: string, dir: string): boolean {
  const p = segments(path);
  const d = segments(dir);
  if (/^[A-Za-z]:/.test(path) !== /^[A-Za-z]:/.test(dir)) return false;
  return d.length <= p.length && d.every((s, i) => s === p[i]);
}

function extensionOf(path: string): string {
  const name = segments(path).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

export interface FileContext {
  /** esbuild's namespace for the file; only `"file"` is read. */
  namespace: string;
  /** The `type` import attribute the file was loaded with. */
  importType?: string;
  /** The places a bundle may read, real paths: the roots, chant's package, the bundle directory and each installed package directory reached so far. */
  places: readonly string[];
}

export type FileVerdict = { admitted: true } | { admitted: false; reason: string };

/** Whether the file at real path `real` may be loaded into the bundle. */
export function admitFile(real: string, context: FileContext): FileVerdict {
  if (context.namespace !== "file") return { admitted: false, reason: `it is in the ${context.namespace} namespace, not a file` };
  const ext = extensionOf(real);
  const json = DATA_EXTENSIONS.has(ext) || context.importType === "json";
  if (!CODE_EXTENSIONS.has(ext) && !json) {
    return { admitted: false, reason: "it is not a code or JSON file, and any other file would be copied into the bundle as data" };
  }
  if (!context.places.some((p) => isPathInside(real, p))) return { admitted: false, reason: "it is outside the places a bundle may read" };
  return { admitted: true };
}

/** The message for a refusal: what is refused, from where, why. `what` names the caller: `"a plan policy"`. */
export function refusalText(what: string, path: string, importer: string | undefined, why: string): string {
  return (
    `${what} may not import ${JSON.stringify(path)}` +
    (importer ? ` (from ${importer})` : "") +
    `: ${why}. The bundle may read the policy directories, chant's own modules and installed packages only.`
  );
}
