/**
 * The package pins of a Pulumi project, in the manifest its language keeps
 * them in, and the edit that moves one: `package.json`, `requirements.txt`,
 * `pyproject.toml`, `go.mod`, and `packages:` in `Pulumi.yaml`.
 *
 * A pin is one exact version. A range (`^1.2.0`, `>=1.2`) is listed with why
 * a rollout cannot move it, and its edit is refused: the lock file alone
 * says what it resolves to, so the diff would not show the change.
 *
 * An edit changes the pin's own characters. For JSON, TOML and YAML the
 * result is parsed again, and has to be the file that was there with that
 * pin moved and nothing else, or the edit is refused.
 */
import { isDeepStrictEqual } from "node:util";
import { posix } from "node:path";
import { parseTOML } from "@intentius/chant/toml";
import { parseYAML } from "@intentius/chant/yaml";

/** The language, or `pulumi` for a package `Pulumi.yaml` names itself. */
export type PackageKind = "npm" | "pypi" | "go" | "pulumi";

/** The manifests read, by file name. */
export const MANIFESTS: Readonly<Record<string, PackageKind>> = {
  "package.json": "npm",
  "requirements.txt": "pypi",
  "pyproject.toml": "pypi",
  "go.mod": "go",
  "Pulumi.yaml": "pulumi",
};

/** One package a manifest names. */
export interface ManifestPin {
  /** The name as written; for `Pulumi.yaml`, the package's source. */
  pkg: string;
  /** The key under `packages:`, for `Pulumi.yaml`. */
  key?: string;
  /** What the manifest says after the name. */
  written: string;
  /** The exact version, without a `v` or `==`; null when it names none. */
  version: string | null;
  /** Why it names none. */
  unpinned?: string;
}

export type PackagePinEdit =
  | { outcome: "moved"; text: string; from: string }
  /** Already at the version, or the manifest does not name the package. */
  | { outcome: "unchanged"; text: string }
  | { outcome: "refused"; reason: string };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const quoteRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const SEMVER = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)$/;
const PEP440 = /^v?((?:\d+!)?\d+(?:\.\d+)*[0-9A-Za-z.+_-]*)$/;

/** A Python project name in its normal form: `My_Pkg` is `my-pkg`. */
const pypiName = (n: string): string => n.toLowerCase().replace(/[-_.]+/g, "-");

const range = (written: string): Pick<ManifestPin, "version" | "unpinned"> => ({ version: null, unpinned: written.trim() === "" ? "it names no version" : `${JSON.stringify(written)} is not one exact version` });

function read(kind: PackageKind, written: string, poetry = false): Pick<ManifestPin, "version" | "unpinned"> {
  const spec = written.trim();
  const exact = kind === "pypi" ? PEP440.exec(poetry ? spec.replace(/^={2,3}\s*/, "") : (/^={2,3}\s*(.*)$/.exec(spec)?.[1] ?? "")) : SEMVER.exec(kind === "npm" ? spec.replace(/^=\s*/, "") : spec);
  return exact ? { version: exact[1]! } : range(written);
}

/** `written` with its version replaced, the characters around it kept. */
const moved = (written: string, from: string, to: string): string => {
  const at = written.lastIndexOf(from);
  return written.slice(0, at) + to + written.slice(at + from.length);
};

/** What a visit does with one pin: its new text, or undefined to leave it. */
type Visit = (pin: ManifestPin) => string | undefined;

// ── package.json ─────────────────────────────────────────────────────────────

const NPM_SECTIONS = ["dependencies", "devDependencies", "optionalDependencies"];

function visitNpm(doc: Record<string, unknown>, visit: Visit): void {
  for (const s of NPM_SECTIONS) {
    const section = doc[s];
    if (!isRecord(section)) continue;
    for (const [pkg, written] of Object.entries(section)) {
      if (typeof written !== "string") continue;
      const next = visit({ pkg, written, ...read("npm", written) });
      if (next !== undefined) section[pkg] = next;
    }
  }
}

// ── Python requirements ──────────────────────────────────────────────────────

const REQUIREMENT = /^\s*([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(\s*\[[^\]]*\])?\s*(.*)$/s;

/** One PEP 508 requirement (`pkg[extra]==1.2.0; python_version > "3"`), its version text apart from the rest. */
function requirement(text: string): { pin: ManifestPin; write(next: string): string } | undefined {
  const m = REQUIREMENT.exec(text);
  if (!m) return undefined;
  const rest = m[3]!;
  const end = /\s*(?:;|\s#|\s--|\\\s*$)|\s*$/.exec(rest)!.index;
  const written = rest.slice(0, end);
  const head = text.slice(0, text.length - rest.length);
  const hashed = /--hash|\\\s*$/.test(rest);
  return {
    pin: { pkg: m[1]!, written, ...(hashed ? { version: null, unpinned: "its line carries hashes of the version, which the edit cannot make" } : read("pypi", written)) },
    write: (next) => head + next + rest.slice(end),
  };
}

function visitPyproject(doc: Record<string, unknown>, visit: Visit): void {
  const list = (v: unknown) => {
    if (!Array.isArray(v)) return;
    v.forEach((item, i) => {
      const r = typeof item === "string" ? requirement(item) : undefined;
      const next = r && visit(r.pin);
      if (next !== undefined) v[i] = r!.write(next);
    });
  };
  const lists = (v: unknown) => (isRecord(v) ? Object.values(v).forEach(list) : undefined);
  const poetry = (v: unknown) => {
    if (!isRecord(v)) return;
    for (const [pkg, value] of Object.entries(v)) {
      const written = isRecord(value) ? value.version : value;
      if (pkg === "python" || typeof written !== "string") continue;
      const next = visit({ pkg, written, ...read("pypi", written, true) });
      if (next === undefined) continue;
      if (isRecord(value)) value.version = next;
      else v[pkg] = next;
    }
  };
  const project = isRecord(doc.project) ? doc.project : {};
  list(project.dependencies);
  lists(project["optional-dependencies"]);
  lists(doc["dependency-groups"]);
  const tool = isRecord(doc.tool) && isRecord(doc.tool.poetry) ? doc.tool.poetry : {};
  poetry(tool.dependencies);
  poetry(tool["dev-dependencies"]);
  if (isRecord(tool.group)) for (const g of Object.values(tool.group)) if (isRecord(g)) poetry(g.dependencies);
}

// ── go.mod ───────────────────────────────────────────────────────────────────

/** Every `require` line's module and version, with the line's index. */
function goRequires(lines: readonly string[]): { line: number; pin: ManifestPin }[] {
  const out: { line: number; pin: ManifestPin }[] = [];
  const replaced = new Set<string>();
  let block: string | undefined;
  lines.forEach((raw, line) => {
    const text = raw.replace(/\/\/.*$/, "").trim();
    const open = /^(\w+)\s*\($/.exec(text);
    if (open) block = open[1];
    else if (text === ")") block = undefined;
    else {
      const [verb, body] = block ? [block, text] : [/^\w+/.exec(text)?.[0], text.replace(/^\w+\s+/, "")];
      const words = body.split(/\s+/).map((w) => w.replace(/^"(.*)"$/, "$1"));
      if (verb === "replace" && words[0]) replaced.add(words[0]);
      if (verb === "require" && words.length === 2) out.push({ line, pin: { pkg: words[0]!, written: words[1]!, ...read("go", words[1]!) } });
    }
  });
  return out.map(({ line, pin }) => (replaced.has(pin.pkg) ? { line, pin: { ...pin, version: null, unpinned: "a replace directive in the file decides its version" } } : { line, pin }));
}

/** The major version a module path is for: 2 for `example.com/m/v2`, undefined for one with no suffix (v0 and v1). */
const goMajor = (path: string): number | undefined => {
  const m = /[/.]v(\d+)$/.exec(path);
  return m ? Number(m[1]) : undefined;
};

// ── Pulumi.yaml ──────────────────────────────────────────────────────────────

function visitPulumi(doc: Record<string, unknown>, visit: Visit): void {
  if (!isRecord(doc.packages)) return;
  for (const [key, spec] of Object.entries(doc.packages)) {
    if (typeof spec === "string") {
      const at = spec.lastIndexOf("@");
      const [pkg, written] = at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, ""];
      const next = visit({ pkg, key, written, ...read("pulumi", written) });
      if (next !== undefined) doc.packages[key] = `${pkg}@${next}`;
    } else if (isRecord(spec) && typeof spec.source === "string") {
      const written = typeof spec.version === "string" ? spec.version : "";
      const next = visit({ pkg: spec.source, key, written, ...read("pulumi", written) });
      if (next !== undefined) spec.version = next;
    }
  }
}

// ── reading and editing ──────────────────────────────────────────────────────

interface Format {
  parse(text: string): Record<string, unknown>;
  visit(doc: Record<string, unknown>, visit: Visit): void;
  /** The text with each pin of `pin`'s package written as `next`, in the places it can stand. */
  replace(text: string, pin: ManifestPin, next: string): string;
}

const FORMATS: Record<string, Format> = {
  "package.json": {
    parse: (t) => JSON.parse(t) as Record<string, unknown>,
    visit: visitNpm,
    replace: (t, p, next) => t.replace(new RegExp(`(${quoteRe(JSON.stringify(p.pkg))}\\s*:\\s*")${quoteRe(p.written)}(")`, "g"), (_, a: string, z: string) => a + next + z),
  },
  "pyproject.toml": {
    parse: (t) => parseTOML(t) as Record<string, unknown>,
    visit: visitPyproject,
    replace(t, p, next) {
      const name = quoteRe(p.pkg);
      const was = quoteRe(p.written);
      return t
        // "pkg[extra]==1.2.0; marker" in a list of requirements.
        .replace(new RegExp(`((["'])${name}(?:\\s*\\[[^\\]]*\\])?\\s*)${was}(?=\\s*(?:;[^\\n]*)?\\2)`, "g"), (_, a: string) => a + next)
        // pkg = "1.2.0" and pkg = { version = "1.2.0" } in a Poetry table.
        .replace(new RegExp(`^(\\s*(["']?)${name}\\2\\s*=\\s*(?:\\{[^\\n]*?\\bversion\\s*=\\s*)?["'])${was}(?=["'])`, "gm"), (_, a: string) => a + next);
    },
  },
  "Pulumi.yaml": {
    parse: parseYAML,
    visit: visitPulumi,
    replace(t, p, next) {
      const lines = t.split("\n");
      const start = lines.findIndex((l) => /^packages:/.test(l));
      let inKey = -1;
      for (let i = start + 1; start >= 0 && i < lines.length && !/^[^\s#]/.test(lines[i]!); i++) {
        const indent = /^\s*/.exec(lines[i]!)![0].length;
        if (inKey >= 0 && indent <= inKey && /\S/.test(lines[i]!)) inKey = -1;
        const key = new RegExp(`^\\s+(["']?)${quoteRe(p.key!)}\\1\\s*:`).exec(lines[i]!);
        if (inKey < 0 && key) inKey = indent;
        if (inKey < 0) continue;
        const short = `${p.pkg}@${p.written}`;
        lines[i] = lines[i]!.includes(short)
          ? lines[i]!.replace(short, () => `${p.pkg}@${next}`)
          : lines[i]!.replace(new RegExp(`(\\bversion\\s*:\\s*["']?)${quoteRe(p.written)}(?=["']?\\s*(?:[,}#]|$))`), (_, a: string) => a + next);
      }
      return lines.join("\n");
    },
  },
};

const fileOf = (file: string): string => posix.basename(file);

/** Every package a manifest names, by the file's name. Throws when the file does not parse. */
export function manifestPins(text: string, file: string): ManifestPin[] {
  const name = fileOf(file);
  const out: ManifestPin[] = [];
  if (name === "go.mod") return goRequires(text.split("\n")).map((r) => r.pin);
  if (name === "requirements.txt") {
    for (const line of text.split("\n")) {
      const r = /^\s*(?:[#-]|$)/.test(line) ? undefined : requirement(line);
      if (r) out.push(r.pin);
    }
    return out;
  }
  const format = FORMATS[name];
  if (!format) return out;
  format.visit(format.parse(text), (pin) => {
    out.push(pin);
    return undefined;
  });
  return out;
}

/** Whether a pin is the package asked for: its name in the language's own terms, or its key in `Pulumi.yaml`. */
export function namesPackage(kind: PackageKind, pin: Pick<ManifestPin, "pkg" | "key">, pkg: string): boolean {
  return kind === "pypi" ? pypiName(pin.pkg) === pypiName(pkg) : pin.pkg === pkg || (kind === "pulumi" && pin.key === pkg);
}

/** Move `pkg` to the version `to` in one manifest's text. */
export function editPackagePin(text: string, file: string, pkg: string, to: string): PackagePinEdit {
  const name = fileOf(file);
  const kind = MANIFESTS[name];
  if (!kind) return { outcome: "refused", reason: `${name} is no manifest a package is pinned in` };
  const version = (kind === "pypi" ? PEP440 : SEMVER).exec(to.trim())?.[1];
  if (!version) return { outcome: "refused", reason: `${JSON.stringify(to)} is not one exact version` };
  let pins: ManifestPin[];
  try {
    pins = manifestPins(text, file);
  } catch (e) {
    return { outcome: "refused", reason: `${name} does not parse: ${(e as Error).message}` };
  }
  const mine = pins.filter((p) => namesPackage(kind, p, pkg));
  const loose = mine.find((p) => p.version === null);
  if (loose) return { outcome: "refused", reason: `${loose.pkg}: ${loose.unpinned}` };
  const moving = mine.filter((p) => p.version !== version);
  if (moving.length === 0) return { outcome: "unchanged", text };
  const from = moving[0]!.version!;

  if (name === "go.mod") {
    const major = Number(version.split(".")[0]);
    const path = moving[0]!.pkg;
    const own = goMajor(path);
    if (own === undefined ? major > 1 : major !== own) {
      return { outcome: "refused", reason: `${path} is the module's path for ${own === undefined ? "v0 and v1" : `v${own}`}, and ${version} has a path of its own, which every import names` };
    }
    const lines = text.split("\n");
    for (const r of goRequires(lines)) if (moving.some((p) => p.pkg === r.pin.pkg)) lines[r.line] = moved(lines[r.line]!, r.pin.written, moved(r.pin.written, r.pin.version!, version));
    return { outcome: "moved", text: lines.join("\n"), from };
  }
  if (name === "requirements.txt") {
    const lines = text.split("\n").map((line) => {
      const r = /^\s*(?:[#-]|$)/.test(line) ? undefined : requirement(line);
      return r && namesPackage(kind, r.pin, pkg) ? r.write(moved(r.pin.written, r.pin.version!, version)) : line;
    });
    return { outcome: "moved", text: lines.join("\n"), from };
  }

  const format = FORMATS[name]!;
  const want = format.parse(text);
  format.visit(want, (p) => (namesPackage(kind, p, pkg) ? moved(p.written, p.version!, version) : undefined));
  let out = text;
  for (const p of moving) out = format.replace(out, p, moved(p.written, p.version!, version));
  try {
    if (isDeepStrictEqual(format.parse(out), want)) return { outcome: "moved", text: out, from };
  } catch {
    // Refused below, as a file that reads differently is.
  }
  return { outcome: "refused", reason: `${name} writes ${pkg} in a way the edit cannot change on its own` };
}
