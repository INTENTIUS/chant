/** A template request as a Pulumi YAML project: the whole text of an app and of an add-on's edit, each refusal, and the read back. */
import { posix } from "node:path";
import { describe, expect, test } from "vitest";
import { makeTemplateRequest, TemplateRenderError, type TemplateInput, type TreeFiles } from "@intentius/chant/template-request";
import { parseYAML } from "@intentius/chant/yaml";
import { pulumiTemplates, renderAddonResource, renderAppStack } from "./index";

const APP_INPUTS: TemplateInput[] = [
  { name: "bucket_name", kind: "string" },
  { name: "replicas", kind: "number", default: 2 },
  { name: "readers", kind: "list", of: "string", default: [] },
  { name: "tags", kind: "map", of: "string", default: {} },
  { name: "rules", kind: "list", required: false },
  { name: "note", kind: "string", required: false },
  { name: "api_key", kind: "string", sensitive: true },
  { name: "salt", kind: "string", sensitive: true, required: false },
];
const app = (inputs: Record<string, unknown>, over: object = {}) =>
  renderAppStack({
    request: makeTemplateRequest({ kind: "app", template: "acme/bucket", version: "1.2.0", app: "orders", inputs, requestedBy: "alice", via: "cli", ...over }),
    source: "github.com/acme/bucket",
    type: "bucket:index:Bucket",
    inputs: APP_INPUTS,
    outputs: [{ name: "arn" }, { name: "url", sensitive: true }],
    stacks: ["dev", "prod"],
  });

const APP = `# The app orders, from the template acme/bucket. Written by chant from a template request; a rollout moves the version.
# Its secrets are set per stack: pulumi config set --secret <key>, for app_api_key.
name: "orders"
runtime: yaml
packages:
  bucket:
    source: "github.com/acme/bucket"
    version: "1.2.0"
config:
  app_api_key:
    secret: true
resources:
  app:
    type: "bucket:index:Bucket"
    properties:
      bucket_name: "orders-$\${stage}"
      replicas: 3
      readers:
        - "svc-a"
        - "no"
      tags:
        "cost-center": "42"
        "team": "pay: ments"
      rules:
        -
          "days": 30
          "on": true
      api_key: \${app_api_key}
      # salt is optional and secret: declare a secret config key and pass it here to set it.
outputs:
  app_arn: \${app.arn}
  app_url: \${app.url}
`;
const APP_VALUES = { tags: { team: "pay: ments", "cost-center": "42" }, readers: ["svc-a", "no"], replicas: 3, bucket_name: "orders-${stage}", rules: [{ on: true, days: 30 }] };

const addon = (text: string, over: { inputs?: Record<string, unknown>; version?: string; name?: string; type?: string; source?: string; spec?: TemplateInput[] } = {}) =>
  renderAddonResource({
    request: makeTemplateRequest({ kind: "addon", template: "acme/cache", version: over.version ?? "0.1.0", app: "orders", addon: over.name ?? "kv", inputs: over.inputs ?? { bucket: "app.arn" }, requestedBy: "alice", via: "cli" }),
    source: over.source ?? "github.com/acme/cache",
    type: over.type ?? "cache:index:Cache",
    inputs: over.spec ?? [{ name: "bucket", kind: "string" }, { name: "token", kind: "string", sensitive: true }],
    appOutputs: ["arn"],
    text,
  });

function refusal(run: () => unknown): { code: string; subject: string } {
  try {
    run();
  } catch (e) {
    if (e instanceof TemplateRenderError) return { code: e.code, subject: e.subject };
    throw e;
  }
  throw new Error("nothing was refused");
}

describe("an app's project", () => {
  test("pins the package, writes each value as a literal and a secret as a config key", () => {
    expect(app(APP_VALUES)).toEqual([
      { path: "Pulumi.yaml", text: APP },
      { path: "Pulumi.dev.yaml", text: "config: {}\n" },
      { path: "Pulumi.prod.yaml", text: "config: {}\n" },
    ]);
    // The keys' order in the request changes nothing.
    expect(app(Object.fromEntries(Object.entries(APP_VALUES).reverse()))[0]!.text).toBe(APP);
  });

  test("a value never becomes an expression, a function call or another line of the file", () => {
    const text = app({ bucket_name: "${app.arn}\nresources: {}\u2028", tags: { "${x}": "$" } })[0]!.text;
    const doc = parseYAML(text) as { resources: { app: { properties: Record<string, unknown> } } };
    expect(doc.resources.app.properties).toMatchObject({ bucket_name: "$${app.arn}\nresources: {}\u2028", tags: { "$${x}": "$$" } });
    expect(refusal(() => app({ bucket_name: "x", rules: [{ a: { "fn::readFile": "/etc/passwd" } }] }))).toEqual({ code: "input-type", subject: "rules" });
    expect(refusal(() => app({ bucket_name: "x", tags: { "Fn::ReadFile": "/etc/passwd" } }))).toEqual({ code: "input-type", subject: "tags" });
  });

  test("refuses with the shared codes", () => {
    expect(refusal(() => app({}))).toEqual({ code: "missing-input", subject: "bucket_name" });
    expect(refusal(() => app({ bucket_name: "x", api_key: "s3cret" }))).toEqual({ code: "sensitive-input", subject: "api_key" });
    expect(refusal(() => app({ bucket_name: "x", colour: "blue" }))).toEqual({ code: "unknown-input", subject: "colour" });
    expect(refusal(() => app({ bucket_name: 3 }))).toEqual({ code: "input-type", subject: "bucket_name" });
    expect(refusal(() => app({ bucket_name: "x" }, { version: "^1.2.0" }))).toEqual({ code: "not-a-version", subject: "version" });
    expect(refusal(() => app({ bucket_name: "x" }, { kind: "addon", addon: "kv" }))).toEqual({ code: "wrong-kind", subject: "kind" });
    const request = makeTemplateRequest({ kind: "app", template: "acme/b", version: "1.0.0", app: "a", inputs: {}, requestedBy: "alice", via: "cli" });
    expect(refusal(() => renderAppStack({ request, source: "x", type: "Bucket", inputs: [], stacks: [] }))).toEqual({ code: "bad-name", subject: "type" });
    expect(refusal(() => renderAppStack({ request, source: "x", type: "b:B", inputs: [], stacks: ["../dev"] }))).toEqual({ code: "bad-name", subject: "stacks" });
  });
});

describe("an add-on's resource", () => {
  test("adds the resource, its package and its secret, and changes no line that was there", () => {
    const text = addon(APP);
    const lines = text.split("\n");
    expect(APP.split("\n").filter((l) => !lines.includes(l))).toEqual([]);
    expect(lines.filter((l) => !APP.split("\n").includes(l)).join("\n")).toBe(`  cache:
    source: "github.com/acme/cache"
    version: "0.1.0"
  kv_token:
  kv:
    type: "cache:index:Cache"
      bucket: \${app.arn}
      token: \${kv_token}`);
    const doc = parseYAML(text) as Record<string, Record<string, unknown>>;
    expect(Object.keys(doc.packages!)).toEqual(["bucket", "cache"]);
    expect(doc.config).toEqual({ app_api_key: { secret: true }, kv_token: { secret: true } });
    expect(doc.resources!.kv).toEqual({ type: "cache:index:Cache", properties: { bucket: "${app.arn}", token: "${kv_token}" } });
    expect(doc.outputs).toEqual({ app_arn: "${app.arn}", app_url: "${app.url}" });
  });

  test("keeps a person's layout: four spaces, comments and blocks in another order", () => {
    const own = `runtime: yaml\nresources:\n    # ours\n    app:\n        type: b:B\n\n# the package\npackages:\n    b: github.com/acme/b@1.0.0\nname: orders\n`;
    expect(addon(own, { spec: [], inputs: {} })).toBe(
      `runtime: yaml\nresources:\n    # ours\n    app:\n        type: b:B\n    kv:\n      type: "cache:index:Cache"\n\n# the package\npackages:\n    b: github.com/acme/b@1.0.0\n    cache:\n      source: "github.com/acme/cache"\n      version: "0.1.0"\nname: orders\n`,
    );
  });

  test("a second add-on of one package shares its entry, and another version of it is refused", () => {
    const once = addon(APP);
    const twice = parseYAML(addon(once, { name: "sessions" })) as Record<string, Record<string, unknown>>;
    expect(Object.keys(twice.resources!)).toEqual(["app", "kv", "sessions"]);
    expect(Object.keys(twice.packages!)).toEqual(["bucket", "cache"]);
    expect(refusal(() => addon(once, { name: "sessions", version: "0.2.0" }))).toEqual({ code: "version-conflict", subject: "version" });
    expect(refusal(() => addon(once, { name: "sessions", source: "github.com/other/cache" }))).toEqual({ code: "version-conflict", subject: "version" });
  });

  test("refuses a taken name, an output the app lacks and a file it cannot add to", () => {
    expect(refusal(() => addon(APP, { name: "app" }))).toEqual({ code: "bad-name", subject: "addon" });
    expect(refusal(() => addon(addon(APP)))).toEqual({ code: "bad-name", subject: "addon" });
    expect(refusal(() => addon(APP, { inputs: { bucket: "app.nope" } }))).toEqual({ code: "unknown-output", subject: "nope" });
    expect(refusal(() => addon(`name: x\nruntime: yaml\nresources: { app: { type: "b:B" } }\n`))).toEqual({ code: "app-file", subject: "Pulumi.yaml" });
    expect(refusal(() => addon(`name: [\n`))).toEqual({ code: "app-file", subject: "Pulumi.yaml" });
  });
});

describe("the engine", () => {
  const treeOf = (files: Record<string, string>): TreeFiles => ({
    label: "a test",
    list: (dir) => Object.keys(files).filter((f) => posix.dirname(f) === dir).map((f) => posix.basename(f)),
    read: (path) => files[path],
  });
  const engine = pulumiTemplates({ stacks: ["dev"] });

  test("reads back an app and its add-on", async () => {
    const got = await engine.readApp(treeOf({ "apps/orders/Pulumi.yaml": addon(APP), "apps/orders/Pulumi.dev.yaml": "config: {}\n" }), "apps/orders", "orders");
    expect(got).toEqual({
      app: "orders",
      root: "apps/orders",
      call: { name: "app", file: "apps/orders/Pulumi.yaml", source: "github.com/acme/bucket", version: "1.2.0" },
      addons: [{ name: "kv", file: "apps/orders/Pulumi.yaml", source: "github.com/acme/cache", version: "0.1.0" }],
      names: ["app", "kv", "app_api_key", "kv_token"],
      files: ["Pulumi.yaml", "Pulumi.dev.yaml"],
    });
  });

  test("a project in another language, or with no app resource, is no app", async () => {
    expect(await engine.readApp(treeOf({ "live/vpc/Pulumi.yaml": "name: vpc\nruntime: nodejs\n" }), "live/vpc", "vpc")).toBeUndefined();
    expect(await engine.readApp(treeOf({ "live/vpc/Pulumi.yaml": "name: vpc\nruntime: yaml\nresources:\n  app:\n    type: aws:s3:Bucket\n" }), "live/vpc", "vpc")).toBeUndefined();
  });

  test("a version with no component type is refused", () => {
    const request = makeTemplateRequest({ kind: "app", template: "acme/b", version: "1.0.0", app: "a", inputs: {}, requestedBy: "alice", via: "cli" });
    expect(refusal(() => engine.renderApp({ request, source: "x", inputs: [], outputs: [], fields: {} }))).toEqual({ code: "bad-name", subject: "type" });
  });
});
