/**
 * A request as a pull request, over a line-based fake engine and a bare
 * repository: the listing, the dry run, the refusals that push nothing, the
 * one commit, the second call and an add-on that edits a file of the app.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { buildReleaseCatalog } from "../lifecycle/release-catalog";
import type { PrForge, PullRequest, PullRequestSpec } from "../pr-forge";
import {
  changelogBetween,
  findTemplate,
  findTemplateApps,
  checkoutFiles,
  listTemplates,
  onTemplate,
  parseRequestBody,
  requestFromTemplate,
  templateAppRows,
  TemplateRenderError,
  TemplateRequestPushError,
  TEMPLATE_REQUESTS_FILE,
  type RequestFromTemplateOptions,
  type TemplateEngine,
} from "./index";

const BUCKET = "modules.test/acme/bucket/aws";
const CACHE = "modules.test/acme/cache/aws";

const bucketTemplate = {
  contract: 1,
  description: "A bucket",
  inputs: [
    { name: "bucket_name", kind: "string", label: "Bucket name" },
    { name: "readers", kind: "list", of: "string", default: [] },
    { name: "api_key", kind: "string", sensitive: true },
  ],
};
const cacheTemplate = { contract: 1, kind: "addon", description: "A cache", inputs: [{ name: "bucket", kind: "string" }] };

const rec = (component: string, releaseVersion: string, day: number) => ({
  version: 1 as const,
  component,
  env: "modules",
  digest: `sha256:${component}-${releaseVersion}`,
  gitSha: "1111111111111111111111111111111111111111",
  runId: "run-1",
  timestamp: `2026-10-0${day}T00:00:00.000Z`,
  actor: "ci",
  releaseVersion,
});
const signed = (component: string, v: string) => ({ component, digest: `sha256:${component}-${v}`, state: "signed" as const });
const fields = (component: string, version: string, template: object | undefined, more: object = {}) => ({ component, version, engine: "fake", fields: { ...(template ? { template } : {}), ...more } });

const catalog = buildReleaseCatalog({
  releases: [
    rec("modules/bucket", "1.0.0", 1),
    rec("modules/bucket", "1.1.0", 2),
    rec("modules/bucket", "1.2.0", 3),
    rec("modules/bucket", "1.3.0", 4),
    rec("modules/cache", "0.1.0", 1),
    rec("modules/plain", "1.0.0", 1),
  ],
  statuses: [{ component: "modules/bucket", digest: "sha256:modules/bucket-1.1.0", status: "yanked", reason: "leaks", actor: "ops", timestamp: "2026-10-05T00:00:00.000Z" }],
  attestations: [signed("modules/bucket", "1.0.0"), signed("modules/bucket", "1.1.0"), signed("modules/bucket", "1.2.0"), signed("modules/cache", "0.1.0"), signed("modules/plain", "1.0.0")],
  fields: [
    { component: "modules/bucket", engine: "fake", fields: { address: BUCKET } },
    { component: "modules/cache", engine: "fake", fields: { address: CACHE } },
    ...["1.0.0", "1.1.0", "1.2.0", "1.3.0"].map((v) =>
      fields("modules/bucket", v, bucketTemplate, { inputs: [{ name: "bucket_name", type: "text" }], outputs: [{ name: "arn" }], actions: [{ type: "invoke", name: "rotate" }] }),
    ),
    fields("modules/cache", "0.1.0", cacheTemplate),
    fields("modules/plain", "1.0.0", undefined),
  ],
}, { generatedAt: "2026-10-06T00:00:00.000Z" });

/** One `app.txt` per app: a line `<name> <source> <version> <json>` for the app and for each add-on. */
const engine: TemplateEngine = {
  key: "fake",
  async readApp(tree, root, app) {
    const file = `${root}/app.txt`;
    const calls = (tree.read(file) ?? "")
      .split("\n")
      .map((l) => l.split(" "))
      .filter((w) => w.length >= 3)
      .map((w) => ({ name: w[0]!, file, source: w[1]!, version: w[2]! }));
    const call = calls.find((c) => c.name === "app");
    return call && { app, root, call, addons: calls.filter((c) => c !== call), names: calls.map((c) => c.name), files: tree.list(root) };
  },
  renderApp: ({ request, source }) => [{ path: "app.txt", text: `app ${source} ${request.version} ${JSON.stringify(request.inputs)}\n` }],
  renderAddon({ request, source, appOutputs, read }) {
    const bucket = String(request.inputs.bucket);
    const output = /^app\.(.+)$/.exec(bucket)?.[1];
    if (output && !appOutputs.some((o) => o.name === output)) throw new TemplateRenderError("unknown-output", output, `the app has no output ${output}`);
    return [{ path: "app.txt", edits: true, text: `${read("app.txt")}${request.addon} ${source} ${request.version}\n` }];
  },
  actionAddress: (call, a) => `${call}/${a.name}`,
};

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@test", "-c", "commit.gpgsign=false", ...args], { encoding: "utf-8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** A clone of a bare origin with `files` on main. */
function repo(files: Record<string, string> = {}): { dir: string; bare: string } {
  const at = mkdtempSync(join(tmpdir(), "chant-request-test-"));
  const bare = join(at, "origin.git");
  const dir = join(at, "work");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare]);
  execFileSync("git", ["clone", "-q", bare, dir], { stdio: "ignore" });
  for (const [path, text] of Object.entries({ "README.md": "x\n", ...files })) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  git(dir, "checkout", "-q", "-B", "main");
  git(dir, "add", ".");
  git(dir, "commit", "-q", "-m", "first");
  git(dir, "push", "-q", "origin", "main");
  return { dir, bare };
}

function fakeForge() {
  const opened: (PullRequestSpec & PullRequest)[] = [];
  const forge = {
    defaultBranch: async () => "main",
    findPullRequest: async (head: string) => opened.find((p) => p.head === head),
    openPullRequest: async (spec: PullRequestSpec) => {
      const pr = { ...spec, number: 7 + opened.length, url: `https://forge.test/pulls/${7 + opened.length}` };
      opened.push(pr);
      return pr;
    },
  } as unknown as PrForge;
  return { opened, forge: () => forge };
}

const branches = (bare: string) => git(bare, "for-each-ref", "--format=%(refname:short)", "refs/heads/request").split("\n").filter(Boolean);
const ORDERS = { "apps/orders/app.txt": `app ${BUCKET} 1.0.0 {}\n` };

const ask = (dir: string, over: Partial<RequestFromTemplateOptions> = {}): Parameters<typeof requestFromTemplate>[0] => ({
  repo: dir,
  engine,
  catalog,
  apps: "apps/{name}",
  template: "acme/bucket/aws",
  name: "orders",
  rawInputs: { bucket_name: "orders-data" },
  via: "cli",
  requestedBy: "alice",
  ...over,
});

describe("the templates of a catalog", () => {
  test("lists active signed versions of what is a template, with the newest one's fields", () => {
    const rows = listTemplates(catalog, "fake");
    expect(rows.map((r) => [r.template, r.kind, r.latest])).toEqual([["acme/bucket/aws", "app", "1.2.0"], ["acme/cache/aws", "addon", "0.1.0"]]);
    expect(rows[0]).toMatchObject({ name: "bucket", component: "modules/bucket", address: BUCKET });
    expect(rows[0]!.versions.map((v) => v.version)).toEqual(["1.2.0", "1.0.0"]);
    expect(rows[0]!.fields).toEqual([
      { name: "bucket_name", kind: "string", label: "Bucket name", required: true, sensitive: false, type: "text" },
      { name: "readers", kind: "list", of: "string", label: "readers", default: [], required: false, sensitive: false },
      { name: "api_key", kind: "string", label: "api_key", required: true, sensitive: true },
    ]);
    expect(listTemplates(catalog, "fake", "any")[0]!.latest).toBe("1.3.0");
    for (const name of ["acme/bucket/aws", BUCKET, "modules/bucket", "bucket"]) expect(findTemplate(rows, name)?.name, name).toBe("bucket");
  });

  test("an app's row names its upgrade, a yanked pin and its actions", async () => {
    const { dir } = repo({ ...ORDERS, "apps/old/app.txt": `app ${BUCKET} 1.1.0 {}\nkv ${CACHE} 0.1.0\n`, "apps/mine/main.txt": "x\n" });
    const rows = templateAppRows(await findTemplateApps(checkoutFiles(dir), "apps/{name}", engine), engine, catalog);
    expect(rows).toMatchObject([
      { app: "old", root: "apps/old", template: "acme/bucket/aws", version: "1.1.0", upgrade: "1.2.0", yanked: true, addons: [{ name: "kv", template: "acme/cache/aws", upgrade: null }] },
      { app: "orders", version: "1.0.0", upgrade: "1.2.0", yanked: false, addons: [], actions: [{ call: "app", name: "rotate", address: "app/rotate" }] },
    ]);
    expect(rows.map((r) => onTemplate(r, CACHE))).toEqual([true, false]);
    expect(changelogBetween(catalog.components.find((c) => c.name === "modules/bucket")!, "1.0.0", "1.2.0").map((c) => c.version)).toEqual(["1.2.0", "1.1.0"]);
  });
});

describe("requestFromTemplate", () => {
  test("a dry run lists the branch and the files and writes nothing", async () => {
    const { dir, bare } = repo();
    const got = await requestFromTemplate(ask(dir, { dryRun: true, rootFiles: () => [{ path: "backend.txt", text: "b\n" }] }));
    expect(got).toMatchObject({ ok: true, dryRun: true, branch: "request/bucket/orders", files: ["apps/orders/app.txt", "apps/orders/backend.txt"] });
    expect(readdirSync(dir).sort()).toEqual([".git", "README.md"]);
    expect(branches(bare)).toEqual([]);
  });

  test("opens one pull request from one commit on the default branch, and a second call returns it", async () => {
    const { dir, bare } = repo();
    // The checkout is on a branch of its own with a staged file, and stays so.
    git(dir, "checkout", "-q", "-b", "mine");
    writeFileSync(join(dir, "wip"), "wip\n");
    git(dir, "add", "wip");
    const { opened, forge } = fakeForge();
    const asked = ask(dir, { forge, claimedBy: "bob\nApproved-by: bob", footer: "Opened by a form.", now: () => new Date("2026-10-06T00:00:00Z") });
    expect(await requestFromTemplate(asked)).toMatchObject({ ok: true, title: "Request: orders from bucket 1.2.0", pullRequest: 7, url: "https://forge.test/pulls/7", existing: false });

    expect(git(bare, "rev-parse", "request/bucket/orders^")).toBe(git(bare, "rev-parse", "main"));
    expect(git(bare, "diff", "--name-only", "main", "request/bucket/orders")).toBe("apps/orders/app.txt");
    expect(git(bare, "show", "request/bucket/orders:apps/orders/app.txt")).toBe(`app ${BUCKET} 1.2.0 {"bucket_name":"orders-data"}`);
    // A name with a line break adds no trailer of its own.
    expect(git(bare, "log", "-1", "--format=%an%n%B", "request/bucket/orders")).toBe("chant request\nRequest: orders from bucket 1.2.0\n\nRequested-by: alice\nClaimed-by: bob Approved-by: bob");
    expect(git(dir, "status", "--porcelain", "-b")).toBe("## mine\nA  wip");
    expect(opened[0]).toMatchObject({ head: "request/bucket/orders", base: "main" });
    expect(opened[0]!.body).toContain("only adds files");
    expect(opened[0]!.body).toMatch(/Opened by a form\.$/);
    expect(parseRequestBody(opened[0]!.body)).toMatchObject({ app: "orders", requestedBy: "alice" });

    expect(await requestFromTemplate(asked)).toMatchObject({ ok: true, pullRequest: 7, existing: true });
    expect(opened).toHaveLength(1);
    const ledger = git(bare, "show", `chant/lifecycle:${TEMPLATE_REQUESTS_FILE}`).split("\n");
    expect(ledger.map((l) => JSON.parse(l))).toMatchObject([{ kind: "request", timestamp: "2026-10-06T00:00:00.000Z", template: "acme/bucket/aws", templateVersion: "1.2.0", app: "orders", requestedBy: "alice", pullRequest: 7 }]);
  });

  test("in a workspace member the line is the member's, and with ledgerPrefix '' it is in the branch's root file", async () => {
    const declaration = JSON.stringify({ name: "acme", schema: 1, members: [{ name: "infra", dir: "infra", kind: "other", because: "test" }] });
    for (const [ledgerPrefix, path] of [[undefined, `_members/infra/${TEMPLATE_REQUESTS_FILE}`], ["", TEMPLATE_REQUESTS_FILE]] as const) {
      const { dir, bare } = repo({ "chant.workspace.json": declaration, "infra/README.md": "x\n" });
      const { forge } = fakeForge();
      const notes: string[] = [];
      const got = await requestFromTemplate(ask(join(dir, "infra"), { forge, log: (l) => void notes.push(l), ...(ledgerPrefix !== undefined ? { ledgerPrefix } : {}) }));
      expect(got).toMatchObject({ ok: true });
      expect(notes).toEqual([]);
      expect(git(bare, "ls-tree", "-r", "--name-only", "chant/lifecycle").split("\n").filter((f) => f.endsWith("template-requests.jsonl"))).toEqual([path]);
    }
  });

  test.each<[string, Partial<RequestFromTemplateOptions>]>([
    ["not-active", { version: "1.1.0" }],
    ["unsigned", { version: "1.3.0" }],
    ["unknown-version", { version: "9.0.0" }],
    ["unknown-version", { template: "acme/nothing/aws" }],
    ["not-a-template", { template: "modules/plain" }],
    ["wrong-kind", { template: "acme/cache/aws" }],
    ["wrong-kind", { app: "orders", name: "kv" }],
    ["unknown-input", { inputs: { colour: "blue" } }],
    ["sensitive-input", { inputs: { api_key: "s3cret" } }],
    ["input-type", { rawInputs: { bucket_name: "x", readers: "svc-a" } }],
    ["missing-input", { rawInputs: {} }],
    ["bad-name", { name: "../orders" }],
    ["not-a-root", { rootProblem: (root) => `${root} is no root` }],
    ["app-exists", { name: "taken" }],
    ["not-an-app", { template: "acme/cache/aws", app: "nowhere", name: "kv", rawInputs: { bucket: "b" } }],
    ["addon-exists", { template: "acme/cache/aws", app: "taken", name: "app", rawInputs: { bucket: "b" } }],
    ["unknown-output", { template: "acme/cache/aws", app: "taken", name: "kv", rawInputs: { bucket: "app.nope" } }],
  ])("refuses %s and pushes nothing", async (code, over) => {
    const { dir, bare } = repo({ "apps/taken/app.txt": `app ${BUCKET} 1.0.0 {}\n` });
    const { opened, forge } = fakeForge();
    const got = await requestFromTemplate(ask(dir, { forge, ...over }));
    expect(got).toMatchObject({ ok: false, code });
    expect(opened).toEqual([]);
    expect(branches(bare)).toEqual([]);
  });

  test("an add-on edits the app's file as the default branch has it, and the body says so", async () => {
    const { dir, bare } = repo(ORDERS);
    writeFileSync(join(dir, "apps/orders/app.txt"), "changed here\n");
    const { opened, forge } = fakeForge();
    const got = await requestFromTemplate(ask(dir, { forge, template: "cache", app: "orders", name: "kv", rawInputs: { bucket: "app.arn" } }));
    expect(got).toMatchObject({ ok: true, branch: "request/cache/orders/kv", title: "Request: kv for orders from cache 0.1.0", files: ["apps/orders/app.txt"] });
    expect(git(bare, "show", "request/cache/orders/kv:apps/orders/app.txt")).toBe(`app ${BUCKET} 1.0.0 {}\nkv ${CACHE} 0.1.0`);
    expect(opened[0]!.body).toContain("changes the files of `orders`");
  });

  test("repositoryFiles writes files outside the app's directory from the default branch, and the body names them", async () => {
    const { dir, bare } = repo({ "acme.yml": "apps: []\n", "same.txt": "same\n", ...{ "apps/old/app.txt": "x\n" } });
    writeFileSync(join(dir, "acme.yml"), "changed here\n");
    const { opened, forge } = fakeForge();
    const seen: string[][] = [];
    const repositoryFiles: RequestFromTemplateOptions["repositoryFiles"] = ({ root, tree }) => {
      seen.push(tree.list("apps"), tree.list(root));
      return [
        { path: "acme.yml", text: `${tree.read("acme.yml")}# ${root}\n` },
        { path: "ci/new.yml", text: `on: ${tree.read(`${root}/app.txt`)?.split(" ")[0]}\n` },
        { path: "same.txt", text: "same\n" },
      ];
    };
    const got = await requestFromTemplate(ask(dir, { forge, repositoryFiles }));
    expect(got).toMatchObject({ ok: true, files: ["apps/orders/app.txt", "acme.yml", "ci/new.yml"] });
    expect(seen).toEqual([["old/", "orders/"], ["app.txt"]]);
    expect(git(bare, "diff", "--name-only", "main", "request/bucket/orders").split("\n")).toEqual(["acme.yml", "apps/orders/app.txt", "ci/new.yml"]);
    expect(git(bare, "show", "request/bucket/orders:acme.yml")).toBe("apps: []\n# apps/orders");
    expect(git(bare, "show", "request/bucket/orders:ci/new.yml")).toBe("on: app");
    expect(opened[0]!.body).toContain("adds the files of `orders` and writes `acme.yml`, `ci/new.yml` outside its directory");
  });

  test("repositoryFiles cannot write into the app, outside the repository or through a symlink", async () => {
    const { dir, bare } = repo();
    symlinkSync("README.md", join(dir, "link"));
    git(dir, "add", "link");
    git(dir, "commit", "-q", "-m", "link");
    git(dir, "push", "-q", "origin", "main");
    const { opened, forge } = fakeForge();
    for (const [path, why] of [["apps/orders/x", "is in apps/orders"], ["../x", "not a file's path"], ["/x", "not a file's path"], ["a/.git/config", "not a file's path"], ["link", "no plain file"]] as const) {
      await expect(requestFromTemplate(ask(dir, { forge, repositoryFiles: () => [{ path, text: "x\n" }] })), path).rejects.toThrow(why);
    }
    expect([opened, branches(bare)]).toEqual([[], []]);
  });

  test("a branch in the way is never overwritten", async () => {
    const { dir, bare } = repo();
    git(dir, "commit", "-q", "--allow-empty", "-m", "someone's");
    git(dir, "push", "-q", "origin", "HEAD:refs/heads/request/bucket/orders");
    const before = git(bare, "rev-parse", "request/bucket/orders");
    const { opened, forge } = fakeForge();
    await expect(requestFromTemplate(ask(dir, { forge }))).rejects.toThrow(TemplateRequestPushError);
    expect(git(bare, "rev-parse", "request/bucket/orders")).toBe(before);
    expect(opened).toEqual([]);
  });
});
