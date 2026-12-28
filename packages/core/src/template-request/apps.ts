/**
 * The apps a repository made from templates, read from their roots through
 * the engine. `apps` is the pattern a product's config holds, a path with
 * one `{name}` in it, such as `apps/{name}`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ReleaseCatalog } from "../lifecycle/release-catalog";
import type { TemplateAction, TemplateApp, TemplateCall, TemplateEngine, TreeFiles } from "./engine";
import { addressWithoutHost, calledVersion, pinnedVersion, templateAddress, upgradeOf, versionActions, type TemplateRequire } from "./templates";

/** The checkout's own files. */
export function checkoutFiles(repo: string): TreeFiles {
  return {
    label: "the checkout",
    list(dir) {
      const abs = join(repo, dir);
      if (!existsSync(abs) || !statSync(abs).isDirectory()) return [];
      return readdirSync(abs, { withFileTypes: true }).map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).sort();
    },
    read(path) {
      const abs = join(repo, path);
      return existsSync(abs) && statSync(abs).isFile() ? readFileSync(abs, "utf-8") : undefined;
    },
  };
}

/** The files at one commit, read with git and never checked out. */
export function commitFiles(repo: string, commit: string, env: NodeJS.ProcessEnv = process.env): TreeFiles {
  const run = (args: string[]): string | undefined => {
    try {
      return execFileSync("git", ["-C", repo, ...args], { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"], env: { ...env, GIT_TERMINAL_PROMPT: "0" }, maxBuffer: 64 * 1024 * 1024 });
    } catch {
      return undefined;
    }
  };
  return {
    label: commit.slice(0, 12),
    list(dir) {
      return (run(["ls-tree", "-z", `${commit}:${dir === "." ? "" : dir}`]) ?? "")
        .split("\0")
        .filter(Boolean)
        .map((l) => {
          const tab = l.indexOf("\t");
          const name = l.slice(tab + 1);
          return l.slice(0, tab).split(" ")[1] === "tree" ? `${name}/` : name;
        })
        .sort();
    },
    read(path) {
      return run(["cat-file", "blob", `${commit}:${path}`]);
    },
  };
}

const NAME = "[a-z][a-z0-9-]{0,39}";
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** An app's root path: the pattern with the name in it. */
export const appRootPath = (apps: string, name: string): string => apps.split("{name}").join(name);

/** The app a root is, by the pattern: `orders` for `apps/orders`; undefined for a root the pattern does not name. */
export function appNameOf(apps: string, root: string): string | undefined {
  const [pre, post] = apps.split("{name}") as [string, string | undefined];
  return post === undefined ? undefined : new RegExp(`^${escape(pre)}(${NAME})${escape(post)}$`).exec(root)?.[1];
}

/** Every app the pattern names, in name order. */
export async function findTemplateApps(tree: TreeFiles, apps: string, engine: TemplateEngine): Promise<TemplateApp[]> {
  const segments = apps.split("/");
  const at = segments.findIndex((s) => s.includes("{name}"));
  if (at < 0) return [];
  const out: TemplateApp[] = [];
  for (const entry of tree.list(segments.slice(0, at).join("/") || ".")) {
    const name = entry.endsWith("/") ? appNameOf(segments[at]!, entry.slice(0, -1)) : undefined;
    const found = name ? await engine.readApp(tree, appRootPath(apps, name), name) : undefined;
    if (found) out.push(found);
  }
  return out;
}

/** A template an app is on, its own or an add-on's. */
export interface TemplateUseRow {
  template: string;
  version: string | null;
  /**
   * The newest active version of the template above `version`, or null: none
   * is newer, the pin is no plain version, or there is no catalog.
   */
  upgrade: string | null;
  /** Whether the catalog marks `version` as yanked. */
  yanked: boolean;
}

/** A day-2 action an app's root can run. */
export interface TemplateAppAction extends TemplateAction {
  /** The call it belongs to: the app's own name in the root, or the add-on's. */
  call: string;
  address: string;
}

/** One app, as a product lists it. */
export interface TemplateAppRow extends TemplateUseRow {
  app: string;
  root: string;
  addons: (TemplateUseRow & { name: string })[];
  /** The actions its template and its add-ons' declare; empty when the catalog does not say. */
  actions: TemplateAppAction[];
}

/** The rows a product lists its apps as. The catalog, when there is one, names each template, its upgrade and its actions. */
export function templateAppRows(apps: readonly TemplateApp[], engine: TemplateEngine, catalog: ReleaseCatalog | undefined, require: TemplateRequire = "signed"): TemplateAppRow[] {
  const use = (call: TemplateCall): TemplateUseRow => {
    const { component, version } = calledVersion(catalog, engine.key, call);
    return {
      template: component ? templateAddress(component, engine.key) : addressWithoutHost(call.source),
      version: call.version,
      upgrade: upgradeOf(component, pinnedVersion(call.version), require),
      yanked: version?.status.state === "yanked",
    };
  };
  return apps.map((a) => ({
    app: a.app,
    root: a.root,
    ...use(a.call),
    addons: a.addons.map((c) => ({ name: c.name, ...use(c) })),
    actions: engine.actionAddress
      ? [a.call, ...a.addons].flatMap((c) => versionActions(calledVersion(catalog, engine.key, c).version, engine.key).map((x) => ({ call: c.name, ...x, address: engine.actionAddress!(c.name, x) })))
      : [],
  }));
}

/** Whether an app is on a template, as its own or one of its add-ons'. */
export function onTemplate(row: TemplateAppRow, template: string): boolean {
  const want = addressWithoutHost(template.replace(/\/+$/, ""));
  return [row, ...row.addons].some((t) => t.template === want);
}
