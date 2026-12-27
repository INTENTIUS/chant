/**
 * A repository's Spacelift setup in a neutral shape (#5710), for a product's
 * import: `.spacelift/config.yml` (version 1), and with `resources` the
 * `spacelift_*` resources an admin stack declares.
 *
 * A stack comes from a `stacks` entry, a `spacelift_stack` resource, or
 * both, matched by the stack's ID. Its settings are the entry's, over
 * `stack_defaults`, over the resource's, as Spacelift runs them. The parsed
 * file and the raw resources come back beside the stacks, for the settings a
 * product maps, or lists as not carried, on its own.
 *
 * A stack's branch, autodeploy and policies live in Spacelift itself unless
 * a resource declares them.
 */

import { addressOf, literalString, resourcesOf, stringList, type HclResource, type HclValue } from "./hcl";
import { firstPresent, isMap, readSettings, repoPath, type Doc, type HookMoment, type ReadProblem } from "./files";

/** Where Spacelift reads its runtime config. */
export const SPACELIFT_FILES: readonly string[] = [".spacelift/config.yml", ".spacelift/config.yaml"];

/** The moment each of a stack's hooks runs at; undefined for one that is not around an init, a plan or an apply. */
export const SPACELIFT_HOOKS: Readonly<Record<string, HookMoment | undefined>> = {
  before_init: { side: "before", phase: "init" },
  after_init: { side: "after", phase: "init" },
  before_plan: { side: "before", phase: "plan" },
  after_plan: { side: "after", phase: "plan" },
  before_apply: { side: "before", phase: "apply" },
  after_apply: { side: "after", phase: "apply" },
  before_perform: undefined,
  after_perform: undefined,
  before_destroy: undefined,
  after_destroy: undefined,
  after_run: undefined,
};

/** Spacelift's ID for a stack name: lower case, each run of other characters one dash. */
export function spaceliftId(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export interface SpaceliftOptions {
  /** The runtime config, relative to the repository. Default: the first of {@link SPACELIFT_FILES} there. */
  file?: string;
  /** Whether to read the `spacelift_*` resources in the repository's code too. */
  resources: boolean;
}

/** A setting as a stack runs it, and the key it was read from. */
export interface SpaceliftSetting {
  value: unknown;
  /** `stacks.<id>.<key>`, `stack_defaults.<key>` or `<resource address>.<key>`. */
  key: string;
}

export interface SpaceliftStack {
  id: string;
  /** `stacks.<id>`, or the resource's address when one declares it. */
  key: string;
  /** Its `stacks` entry as written. Empty when the entry is not a map. */
  own?: Doc;
  resource?: HclResource;
  /** Every setting the stack runs with. */
  settings: Readonly<Record<string, SpaceliftSetting>>;
  /** Its `project_root` from the repository's root, `.` when unset. Undefined when it leaves the repository or is not a plain string. */
  dir?: string;
  /** The resource's labels, which a context's `autoattach:<label>` matches. */
  labels: string[];
}

export interface SpaceliftRepo {
  /** The files read, the runtime config first. Empty: the repository has no Spacelift setup. */
  files: string[];
  problems: ReadProblem[];
  /** The runtime config's path and contents; `{}` when there is none or it could not be read. */
  file?: string;
  doc: Doc;
  /** `stack_defaults`, `{}` when unset. */
  defaults: Doc;
  /** The resources' stacks in file order, then the entries no resource declares. */
  stacks: SpaceliftStack[];
  resources: HclResource[];
}

/** The repository's Spacelift setup. Throws nothing: a file it cannot read is a problem in the result. */
export function readSpacelift(repo: string, options: SpaceliftOptions): SpaceliftRepo {
  const problems: ReadProblem[] = [];
  const file = options.file ?? firstPresent(repo, SPACELIFT_FILES);
  const doc = file !== undefined ? readSettings(repo, file, problems) : undefined;
  const resources = options.resources ? resourcesOf(repo, "spacelift_") : [];
  const files = [...new Set([...(file !== undefined && !problems.some((p) => p.kind === "missing") ? [file] : []), ...resources.map((r) => r.file)])];
  return { files, problems, ...(file !== undefined ? { file } : {}), ...spaceliftStacks(doc ?? {}, resources) };
}

/** The stacks of a parsed runtime config and the `spacelift_*` resources beside it. */
export function spaceliftStacks(doc: Doc, resources: readonly HclResource[]): Pick<SpaceliftRepo, "doc" | "defaults" | "stacks" | "resources"> {
  const defaults = isMap(doc.stack_defaults) ? doc.stack_defaults : {};
  const byId = new Map<string, Pick<SpaceliftStack, "id" | "key" | "own" | "resource">>();
  for (const r of resources) {
    if (r.type !== "spacelift_stack") continue;
    const name = literalString(r.body.attrs.name);
    const id = literalString(r.body.attrs.slug) ?? (name ? spaceliftId(name) : r.name);
    byId.set(id, { id, key: addressOf(r), resource: r });
  }
  for (const [id, own] of Object.entries(isMap(doc.stacks) ? doc.stacks : {})) {
    byId.set(id, { ...(byId.get(id) ?? { id, key: `stacks.${id}` }), own: isMap(own) ? own : {} });
  }
  const stacks = [...byId.values()].map((s): SpaceliftStack => {
    const settings: Record<string, SpaceliftSetting> = {};
    const layer = (from: Readonly<Record<string, unknown>>, at: string): void => {
      for (const [k, value] of Object.entries(from)) if (value !== undefined) settings[k] = { value, key: `${at}.${k}` };
    };
    if (s.resource) layer(s.resource.body.attrs, s.key);
    layer(defaults, "stack_defaults");
    if (s.own) layer(s.own, `stacks.${s.id}`);
    const root = settings.project_root;
    const dir = root === undefined ? "." : repoPath(literalString(root.value as HclValue));
    return { ...s, settings, ...(dir !== undefined ? { dir } : {}), labels: stringList(s.resource?.body.attrs.labels) ?? [] };
  });
  return { doc, defaults, stacks, resources: [...resources] };
}
