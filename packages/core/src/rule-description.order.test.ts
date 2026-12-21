import { describe, expect, test } from "vitest";
import { describeRule, evaluate, jsonScope, runTemplateOutputs, type RuleDescription, type TemplateFace, type TemplateOutput, type TemplateReader } from "./rule-description";

/** `{ Ref: name }` anywhere in a value names a resource, in the order met. */
const names = (v: unknown, out: string[] = []): string[] => {
  if (Array.isArray(v)) v.forEach((x) => names(x, out));
  else if (v && typeof v === "object") {
    const r = (v as Record<string, unknown>).Ref;
    if (typeof r === "string" && !out.includes(r)) out.push(r);
    Object.values(v).forEach((x) => names(x, out));
  }
  return out;
};
const reader: TemplateReader = {
  isExpression: () => false,
  refersTo: (value, target, unique) => names(value).includes(target.name) && (!unique || names(value).length === 1),
  child: () => false,
  references: (value) => names(value),
};
const output = (resources: Array<[string, string, unknown]>): TemplateOutput => ({ name: "out", resources: resources.map(([type, name, root]) => ({ type, name, root })) });
const face = (f: Partial<TemplateFace>): TemplateFace => ({ id: "ZZZ001", description: "d", level: "warning", unknown: "pass", message: "{name}", resources: [], ...f });
const run = (d: RuleDescription, o: TemplateOutput) => runTemplateOutputs(d, d.faces.cloudformation!, [o], reader);

describe("count", () => {
  test("counts the elements where `where` holds; settled when the unknowns cannot change the answer", () => {
    const s = jsonScope({ xs: [{ v: 1 }, { v: 2 }, { v: { Ref: "P" } }] }, { attrs: { xs: { list: "xs", attrs: { v: "v" } } } }, (v) => typeof v === "object" && v !== null && "Ref" in v);
    expect(evaluate({ count: "xs", op: "equals", value: 3 }, s).state).toBe("true");
    expect(evaluate({ count: "xs", where: { attr: "v", op: "greater_than", value: 0 }, op: "greater_than_or_equal", value: 2 }, s).state).toBe("true");
    expect(evaluate({ count: "xs", where: { attr: "v", op: "greater_than", value: 0 }, op: "equals", value: 2 }, s).state).toBe("unknown");
    expect(evaluate({ count: "xs", where: { attr: "v", op: "greater_than", value: 5 }, op: "equals", value: 0 }, s).state).toBe("unknown");
    expect(evaluate({ count: "xs", where: { attr: "v", op: "equals", value: 9 }, op: "less_than", value: 2 }, s).state).toBe("true");
  });
});

describe("references, through, refersFrom by the first attribute set", () => {
  test("references: each name once in the order met, a name no resource has included, across a relation's resources", () => {
    const d = describeRule({
      key: "test/references",
      cloud: "aws",
      require: { count: "named", op: "less_than", value: 2 },
      faces: {
        cloudformation: face({
          resources: [
            {
              type: "T",
              attrs: { links: { related: ["L"], by: { refersFrom: "table" }, attrs: { table: "Table", att: "Att" } }, named: { references: "att", of: "links", attrs: { n: "" } } },
            },
          ],
          message: (m) => `${m.name}: ${m.related!("named").map((r) => r.name).join(",")}`,
        }),
      },
    });
    const found = run(
      d,
      output([
        ["T", "t", {}],
        ["L", "l1", { Table: { Ref: "t" }, Att: [{ Ref: "Param" }, { Ref: "a" }] }],
        ["L", "l2", { Table: { Ref: "t" }, Att: { Ref: "a" } }],
        ["T", "u", {}],
        ["L", "l3", { Table: { Ref: "u" }, Att: { Ref: "a" } }],
      ]),
    );
    expect(found.map((f) => f.message)).toEqual(["t: Param,a"]);
  });

  test("through: the resources each hop names, in path order, each once; item names the one judged", () => {
    const d = describeRule({
      key: "test/through",
      cloud: "aws",
      each: "tables",
      require: { attr: "ok", op: "is_true" },
      faces: {
        cloudformation: face({
          resources: [
            {
              type: "S",
              attrs: {
                links: { related: ["A"], by: { refersFrom: "subnet" }, attrs: { subnet: "Subnet", table: "Table" } },
                tables: { related: ["RT"], through: "links", by: { refersTo: "table" }, attrs: { ok: "Ok" } },
              },
            },
          ],
          message: (m) => `${m.name}/${m.item!.name}`,
        }),
      },
    });
    const found = run(
      d,
      output([
        ["RT", "r1", {}],
        ["RT", "r2", {}],
        ["RT", "r3", { Ok: true }],
        ["S", "s", {}],
        ["A", "a1", { Subnet: { Ref: "s" }, Table: [{ Ref: "r2" }, { Ref: "gone" }, { Ref: "r1" }] }],
        ["A", "a2", { Subnet: { Ref: "s" }, Table: [{ Ref: "r1" }, { Ref: "r3" }] }],
      ]),
    );
    expect(found.map((f) => f.message)).toEqual(["s/r2", "s/r1"]);
  });

  test("refersFrom a list reads the first attribute set; unique wants that one name only", () => {
    const d = describeRule({
      key: "test/first-set",
      cloud: "aws",
      require: { count: "links", op: "equals", value: 0 },
      faces: {
        cloudformation: face({ resources: [{ type: "G", attrs: { links: { related: ["C"], by: { refersFrom: ["a", "b"], unique: true }, attrs: { a: "A", b: "B" } } } }] }),
      },
    });
    const found = run(
      d,
      output([
        ["G", "g", {}],
        ["G", "h", {}],
        ["C", "c1", { A: "literal", B: { Ref: "g" } }],
        ["C", "c2", { B: { Ref: "h" } }],
        ["C", "c3", { A: [{ Ref: "g" }, { Ref: "h" }] }],
      ]),
    );
    expect(found.map((f) => f.entity)).toEqual(["h"]);
  });

  test("the subject is related to itself only by refersTo", () => {
    const d = describeRule({
      key: "test/self",
      cloud: "aws",
      require: { some: "target" },
      faces: { cloudformation: face({ resources: [{ type: "R", attrs: { to: "To", target: { related: "*", by: { refersTo: "to" }, attrs: {} } } }] }) },
    });
    expect(run(d, output([["R", "r", { To: { Ref: "r" } }]]))).toEqual([]);
  });
});

describe("order and grouped", () => {
  const linked = (extra: Partial<TemplateFace> = {}): RuleDescription =>
    describeRule({
      key: "test/order",
      cloud: "aws",
      require: { attr: "ok", op: "is_true" },
      faces: { cloudformation: face({ resources: [{ type: "G", attrs: { ok: "Ok", links: { related: ["C"], by: { refersFrom: "g" }, attrs: { g: "G" } } } }], order: "links", ...extra }) },
    });

  test("findings follow the first resource of the relation that names the subject, then the subject's place among its names; unnamed subjects last", () => {
    const found = run(
      linked(),
      output([
        ["G", "a", {}],
        ["G", "b", {}],
        ["G", "c", {}],
        ["G", "d", {}],
        ["C", "x", { G: [{ Ref: "c" }, { Ref: "b" }] }],
        ["C", "y", { G: { Ref: "a" } }],
      ]),
    );
    expect(found.map((f) => f.entity)).toEqual(["c", "b", "a", "d"]);
  });

  test("grouped: every finding of the description, then every finding of each part", () => {
    const part: RuleDescription = {
      key: "test/grouped/part",
      cloud: "aws",
      require: { attr: "ok", op: "is_true" },
      faces: { cloudformation: face({ resources: [{ type: "P", attrs: { ok: "Ok" } }], message: "part {name}" }) },
    };
    const base = (grouped: boolean) =>
      describeRule({
        key: "test/grouped",
        cloud: "aws",
        require: { attr: "ok", op: "is_true" },
        faces: { cloudformation: face({ resources: [{ type: "G", attrs: { ok: "Ok" } }], grouped }) },
        parts: [part],
      });
    const o = output([
      ["P", "p1", {}],
      ["G", "g1", {}],
      ["P", "p2", {}],
    ]);
    expect(run(base(false), o).map((f) => f.message)).toEqual(["part p1", "g1", "part p2"]);
    expect(run(base(true), o).map((f) => f.message)).toEqual(["g1", "part p1", "part p2"]);
  });

  test("order names a refersFrom relation; through takes one refersTo; references name a path", () => {
    expect(() => linked({ order: "ok" })).toThrow(/orders by "ok", which is not a refersFrom relation/);
    expect(() =>
      describeRule({
        key: "test/bad-through",
        cloud: "aws",
        require: { some: "t" },
        faces: { cloudformation: face({ resources: [{ type: "S", attrs: { l: { related: ["A"], attrs: {} }, t: { related: ["B"], through: "l", by: { refersFrom: "x" }, attrs: { x: "X" } } } }] }) },
      }),
    ).toThrow(/reaches through "l" by one refersTo/);
    expect(() =>
      describeRule({
        key: "test/bad-references",
        cloud: "aws",
        require: { some: "n" },
        faces: { cloudformation: face({ resources: [{ type: "S", attrs: { n: { references: "nope", attrs: {} } } }] }) },
      }),
    ).toThrow(/lists the references of "nope", which has no path/);
  });
});
