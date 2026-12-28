/**
 * A repository's env zero setup in a neutral shape (#5710), for a product's
 * import. It reads four things, each when the repository has it:
 *
 *   env0-discovery.yml   the environments env zero creates from the repository
 *   env0.workflow.yml    a workflow's environments and what each `needs`
 *   env0.yml             a custom flow's hooks, in its template's directory
 *   env0_* resources     the admin code, with `resources`
 *
 * An environment comes from the discovery file, the workflow, a resource, or
 * several, matched by name. The parsed files and the raw resources come back
 * beside them, for the settings a product maps, or lists as not carried, on
 * its own.
 */

import { posix } from "node:path";
import { addressOf, literalString, refTo, repoFiles, resourcesOf, type HclResource } from "./hcl";
import { firstPresent, isMap, readSettings, repoPath, type Doc, type HookMoment, type ReadProblem } from "./files";

export const ENV0_DISCOVERY_FILES: readonly string[] = ["env0-discovery.yml", "env0-discovery.yaml"];
export const ENV0_WORKFLOW_FILES: readonly string[] = ["env0.workflow.yml", "env0.workflow.yaml"];
export const ENV0_FLOW_FILES: readonly string[] = ["env0.yml", "env0.yaml"];

export interface Env0Options {
  /** The discovery file, relative to the repository; `false` reads none. Default: the first of {@link ENV0_DISCOVERY_FILES} at the root. */
  discovery?: string | false;
  /** The workflow file; `false` reads none. Default: the first of {@link ENV0_WORKFLOW_FILES} at the root. */
  workflow?: string | false;
  /** The custom flows: the one at the root, each in the tree, or the files listed. */
  flows: "root" | "tree" | readonly string[];
  /** Whether to read the `env0_*` resources in the repository's code too. */
  resources: boolean;
}

/** Files a person named, by what env zero reads in each. The first of a kind is the one read; `other` holds the rest and any that is none. */
export function env0FilesOf(named: readonly string[]): { discovery?: string; workflow?: string; flow?: string; other: string[] } {
  const pick = (names: readonly string[]): string | undefined => named.find((f) => names.includes(posix.basename(f)));
  const discovery = pick(ENV0_DISCOVERY_FILES);
  const workflow = pick(ENV0_WORKFLOW_FILES);
  const flow = pick(ENV0_FLOW_FILES);
  const taken = [discovery, workflow, flow];
  return { ...(discovery ? { discovery } : {}), ...(workflow ? { workflow } : {}), ...(flow ? { flow } : {}), other: named.filter((f) => !taken.includes(f)) };
}

export interface Env0Environment {
  /** Its name, or its key in the file when it has none. */
  id: string;
  /** What it may be known by: its key, its name, its template's name. */
  names: string[];
  /** Its entry in the discovery file, and the entry's key. */
  discovery?: { key: string; entry: Doc };
  /** Its entry in the workflow, and the entry's key. */
  workflow?: { key: string; entry: Doc };
  resource?: HclResource;
  /** The address of its `env0_template`, when a resource declares it. */
  template?: string;
  /** Its template's directory from the repository's root. Undefined when no resource says. */
  dir?: string;
}

/** One hook of a custom flow. */
export interface Env0Hook {
  file: string;
  /** The directory the flow runs in. */
  dir: string;
  /** `deploy.steps.<step>.<side>`, or `deploy.<key>` such as `deploy.onSuccess`. */
  key: string;
  phase: "deploy" | "destroy";
  /** The step, such as env zero's `<engine>Plan`. Absent for a hook on the whole phase. */
  step?: string;
  /** The engine the step's name starts with. */
  engine?: string;
  /** Where it runs in a deploy, for a step that has a counterpart. */
  moment?: HookMoment;
  /** Its commands, as written: each a string, or a map with `run`. */
  commands: unknown[];
}

export interface Env0Repo {
  /** The files read. Empty: the repository has no env zero setup. */
  files: string[];
  problems: ReadProblem[];
  discovery?: { file: string; doc: Doc };
  workflow?: { file: string; doc: Doc };
  flows: { file: string; dir: string; doc: Doc }[];
  /** The resources' environments, then the discovery file's, then the workflow's. */
  environments: Env0Environment[];
  /** Each `needs` of the workflow: the keys of both environments, as written. */
  needs: { from: string; on: string }[];
  hooks: Env0Hook[];
  resources: HclResource[];
}

/** The repository's env zero setup. Throws nothing: a file it cannot read is a problem in the result. */
export function readEnv0(repo: string, options: Env0Options): Env0Repo {
  const problems: ReadProblem[] = [];
  const read = (file: string | undefined): { file: string; doc: Doc } | undefined => {
    const doc = file === undefined ? undefined : readSettings(repo, file, problems);
    return doc && { file: file!, doc };
  };
  const placed = (given: string | false | undefined, names: readonly string[]): string | undefined => (given === false ? undefined : (given ?? firstPresent(repo, names)));
  const discovery = read(placed(options.discovery, ENV0_DISCOVERY_FILES));
  const workflow = read(placed(options.workflow, ENV0_WORKFLOW_FILES));
  const rootFlow = firstPresent(repo, ENV0_FLOW_FILES);
  const flowFiles = options.flows === "tree" ? repoFiles(repo, (n) => ENV0_FLOW_FILES.includes(n)) : options.flows === "root" ? (rootFlow ? [rootFlow] : []) : options.flows;
  const flows = flowFiles.flatMap((f) => read(f) ?? []).map((f) => ({ ...f, dir: repoPath(posix.dirname(f.file)) ?? "." }));
  const resources = options.resources ? resourcesOf(repo, "env0_") : [];
  const opened = [discovery?.file, workflow?.file, ...flows.map((f) => f.file), ...problems.filter((p) => p.kind !== "missing").map((p) => p.file), ...resources.map((r) => r.file)];
  return {
    files: [...new Set(opened.filter((f): f is string => f !== undefined))],
    problems,
    ...(discovery ? { discovery } : {}),
    ...(workflow ? { workflow } : {}),
    flows,
    environments: env0Environments({ discovery: discovery?.doc, workflow: workflow?.doc, resources }),
    needs: Object.entries(entriesOf(workflow?.doc)).flatMap(([from, e]) => (isMap(e) && Array.isArray(e.needs) ? e.needs.map((on) => ({ from, on: String(on) })) : [])),
    hooks: flows.flatMap(env0Hooks),
    resources,
  };
}

const entriesOf = (doc: Doc | undefined): Doc => (isMap(doc?.environments) ? doc.environments : {});

/** The environments of a parsed discovery file, a workflow and the `env0_*` resources. */
export function env0Environments(input: { discovery?: Doc; workflow?: Doc; resources: readonly HclResource[] }): Env0Environment[] {
  const pathOf = (r: HclResource["body"]): string | undefined => repoPath(r.attrs.path === undefined ? "." : literalString(r.attrs.path)?.replace(/^\/+/, ""));
  const templates = input.resources.filter((r) => r.type === "env0_template").map((r) => ({ address: addressOf(r), name: literalString(r.body.attrs.name), dir: pathOf(r.body) }));
  const placedBy = (t: (typeof templates)[number] | undefined): Pick<Env0Environment, "template" | "dir"> => (t ? { template: t.address, ...(t.dir !== undefined ? { dir: t.dir } : {}) } : {});

  const out: Env0Environment[] = [];
  for (const r of input.resources) {
    if (r.type !== "env0_environment") continue;
    const id = literalString(r.body.attrs.name) ?? r.name;
    const template = refTo(r.body.attrs.template_id);
    const inline = r.body.blocks.find((b) => b.type === "without_template_settings");
    const inlineDir = inline && pathOf(inline.body);
    out.push({
      id,
      names: [...new Set([id, r.name])],
      resource: r,
      ...(template !== undefined ? { template } : {}),
      ...(inline ? (inlineDir !== undefined ? { dir: inlineDir } : {}) : placedBy(templates.find((t) => t.address === template))),
    });
  }
  for (const source of ["discovery", "workflow"] as const) {
    for (const [key, raw] of Object.entries(entriesOf(input[source]))) {
      const entry = isMap(raw) ? raw : {};
      const id = typeof entry.name === "string" ? entry.name : key;
      const names = [key, ...[entry.name, entry.templateName].filter((n): n is string => typeof n === "string")];
      let env = out.find((e) => e.id === id && e[source] === undefined);
      if (!env) out.push((env = { id, names: [] }));
      env.names = [...new Set([...env.names, ...names])];
      env[source] = { key, entry };
      if (env.dir === undefined && typeof entry.templateName === "string") Object.assign(env, placedBy(templates.find((t) => t.name === entry.templateName)));
    }
  }
  return out;
}

/** env zero's steps that no engine's name starts, and where the hooks around each run. */
const OWN_STEPS: Readonly<Record<string, { before?: HookMoment; after?: HookMoment }>> = {
  setupVariables: { after: { side: "before", phase: "init" } },
  storeState: { before: { side: "after", phase: "apply" }, after: { side: "after", phase: "apply" } },
};

/** Where a hook before or after `step` runs in a deploy, and the engine the step's name starts with. */
export function env0Moment(step: string, side: string): { engine?: string; moment?: HookMoment } {
  if (side !== "before" && side !== "after") return {};
  const own = Object.prototype.hasOwnProperty.call(OWN_STEPS, step) ? OWN_STEPS[step]![side] : undefined;
  if (own) return { moment: own };
  const m = /^([a-z0-9]+)(Init|Plan|Apply|Output)$/.exec(step);
  if (!m) return {};
  // An engine reads its outputs once it has applied, so both sides are after the apply.
  return { engine: m[1]!, moment: m[2] === "Output" ? { side: "after", phase: "apply" } : { side, phase: m[2]!.toLowerCase() as HookMoment["phase"] } };
}

/** The hooks of one custom flow, in the order written. */
export function env0Hooks(flow: { file: string; dir: string; doc: Doc }): Env0Hook[] {
  const out: Env0Hook[] = [];
  const commandsOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);
  for (const phase of ["deploy", "destroy"] as const) {
    const at = flow.doc[phase];
    for (const [k, v] of Object.entries(isMap(at) ? at : {})) {
      const base = { file: flow.file, dir: flow.dir, phase };
      if (k !== "steps" || !isMap(v)) {
        out.push({ ...base, key: `${phase}.${k}`, ...(phase === "deploy" && k === "onSuccess" ? { moment: { side: "after", phase: "apply" } as const } : {}), commands: commandsOf(v) });
        continue;
      }
      for (const [step, hooks] of Object.entries(v)) {
        for (const [side, commands] of Object.entries(isMap(hooks) ? hooks : {})) {
          const { engine, moment } = env0Moment(step, side);
          out.push({ ...base, key: `${phase}.steps.${step}.${side}`, step, ...(engine ? { engine } : {}), ...(moment && phase === "deploy" ? { moment } : {}), commands: commandsOf(commands) });
        }
      }
    }
  }
  return out;
}

/** env zero's TTL (`12-h`, `3-d`, `1-w`, `1-M`) in hours or days: `12h`, `3d`, `7d`, `30d`. Undefined for `Infinite`, `inherit` or anything else. */
export function env0Ttl(ttl: string): string | undefined {
  const m = /^([1-9]\d*)-([hdwM])$/.exec(ttl.trim());
  if (!m) return undefined;
  const n = Number(m[1]);
  return m[2] === "h" ? `${n}h` : `${n * { d: 1, w: 7, M: 30 }[m[2] as "d" | "w" | "M"]}d`;
}
