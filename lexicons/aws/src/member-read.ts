/**
 * The cloudformation and cdk member reader, with no Node import: it takes a
 * host ({@link ReaderHost}) for the file system. `./workspace-member.ts` hands
 * it Node's and adds the deployed-stacks read; `./browser.ts` hands it the
 * caller's. What it reads and draws is described in `./workspace-member.ts`.
 */
import yaml from "js-yaml";
import { DECLARABLE_MARKER, type Declarable } from "@intentius/chant/declarable";
import type { EntityReference } from "@intentius/chant/graph-ir";
import { CF_SCHEMA } from "./import/parser";
import type { ReaderHost } from "./member-host";

/** The file in a member's directory that names the deployed stacks to read (#5455). */
export const STACKS_FILE = "cloudformation-stacks.json";

export interface AwsMemberConfig {
  /** `cloudformation` (the default) or `cdk`. */
  kind?: "cloudformation" | "cdk";
  /** The member's directory, absolute. */
  dir: string;
  /** Names the entities (`<label>/Bucket`): the member's name. */
  label?: string;
}

/** What the read found, carried on the graph's `meta.awsMember`. */
export interface AwsMemberReport {
  /** The template files read, relative to the member's directory (or its assembly's). */
  templates: string[];
  objects: number;
  /** CDK only: false when the app has no synthesized assembly to read. */
  synthesized?: boolean;
  /** Why nothing was read; set with `synthesized: false`. */
  reason?: string;
  /** Set when the member names deployed stacks: what each read found. */
  stacks?: DeployedStackReport[];
}

/** One resource of a deployed stack: the node it is drawn as, and what CloudFormation says it is. */
export interface DeployedResource {
  /** The graph node's id, `<member>/<LogicalId>` (`<member>/<stack>/<LogicalId>` with several templates). */
  node: string;
  logicalId: string;
  type: string;
  physicalId?: string;
  status?: string;
}

/** What reading one named stack found, on `meta.awsMember.stacks`. */
export interface DeployedStackReport {
  name: string;
  region?: string;
  /** True when the template was read and drawn. */
  read: boolean;
  /** `StackStatus`, such as `UPDATE_COMPLETE`. */
  status?: string;
  /** Why the stack was not read; set with `read: false`. */
  reason?: string;
  resources: DeployedResource[];
  outputs: Record<string, string>;
}

/** A deployed stack's template, read and parsed, ready to join the member's templates. */
export interface DeployedStack {
  name: string;
  template: Template;
  resources: Array<{ logicalId: string; type: string; physicalId?: string; status?: string }>;
  report: DeployedStackReport;
}

export type Template = { Resources?: Record<string, { Type?: unknown; Properties?: Record<string, unknown>; DependsOn?: unknown }> };
type Name = { id: string; attr?: string };

export function parseTemplate(text: string): Template | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    try {
      parsed = yaml.load(text, { schema: CF_SCHEMA });
    } catch {
      return undefined;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const t = parsed as Record<string, unknown>;
  // The probe's two claims: a format version, or a Resources section.
  const resources = t.Resources;
  if (t.AWSTemplateFormatVersion === undefined && (!resources || typeof resources !== "object")) return undefined;
  return t as Template;
}

/** Logical ids named by `${X}` and `${X.Attr}` in an `Fn::Sub` string, with the attribute when one is named. */
function subReferences(text: string): Name[] {
  const out: Name[] = [];
  for (const m of text.matchAll(/\$\{([^}!][^}]*)\}/g)) {
    const [id, ...rest] = m[1]!.trim().split(".");
    if (id) out.push({ id, ...(rest.length ? { attr: rest.join(".") } : {}) });
  }
  return out;
}

/** Every name a value reaches through Ref, Fn::GetAtt or Fn::Sub. */
function collectNames(value: unknown, out: Name[]): void {
  if (Array.isArray(value)) {
    for (const v of value) collectNames(v, out);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [k, v] of Object.entries(value)) {
    if (k === "Ref" && typeof v === "string") {
      out.push({ id: v });
    } else if (k === "Fn::GetAtt") {
      const [id, attr] = Array.isArray(v) ? v : typeof v === "string" ? [v.slice(0, v.indexOf(".")), v.slice(v.indexOf(".") + 1)] : [];
      if (typeof id === "string" && id) out.push({ id, ...(typeof attr === "string" && attr ? { attr } : {}) });
    } else if (k === "Fn::Sub") {
      const text = Array.isArray(v) ? v[0] : v;
      if (typeof text === "string") out.push(...subReferences(text));
      if (Array.isArray(v)) collectNames(v[1], out);
    } else {
      collectNames(v, out);
    }
  }
}

/**
 * A copy of a resource's properties whose `Ref` and `Fn::GetAtt` name the
 * template's resources by their node ids. The node ids are the logical ids of
 * the template the graph's lint pass builds, so a reference left as the
 * source's logical id would name nothing there. Parameters, pseudo parameters
 * and names the template does not declare keep their names. An `Fn::Sub`
 * keeps its text: no check reads the names in it, and core draws an edge of
 * its own from a `${Node.Attr}` there, without the attribute, in place of the
 * one drawn here.
 */
function rekey(value: unknown, keyOf: Map<string, string>): unknown {
  if (Array.isArray(value)) return value.map((v) => rekey(v, keyOf));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === "Ref" && typeof v === "string") {
      out[k] = keyOf.get(v) ?? v;
    } else if (k === "Fn::GetAtt" && (Array.isArray(v) || typeof v === "string")) {
      const dot = typeof v === "string" ? v.indexOf(".") : -1;
      const [id, ...attr] = Array.isArray(v) ? v : dot > 0 ? [v.slice(0, dot), v.slice(dot + 1)] : [v];
      const key = typeof id === "string" ? keyOf.get(id) : undefined;
      // The list form, since a node id may hold a dot the string form would split on.
      out[k] = key ? [key, ...attr.map((a) => rekey(a, keyOf))] : rekey(v, keyOf);
    } else {
      out[k] = rekey(v, keyOf);
    }
  }
  return out;
}

/**
 * Core's `isCloudAssembly` (`@intentius/chant/cdk/assembly`) over a host:
 * that module imports `fs`. `manifest.json` plus a `*.template.json`.
 */
function isCloudAssembly({ fs, path }: ReaderHost, dir: string): boolean {
  try {
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return false;
    if (!fs.existsSync(path.join(dir, "manifest.json"))) return false;
    return fs.readdirSync(dir).some((f) => f.endsWith(".template.json"));
  } catch {
    return false;
  }
}

/** The directory a CDK app synthesizes into: cdk.json's `output`, else `cdk.out`. */
function cdkOutput({ fs, path }: ReaderHost, dir: string): string {
  try {
    const output = (JSON.parse(fs.readFileSync(path.join(dir, "cdk.json"), "utf-8")) as { output?: unknown }).output;
    if (typeof output === "string" && output) return output;
  } catch {
    /* no readable cdk.json: the default */
  }
  return "cdk.out";
}

export function readCloudFormationMemberOn(
  host: ReaderHost,
  opts: { member: AwsMemberConfig; deployed?: DeployedStack[]; stackReports?: DeployedStackReport[] },
): {
  entities: Map<string, Declarable>;
  warnings: string[];
  report: AwsMemberReport;
} {
  const { member } = opts;
  const { fs, path } = host;
  const deployed = opts.deployed ?? [];
  const stackReports = opts.stackReports ?? (deployed.length > 0 ? deployed.map((d) => d.report) : undefined);
  const label = member.label ?? path.basename(member.dir);
  const warnings: string[] = [];
  const templates: Array<{ file: string; template: Template; deployed?: DeployedStack }> = [];
  let source = member.dir;
  if (member.kind === "cdk") {
    source = path.join(member.dir, cdkOutput(host, member.dir));
    if (!isCloudAssembly(host, source)) {
      const reason = `no synthesized cloud assembly at ${source}; run \`cdk synth\` in the app, and chant will read the templates it writes`;
      warnings.push(`cdk member "${label}" was not read: ${reason}`);
      return { entities: new Map(), warnings, report: { templates: [], objects: 0, synthesized: false, reason } };
    }
  }
  const pattern = member.kind === "cdk" ? /\.template\.json$/ : /\.(ya?ml|json|template)$/;
  for (const file of fs.readdirSync(source).filter((f) => pattern.test(f)).sort()) {
    const template = parseTemplate(fs.readFileSync(path.join(source, file), "utf-8"));
    if (template) templates.push({ file, template });
  }
  for (const d of deployed) templates.push({ file: d.name, template: d.template, deployed: d });

  const entities = new Map<string, Declarable>();
  for (const { file, template, deployed: stack } of templates) {
    // One template per member is the usual case and keeps ids short; two share a directory, so the file name qualifies them.
    const prefix = templates.length === 1 ? label : `${label}/${path.basename(file, path.extname(file)).replace(/\.template$/, "")}`;
    const resources = Object.entries(template.Resources ?? {}).filter(([, r]) => typeof r?.Type === "string");
    const keyOf = new Map(resources.map(([id]) => [id, `${prefix}/${id}`]));
    for (const [id, resource] of resources) {
      const references = new Map<string, EntityReference>();
      const add = (name: Name, via: string) => {
        const to = keyOf.get(name.id);
        if (!to || to === keyOf.get(id)) return;
        references.set(`${to}|${via}|${name.attr ?? ""}`, { to, viaAttr: via, ...(name.attr ? { toAttr: name.attr } : {}) });
      };
      for (const [prop, value] of Object.entries(resource.Properties ?? {})) {
        const names: Name[] = [];
        collectNames(value, names);
        for (const n of names) add(n, prop);
      }
      const dependsOn = resource.DependsOn;
      for (const d of Array.isArray(dependsOn) ? dependsOn : dependsOn === undefined ? [] : [dependsOn]) {
        if (typeof d === "string") add({ id: d }, "DependsOn");
      }
      const entity = {
        lexicon: "aws",
        entityType: resource.Type as string,
        kind: "resource",
        props: rekey(resource.Properties ?? {}, keyOf) as Record<string, unknown>,
        references: [...references.values()],
        [DECLARABLE_MARKER]: true,
      } as unknown as Declarable;
      entities.set(keyOf.get(id)!, entity);
    }
    if (stack) {
      const live = new Map(stack.resources.map((r) => [r.logicalId, r]));
      for (const [id] of resources) {
        const found = live.get(id);
        stack.report.resources.push({
          node: keyOf.get(id)!,
          logicalId: id,
          type: found?.type || String((template.Resources?.[id] as { Type?: unknown }).Type),
          ...(found?.physicalId ? { physicalId: found.physicalId } : {}),
          ...(found?.status ? { status: found.status } : {}),
        });
      }
    }
  }
  // A member that names stacks has said where its templates are; a stack that was not read has its own warning.
  if (templates.length === 0 && !stackReports) warnings.push(`${member.kind ?? "cloudformation"} member "${label}" has no CloudFormation template directly in ${source}`);

  return {
    entities,
    warnings,
    report: {
      templates: templates.filter((t) => !t.deployed).map((t) => t.file),
      objects: entities.size,
      ...(member.kind === "cdk" ? { synthesized: true } : {}),
      ...(stackReports ? { stacks: stackReports } : {}),
    },
  };
}

/** What a member's `cloudformation-stacks.json` says. */
export interface StacksFile {
  stacks: string[];
  region?: string;
}

/**
 * The member's `cloudformation-stacks.json`, or undefined when it has none.
 * A file that is not `{ "stacks": [string, ...], "region"?: string }` is an
 * error with the reason, so the member is not silently read as empty.
 */
export function readStacksFileOn({ fs, path }: ReaderHost, dir: string): StacksFile | undefined {
  let text: string;
  try {
    text = fs.readFileSync(path.join(dir, STACKS_FILE), "utf-8");
  } catch {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(`${STACKS_FILE} is not JSON: ${(e as Error).message}`);
  }
  const o = parsed as { stacks?: unknown; region?: unknown };
  if (!o || typeof o !== "object" || !Array.isArray(o.stacks) || o.stacks.length === 0 || !o.stacks.every((n) => typeof n === "string" && n.length > 0)) {
    throw new Error(`${STACKS_FILE} must be { "stacks": ["<stack name>", ...], "region": "<region>" } with at least one stack name`);
  }
  if (o.region !== undefined && (typeof o.region !== "string" || !o.region)) throw new Error(`${STACKS_FILE}: "region" must be a region name`);
  return { stacks: o.stacks as string[], ...(o.region ? { region: o.region as string } : {}) };
}
