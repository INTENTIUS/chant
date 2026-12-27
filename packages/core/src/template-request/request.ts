/**
 * From a template request to one pull request: `terragucci request` and
 * `plywood request` are this over their own config and engine.
 *
 * The request is checked against the release catalog and the version's
 * template.yml, the engine renders the files, and one commit on the default
 * branch's tip is pushed to `request/<template>/<app>` (`/<addon>` after it
 * for an add-on). The commit is built from git objects, so the checkout, its
 * index and its worktrees stay as they are, and the push is never forced. A
 * refusal pushes nothing, and a second call for the same names returns the
 * pull request that is open.
 *
 * Nothing here plans, approves, applies or merges.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { activeProductWords, type CiProductWords } from "../ci-product-words";
import type { CatalogComponent, CatalogVersion, ReleaseCatalog } from "../lifecycle/release-catalog";
import { appendLedgerLine, pushLifecycleRebasing, requireLifecycleLedger } from "../lifecycle/git";
import type { PrForge } from "../pr-forge";
import { appRootPath, checkoutFiles, commitFiles } from "./apps";
import { TemplateRenderError, type RenderedFile, type TemplateEngine, type TreeFiles } from "./engine";
import { requestBody } from "./request-body";
import { checkTemplateRequest, makeTemplateRequest, requestBranch, templateName, type TemplateRequest, type TemplateRequestVia } from "./template-request";
import { parseTemplateSpec, type TemplateInput, type TemplateSpec } from "./template-spec";
import { calledVersion, findTemplateComponent, requestable, templateAddress, templateSource, versionOutputs, versionTemplate, type TemplateRequire } from "./templates";

/** The directory and file on `chant/lifecycle` that hold one line per request. */
const REQUESTS_DIR = "_gates";
const REQUESTS_NAME = "template-requests.jsonl";
export const TEMPLATE_REQUESTS_FILE = `${REQUESTS_DIR}/${REQUESTS_NAME}`;

/** The identity a request's commit is made under. */
export const TEMPLATE_REQUEST_GIT_NAME = "chant request";
export const TEMPLATE_REQUEST_GIT_EMAIL = "chant-request@localhost";

export interface RequestFromTemplateOptions {
  /** The repository's root directory. */
  repo: string;
  engine: TemplateEngine;
  /** The release catalog the template is in (`readReleaseCatalog`). */
  catalog: ReleaseCatalog;
  /** Where an app's root goes, a path with `{name}` in it: `apps/{name}`. */
  apps: string;
  /** Whether a version needs a signed release. Default `signed`. */
  require?: TemplateRequire;
  /** The template: its address, its component or the component's last segment. */
  template: string;
  /** The app's name, or with `app` the add-on's. */
  name: string;
  /** An add-on request: the existing app it goes into. */
  app?: string;
  /** Default: the template's newest version a request may name. */
  version?: string;
  /** The values, as JSON. */
  inputs?: Record<string, unknown>;
  /** Values as typed on a command line, read by the input's kind; over `inputs`. */
  rawInputs?: Record<string, string>;
  via: TemplateRequestVia;
  /** Who asked, as the forge vouches for it. */
  requestedBy: string;
  /** Who the client says asked; shown as claimed. */
  claimedBy?: string;
  /** List the branch and the files from the checkout, and push nothing. */
  dryRun?: boolean;
  /** The forge the pull request is opened on. Asked for once a request passed its checks, and never on a dry run. */
  forge?: () => PrForge | Promise<PrForge>;
  /** The branch the pull request merges into. Default: the forge's default branch. */
  base?: string;
  /** Default `origin`. */
  remote?: string;
  /** Why the pipeline would not plan a root at this path, or undefined when it would. Checked for a new app. */
  rootProblem?(root: string): string | undefined;
  /** More files for a new app's root, such as a backend file, their paths relative to the root. */
  rootFiles?(root: string): RenderedFile[];
  /**
   * Files outside the app's root that the pull request writes too, whole, by
   * path from the repository: the product's config with the new root in it,
   * or the workflow rendered from that config. `tree` is the default branch
   * with the request's own files over it (the checkout on a dry run). A file
   * the tree has as given is left out, and the pull request's body names the
   * rest. A path in the app's root, in `.git` or outside the repository
   * throws, and so does one that is a symlink.
   */
  repositoryFiles?(app: { root: string; request: TemplateRequest; tree: TreeFiles }): readonly { path: string; text: string }[] | Promise<readonly { path: string; text: string }[]>;
  /** A paragraph after the pull request's body. */
  footer?: string;
  /**
   * Where on `chant/lifecycle` the request's line goes: a prefix before
   * {@link TEMPLATE_REQUESTS_FILE}, `""` for the file at the branch's root or
   * `_members/<member>/`. Default: the workspace member `repo` is in, and the
   * branch's root outside a member.
   */
  ledgerPrefix?: string;
  words?: CiProductWords;
  env?: NodeJS.ProcessEnv;
  /** Where a note goes. Default: stderr. */
  log?: (line: string) => void;
  now?: () => Date;
}

/**
 * One refusal: a code of {@link checkTemplateRequest} or
 * {@link TemplateRenderError}, or one of this module's own: `not-a-template`,
 * `not-a-root`, `app-exists`, `not-an-app` and `addon-exists`.
 */
export interface RequestRefusal {
  code: string;
  /** The request field it is about: `app`, `addon`, `version`, `inputs.<name>`. */
  field: string;
  reason: string;
}

export type RequestFromTemplateResult =
  | { ok: true; dryRun: true; branch: string; files: string[]; request: TemplateRequest }
  | { ok: true; dryRun: false; branch: string; files: string[]; request: TemplateRequest; title: string; pullRequest: number; url: string; existing: boolean }
  | { ok: false; code: string; refusals: RequestRefusal[] };

/** The request passed its checks and its branch could not be pushed. */
export class TemplateRequestPushError extends Error {
  constructor(
    public readonly branch: string,
    message: string,
  ) {
    super(message);
    this.name = "TemplateRequestPushError";
  }
}

type Refused = Extract<RequestFromTemplateResult, { ok: false }>;
const refused = (code: string, field: string, reason: string): Refused => ({ ok: false, code, refusals: [{ code, field, reason }] });

/** A value typed on a command line: a string input takes it as it is, any other as JSON. */
function typed(value: string, input: TemplateInput | undefined): unknown {
  if (!input || input.kind === "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** A checked request's files, by path from the repository. */
type Planned = { ok: true; files: Map<string, string>; edits: boolean; /** The files outside the app's root. */ outside: string[]; title: string } | Refused;

/** Turn a request into a pull request, or with `dryRun` into the list of its files. */
export async function requestFromTemplate(o: RequestFromTemplateOptions): Promise<RequestFromTemplateResult> {
  const { catalog, engine } = o;
  const require = o.require ?? "signed";
  const addon = o.app !== undefined;
  const component = findTemplateComponent(catalog, engine.key, o.template);
  if (!component) return refused("unknown-version", "template", `the catalog lists no template ${JSON.stringify(o.template)}`);
  const newest = component.versions[0];
  const wanted = o.version ?? component.versions.find((v) => requestable(v, engine.key, require))?.version ?? component.latest ?? newest?.version ?? newest?.digest ?? "";
  const version = component.versions.find((v) => v.version === wanted || v.digest === wanted);
  const address = templateAddress(component, engine.key);
  let spec: TemplateSpec = { contract: 1, description: "none", inputs: [] };
  if (version) {
    const held = versionTemplate(version, engine.key);
    if (!held) return refused("not-a-template", "version", `version ${wanted} of ${address} has no template.yml in its release, so it is no template`);
    spec = parseTemplateSpec(held);
    const kind = spec.kind ?? "app";
    if (kind === "addon" && !addon) return refused("wrong-kind", "template", `${address} is an add-on template; name the app it goes into`);
    if (kind === "app" && addon) return refused("wrong-kind", "template", `${address} is an app template, and an app takes an add-on template`);
  }

  const byName = new Map(spec.inputs.map((i) => [i.name, i]));
  const inputs: Record<string, unknown> = { ...o.inputs };
  for (const [k, v] of Object.entries(o.rawInputs ?? {})) inputs[k] = typed(v, byName.get(k));
  const claimedBy = o.claimedBy?.trim();
  const check = checkTemplateRequest(
    makeTemplateRequest({
      kind: addon ? "addon" : "app",
      template: address,
      version: wanted,
      app: o.app ?? o.name,
      ...(addon ? { addon: o.name } : {}),
      inputs,
      requestedBy: o.requestedBy,
      ...(claimedBy ? { claimedBy } : {}),
      via: o.via,
    }),
    catalog,
    spec,
    { component: component.name, require: require === "any" ? "unsigned" : "signed" },
  );
  if (!check.ok) return { ok: false, code: check.refusals[0]!.code, refusals: check.refusals };
  const request = check.request;
  // The check refuses a version the catalog does not list.
  const template: Template = { component, version: version!, spec };

  const root = appRootPath(o.apps, request.app);
  if (!addon) {
    const problem = o.rootProblem?.(root);
    if (problem) return refused("not-a-root", "app", problem);
  }
  const branch = requestBranch(request);

  if (o.dryRun) {
    const planned = await plan(o, checkoutFiles(o.repo), "the checkout", root, request, template);
    return planned.ok ? { ok: true, dryRun: true, branch, files: [...planned.files.keys()], request } : planned;
  }

  if (!o.forge) throw new Error("requestFromTemplate opens a pull request, and was given no forge; pass one, or set dryRun");
  const forge = await o.forge();
  const env = o.env ?? process.env;
  const remote = o.remote ?? "origin";
  const base = o.base ?? (await forge.defaultBranch?.()) ?? "main";
  git(o.repo, ["fetch", "-q", "--no-tags", remote, `refs/heads/${base}`], env);
  const tip = git(o.repo, ["rev-parse", "FETCH_HEAD"], env);
  const planned = await plan(o, commitFiles(o.repo, tip, env), "the default branch", root, request, template);
  if (!planned.ok) return planned;
  const { files, title } = planned;
  const done = { ok: true as const, dryRun: false as const, branch, files: [...files.keys()], request, title };

  const open = await forge.findPullRequest(branch);
  if (open) return { ...done, pullRequest: open.number, url: open.url ?? "", existing: true };

  const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ");
  const trailers = [`Requested-by: ${oneLine(request.requestedBy)}`, ...(request.claimedBy ? [`Claimed-by: ${oneLine(request.claimedBy)}`] : [])].join("\n");
  const commit = commitOf(o.repo, tip, files, `${title}\n\n${trailers}\n`, env);
  try {
    // Never a forced push: a branch another request made keeps what it has.
    git(o.repo, ["push", "-q", remote, `${commit}:refs/heads/${branch}`], env);
  } catch (e) {
    const why = String((e as { stderr?: string }).stderr || (e as Error).message).trim().split("\n").filter(Boolean).pop() ?? "";
    throw new TemplateRequestPushError(branch, `could not push ${branch} (${why}). If a branch of that name with no open pull request is in the way, delete it or pick another ${addon ? "add-on" : "app"} name`);
  }
  const body = [requestBody(request, o.words ?? activeProductWords(), { edits: planned.edits, outside: planned.outside }), o.footer?.trim()].filter(Boolean).join("\n\n");
  const made = await forge.openPullRequest({ head: branch, base, title, body });
  const result = { ...done, pullRequest: made.number, url: made.url ?? "", existing: false };
  await record(o, result);
  return result;
}

interface Template {
  component: CatalogComponent;
  version: CatalogVersion;
  spec: TemplateSpec;
}

/** {@link planApp}'s files, and the ones `repositoryFiles` writes outside the app's root. */
async function plan(o: RequestFromTemplateOptions, tree: TreeFiles, where: string, root: string, request: TemplateRequest, t: Template): Promise<Planned> {
  const planned = await planApp(o, tree, where, root, request, t);
  if (!planned.ok || !o.repositoryFiles) return planned;
  const files = new Map(planned.files);
  const outside: string[] = [];
  for (const { path, text } of await o.repositoryFiles({ root, request, tree: over(tree, planned.files) })) {
    const parts = path.split("/");
    if (path.includes("\\") || path.includes("\0") || parts.some((p) => p === "" || p === "." || p === ".." || p.toLowerCase() === ".git")) throw new Error(`repositoryFiles gave ${JSON.stringify(path)}, which is not a file's path from the repository`);
    if (path === root || path.startsWith(`${root}/`)) throw new Error(`repositoryFiles gave ${path}, which is in ${root}; the app's own files come from its template and rootFiles`);
    if (outside.includes(path)) throw new Error(`repositoryFiles gave ${path} twice`);
    if (tree.read(path) === text) continue;
    files.set(path, text);
    outside.push(path);
  }
  return { ...planned, files, outside };
}

/** `tree` with `files` written over it. */
function over(tree: TreeFiles, files: ReadonlyMap<string, string>): TreeFiles {
  return {
    label: tree.label,
    read: (path) => files.get(path) ?? tree.read(path),
    list(dir) {
      const prefix = dir === "." || dir === "" ? "" : `${dir}/`;
      const added = [...files.keys()].filter((f) => f.startsWith(prefix)).map((f) => {
        const [first, ...rest] = f.slice(prefix.length).split("/");
        return rest.length > 0 ? `${first}/` : first!;
      });
      return [...new Set([...tree.list(dir), ...added])].sort();
    },
  };
}

/** The app's files the request adds or changes, over `tree`. `where` names the tree in a refusal. */
async function planApp(o: RequestFromTemplateOptions, tree: TreeFiles, where: string, root: string, request: TemplateRequest, t: Template): Promise<Planned> {
  const { engine } = o;
  const source = templateSource(t.component, engine.key);
  const fields = t.version.fields[engine.key] ?? {};
  const named = `from ${templateName(request.template)} ${request.version}`;
  try {
    if (request.addon === undefined) {
      if (tree.list(root).length > 0) return refused("app-exists", "app", `${root}/ exists on ${where}; pick another name, or change that app in a pull request of its own`);
      const files = [...engine.renderApp({ request, source, inputs: t.spec.inputs, outputs: versionOutputs(t.version, engine.key), fields }), ...(o.rootFiles?.(root) ?? [])];
      return { ok: true, files: new Map(files.map((f) => [`${root}/${f.path}`, f.text])), edits: false, outside: [], title: `Request: ${request.app} ${named}` };
    }
    const app = await engine.readApp(tree, root, request.app);
    if (!app) return refused("not-an-app", "app", `${root} on ${where} holds no app made from a template`);
    const taken = (what: string) => refused("addon-exists", "addon", `${request.app} already has ${what} on ${where}; pick another add-on name, or change that add-on in a pull request of its own`);
    if (app.names.includes(request.addon)) return taken(`one named ${request.addon}`);
    const pinned = calledVersion(o.catalog, engine.key, app.call);
    let files: RenderedFile[];
    try {
      files = engine.renderAddon({ request, source, inputs: t.spec.inputs, appOutputs: versionOutputs(pinned.version, engine.key), fields, app, read: (path) => tree.read(`${root}/${path}`) });
    } catch (e) {
      if (!(e instanceof TemplateRenderError) || e.code !== "unknown-output" || pinned.version) throw e;
      return refused(e.code, e.subject, `${e.message}; the catalog lists no outputs for ${app.call.source} ${app.call.version ?? "(no version)"}, the template the app is on`);
    }
    const there = files.find((f) => !f.edits && app.files.includes(f.path));
    if (there) return taken(`${root}/${there.path}`);
    return { ok: true, files: new Map(files.map((f) => [`${root}/${f.path}`, f.text])), edits: files.some((f) => f.edits), outside: [], title: `Request: ${request.addon} for ${request.app} ${named}` };
  } catch (e) {
    if (e instanceof TemplateRenderError) return refused(e.code, e.subject, e.message);
    throw e;
  }
}

function git(cwd: string, args: string[], env: NodeJS.ProcessEnv, input?: string): string {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"], input: input ?? "", env: { ...env, GIT_TERMINAL_PROMPT: "0" } }).trim();
}

/** One commit on `parent` that writes `files`, made in an index of its own. */
function commitOf(repo: string, parent: string, files: ReadonlyMap<string, string>, message: string, env: NodeJS.ProcessEnv): string {
  const scratch = mkdtempSync(join(tmpdir(), "chant-request-"));
  try {
    const own = { ...env, GIT_INDEX_FILE: join(scratch, "index") };
    git(repo, ["read-tree", parent], own);
    for (const [path, text] of files) {
      const mode = git(repo, ["ls-tree", "--full-tree", parent, "--", path], own).split(" ")[0] || "100644";
      if (!mode.startsWith("100")) throw new Error(`${path} is no plain file on the default branch, so a request cannot write it`);
      const blob = git(repo, ["hash-object", "-w", "--stdin"], own, text);
      git(repo, ["update-index", "--add", "--cacheinfo", `${mode},${blob},${path}`], own);
    }
    const tree = git(repo, ["write-tree"], own);
    const id = ["-c", `user.name=${TEMPLATE_REQUEST_GIT_NAME}`, "-c", `user.email=${TEMPLATE_REQUEST_GIT_EMAIL}`, "-c", "commit.gpgsign=false"];
    return git(repo, [...id, "commit-tree", tree, "-p", parent, "-F", "-"], own, message);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** The request's line on `chant/lifecycle`, which an audit trail reads. The pull request is open by now, so a failure here is a note. */
async function record(o: RequestFromTemplateOptions, r: Extract<RequestFromTemplateResult, { dryRun: false }>): Promise<void> {
  const { request } = r;
  const line = {
    version: 1,
    kind: "request",
    timestamp: (o.now?.() ?? new Date()).toISOString(),
    template: request.template,
    templateVersion: request.version,
    app: request.app,
    ...(request.addon !== undefined ? { addon: request.addon } : {}),
    requestedBy: request.requestedBy,
    ...(request.claimedBy ? { claimedBy: request.claimedBy } : {}),
    via: request.via,
    branch: r.branch,
    pullRequest: r.pullRequest,
    ...(r.url ? { url: r.url } : {}),
  };
  const what = request.addon !== undefined ? `the add-on ${request.addon} for ${request.app}` : request.app;
  try {
    await requireLifecycleLedger({ cwd: o.repo });
    await appendLedgerLine(REQUESTS_DIR, REQUESTS_NAME, JSON.stringify(line), `Request ${what} from ${request.template} ${request.version}`, { cwd: o.repo, ...(o.ledgerPrefix !== undefined ? { ledgerPrefix: o.ledgerPrefix } : {}) });
    const { pushed, pushWarning } = await pushLifecycleRebasing({ cwd: o.repo, requireLanded: true });
    if (!pushed && pushWarning) throw new Error(pushWarning);
  } catch (e) {
    (o.log ?? ((l: string) => console.error(l)))(`could not record the request on chant/lifecycle (${(e as Error).message})`);
  }
}
