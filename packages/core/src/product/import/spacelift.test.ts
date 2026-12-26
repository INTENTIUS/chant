import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { parseHcl, resourcesOf, shown } from "./hcl";
import { readSpacelift, SPACELIFT_HOOKS, spaceliftId } from "./spacelift";

/** A temporary repository, left for the OS to clear. */
function repo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "chant-spacelift-"));
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  return dir;
}

const CONFIG = `version: "1"
stack_defaults:
  runner_image: img:1
  before_init: [make init]
stacks:
  prod-network:
    project_root: ./envs/prod/
    environment: { A: "1" }
  app:
    runner_image: img:2
  odd: 3
`;
const ADMIN = `
resource "spacelift_stack" "net" {
  name         = "Prod Network"
  project_root = "old"
  autodeploy   = true
  labels       = ["prod"]
}
resource "spacelift_stack" "up" {
  name         = "Up"
  project_root = "../elsewhere"
}
resource "other_thing" "x" {}
`;

describe("readSpacelift", () => {
  test("a stack's settings: its entry, over the defaults, over its resource", () => {
    const r = readSpacelift(repo({ ".spacelift/config.yml": CONFIG, "admin/main.tf": ADMIN, ".terraform/x.tf": ADMIN }), { resources: true });
    expect(r.files).toEqual([".spacelift/config.yml", "admin/main.tf"]);
    expect(r.problems).toEqual([]);
    expect(r.stacks.map((s) => [s.id, s.key, s.dir])).toEqual([
      ["prod-network", "spacelift_stack.net", "envs/prod"],
      ["up", "spacelift_stack.up", undefined],
      ["app", "stacks.app", "."],
      ["odd", "stacks.odd", "."],
    ]);
    const [net, , app, odd] = r.stacks;
    expect(net!.settings.project_root).toEqual({ value: "./envs/prod/", key: "stacks.prod-network.project_root" });
    expect(net!.settings.runner_image).toEqual({ value: "img:1", key: "stack_defaults.runner_image" });
    expect(net!.settings.autodeploy).toEqual({ value: true, key: "spacelift_stack.net.autodeploy" });
    expect(net!.labels).toEqual(["prod"]);
    expect(app!.settings.runner_image!.key).toBe("stacks.app.runner_image");
    expect(app!.own).toEqual({ runner_image: "img:2" });
    expect(odd!.own).toEqual({});
    expect(r.defaults).toEqual({ runner_image: "img:1", before_init: ["make init"] });
  });

  test("without resources only the runtime config is read", () => {
    const r = readSpacelift(repo({ ".spacelift/config.yaml": CONFIG, "admin/main.tf": ADMIN }), { resources: false });
    expect(r.file).toBe(".spacelift/config.yaml");
    expect(r.resources).toEqual([]);
    expect(r.stacks.map((s) => s.id)).toEqual(["prod-network", "app", "odd"]);
  });

  test("a file it cannot read is a problem, and nothing throws", () => {
    const d = repo({ "bad.yml": "a: [", "list.yml": "- a", "empty.yml": "" });
    const of = (file: string) => readSpacelift(d, { file, resources: false });
    expect(of("gone.yml")).toMatchObject({ files: [], doc: {}, stacks: [], problems: [{ kind: "missing", message: "gone.yml is not in the repository" }] });
    expect(of("bad.yml")).toMatchObject({ files: ["bad.yml"], problems: [{ kind: "not-yaml" }] });
    expect(of("list.yml").problems).toEqual([{ file: "list.yml", kind: "not-a-map", message: "list.yml is not a map of settings" }]);
    expect(of("empty.yml").problems).toEqual([]);
    expect(readSpacelift(d, { resources: true })).toMatchObject({ files: [], problems: [] });
  });

  test("IDs and hook moments", () => {
    expect(spaceliftId("Prod Network (eu)")).toBe("prod-network-eu");
    expect(SPACELIFT_HOOKS.after_plan).toEqual({ side: "after", phase: "plan" });
    expect("before_destroy" in SPACELIFT_HOOKS && SPACELIFT_HOOKS.before_destroy).toBeUndefined();
  });
});

describe("the resource scanner", () => {
  test("values as written, past comments and heredocs", () => {
    const [r] = parseHcl(`
# a comment with "quotes" and { braces
resource "a_b" "c" {
  name  = "x \${var.y}" // trailing
  on    = true
  n     = -1.5
  list  = ["echo \\"hi\\"", a.b.id]
  count = var.on ? 1 : 0
  body  = file("p/x.rego")
  text  = <<-EOT
    two
    lines
  EOT
  nested "label" {
    k = { a = 1 }
  }
}`).blocks;
    expect(r!.labels).toEqual(["a_b", "c"]);
    expect(r!.body.attrs).toEqual({ name: "x ${var.y}", on: true, n: -1.5, list: ['echo "hi"', { ref: "a.b.id" }], count: { expr: "var.on ? 1 : 0" }, body: { file: "p/x.rego" }, text: "two\nlines\n" });
    expect(r!.body.blocks).toEqual([{ type: "nested", labels: ["label"], body: { attrs: { k: { expr: "{ a = 1 }" } }, blocks: [] } }]);
    expect(shown(r!.body.attrs.list)).toBe('["echo \\"hi\\"", a.b.id]');
  });

  test("files in order, by type prefix", () => {
    const d = repo({ "b/x.tf": 'resource "p_a" "two" {}', "a/x.tofu": 'resource "p_a" "one" {}\nresource "q" "no" {}', "node_modules/x.tf": 'resource "p_a" "three" {}' });
    expect(resourcesOf(d, "p_").map((r) => [r.file, r.name])).toEqual([["a/x.tofu", "one"], ["b/x.tf", "two"]]);
  });
});
