/**
 * Two pinned packages that supply one kind name (#5598).
 *
 * Every forge warden ships a kind named `forge-governance`. A workspace with
 * repositories on one forge and pipelines on another pins two wardens, and
 * each member names the package that reads it in `kindPackage`. The scratch
 * workspaces here hold two fixture packages laid out as installed packages
 * under `node_modules`, the way the other kinds tests fixture a pinned
 * package, in temp git repositories of their own.
 */

import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { cleanScratch, contract, declaration, repo } from "./__fixtures__/contract-repo";
import { runDeclarationChecks } from "./checks";
import { discover } from "./discover";
import { driftReadDocument, readWorkspaceDrift } from "./drift-cli";
import { workspaceGraph, type GraphDocument } from "./graph-cli";
import {
  BUILTIN_KINDS,
  createKindRegistry,
  isSharedNameTie,
  loadKindRegistry,
  reportedKindProblems,
  resolveKind,
  type MemberKind,
} from "./kinds";
import { listWorkspace } from "./ls";
import graphSchema from "./graph.schema.json";
import lsSchema from "./ls.schema.json";
import { workingTree } from "./tree";

afterAll(cleanScratch);

const GITHUB = "@acme/github-warden";
const ADO = "@acme/azure-devops-warden";

/** A fake chant that prints the reader project's config as one node, so a test sees which package's reader a member ran with. */
const MODULE_CHANT = `#!/bin/sh
[ "$1" = graph ] || { echo "Error: Unknown command: $1" >&2; exit 1; }
printf '{"version":1,"nodes":[{"id":"org","kind":"Org","lexicon":"gov","attrs":{"config":'
cat chant.config.json
printf '}}],"edges":[],"groups":{}}\\n'
`;

/**
 * A warden package supplying `forge-governance`. Both probes claim a
 * directory holding `governance.yml`; each kind has its own outputs, its own
 * member-file schema, and its own graph and drift readers.
 */
function warden(name: string, opts: { anyFile: string[]; outputs: string[]; required: string }): Record<string, string> {
  const at = `node_modules/${name}`;
  return {
    [`${at}/package.json`]: JSON.stringify({ name, version: "1.0.0", exports: { "./workspace-kinds": "./workspace-kinds.json" } }),
    [`${at}/graph.mjs`]: "export default () => ({ nodes: [], edges: [] });\n",
    // Reports one drifted repo, with the package's own name as the tool, so a test sees which reader ran.
    [`${at}/drift.mjs`]: `export default (input) => ({ lines: [{ type: "drift-record", member: input.member, engine: "warden", address: "repo.api", node: null, observedAt: input.observedAt, read: "live-read", status: "drifted", evidence: { tool: ${JSON.stringify(name)} } }] });\n`,
    [`${at}/governance.schema.json`]: JSON.stringify({ type: "object", required: [opts.required], properties: { [opts.required]: { type: "string" } } }),
    [`${at}/workspace-kinds.json`]: JSON.stringify({
      schema: 1,
      kinds: [
        {
          name: "forge-governance",
          description: `the governance policy ${name} reconciles`,
          precedence: 400,
          probe: { anyFile: opts.anyFile },
          outputs: opts.outputs,
          memberFile: { path: "governance.yml", schema: "governance.schema.json" },
          graph: { reader: "graph.mjs", config: { dir: "{dir}" } },
          drift: { reader: "drift.mjs", config: { dir: "{dir}" } },
        },
      ],
    }),
  };
}

const PINS = [
  { package: GITHUB, version: "1.0.0" },
  { package: ADO, version: "1.0.0" },
];

const MEMBERS = [
  { name: "github", dir: ".github", kind: "forge-governance", kindPackage: GITHUB },
  { name: "azure-devops", dir: "governance/ado", kind: "forge-governance", kindPackage: ADO },
];

/** A scratch workspace pinning both wardens. `members` replaces the two forge members. */
function workspace(members: unknown[] = MEMBERS, extra: Record<string, string | { text: string; mode: number }> = {}): string {
  return repo({
    "chant.workspace.json": declaration(members, { pins: PINS }),
    ".github/governance.yml": "org: acme\n",
    "governance/ado/governance.yml": "organization: acme\n",
    ".gitignore": "node_modules\n",
    "node_modules/.bin/chant": { text: MODULE_CHANT, mode: 0o755 },
    ...warden(GITHUB, { anyFile: ["governance.yml"], outputs: ["repos", "teams"], required: "org" }),
    ...warden(ADO, { anyFile: ["governance.yml", "azure-pipelines.yml"], outputs: ["repos", "pipelines"], required: "organization" }),
    ...extra,
  });
}

const errors = (report: Awaited<ReturnType<typeof runDeclarationChecks>>) => report.diagnostics.filter((d) => d.severity === "error").map((d) => `${d.ruleId}: ${d.message}`);

describe("the registry keeps every supplier of a shared kind name", () => {
  test("by name and package, and a member's kindPackage picks one: its probe, outputs, member file, graph and drift readers", () => {
    const root = workspace();
    const loaded = loadKindRegistry(PINS.map((p) => ({ ...p, path: null })), root);
    const { registry } = loaded;
    expect(registry.suppliers("forge-governance").map((k) => k.source)).toEqual([GITHUB, ADO]);
    expect(registry.get("forge-governance")).toBeUndefined();
    expect(registry.forMember({ kind: "forge-governance" })).toBeUndefined();
    expect(registry.names().filter((n) => n === "forge-governance")).toEqual(["forge-governance"]);
    // The clash is listed, and marked so that no caller reports it as a load failure.
    expect(loaded.shared.map((p) => p.message)).toEqual([`kind forge-governance is supplied by both ${GITHUB} and ${ADO}; a kind name has one source`]);
    expect(reportedKindProblems(loaded)).toEqual([]);

    for (const [pkg, outputs, required] of [
      [GITHUB, ["repos", "teams"], "org"],
      [ADO, ["repos", "pipelines"], "organization"],
    ] as const) {
      const kind = registry.forMember({ kind: "forge-governance", kindPackage: pkg })!;
      const dir = join(root, "node_modules", pkg);
      expect(kind.source).toBe(pkg);
      expect(kind.outputs).toEqual({ from: "declared", names: outputs });
      expect(kind.graph?.readerFile).toBe(join(dir, "graph.mjs"));
      expect(kind.drift?.readerFile).toBe(join(dir, "drift.mjs"));
      expect(kind.memberFile?.schemaFile).toBe(join(dir, "governance.schema.json"));
      expect(kind.memberFile?.validate?.({ [required]: "acme" })).toBe(true);
    }
    expect(registry.forMember({ kind: "forge-governance", kindPackage: GITHUB })!.probe).toEqual({ anyFile: ["governance.yml"] });
    expect(registry.forMember({ kind: "forge-governance", kindPackage: ADO })!.probe).toEqual({ anyFile: ["governance.yml", "azure-pipelines.yml"] });
    expect(registry.forMember({ kind: "forge-governance", kindPackage: "@acme/absent" })).toBeUndefined();
  });

  test("a name a package and the built-in kinds both supply keeps today's behaviour: the package's kind is refused", () => {
    const root = repo({
      "node_modules/@acme/shadow/package.json": JSON.stringify({ name: "@acme/shadow", version: "1.0.0", exports: { "./workspace-kinds": "./k.json" } }),
      "node_modules/@acme/shadow/k.json": JSON.stringify({ schema: 1, kinds: [{ name: "chant", description: "x", precedence: 400, probe: { anyFile: ["x"] } }] }),
    });
    const loaded = loadKindRegistry([{ package: "@acme/shadow", version: "1.0.0", path: null }], root);
    expect(loaded.problems.map((p) => p.message)).toEqual(["@acme/shadow: kind chant is built in and can't be supplied by a package"]);
    expect(loaded.shared).toEqual([]);
    expect(loaded.registry.suppliers("chant").map((k) => k.source)).toEqual(["builtin"]);
    expect(loaded.registry.forMember({ kind: "chant", kindPackage: "@acme/shadow" })).toBeUndefined();
    expect(() => createKindRegistry([{ ...BUILTIN_KINDS[0], source: "@acme/shadow" }])).toThrow(/registered twice/);
  });
});

describe("a directory no declaration names", () => {
  const kind = (source: string, anyFile: string[]): MemberKind => ({
    name: "forge-governance",
    description: "governance",
    precedence: 400,
    probe: { anyFile },
    shape: "member",
    outputs: { from: "declared", names: [] },
    source,
  });
  const registry = createKindRegistry([kind(GITHUB, ["governance.yml"]), kind(ADO, ["governance.yml", "azure-pipelines.yml"])]);

  test("whose files match the probes of two suppliers of one name is ambiguous, and is assigned no kind", () => {
    const root = repo({ "both/governance.yml": "", "ado/azure-pipelines.yml": "" });
    const tree = workingTree(root);
    const both = resolveKind(registry, tree, "both");
    expect(both.winner).toBeUndefined();
    expect(both.tie.map((k) => k.source)).toEqual([ADO, GITHUB]);
    expect(isSharedNameTie(both.tie)).toBe(true);
    expect(resolveKind(registry, tree, "ado").winner?.source).toBe(ADO);

    const found = discover(tree, { registry, packages: [], problems: [] }, "acme");
    expect(found.entries.map((e) => [e.dir, e.outcome, e.kind])).toEqual([
      ["ado", "member", "forge-governance"],
      ["both", "tie", null],
    ]);
    expect(found.entries[1].note).toBe(`kind forge-governance from ${ADO} and ${GITHUB} claims it; name its kind and kindPackage in a declaration to read it`);
    // The one supplier that claims a directory is named on the member it becomes.
    expect(JSON.parse(found.declaration).members).toEqual([{ name: "ado", dir: "ado", kind: "forge-governance", kindPackage: ADO }]);
  });
});

describe("chant workspace check with two wardens pinned", () => {
  test("passes with kindPackage on each member, each file checked against its own package's schema", async () => {
    const report = await runDeclarationChecks(workspace());
    expect(errors(report)).toEqual([]);
    expect(report.ok).toBe(true);
  });

  test("a member's file is checked against the schema of the package it names", async () => {
    const root = workspace([MEMBERS[0], { ...MEMBERS[1], kindPackage: GITHUB }]);
    const report = await runDeclarationChecks(root);
    expect(errors(report)).toEqual([expect.stringMatching(/^WSP012: member azure-devops's governance\.yml fails kind forge-governance's schema governance\.schema\.json: the file must have required property 'org'/)]);
  });

  test("a member of the shared name without kindPackage names both packages and the field, and nothing is picked", async () => {
    const root = workspace([MEMBERS[0], { name: "azure-devops", dir: "governance/ado", kind: "forge-governance" }]);
    const report = await runDeclarationChecks(root);
    expect(errors(report)).toEqual([
      `WSP003: member azure-devops has kind forge-governance, which ${GITHUB} and ${ADO} both supply; set kindPackage to the one that reads it, and chant picks neither until it is set`,
    ]);
    const ls = listWorkspace({ cwd: root });
    if ("error" in ls) throw new Error(ls.error.message);
    expect(ls.members.find((m) => m.name === "azure-devops")).toMatchObject({ kindPackage: null, readable: false, reason: { code: "unknown-kind" } });
  });

  test("a kindPackage that is not pinned, or that does not supply the kind, names the package", async () => {
    const root = workspace(
      [
        { ...MEMBERS[0], kindPackage: "@acme/gitlab-warden" },
        { ...MEMBERS[1], name: "docs", dir: "docs", kind: "other", because: "prose", kindPackage: ADO },
        MEMBERS[1],
      ],
      { "docs/README.md": "" },
    );
    const report = await runDeclarationChecks(root);
    expect(errors(report)).toEqual([
      `WSP003: member github names kindPackage @acme/gitlab-warden, which the workspace does not pin; pin it, or name one of ${GITHUB}, ${ADO}`,
      `WSP003: member docs names kindPackage ${ADO}, and kind other is built in, so no package supplies it; remove kindPackage`,
    ]);
  });

  test("a pinned kindPackage that does not supply the member's kind names it", async () => {
    // The declaration in the extra files replaces the default one, to pin a third package.
    const root = workspace(
      [],
      {
        "net/main.tf": "",
        "net2/main.tf": "",
        "node_modules/@acme/tf/package.json": JSON.stringify({ name: "@acme/tf", version: "1.0.0", exports: { "./workspace-kinds": "./k.json" } }),
        "node_modules/@acme/tf/k.json": JSON.stringify({ schema: 1, kinds: [{ name: "tf", description: "a root", precedence: 400, probe: { anyFile: ["*.tf"] } }] }),
        "chant.workspace.json": declaration(
          [
            { name: "net", dir: "net", kind: "tf", kindPackage: GITHUB },
            { name: "net2", dir: "net2", kind: "tf", kindPackage: "@acme/tf" },
          ],
          { pins: [...PINS, { package: "@acme/tf", version: "1.0.0" }] },
        ),
      },
    );
    const report = await runDeclarationChecks(root);
    expect(errors(report)).toEqual([`WSP003: member net names kindPackage ${GITHUB}, which does not supply kind tf; @acme/tf supplies it`]);
  });

  test("a member link to repos or teams resolves against the kind of the member it points at", async () => {
    const consumer = (output: string, member: string) => ({ name: "docs", dir: "docs", kind: "other", because: "prose", links: [{ member, output }] });
    const ok = await runDeclarationChecks(workspace([...MEMBERS, consumer("teams", "github")], { "docs/README.md": "" }));
    expect(errors(ok)).toEqual([]);
    expect(ok.links.find((l) => l.consumer === "docs")).toMatchObject({ producer: "github", output: "teams", status: "resolved" });

    // The Azure DevOps warden's kind exposes repos and pipelines, not teams.
    const bad = await runDeclarationChecks(workspace([...MEMBERS, consumer("teams", "azure-devops")], { "docs/README.md": "" }));
    expect(errors(bad)).toEqual([expect.stringMatching(/^WSP093: .*teams.*azure-devops/)]);
    const pipelines = await runDeclarationChecks(workspace([...MEMBERS, consumer("pipelines", "azure-devops")], { "docs/README.md": "" }));
    expect(errors(pipelines)).toEqual([]);
  });
});

describe("chant workspace ls --json", () => {
  test("carries the package that supplies each member's kind", () => {
    const root = workspace([...MEMBERS, { name: "docs", dir: "docs", kind: "other", because: "prose" }], { "docs/README.md": "" });
    const doc = listWorkspace({ cwd: root });
    contract(lsSchema).expectValid(doc);
    if ("error" in doc) throw new Error(doc.error.message);
    expect(doc.members.map((m) => [m.name, m.kindPackage, m.readable])).toEqual([
      ["github", GITHUB, true],
      ["azure-devops", ADO, true],
      ["docs", null, true],
    ]);
  });
});

describe("chant workspace graph", () => {
  test("draws both members' nodes, each read with the graph reader of the package it names", async () => {
    const root = workspace();
    const { doc, failed } = await workspaceGraph({ cwd: root });
    if ("error" in doc) throw new Error(doc.error.message);
    contract(graphSchema).expectValid(doc as GraphDocument);
    expect(failed).toBe(false);
    expect(doc.members.map((m) => [m.name, m.status])).toEqual([
      ["github", "composed"],
      ["azure-devops", "composed"],
    ]);
    expect(doc.nodes.map((n) => n.id).sort()).toEqual(["azure-devops/org", "github/org"]);
    const module = (id: string) => (doc.nodes.find((n) => n.id === id)!.attrs as { config: { graph: { reader: { module: string } } } }).config.graph.reader.module;
    expect(module("github/org")).toBe(join(root, "node_modules", GITHUB, "graph.mjs"));
    expect(module("azure-devops/org")).toBe(join(root, "node_modules", ADO, "graph.mjs"));
  });
});

describe("chant workspace drift --member", () => {
  test("runs the drift reader of the package each member names", async () => {
    const root = workspace();
    for (const [member, pkg] of [
      ["github", GITHUB],
      ["azure-devops", ADO],
    ] as const) {
      const answer = await readWorkspaceDrift({ cwd: root, member });
      if ("error" in answer) throw new Error(`${answer.error.code}: ${answer.error.message}`);
      expect(driftReadDocument(member, answer).records.map((r) => [r.member, r.address, r.status, r.evidence.tool])).toEqual([[member, "repo.api", "drifted", pkg]]);
    }
  });
});
