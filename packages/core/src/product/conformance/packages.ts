/** The chant packages a product imports and pins (`./index`, #5708). */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const CHANT_PACKAGE = /^@intentius\/chant(?=$|[/-])/;
const SOURCE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return e.name === "node_modules" || e.name === "dist" ? [] : sourceFiles(join(dir, e.name));
    return SOURCE.test(e.name) ? [join(dir, e.name)] : [];
  });
}

/** Each `@intentius/chant*` specifier the source under `dir` imports, with the first file that does. Type imports count. */
export function chantImports(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const file of sourceFiles(dir).sort()) {
    for (const { fileName } of ts.preProcessFile(readFileSync(file, "utf8"), true, true).importedFiles) {
      if (CHANT_PACKAGE.test(fileName) && !out.has(fileName)) out.set(fileName, relative(dir, file));
    }
  }
  return out;
}

/** The imports under `dir` that `supported` does not list. */
export function importProblems(dir: string, supported: readonly string[]): string[] {
  const listed = new Set(supported);
  return [...chantImports(dir)].filter(([spec]) => !listed.has(spec)).map(([spec, file]) => `${file} imports ${spec}, which is not a supported product entry of chant`);
}

interface PackageJson {
  name?: string;
  version?: string;
  /** Set by `chant dev local` on a chant package built from a checkout. */
  chantLocal?: unknown;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

const readPackage = (file: string): PackageJson => JSON.parse(readFileSync(file, "utf8")) as PackageJson;

/** The chant this suite is part of. */
export function runningChant(): PackageJson {
  for (let dir = dirname(fileURLToPath(import.meta.url)); ; dir = dirname(dir)) {
    const file = join(dir, "package.json");
    if (existsSync(file)) {
      const pkg = readPackage(file);
      if (pkg.name === "@intentius/chant") return pkg;
    }
    if (dir === dirname(dir)) return {};
  }
}

/** The installed package `name` as a file in `dir` resolves it. */
function installed(name: string, dir: string): PackageJson | undefined {
  for (let at = dir; ; at = dirname(at)) {
    const file = join(at, "node_modules", name, "package.json");
    if (existsSync(file)) return readPackage(file);
    if (at === dirname(at)) return undefined;
  }
}

const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/**
 * The problems of the chant pins in `manifests`: a pin that is not one exact
 * version, a pin the installed package differs from, no pin of
 * `@intentius/chant` at all, and one package pinned at two versions across
 * `manifests` and `peers` (the other product's). A package built from a
 * checkout (`chantLocal`) is not compared with its pin.
 */
export function pinProblems(manifests: readonly string[], peers: readonly string[] = [], running: PackageJson = runningChant()): string[] {
  const out: string[] = [];
  const pins = new Map<string, { version: string; file: string }>();
  for (const file of [...manifests, ...peers]) {
    const own = manifests.includes(file);
    const pkg = readPackage(file);
    for (const [name, version] of Object.entries({ ...pkg.optionalDependencies, ...pkg.devDependencies, ...pkg.dependencies })) {
      if (!CHANT_PACKAGE.test(name)) continue;
      const first = pins.get(name);
      if (first && first.version !== version) out.push(`${name} is ${version} in ${file} and ${first.version} in ${first.file}`);
      if (!first) pins.set(name, { version, file });
      if (!own) continue;
      if (!EXACT.test(version)) {
        out.push(`${name} is ${version} in ${file}, not one exact version`);
        continue;
      }
      const at = name === "@intentius/chant" ? running : installed(name, dirname(file));
      if (at?.version !== undefined && !at.chantLocal && at.version !== version) out.push(`${name} is pinned at ${version} in ${file}, and ${at.version} is installed`);
    }
  }
  if (!pins.has("@intentius/chant")) out.push("no manifest pins @intentius/chant");
  return out;
}
