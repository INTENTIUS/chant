import { build, type BuildFailure, type Message } from "esbuild";
import { afterEach, describe, expect, it } from "vitest";
import { createResource } from "../runtime";
import { Op, phase, shell } from "../op/builders";
import { params, setBuildParams } from "../params";
import { applyBuildParams, projectGraph, unavailableImports, type ProjectModule } from "./index";

const Bucket = createResource("Test::Bucket", "test", { Arn: "Arn" }) as unknown as new (props: Record<string, unknown>) => Record<string, unknown>;

const graph = (modules: ProjectModule[], config: Record<string, unknown> = {}, rest: object = {}) =>
  projectGraph({ modules, projectRoot: "/p", config, lexicons: [], ...rest });

afterEach(() => setBuildParams({}));

describe("projectGraph", () => {
  it("draws resources and the references between them, with sources relative to the project", () => {
    const data = new Bucket({ Name: "data" });
    const { ir, warnings } = graph([{ file: "src/a.ts", exports: { data } }, { file: "src/b.ts", exports: { copy: new Bucket({ Source: data.Arn }) } }]);
    expect(ir.version).toBe(1);
    expect(ir.nodes.map((n) => [n.id, n.sourceLoc?.file])).toEqual([["copy", "src/b.ts"], ["data", "src/a.ts"]]);
    expect(ir.edges).toMatchObject([{ from: "copy", to: "data" }]);
    expect(warnings).toEqual([]);
  });

  it("joins the Ops of a module flagged `op` and nothing else it exports", () => {
    const deploy = Op({ name: "deploy", overview: "x", phases: [phase("Run", [shell("true")])] });
    const { ir, warnings } = graph([
      { file: "ops/deploy.op.ts", exports: { default: deploy, stray: new Bucket({}) }, op: true },
      { file: "ops/none.op.ts", exports: {}, op: true },
    ]);
    expect(ir.nodes.map((n) => [n.id, n.kind])).toEqual([["deploy", "Chant::Op"]]);
    expect(warnings).toEqual([expect.stringContaining("/p/ops/none.op.ts: exports no Op")]);
  });

  it("throws what stops `chant graph`", () => {
    expect(() => graph([{ file: "src/a.ts", exports: { x: new Bucket({}) } }, { file: "src/b.ts", exports: { x: new Bucket({}) } }])).toThrow('Duplicate export name "x"');
  });

  it("says what a config names that is not read here", () => {
    const { warnings } = graph([], { terraform: { roots: { app: { dir: "app" } } }, k8s: { kustomize: { roots: [] } } });
    expect(warnings).toEqual([expect.stringContaining("terraform.roots")]);
  });

  it("calls the lexicons' hooks, and a hook that throws costs a warning", () => {
    const lexicons = [
      { name: "one", graphMeta: () => ({ seen: true }) },
      { name: "two", graphEdges: () => { throw new Error("no"); } },
    ];
    const { ir, warnings } = graph([{ file: "a.ts", exports: { a: new Bucket({}) } }], {}, { lexicons });
    expect(ir.meta).toEqual({ seen: true });
    expect(warnings).toEqual([expect.stringContaining("the two lexicon's graphEdges failed (no)")]);
  });

  it("keeps nothing from one call to the next", () => {
    graph([{ file: "a.ts", exports: { a: new Bucket({}) } }]);
    expect(graph([{ file: "b.ts", exports: { b: new Bucket({}) } }]).ir.nodes.map((n) => n.id)).toEqual(["b"]);
  });
});

describe("applyBuildParams", () => {
  it("sets the declared defaults, and drops what an earlier read set", () => {
    setBuildParams({ old: 1 });
    applyBuildParams({ buildParams: { region: { type: "string", default: "eu-west-1" }, arn: { type: "string", required: false } } });
    expect(params).toEqual({ region: "eu-west-1" });
  });

  it("throws for a required parameter with no default", () => {
    expect(() => applyBuildParams({ buildParams: { region: { type: "string" } } })).toThrow('build parameter "region" has no value');
  });

  it("is missed when it was not called", () => {
    expect(graph([], { buildParams: { region: { type: "string", default: "x" } } }).warnings).toEqual([expect.stringContaining("applyBuildParams")]);
  });
});

describe("unavailableImports", () => {
  const messages = async (source: string): Promise<Message[]> => {
    const options = { stdin: { contents: source, resolveDir: import.meta.dirname, loader: "ts" as const, sourcefile: "infra.ts" }, bundle: true, write: false, platform: "browser" as const, logLevel: "silent" as const };
    return build(options).then((r) => r.warnings, (e: BuildFailure) => e.errors);
  };

  it("names each import an authoring entry lacks", async () => {
    expect(unavailableImports(await messages(`import { Composite, lintCommand } from "../authoring"; console.log(Composite, lintCommand);`))).toEqual([
      expect.stringMatching(/^lintCommand is not available in a page: .*infra\.ts:1\)$/),
    ]);
    expect(unavailableImports(await messages(`import * as chant from "../authoring"; console.log(chant.lintCommand);`))).toEqual([expect.stringMatching(/^lintCommand is not available in a page/)]);
  });

  it("leaves other messages alone", async () => {
    expect(unavailableImports(await messages(`import { nothing } from "../params"; console.log(nothing);`))).toEqual([]);
  });
});
