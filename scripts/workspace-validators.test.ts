/**
 * packages/core/src/workspace/schema-validators.data.ts is what
 * scripts/workspace-validators.ts writes, and gives the answers and the error
 * objects of the schemas compiled at run time, which the command validates
 * with. The refusals' wording is made from those objects.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseDeclaration, readerVersion, WorkspaceReadError } from "../packages/core/src/workspace/declaration";
import { parseDeclarationWith, type DeclarationHost, type DeclarationValidate } from "../packages/core/src/workspace/declaration-core";
import declarationSchema from "../packages/core/src/workspace/declaration.schema.json";
import { parseKindData } from "../packages/core/src/workspace/kinds";
import { parseKindDataWith, type KindDataValidate } from "../packages/core/src/workspace/kinds-core";
import * as precompiled from "../packages/core/src/workspace/schema-validators.data";
import kindsSchema from "../packages/core/src/workspace/workspace-kinds.schema.json";
import { VALIDATORS_FILE, validatorsAgainst } from "./workspace-validators";

const root = join(import.meta.dirname, "..");
const { default: Ajv } = createRequire(join(root, "packages/core/package.json"))("ajv/dist/2020") as { default: new (opts: object) => { compile(s: object): DeclarationValidate } };
const compile = (schema: object) => new Ajv({ allErrors: true, strict: true }).compile(schema);

type Json = unknown;
type Schema = Record<string, Json>;

const tracked = execFileSync("git", ["ls-files", "--", "*chant.workspace.json", "*workspace-kinds.json"], { cwd: root, encoding: "utf-8" }).split("\n").filter(Boolean);
const docs = (name: string): Json[] => tracked.filter((f) => f.endsWith(name)).map((f) => JSON.parse(readFileSync(join(root, f), "utf-8")) as Json);

const STRINGS = ["a", "a/b", "1.0.0", "@acme/kinds", "https://example.com/x", "1".repeat(40), "2026-01-02", "", "Bad Name", "../up", "*", "30m", "😀"];

/** A value that follows `schema`, every property set; `seed` picks the branch, the enum value and the string. */
function sample(schema: Json, whole: Schema, seed: number, depth = 0): Json {
  if (typeof schema !== "object" || schema === null || depth > 12) return seed % 2 ? "a" : null;
  const s = schema as Schema;
  if (typeof s.$ref === "string") return sample((whole.$defs as Schema)[s.$ref.replace("#/$defs/", "")], whole, seed, depth + 1);
  if ("const" in s) return s.const;
  const pick = (list: Json) => (list as Json[])[seed % (list as Json[]).length];
  if (s.enum) return pick(s.enum);
  const branch = s.oneOf ?? s.anyOf;
  const from = branch ? sample(pick(branch), whole, seed, depth + 1) : undefined;
  if (s.properties) {
    const own = Object.fromEntries(Object.entries(s.properties as Schema).map(([k, v], i) => [k, sample(v, whole, seed + (seed > 3 ? i : 0), depth + 1)]));
    return typeof from === "object" && from !== null && !Array.isArray(from) ? { ...own, ...from } : own;
  }
  if (branch) return from;
  const type = Array.isArray(s.type) ? pick(s.type) : s.type;
  if (type === "array") return [sample(s.items, whole, seed, depth + 1), sample(s.items, whole, seed + 1, depth + 1)];
  if (type === "object") return { a: sample(s.additionalProperties, whole, seed, depth + 1) };
  if (type === "integer" || type === "number") return [0, 1, 8080, -1, 1.5][seed % 5];
  if (type === "boolean") return seed % 2 === 0;
  if (type === "null") return null;
  return STRINGS[seed % STRINGS.length];
}

/** `doc` with one place changed: dropped, of another type, empty, repeated, or with a key no schema has. */
function* changed(doc: Json, put: (v: Json) => Json = (v) => v): Generator<Json> {
  for (const v of [null, 7, "", "Bad Name", [], {}, true]) yield put(v);
  if (Array.isArray(doc)) {
    if (doc.length) yield put([...doc, doc[0]]);
    // The first entries of a long list stand for the rest.
    for (const [i, v] of doc.slice(0, 4).entries()) yield* changed(v, (x) => put(doc.map((o, j) => (j === i ? x : o))));
  } else if (typeof doc === "object" && doc !== null) {
    yield put({ ...doc, "no-such-key": 1 });
    for (const [k, v] of Object.entries(doc)) {
      yield put(Object.fromEntries(Object.entries(doc).filter(([o]) => o !== k)));
      yield* changed(v, (x) => put({ ...doc, [k]: x }));
    }
  }
}

/** Every tracked document and sample, then a spread of the changes to each. */
function corpus(schema: Schema, name: string): Json[] {
  const whole = [...docs(name), ...Array.from({ length: 40 }, (_, seed) => sample(schema, schema, seed))];
  return whole.flatMap((doc) => {
    const all = [...changed(doc)];
    const step = Math.max(1, Math.ceil(all.length / 150));
    return [doc, ...all.filter((_, i) => i % step === 0)];
  });
}

const answer = (validate: DeclarationValidate | KindDataValidate, doc: Json) => ({ ok: validate(doc), errors: validate.errors ?? null });

function refusal(read: () => unknown): unknown {
  try {
    read();
    return "read";
  } catch (err) {
    if (!(err instanceof WorkspaceReadError)) throw err;
    return { code: err.code, message: err.message, location: err.location };
  }
}

describe("the precompiled workspace validators", () => {
  it("are what scripts/workspace-validators.ts writes from the schemas", () => {
    const { want, have } = validatorsAgainst(root);
    // Not toBe: a diff of the module's 15,000 lines helps nobody.
    expect(want === have, `${VALIDATORS_FILE} is stale; run npx tsx scripts/workspace-validators.ts`).toBe(true);
  });

  for (const [name, schema, file] of [["validateDeclaration", declarationSchema, "chant.workspace.json"], ["validateKindData", kindsSchema, "workspace-kinds.json"]] as const) {
    it(`${name} gives the answers and errors of the schema compiled at run time`, () => {
      const compiled = compile(schema);
      const cases = corpus(schema as unknown as Schema, file);
      const keywords = new Set<string>();
      let valid = 0;
      for (const doc of cases) {
        const want = answer(compiled, doc);
        if (want.ok) valid++;
        for (const e of want.errors ?? []) keywords.add((e as unknown as { keyword: string }).keyword);
        expect(answer(precompiled[name] as DeclarationValidate, doc)).toEqual(want);
      }
      expect(valid).toBeGreaterThan(5);
      expect(cases.length - valid).toBeGreaterThan(500);
      // The two rules ajv answers with a runtime helper are among them.
      expect([...keywords]).toEqual(expect.arrayContaining(["required", "type", "pattern", "additionalProperties", "uniqueItems", "minLength", "oneOf"]));
    }, 120_000);
  }

  it("give the command's refusals, word for word", () => {
    const chant = readerVersion();
    const host: DeclarationHost = { reader: chant, validate: precompiled.validateDeclaration as DeclarationValidate };
    const runtime: DeclarationHost = { reader: chant, validate: compile(declarationSchema) };
    const base = { name: "acme", schema: 1, members: [{ name: "net", dir: "infra/net", kind: "terraform" }] };
    let refused = 0;
    for (const doc of [base, ...changed(base)]) {
      const text = JSON.stringify(doc, null, 2);
      const page = refusal(() => parseDeclarationWith(host, text, "chant.workspace.json"));
      expect(page).toEqual(refusal(() => parseDeclarationWith(runtime, text, "chant.workspace.json")));
      expect(page).toEqual(refusal(() => parseDeclaration(text, "chant.workspace.json")));
      if (page !== "read") refused++;
    }
    expect(refused).toBeGreaterThan(20);

    for (const doc of corpus(kindsSchema as unknown as Schema, "workspace-kinds.json").slice(0, 600)) {
      const text = JSON.stringify(doc);
      expect(parseKindDataWith(precompiled.validateKindData as KindDataValidate, text, "p").problems).toEqual(parseKindData(text, "p").problems);
    }
  }, 120_000);
});
