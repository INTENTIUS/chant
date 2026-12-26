/**
 * A template request as a Pulumi YAML program: a new project for an app, or
 * one more resource in an app's project for an add-on.
 *
 * {@link renderAppStack} writes `Pulumi.yaml` with one resource, `app`, of
 * the template's component type, and a `Pulumi.<stack>.yaml` per stack. The
 * component package is pinned to the exact version under `packages:`, which
 * is what `../pin` reads and moves, so a rollout finds the app. Each output
 * of the component is an output of the stack, `app_<output>`.
 *
 * {@link renderAddonResource} adds a resource named after the add-on to the
 * app's `Pulumi.yaml`, with its package and its secrets. Lines are only
 * added: what the file holds, comments included, stays as it is. An input
 * whose value is `app.<output>` becomes `${app.<output>}`.
 *
 * Values are written as literals. Pulumi YAML reads `$` as the start of an
 * expression in any string, so a literal one is doubled, and an object key
 * `fn::...` calls a function, so a request that holds one is refused. A
 * sensitive input is a secret config key, `app_<input>` or
 * `<addon>_<input>`: the program declares it and reads it, and the value is
 * set per stack with `pulumi config set --secret`.
 *
 * Nothing here reads the disk: the same request gives the same bytes.
 */
import {
  inputRequired,
  templateArguments,
  TemplateRenderError,
  type RenderedFile,
  type TemplateInput,
  type TemplateOutput,
  type TemplateRequest,
} from "@intentius/chant/template-request";
import { parseYAML } from "@intentius/chant/yaml";
import { isDeepStrictEqual } from "node:util";

/** The resource an app's project calls its template through. */
export const APP_RESOURCE_NAME = "app";

/** The prefix of the stack outputs an app's project gives its component's outputs. */
export const APP_OUTPUT_PREFIX = "app_";

/** The program's file. */
export const PROJECT_FILE = "Pulumi.yaml";

export interface RenderAppStackOptions {
  /** A request of kind `app`. */
  request: TemplateRequest;
  /** Where Pulumi gets the component package: `github.com/acme/bucket`, or a registry's `acme/bucket`. */
  source: string;
  /** The component's type token: `bucket:index:Bucket`. */
  type: string;
  /** The template's inputs, in the order its template.yml lists them. */
  inputs: readonly TemplateInput[];
  /** The component's outputs, each a stack output `app_<name>`. */
  outputs?: readonly TemplateOutput[];
  /** The stacks to write a `Pulumi.<stack>.yaml` for. */
  stacks: readonly string[];
}

export interface RenderAddonResourceOptions {
  /** A request of kind `addon`, naming the add-on in `addon`. */
  request: TemplateRequest;
  source: string;
  type: string;
  inputs: readonly TemplateInput[];
  /** The outputs of the app's own component, which `app.<output>` values may name. */
  appOutputs: readonly (string | TemplateOutput)[];
  /** The app's `Pulumi.yaml`. */
  text: string;
}

const NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const TYPE = /^([A-Za-z0-9][A-Za-z0-9_.-]*):(?:[A-Za-z0-9_./-]*:)?[A-Za-z_][A-Za-z0-9_]*$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The package a type token is in: `bucket` for `bucket:index:Bucket`. */
export function packageOfType(type: string): string | undefined {
  return TYPE.exec(type)?.[1];
}

// ── YAML text ────────────────────────────────────────────────────────────────

/** An expression that is Pulumi's own, written as it is. */
class Expression {
  constructor(public readonly text: string) {}
}
const ref = (path: string): Expression => new Expression(`\${${path}}`);

/** A double-quoted scalar. JSON's escapes are YAML's; what JSON leaves raw and YAML does not take is escaped too. */
const quoted = (s: string): string => JSON.stringify(s).replace(/[\x7f-\x9f\u2028\u2029\ufeff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** A literal string, its `$` doubled so Pulumi reads none as an expression. */
const literal = (s: string): string => quoted(s.replace(/\$/g, () => "$$"));

/** `value` after a key or a dash at `indent`: inline with a space before it, or lines of its own. */
function after(value: unknown, indent: string, subject: string): string {
  if (value instanceof Expression) return ` ${value.text}`;
  if (typeof value === "string") return ` ${literal(value)}`;
  if (value === null || typeof value !== "object") return ` ${String(value)}`;
  const inner = `${indent}  `;
  if (Array.isArray(value)) {
    return value.length === 0 ? " []" : `\n${value.map((v) => `${inner}-${after(v, inner, subject)}`).join("\n")}`;
  }
  // Sorted, so the order a request's JSON carries its keys in never changes the bytes.
  const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const call = keys.find((k) => /^\s*fn::/i.test(k));
  if (call !== undefined) throw new TemplateRenderError("input-type", subject, `${subject} holds the key ${JSON.stringify(call)}, which Pulumi YAML reads as a function call`);
  return keys.length === 0 ? " {}" : `\n${keys.map((k) => `${inner}${literal(k)}:${after((value as Record<string, unknown>)[k], inner, subject)}`).join("\n")}`;
}

// ── a call of a component ────────────────────────────────────────────────────

/** One call, as entries of the project file's blocks, each indented by two under its block. */
interface Call {
  pkg: string;
  packageEntry: string;
  /** The secret config keys it declares. */
  config: { key: string; entry: string }[];
  resource: string;
}

function call(name: string, o: { request: TemplateRequest; source: string; type: string; inputs: readonly TemplateInput[] }, appOutputs?: ReadonlySet<string>): Call {
  if (o.source.length === 0 || /[\s"]/.test(o.source)) throw new TemplateRenderError("bad-name", "source", `the source ${JSON.stringify(o.source)} is not a package address`);
  const pkg = packageOfType(o.type);
  if (!pkg) throw new TemplateRenderError("bad-name", "type", `${JSON.stringify(o.type)} is not a component type such as "bucket:index:Bucket"`);
  const version = o.request.version.trim().replace(/^=\s*/, "");
  if (!VERSION.test(version)) {
    throw new TemplateRenderError("not-a-version", "version", `the request names ${JSON.stringify(o.request.version)}, and a package is pinned to an exact version such as "1.2.0"`);
  }
  const config: Call["config"] = [];
  const properties: string[] = [];
  for (const arg of templateArguments(o.request, o.inputs, appOutputs)) {
    const { input } = arg;
    const line = (value: unknown) => properties.push(`      ${input.name}:${after(value, "      ", input.name)}`);
    if ("output" in arg) line(ref(`${APP_RESOURCE_NAME}.${arg.output}`));
    else if ("value" in arg) line(arg.value);
    else if (!inputRequired(input) && !("default" in input)) {
      // Pulumi refuses a declared key with no value, so an optional secret is left to a person to add.
      properties.push(`      # ${input.name} is optional and secret: declare a secret config key and pass it here to set it.`);
    } else {
      const key = `${name}_${input.name}`;
      config.push({ key, entry: `  ${key}:\n    secret: true${"default" in input ? `\n    default:${after(input.default, "    ", input.name)}` : ""}` });
      line(ref(key));
    }
  }
  return {
    pkg,
    packageEntry: `  ${pkg}:\n    source: ${quoted(o.source)}\n    version: ${quoted(version)}`,
    config,
    resource: [`  ${name}:`, `    type: ${quoted(o.type)}`, ...(properties.length > 0 ? ["    properties:", ...properties] : [])].join("\n"),
  };
}

const oneLine = (s: string): string => s.replace(/[\r\n]+/g, " ");

const setSecrets = (keys: readonly { key: string }[]): string[] => (keys.length > 0 ? [`# Its secrets are set per stack: pulumi config set --secret <key>, for ${keys.map((k) => k.key).join(", ")}.`] : []);

/**
 * A new app's project: `Pulumi.yaml` with one resource `app` of the
 * template's component at the requested version, and a
 * `Pulumi.<stack>.yaml` for each stack. Throws `TemplateRenderError`.
 */
export function renderAppStack(options: RenderAppStackOptions): RenderedFile[] {
  const { request, outputs = [], stacks } = options;
  if (request.kind !== "app") throw new TemplateRenderError("wrong-kind", "kind", `the request is for an ${request.kind}, and an app's project renders an app`);
  const bad = stacks.find((s) => !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(s));
  if (bad !== undefined) throw new TemplateRenderError("bad-name", "stacks", `${JSON.stringify(bad)} is not a stack name`);
  const app = call(APP_RESOURCE_NAME, options);
  const exported = outputs.map((o) => {
    if (!NAME.test(o.name)) throw new TemplateRenderError("bad-name", o.name, `the component output ${JSON.stringify(o.name)} is not a name`);
    return `  ${APP_OUTPUT_PREFIX}${o.name}: ${ref(`${APP_RESOURCE_NAME}.${o.name}`).text}`;
  });
  const text = [
    `# The app ${request.app}, from the template ${oneLine(request.template)}. Written by chant from a template request; a rollout moves the version.`,
    ...setSecrets(app.config),
    `name: ${quoted(request.app)}`,
    "runtime: yaml",
    "packages:",
    app.packageEntry,
    ...(app.config.length > 0 ? ["config:", ...app.config.map((c) => c.entry)] : []),
    "resources:",
    app.resource,
    ...(exported.length > 0 ? ["outputs:", ...exported] : []),
    "",
  ].join("\n");
  return [{ path: PROJECT_FILE, text }, ...stacks.map((s) => ({ path: `Pulumi.${s}.yaml`, text: "config: {}\n" }))];
}

// ── an add-on ────────────────────────────────────────────────────────────────

/** Add `entry` at the end of the top-level block `key`, or the block at the end of the file when there is none. */
function addTo(text: string, key: string, entry: string): string {
  const lines = text.replace(/\n*$/, "").split("\n");
  const at = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (at < 0) return `${[...lines, `${key}:`, entry].join("\n")}\n`;
  let end = at;
  for (let i = at + 1; i < lines.length && !/^[^\s#]/.test(lines[i]!); i++) if (/^\s+\S/.test(lines[i]!)) end = i;
  const own = lines.slice(at + 1, end + 1).find((l) => /^\s+[^\s#]/.test(l));
  const indent = own === undefined ? "  " : /^\s+/.exec(own)![0];
  // An empty block written inline becomes one of its own.
  if (/^[A-Za-z]+:\s*(\{\s*\}|null|~)\s*$/.test(lines[at]!)) lines[at] = `${key}:`;
  const shifted = entry.split("\n").map((l) => `${indent}${l.slice(2)}`);
  return `${[...lines.slice(0, end + 1), ...shifted, ...lines.slice(end + 1)].join("\n")}\n`;
}

const block = (doc: Record<string, unknown>, key: string): Record<string, unknown> => (isRecord(doc[key]) ? doc[key] : {});

/** The source and version of an entry of `packages:`, which is a map or the short `source@version`. */
export function packageSpec(spec: unknown): { source: string; version: string | null } | undefined {
  if (typeof spec === "string") {
    const at = spec.lastIndexOf("@");
    return at > 0 ? { source: spec.slice(0, at), version: spec.slice(at + 1) || null } : { source: spec, version: null };
  }
  if (!isRecord(spec) || typeof spec.source !== "string") return undefined;
  return { source: spec.source, version: typeof spec.version === "string" ? spec.version : null };
}

/**
 * The app's `Pulumi.yaml` with the add-on's resource added, and its package
 * and secret config keys. Refused with `version-conflict` when the project
 * has the package at another version or from another source, since a project
 * names one, and with `app-file` when the file is not in the block layout
 * the entry is added to. Throws `TemplateRenderError`.
 */
export function renderAddonResource(options: RenderAddonResourceOptions): string {
  const { request, appOutputs, text } = options;
  if (request.kind !== "addon") throw new TemplateRenderError("wrong-kind", "kind", `the request is for an ${request.kind}, and an add-on's resource renders an addon`);
  const name = request.addon;
  if (!name || !NAME.test(name)) throw new TemplateRenderError("bad-name", "addon", `an add-on request names its add-on; it gave ${JSON.stringify(name ?? null)}`);
  if (name === APP_RESOURCE_NAME) throw new TemplateRenderError("bad-name", "addon", `an add-on cannot be named ${APP_RESOURCE_NAME}: the app's own resource has that name`);
  const made = call(name, options, new Set(appOutputs.map((o) => (typeof o === "string" ? o : o.name))));

  const unfit = (why: string) => new TemplateRenderError("app-file", PROJECT_FILE, `the app's ${PROJECT_FILE} ${why}; add the resource in a pull request of your own`);
  const read = (t: string): Record<string, unknown> => {
    try {
      return parseYAML(t);
    } catch (e) {
      throw unfit(`does not parse (${(e as Error).message})`);
    }
  };
  const before = read(text);
  const taken = ["resources", "variables", "config", "configuration"].flatMap((k) => Object.keys(block(before, k)));
  const clash = [name, ...made.config.map((c) => c.key)].find((n) => taken.includes(n));
  if (clash !== undefined) throw new TemplateRenderError("bad-name", "addon", `the app's ${PROJECT_FILE} already has ${clash}`);

  let out = text;
  const wants = packageSpec(block(parseYAML(`packages:\n${made.packageEntry}\n`), "packages")[made.pkg])!;
  if (made.pkg in block(before, "packages")) {
    const has = packageSpec(block(before, "packages")[made.pkg]);
    if (!has || has.source !== wants.source || has.version !== wants.version) {
      throw new TemplateRenderError("version-conflict", "version", `the app has the package ${made.pkg} from ${has?.source ?? "elsewhere"} at ${has?.version ?? "no version"}, and the add-on needs ${wants.source} at ${wants.version}; a project names one version of a package`);
    }
  } else out = addTo(out, "packages", made.packageEntry);
  for (const c of made.config) out = addTo(out, "config", c.entry);
  out = addTo(out, "resources", made.resource);

  // The file with the entries added reads as what was there plus them, or it is not written.
  const entries = (key: string, texts: string[]) => ({ ...block(before, key), ...Object.assign({}, ...texts.map((t) => block(parseYAML(`${key}:\n${t}\n`), key))) });
  const want: Record<string, unknown> = { ...before, packages: entries("packages", [made.packageEntry]), resources: entries("resources", [made.resource]) };
  if (made.config.length > 0) want.config = entries("config", made.config.map((c) => c.entry));
  if (made.pkg in block(before, "packages")) want.packages = before.packages;
  let same = false;
  try {
    same = isDeepStrictEqual(parseYAML(out), want);
  } catch {
    // The same answer as a file that reads differently.
  }
  if (!same) throw unfit("is not in the block layout chant writes, so an entry cannot be added to it");
  return out;
}
