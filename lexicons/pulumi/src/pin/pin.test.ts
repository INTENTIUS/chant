/** Package pins, one manifest per kind: what is read, the edit's exact bytes, the ranges it refuses and the lock command. */
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { editPackagePin, manifestPins, packageConsumers, relock, type PinExec } from "./index";

const PACKAGE_JSON = `{
  "name": "orders",
  "dependencies": {
    "@acme/bucket":   "1.2.0",
    "@pulumi/pulumi": "^3.0.0",
    "local": "file:../local"
  },
  "devDependencies": { "@acme/bucket-testing": "1.2.0" }
}
`;
const REQUIREMENTS = `# pins
-r base.txt
acme-bucket==1.2.0
Acme_Cache[redis] == 1.2.0 ; python_version > "3.9"  # ours
pulumi>=3.0,<4
hashed==1.2.0 --hash=sha256:aa
bare
`;
const PYPROJECT = `[project]
name = "orders"
dependencies = [
  "acme-bucket==1.2.0",  # ours
  'acme_cache[redis]==1.2.0; python_version > "3.9"',
  "pulumi>=3,<4",
]

[project.optional-dependencies]
dev = ["acme-bucket==1.2.0"]
`;
const POETRY = `[tool.poetry.dependencies]
python = "^3.11"
acme-bucket = "1.2.0"
acme-cache = { version = "1.2.0", extras = ["redis"] }
pulumi = "^3.0"

[tool.poetry.group.dev.dependencies]
acme-lint = "==1.2.0"
`;
const GO_MOD = `module example.com/orders

go 1.22

require example.com/acme/bucket v1.2.0 // ours

require (
	example.com/acme/cache/v2 v2.1.0
	example.com/acme/forked v1.0.0 // indirect
)

replace example.com/acme/forked => ../forked
`;
const PULUMI = `name: orders
runtime: yaml
packages:
  # the app's component
  bucket:
    source: "github.com/acme/bucket"
    version: "1.2.0" # moved by a rollout
  cache: github.com/acme/cache@v0.1.0
  loose:
    source: github.com/acme/loose
resources:
  app:
    type: bucket:index:Bucket
    properties:
      version: "1.2.0"
`;

const brief = (text: string, file: string) => manifestPins(text, file).map((p) => [p.pkg, p.version]);
/** The lines an edit changed, old and new. */
function change(text: string, file: string, pkg: string, to: string): [string, string][] {
  const got = editPackagePin(text, file, pkg, to);
  if (got.outcome !== "moved") throw new Error(JSON.stringify(got));
  const before = text.split("\n");
  const after = got.text.split("\n");
  expect(after).toHaveLength(before.length);
  return before.flatMap((l, i) => (l === after[i] ? [] : [[l.trim(), after[i]!.trim()] as [string, string]]));
}
const reason = (text: string, file: string, pkg: string, to = "1.3.0") => {
  const got = editPackagePin(text, file, pkg, to);
  return got.outcome === "refused" ? got.reason : got.outcome;
};

describe("package.json", () => {
  test("reads exact pins and says why a range or a path is none", () => {
    expect(manifestPins(PACKAGE_JSON, "live/a/package.json")).toEqual([
      { pkg: "@acme/bucket", written: "1.2.0", version: "1.2.0" },
      { pkg: "@pulumi/pulumi", written: "^3.0.0", version: null, unpinned: '"^3.0.0" is not one exact version' },
      { pkg: "local", written: "file:../local", version: null, unpinned: '"file:../local" is not one exact version' },
      { pkg: "@acme/bucket-testing", written: "1.2.0", version: "1.2.0" },
    ]);
  });
  test("moves one package and refuses a range", () => {
    expect(change(PACKAGE_JSON, "package.json", "@acme/bucket", "1.3.0")).toEqual([['"@acme/bucket":   "1.2.0",', '"@acme/bucket":   "1.3.0",']]);
    expect(reason(PACKAGE_JSON, "package.json", "@pulumi/pulumi", "3.1.0")).toBe('@pulumi/pulumi: "^3.0.0" is not one exact version');
  });
  test("refuses a file that names the pin in a place the edit does not own", () => {
    expect(reason(`{"dependencies":{"a":"1.2.0"},"overrides":{"a":"1.2.0"}}`, "package.json", "a")).toMatch(/cannot change on its own/);
  });
});

describe("Python", () => {
  test("requirements.txt", () => {
    expect(brief(REQUIREMENTS, "requirements.txt")).toEqual([["acme-bucket", "1.2.0"], ["Acme_Cache", "1.2.0"], ["pulumi", null], ["hashed", null], ["bare", null]]);
    expect(change(REQUIREMENTS, "requirements.txt", "acme-cache", "1.3.0")).toEqual([['Acme_Cache[redis] == 1.2.0 ; python_version > "3.9"  # ours', 'Acme_Cache[redis] == 1.3.0 ; python_version > "3.9"  # ours']]);
    expect(reason(REQUIREMENTS, "requirements.txt", "pulumi")).toBe('pulumi: ">=3.0,<4" is not one exact version');
    expect(reason(REQUIREMENTS, "requirements.txt", "hashed")).toMatch(/hashes/);
    expect(reason(REQUIREMENTS, "requirements.txt", "bare")).toBe("bare: it names no version");
  });
  test("pyproject.toml, as PEP 621 writes it", () => {
    expect(brief(PYPROJECT, "pyproject.toml")).toEqual([["acme-bucket", "1.2.0"], ["acme_cache", "1.2.0"], ["pulumi", null], ["acme-bucket", "1.2.0"]]);
    expect(change(PYPROJECT, "pyproject.toml", "acme-bucket", "1.3.0")).toEqual([
      ['"acme-bucket==1.2.0",  # ours', '"acme-bucket==1.3.0",  # ours'],
      ['dev = ["acme-bucket==1.2.0"]', 'dev = ["acme-bucket==1.3.0"]'],
    ]);
    expect(change(PYPROJECT, "pyproject.toml", "acme-cache", "1.3.0")).toEqual([[`'acme_cache[redis]==1.2.0; python_version > "3.9"',`, `'acme_cache[redis]==1.3.0; python_version > "3.9"',`]]);
  });
  test("pyproject.toml, as Poetry writes it", () => {
    expect(brief(POETRY, "pyproject.toml")).toEqual([["acme-bucket", "1.2.0"], ["acme-cache", "1.2.0"], ["pulumi", null], ["acme-lint", "1.2.0"]]);
    expect(change(POETRY, "pyproject.toml", "acme-bucket", "1.3.0")).toEqual([['acme-bucket = "1.2.0"', 'acme-bucket = "1.3.0"']]);
    expect(change(POETRY, "pyproject.toml", "acme-cache", "1.3.0")).toEqual([['acme-cache = { version = "1.2.0", extras = ["redis"] }', 'acme-cache = { version = "1.3.0", extras = ["redis"] }']]);
    expect(change(POETRY, "pyproject.toml", "acme-lint", "1.3.0")).toEqual([['acme-lint = "==1.2.0"', 'acme-lint = "==1.3.0"']]);
    expect(reason(POETRY, "pyproject.toml", "pulumi")).toBe('pulumi: "^3.0" is not one exact version');
  });
});

describe("go.mod", () => {
  test("moves a require, and refuses a replaced module and another major version", () => {
    expect(brief(GO_MOD, "go.mod")).toEqual([["example.com/acme/bucket", "1.2.0"], ["example.com/acme/cache/v2", "2.1.0"], ["example.com/acme/forked", null]]);
    expect(change(GO_MOD, "go.mod", "example.com/acme/bucket", "1.3.0")).toEqual([["require example.com/acme/bucket v1.2.0 // ours", "require example.com/acme/bucket v1.3.0 // ours"]]);
    expect(change(GO_MOD, "go.mod", "example.com/acme/cache/v2", "v2.2.0")).toEqual([["example.com/acme/cache/v2 v2.1.0", "example.com/acme/cache/v2 v2.2.0"]]);
    expect(reason(GO_MOD, "go.mod", "example.com/acme/bucket", "2.0.0")).toMatch(/path of its own/);
    expect(reason(GO_MOD, "go.mod", "example.com/acme/cache/v2", "3.0.0")).toMatch(/path for v2/);
    expect(reason(GO_MOD, "go.mod", "example.com/acme/forked")).toMatch(/replace directive/);
  });
});

describe("Pulumi.yaml", () => {
  test("moves a package by its source or its key, in either spelling", () => {
    expect(brief(PULUMI, "Pulumi.yaml")).toEqual([["github.com/acme/bucket", "1.2.0"], ["github.com/acme/cache", "0.1.0"], ["github.com/acme/loose", null]]);
    const want = [['version: "1.2.0" # moved by a rollout', 'version: "1.3.0" # moved by a rollout']];
    expect(change(PULUMI, "Pulumi.yaml", "github.com/acme/bucket", "1.3.0")).toEqual(want);
    expect(change(PULUMI, "Pulumi.yaml", "bucket", "1.3.0")).toEqual(want);
    expect(change(PULUMI, "Pulumi.yaml", "cache", "0.2.0")).toEqual([["cache: github.com/acme/cache@v0.1.0", "cache: github.com/acme/cache@v0.2.0"]]);
    expect(reason(PULUMI, "Pulumi.yaml", "loose")).toBe("github.com/acme/loose: it names no version");
  });
});

test("a version that is a range, a package that is not named and one already there", () => {
  expect(reason(PACKAGE_JSON, "package.json", "@acme/bucket", "^1.3.0")).toBe('"^1.3.0" is not one exact version');
  expect(reason(PACKAGE_JSON, "package.json", "nothing")).toBe("unchanged");
  expect(reason(PACKAGE_JSON, "package.json", "@acme/bucket", "1.2.0")).toBe("unchanged");
  expect(reason("{", "package.json", "a")).toMatch(/does not parse/);
});

/** A directory with `files` in it. */
function tree(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "chant-pin-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

test("packageConsumers lists each project's packages with the file and the kind", () => {
  const repo = tree({ "live/a/package.json": PACKAGE_JSON, "live/a/Pulumi.yaml": "name: a\nruntime: nodejs\n", "live/b/Pulumi.yaml": PULUMI });
  expect(packageConsumers(repo, ["live/a", "live/b", "live/none"]).filter((c) => c.version !== null).map((c) => [c.project, c.file, c.kind, c.pkg, c.version])).toEqual([
    ["live/a", "live/a/package.json", "npm", "@acme/bucket", "1.2.0"],
    ["live/a", "live/a/package.json", "npm", "@acme/bucket-testing", "1.2.0"],
    ["live/b", "live/b/Pulumi.yaml", "pulumi", "github.com/acme/bucket", "1.2.0"],
    ["live/b", "live/b/Pulumi.yaml", "pulumi", "github.com/acme/cache", "0.1.0"],
  ]);
  expect(() => packageConsumers(tree({ "x/package.json": "{" }), ["x"])).toThrow(/x\/package\.json does not parse/);
});

test("relock runs the command of the lock file that is there, in its directory", () => {
  const ran: [string, string][] = [];
  const exec: PinExec = (argv, cwd) => {
    ran.push([argv.join(" "), cwd]);
    return { status: 0, output: "" };
  };
  const at = (files: Record<string, string>) => tree(files);
  const npm = at({ "package-lock.json": "{}" });
  expect(relock(npm, "npm", exec)).toMatchObject({ file: join(npm, "package-lock.json") });
  relock(at({ "yarn.lock": "# yarn lockfile v1\n" }), "npm", exec);
  relock(at({ "yarn.lock": "__metadata:\n  version: 8\n" }), "npm", exec);
  relock(at({ "poetry.lock": "# This file is automatically @generated by Poetry 1.8.2 and should not be changed by hand.\n" }), "pypi", exec);
  relock(at({ "poetry.lock": "# This file is automatically @generated by Poetry 2.1.0 and should not be changed by hand.\n" }), "pypi", exec);
  relock(at({ "go.sum": "" }), "go", exec);
  const shared = at({ "pnpm-lock.yaml": "", "live/a/package.json": "{}" });
  relock(join(shared, "live/a"), "npm", exec, { root: shared });
  expect(ran.map((r) => r[0])).toEqual([
    "npm install --package-lock-only --ignore-scripts --no-audit --no-fund",
    "yarn install --ignore-scripts --non-interactive",
    "yarn install --mode=update-lockfile",
    "poetry lock --no-update",
    "poetry lock",
    "go mod tidy",
    "pnpm install --lockfile-only --ignore-scripts",
  ]);
  expect(ran.at(-1)![1]).toBe(shared);
  // No lock file, or a lock file outside the root: nothing runs.
  expect(relock(join(shared, "live/a"), "npm", exec)).toEqual({});
  expect(relock(npm, "pulumi", exec)).toEqual({});
  expect(ran).toHaveLength(7);
  expect(() => relock(npm, "npm", () => ({ status: 1, output: "x\nno such version\n" }))).toThrow(/npm install .* failed in .*no such version/);
});
