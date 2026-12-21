import { describe, expect, test } from "vitest";
import {
  applyOp,
  describeRule,
  ipv4CidrContains,
  OUTPUTS_TYPE,
  runTemplateOutputs,
  type RuleDescription,
  type TemplateFace,
  type TemplateOutput,
  type TemplateReader,
} from "./rule-description";

/** A reader for tests: `{ Ref: name }` anywhere in a value refers to the named resource; a child is named `<parent>/...`. */
const refs = (v: unknown, out = new Set<string>()): Set<string> => {
  if (Array.isArray(v)) v.forEach((x) => refs(x, out));
  else if (v && typeof v === "object") {
    const r = (v as Record<string, unknown>).Ref;
    if (typeof r === "string") out.add(r);
    Object.values(v).forEach((x) => refs(x, out));
  }
  return out;
};
const reader: TemplateReader = {
  isExpression: (v) => typeof v === "object" && v !== null && !Array.isArray(v) && "Ref" in v,
  refersTo: (value, target, unique) => refs(value).has(target.name) && (!unique || refs(value).size === 1),
  child: (res, parent) => res.name.startsWith(`${parent.name}/`),
};
const output = (resources: Array<[string, string, unknown]>, text?: string): TemplateOutput => ({
  name: "out",
  resources: resources.map(([type, name, root]) => ({ type, name, root })),
  ...(text !== undefined ? { text } : {}),
});
const face = (f: Partial<TemplateFace>): TemplateFace => ({ id: "ZZZ001", description: "d", level: "warning", unknown: "pass", message: "{name}", resources: [], ...f });
const run = (d: RuleDescription, outputs: TemplateOutput[]) => runTemplateOutputs(d, d.faces.cloudformation!, outputs, reader);

describe("relations", () => {
  test("refersFrom: a resource whose attribute refers to the subject; document order; the subject itself is never related", () => {
    const d = describeRule({
      key: "test/policy-names-bucket",
      cloud: "aws",
      require: { some: "policies", where: { attr: "on", op: "is_true" } },
      faces: {
        cloudformation: face({
          resources: [{ type: "B", attrs: { policies: { related: ["P", "B"], by: { refersFrom: "bucket" }, attrs: { bucket: "Bucket", on: "On" } } } }],
        }),
      },
    });
    const found = run(d, [
      output([
        ["P", "p1", { Bucket: { Ref: "A" }, On: true }],
        ["B", "A", { Bucket: { Ref: "A" } }],
        ["B", "C", {}],
        ["P", "p2", { Bucket: { Ref: "C" }, On: false }],
      ]),
    ]);
    expect(found.map((f) => f.entity)).toEqual(["C"]);
  });

  test("refersTo with unique, and an attribute compared with one of the related resource (`to`)", () => {
    const d = describeRule({
      key: "test/subnet-in-vpc",
      cloud: "aws",
      require: { none: "vpc", where: { attr: "vpcCidr", op: "cidr_not_contains", to: "cidr" } },
      faces: {
        cloudformation: face({
          resources: [{ type: "S", attrs: { cidr: "Cidr", vpcId: "VpcId", vpc: { related: ["V"], by: { refersTo: "vpcId", unique: true }, attrs: { vpcCidr: "Cidr" } } } }],
          message: (m) => `${m.name} outside ${m.related!("vpc").map((v) => `${v.name} ${String(v.value("vpcCidr"))}`).join()}`,
        }),
      },
    });
    const vpcs: Array<[string, string, unknown]> = [
      ["V", "V1", { Cidr: "10.0.0.0/16" }],
      ["V", "V2", { Cidr: "10.1.0.0/16" }],
    ];
    const subnet = (root: unknown) => run(d, [output([...vpcs, ["S", "S", root]])]).map((f) => f.message);
    expect(subnet({ Cidr: "10.0.1.0/24", VpcId: { Ref: "V1" } })).toEqual([]);
    expect(subnet({ Cidr: "10.2.1.0/24", VpcId: { Ref: "V1" } })).toEqual(["S outside V1 10.0.0.0/16"]);
    expect(subnet({ Cidr: "10.2.1.0/24", VpcId: [{ Ref: "V1" }, { Ref: "V2" }] })).toEqual([]);
    expect(subnet({ Cidr: { Ref: "P" }, VpcId: { Ref: "V1" } })).toEqual([]);
    expect(subnet({ Cidr: "::/64", VpcId: { Ref: "V1" } })).toEqual([]);
  });

  test("a resource the reader cannot place is one that may be there: it settles nothing the others do not", () => {
    // A child named `?...` cannot be placed under any parent.
    const unsure: TemplateReader = { ...reader, child: (res, parent) => (res.name.startsWith("?") ? undefined : res.name.startsWith(`${parent.name}/`)) };
    const rule = (require: RuleDescription["require"]) =>
      describeRule({
        key: "test/maybe",
        cloud: "aws",
        require,
        faces: { cloudformation: face({ resources: [{ type: "P", attrs: { kids: { related: ["K"], by: { child: true }, attrs: { on: "On" } } } }] }) },
      });
    const judge = (require: RuleDescription["require"], kids: Array<[string, unknown]>) => {
      const d = rule(require);
      const resources: Array<[string, string, unknown]> = [["P", "p", {}], ...kids.map(([n, r]): [string, string, unknown] => ["K", n, r])];
      return runTemplateOutputs(d, d.faces.cloudformation!, [output(resources)], unsure).length;
    };
    const on = { attr: "on", op: "is_true" } as const;
    // some: a placed match passes; an unplaced match leaves it open (unknown: pass); an unplaced non-match settles nothing.
    expect(judge({ some: "kids", where: on }, [["p/a", { On: true }]])).toBe(0);
    expect(judge({ some: "kids", where: on }, [["?b", { On: true }]])).toBe(0);
    expect(judge({ some: "kids", where: on }, [["?b", { On: false }]])).toBe(1);
    // none and every: an unplaced violation leaves it open, a placed one fails.
    expect(judge({ none: "kids", where: on }, [["?b", { On: true }]])).toBe(0);
    expect(judge({ none: "kids", where: on }, [["?b", { On: true }], ["p/a", { On: true }]])).toBe(1);
    expect(judge({ every: "kids", where: on }, [["?b", { On: false }]])).toBe(0);
    expect(judge({ every: "kids", where: on }, [["?b", { On: true }], ["p/a", { On: false }]])).toBe(1);
    // count: an unplaced element is open unless its condition is false.
    expect(judge({ count: "kids", where: on, op: "greater_than_or_equal", value: 1 }, [["?b", { On: true }]])).toBe(0);
    expect(judge({ count: "kids", where: on, op: "greater_than_or_equal", value: 1 }, [["?b", { On: false }]])).toBe(1);
  });

  test("child, sameValue, any of several relations, a related resource read as written", () => {
    const d = describeRule({
      key: "test/child-or-same",
      cloud: "aws",
      require: { some: "kids" },
      faces: {
        cloudformation: face({
          resources: [
            {
              type: "T",
              attrs: { label: "Label", kids: { related: ["K"], by: [{ child: true }, { sameValue: ["label", "label"] }], literal: true, attrs: { label: "Label" } } },
            },
          ],
        }),
      },
    });
    const found = run(d, [
      output([
        ["T", "a", {}],
        ["K", "a/x", {}],
        ["T", "b", { Label: { Ref: "L", n: 1 } }],
        ["K", "k", { Label: { n: 1, Ref: "L" } }],
        ["T", "c", { Label: "z" }],
        ["T", "d", {}],
        ["K", "k2", {}],
      ]),
    ]);
    expect(found.map((f) => f.entity)).toEqual(["c", "d"]);
  });

  test('"*" relates every resource and the outputs entry, less exceptTypes; refersTo never names the outputs entry', () => {
    const d = describeRule({
      key: "test/unreferenced",
      cloud: "aws",
      require: { some: "referrers" },
      faces: {
        cloudformation: face({ resources: [{ type: "P", attrs: { referrers: { related: "*", exceptTypes: ["P"], by: { refersFrom: "*" }, attrs: {} } } }] }),
      },
    });
    const outputs = (o: unknown): TemplateOutput => ({
      name: "out",
      resources: [
        { type: "P", name: "p", root: {} },
        { type: "P", name: "q", root: { X: { Ref: "p" } } },
        { type: OUTPUTS_TYPE, name: "Outputs", root: o, subject: false },
      ],
    });
    expect(run(d, [outputs({ O: { Value: { Ref: "p" } } })]).map((f) => f.entity)).toEqual(["q"]);
    expect(run(d, [outputs({})]).map((f) => f.entity)).toEqual(["p", "q"]);
  });

  test("a resource with subject: false is related but never judged", () => {
    const d = describeRule({
      key: "test/subject-false",
      cloud: "aws",
      require: { not: { some: "others" } },
      faces: { cloudformation: face({ resources: [{ type: "T", attrs: { others: { related: ["T"], attrs: {} } } }] }) },
    });
    const found = runTemplateOutputs(d, d.faces.cloudformation!, [{ name: "o", resources: [{ type: "T", name: "a", root: {} }, { type: "T", name: "b", root: {}, subject: false }] }], reader);
    expect(found.map((f) => f.entity)).toEqual(["a"]);
  });
});

describe("output subjects", () => {
  const noTrail: RuleDescription = {
    key: "test/no-trail",
    cloud: "aws",
    when: { some: "orgs" },
    require: { some: "trails" },
    faces: { cloudformation: face({ output: { orgs: { related: ["O"], attrs: {} }, trails: { related: ["T"], attrs: {} } }, message: "no trail in {name}" }) },
  };

  test("an output is one subject; its finding names no entity; parts judge outputs after every resource", () => {
    const d = describeRule({
      key: "test/trail",
      cloud: "aws",
      require: { attr: "on", op: "not_equals", value: false },
      faces: { cloudformation: face({ resources: [{ type: "T", attrs: { on: "On" } }] }) },
      parts: [noTrail],
    });
    const found = run(d, [
      output([
        ["O", "org", {}],
        ["X", "x", {}],
      ]),
      { name: "second", resources: [{ type: "O", name: "org", root: {} }, { type: "T", name: "t1", root: { On: false } }] },
      output([["X", "x", {}]]),
    ]);
    expect(found).toEqual([
      { checkId: "ZZZ001", severity: "warning", message: "no trail in out" },
      { checkId: "ZZZ001", severity: "warning", message: "t1", entity: "t1" },
    ]);
  });

  test("lines: each line of the output's text, numbered, with an entity template", () => {
    const d = describeRule({
      key: "test/lines",
      cloud: "gcp",
      each: "lines",
      require: { not: { attr: "text", op: "contains", value: "bad" } },
      faces: { kcc: face({ output: { lines: { lines: true, attrs: { text: "" } } }, entity: "line:{index}", message: "line {index}" }) },
    });
    const found = runTemplateOutputs(d, d.faces.kcc!, [output([], "ok\nbad one\n\nnot bad")], reader);
    expect(found).toEqual([
      { checkId: "ZZZ001", severity: "warning", message: "line 2", entity: "line:2" },
      { checkId: "ZZZ001", severity: "warning", message: "line 4", entity: "line:4" },
    ]);
  });
});

describe("operators", () => {
  test("cidr_contains and cidr_not_contains hold only when both are IPv4 CIDR literals", () => {
    expect(ipv4CidrContains("10.0.0.0/16", "10.0.1.0/24")).toBe(true);
    expect(ipv4CidrContains("10.0.0.0/16", "10.1.0.0/24")).toBe(false);
    expect(ipv4CidrContains("10.0.0.0/16", " 10.0.0.0/16 ")).toBe(true);
    expect(ipv4CidrContains("0.0.0.0/0", "192.168.0.0/16")).toBe(true);
    expect(ipv4CidrContains("10.0.0.0/33", "10.0.0.0/24")).toBeNull();
    expect(ipv4CidrContains("::/0", "10.0.0.0/24")).toBeNull();
    expect(ipv4CidrContains("10.0.0.256/24", "10.0.0.0/24")).toBeNull();
    expect(applyOp("cidr_contains", "10.0.0.0/16", "10.0.1.0/24")).toBe(true);
    expect(applyOp("cidr_not_contains", "10.0.0.0/16", "10.0.1.0/24")).toBe(false);
    expect(applyOp("cidr_not_contains", "10.0.0.0/16", "11.0.0.0/24")).toBe(true);
    for (const op of ["cidr_contains", "cidr_not_contains"] as const) {
      expect(applyOp(op, "10.0.0.0/16", "bad")).toBe(false);
      expect(applyOp(op, 5, "10.0.0.0/24")).toBe(false);
      expect(applyOp(op, "10.0.0.0/16", undefined)).toBe(false);
    }
  });
});

describe("validation", () => {
  const tf = {
    id: "TF999",
    description: "d",
    level: "warning" as const,
    resources: [{ type: "t", attrs: { a: "a", b: "b" } }],
    message: "m",
    notDetermined: "n",
    plan: { message: "m", notDetermined: "n" },
  };

  test("a description with relations and a Terraform face fails", () => {
    expect(() =>
      describeRule({
        key: "test/tf-relation",
        cloud: "aws",
        require: { some: "xs" },
        faces: { cloudformation: face({ resources: [{ type: "T", attrs: { xs: { related: ["X"], attrs: {} } } }] }), terraform: { ...tf, resources: [{ type: "t", attrs: { xs: { list: "xs", attrs: {} } } }] } },
      }),
    ).toThrow(/relations are for template faces/);
    expect(() =>
      describeRule({
        key: "test/tf-to",
        cloud: "aws",
        require: { attr: "a", op: "equals", to: "b" },
        faces: { cloudformation: face({ resources: [{ type: "T", attrs: { a: "A", b: "B" } }] }), terraform: tf },
      }),
    ).toThrow(/relations are for template faces/);
  });

  test("an output face lists no resources; lines belong to an output; an output relates by nothing", () => {
    expect(() =>
      describeRule({ key: "test/o1", cloud: "aws", require: { some: "xs" }, faces: { cloudformation: face({ output: { xs: { related: ["X"], attrs: {} } }, resources: [{ type: "T", attrs: {} }] }) } }),
    ).toThrow(/judges outputs, so it lists no resources/);
    expect(() =>
      describeRule({ key: "test/o2", cloud: "aws", require: { some: "xs" }, faces: { cloudformation: face({ resources: [{ type: "T", attrs: { xs: { lines: true, attrs: {} } } }] }) } }),
    ).toThrow(/only an output subject has/);
    expect(() =>
      describeRule({ key: "test/o3", cloud: "aws", require: { some: "xs" }, faces: { cloudformation: face({ output: { xs: { related: ["X"], by: { child: true }, attrs: {} } } }) } }),
    ).toThrow(/relates resources to an output/);
  });

  test("a relation names attributes that have paths", () => {
    expect(() =>
      describeRule({ key: "test/r1", cloud: "aws", require: { some: "xs" }, faces: { cloudformation: face({ resources: [{ type: "T", attrs: { xs: { related: ["X"], by: { refersTo: "id" }, attrs: {} } } }] }) } }),
    ).toThrow(/relates by "id", which has no path on the subject/);
    expect(() =>
      describeRule({ key: "test/r2", cloud: "aws", require: { some: "xs" }, faces: { cloudformation: face({ resources: [{ type: "T", attrs: { xs: { related: ["X"], by: { refersFrom: "id" }, attrs: {} } } }] }) } }),
    ).toThrow(/relates by "id", which has no path on the related resource/);
  });
});

describe("a shape's own gate (#5680)", () => {
  const tf = {
    id: "TF999",
    description: "d",
    level: "warning" as const,
    resources: [{ type: "t", attrs: { on: "on" } }],
    message: "m",
    notDetermined: "n",
    plan: { message: "m", notDetermined: "n" },
  };

  test("exempts the resources of its type where it is false; others are judged as before; unknown passes under unknown: pass", () => {
    const d = describeRule({
      key: "test/shape-gate",
      cloud: "aws",
      require: { attr: "on", op: "is_true" },
      faces: {
        cloudformation: face({
          resources: [
            { type: "I", attrs: { on: "On", replicaOf: "Source" }, when: { attr: "replicaOf", op: "not_exists" } },
            { type: "C", attrs: { on: "On" } },
          ],
        }),
      },
    });
    const found = run(d, [
      output([
        ["I", "standalone", {}],
        ["I", "replica", { Source: "db" }],
        ["I", "unknownReplica", { Source: { Ref: "P" } }],
        ["C", "cluster", {}],
      ]),
    ]);
    expect(found.map((f) => f.entity)).toEqual(["standalone", "cluster"]);
  });

  test("an unknown gate reports under unknown: fail; a false one does not", () => {
    const d = describeRule({
      key: "test/shape-gate-fail",
      cloud: "aws",
      require: { attr: "on", op: "is_true" },
      faces: { cloudformation: face({ unknown: "fail", resources: [{ type: "I", attrs: { on: "On", kind: "Kind" }, when: { attr: "kind", op: "equals", value: "a" } }] }) },
    });
    const found = run(d, [output([["I", "a", { Kind: "a" }], ["I", "b", { Kind: "b" }], ["I", "u", { Kind: { Ref: "P" } }], ["I", "ok", { Kind: { Ref: "P" }, On: true }]])]);
    expect(found.map((f) => f.entity)).toEqual(["a", "u"]);
  });

  test("a relation only the gate reads may sit beside a Terraform face; one the condition reads may not", () => {
    const d = describeRule({
      key: "test/shape-gate-relation",
      cloud: "aws",
      require: { attr: "on", op: "is_true" },
      faces: {
        cloudformation: face({ resources: [{ type: "R", attrs: { on: "On", registry: { related: ["G"], attrs: { all: "All" } } }, when: { none: "registry", where: { attr: "all", op: "is_true" } } }] }),
        terraform: tf,
      },
    });
    expect(run(d, [output([["R", "r", {}]])]).map((f) => f.entity)).toEqual(["r"]);
    expect(run(d, [output([["R", "r", {}], ["G", "g", { All: true }]])])).toEqual([]);
    expect(() =>
      describeRule({
        key: "test/shape-gate-shared-relation",
        cloud: "aws",
        require: { all: [{ attr: "on", op: "is_true" }, { some: "registry" }] },
        faces: {
          cloudformation: face({ resources: [{ type: "R", attrs: { on: "On", registry: { related: ["G"], attrs: {} } }, when: { none: "registry" } }] }),
          terraform: { ...tf, resources: [{ type: "t", attrs: { on: "on", registry: { list: "r", attrs: {} } } }] },
        },
      }),
    ).toThrow(/relations are for template faces/);
  });

  test("names attributes with paths on its shape; a Terraform shape has none", () => {
    expect(() =>
      describeRule({ key: "test/g1", cloud: "aws", require: { attr: "on", op: "is_true" }, faces: { cloudformation: face({ resources: [{ type: "I", attrs: { on: "On" }, when: { attr: "x", op: "exists" } }] }) } }),
    ).toThrow(/I has no path for "x"/);
    expect(() =>
      describeRule({ key: "test/g2", cloud: "aws", require: { attr: "on", op: "is_true" }, faces: { terraform: { ...tf, resources: [{ type: "t", attrs: { on: "on" }, when: { attr: "on", op: "exists" } }] } } }),
    ).toThrow(/only a template shape reads/);
  });
});

describe("a relation in a Terraform shape (#5692)", () => {
  const tf = (attrs: Record<string, unknown>, when?: unknown) => ({
    id: "TF999",
    description: "d",
    level: "warning" as const,
    resources: [{ type: "t", attrs: attrs as never }],
    message: "m",
    notDetermined: "n",
    plan: { message: "m", notDetermined: "n" },
    ...(when ? { when: when as never } : {}),
  });
  const gate = { none: "registry", where: { attr: "all", op: "is_true" as const } };

  test("the face's when may read one that names its types and attrs", () => {
    expect(() =>
      describeRule({ key: "test/tf-rel", cloud: "aws", require: { attr: "on", op: "is_true" }, faces: { terraform: tf({ on: "on", registry: { related: ["g"], attrs: { all: "all" } } }, gate) } }),
    ).not.toThrow();
  });

  test("one with by, with every type, read by the condition, or relating further fails at load", () => {
    const load = (key: string, attrs: Record<string, unknown>, when: unknown = gate, require: unknown = { attr: "on", op: "is_true" }) => () =>
      describeRule({ key, cloud: "aws", require: require as never, faces: { terraform: tf(attrs, when) } });
    expect(load("test/tf-by", { on: "on", id: "id", registry: { related: ["g"], by: { sameValue: ["id", "id"] }, attrs: { all: "all", id: "id" } } })).toThrow(/names its types and attrs only/);
    expect(load("test/tf-star", { on: "on", registry: { related: "*", attrs: { all: "all" } } })).toThrow(/names its types and attrs only/);
    expect(load("test/tf-require", { on: "on", registry: { related: ["g"], attrs: { all: "all" } } }, undefined, { all: [{ attr: "on", op: "is_true" }, { some: "registry" }] })).toThrow(/only the face's when reads/);
    expect(load("test/tf-deeper", { on: "on", registry: { related: ["g"], attrs: { all: "all", more: { related: ["h"], attrs: {} } } } })).toThrow(/relates further/);
  });
});
