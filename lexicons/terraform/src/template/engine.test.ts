/** The terraform engine reads back the roots it renders. */
import { posix } from "node:path";
import { expect, test } from "vitest";
import { makeTemplateRequest, type TreeFiles } from "@intentius/chant/template-request";
import { terraformTemplates } from "./index";

const BUCKET = "registry.example.com/acme/bucket/aws";
const CACHE = "registry.example.com/acme/cache/aws";

/** A tree of one level per directory, over a map of files. */
const treeOf = (files: Record<string, string>): TreeFiles => ({
  label: "a test",
  list: (dir) => Object.keys(files).filter((f) => posix.dirname(f) === dir).map((f) => posix.basename(f)),
  read: (path) => files[path],
});

const request = (over: object) => makeTemplateRequest({ kind: "app", template: "acme/bucket/aws", version: "1.2.0", app: "orders", inputs: {}, requestedBy: "alice", via: "cli", ...over });

test("an app's root and its add-on read back as they were rendered", async () => {
  const engine = terraformTemplates();
  const files: Record<string, string> = {};
  for (const f of engine.renderApp({ request: request({ inputs: { name: "orders" } }), source: BUCKET, inputs: [{ name: "name", kind: "string" }], outputs: [{ name: "arn" }], fields: {} })) files[`apps/orders/${f.path}`] = f.text;
  const app = await engine.readApp(treeOf(files), "apps/orders", "orders");
  expect(app).toEqual({
    app: "orders",
    root: "apps/orders",
    call: { name: "app", file: "apps/orders/main.tf", source: BUCKET, version: "1.2.0" },
    addons: [],
    names: ["app"],
    files: ["main.tf"],
  });

  const made = engine.renderAddon({
    request: request({ kind: "addon", template: "acme/cache/aws", version: "0.1.0", addon: "kv", inputs: { bucket: "app.arn" } }),
    source: CACHE,
    inputs: [{ name: "bucket", kind: "string" }],
    appOutputs: [{ name: "arn" }],
    fields: {},
    app: app!,
    read: () => undefined,
  });
  expect(made.map((f) => [f.path, f.edits])).toEqual([["addon-kv.tf", undefined]]);
  files["apps/orders/addon-kv.tf"] = made[0]!.text;
  // A module call in a file of the app's own is a taken name and no add-on.
  files["apps/orders/own.tf"] = `module "mine" {\n  source = "./mine"\n}\n`;
  const after = await engine.readApp(treeOf(files), "apps/orders", "orders");
  expect(after!.addons).toEqual([{ name: "kv", file: "apps/orders/addon-kv.tf", source: CACHE, version: "0.1.0" }]);
  expect(after!.names.sort()).toEqual(["app", "kv", "mine"]);
  expect(engine.actionAddress!("kv", { type: "invoke", name: "flush" })).toBe("module.kv.action.invoke.flush");
});

test("a root with no app module is no app", async () => {
  const engine = terraformTemplates();
  expect(await engine.readApp(treeOf({ "live/vpc/main.tf": `module "vpc" {\n  source = "./vpc"\n}\n` }), "live/vpc", "vpc")).toBeUndefined();
  expect(await engine.readApp(treeOf({}), "apps/none", "none")).toBeUndefined();
});
