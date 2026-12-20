import { describe, expect, test } from "vitest";
import {
  applyOp,
  describeRule,
  evaluate,
  judge,
  jsonScope,
  messageArgs,
  portedIds,
  renderMessage,
  runTemplateFace,
  type Condition,
  type RuleDescription,
  type Scope,
} from "./rule-description";
import { awsRules } from "./rule-description/aws";
import { azureRules } from "./rule-description/azure";
import { gcpRules } from "./rule-description/gcp";

const isRef = (v: unknown) => typeof v === "object" && v !== null && !Array.isArray(v) && "Ref" in v;
const scope = (root: unknown, attrs: Record<string, string>): Scope => jsonScope(root, { attrs }, isRef);

describe("three-valued evaluation", () => {
  const s = scope({ a: true, b: { Ref: "P" } }, { a: "a", b: "b", c: "c" });
  const t = (c: Condition) => evaluate(c, s).state;

  test("a leaf reads a value, an absence, or an expression", () => {
    expect(t({ attr: "a", op: "equals", value: true })).toBe("true");
    expect(t({ attr: "c", op: "equals", value: true })).toBe("false");
    expect(t({ attr: "b", op: "equals", value: true })).toBe("unknown");
  });

  test("an expression is present: exists settles, a comparison does not", () => {
    expect(t({ attr: "b", op: "exists" })).toBe("true");
    expect(t({ attr: "b", op: "not_exists" })).toBe("false");
    expect(t({ attr: "c", op: "exists" })).toBe("false");
  });

  test("one known fact settles all/any whatever the unknowns hold (Kleene)", () => {
    const unknown: Condition = { attr: "b", op: "equals", value: 1 };
    expect(t({ all: [unknown, { attr: "a", op: "equals", value: false }] })).toBe("false");
    expect(t({ any: [unknown, { attr: "a", op: "equals", value: true }] })).toBe("true");
    expect(t({ all: [unknown, { attr: "a", op: "equals", value: true }] })).toBe("unknown");
    expect(t({ not: unknown })).toBe("unknown");
    const why = evaluate({ all: [unknown, unknown] }, s);
    expect(why).toEqual({ state: "unknown", why: ["`b` is an expression", "`b` is an expression"] });
  });

  test("quantifiers over a list", () => {
    const l = jsonScope({ xs: [{ v: 1 }, { v: { Ref: "P" } }, { v: 3 }] }, { attrs: { xs: { list: "xs", attrs: { v: "v" } } } }, isRef);
    expect(evaluate({ some: "xs", where: { attr: "v", op: "equals", value: 3 } }, l).state).toBe("true");
    expect(evaluate({ every: "xs", where: { attr: "v", op: "greater_than", value: 0 } }, l).state).toBe("unknown");
    expect(evaluate({ every: "xs", where: { attr: "v", op: "less_than", value: 2 } }, l).state).toBe("false");
    expect(evaluate({ none: "xs", where: { attr: "v", op: "equals", value: 9 } }, l).state).toBe("unknown");
  });

  test("JSON null is a value, not an absence; a default replaces an absence", () => {
    const n = jsonScope({ a: null }, { attrs: { a: "a", b: "b" }, defaults: { b: "d" } }, isRef);
    expect(n.read("a")).toEqual({ kind: "value", value: null });
    expect(n.read("b")).toEqual({ kind: "value", value: "d" });
  });
});

describe("an expression on the way to an attribute", () => {
  const root = { properties: { Ref: "P" }, other: { x: { Ref: "P" } } };
  const attrs = { a: "properties.a", b: "other.x" };

  test("unknown by default", () => {
    expect(jsonScope(root, { attrs }, isRef).read("a")).toMatchObject({ kind: "unknown", present: true });
  });

  test("absent with expressionContainersAsAbsent, but the attribute's own expression is still unknown", () => {
    const s = jsonScope(root, { attrs, expressionContainersAsAbsent: true }, isRef);
    expect(s.read("a")).toEqual({ kind: "absent" });
    expect(s.read("b")).toMatchObject({ kind: "unknown", present: true });
  });

  test("message args say whether an attribute is present", () => {
    const s = jsonScope({ properties: { a: 1 }, other: { x: { Ref: "P" } } }, { attrs: { ...attrs, c: "properties.c" } }, isRef);
    const m = messageArgs("n", s);
    expect([m.present!("a"), m.present!("b"), m.present!("c")]).toEqual([true, true, false]);
    expect(m.value("b")).toBeUndefined();
  });
});

describe("the empty path (#5679)", () => {
  test("reads the element itself in a list of scalars", () => {
    const l = jsonScope({ xs: ["a", null, { Ref: "P" }] }, { attrs: { xs: { list: "xs", attrs: { x: "" } } } }, isRef).list("xs");
    if (l.kind !== "elements") throw new Error("expected elements");
    expect(l.elements.map((e) => e.read("x"))).toEqual([
      { kind: "value", value: "a" },
      { kind: "value", value: null },
      { kind: "unknown", why: "the value is an expression", present: true },
    ]);
  });

  test("reads the resource root on a resource", () => {
    expect(jsonScope("text", { attrs: { me: "" } }, isRef).read("me")).toEqual({ kind: "value", value: "text" });
  });

  test("is refused on a Terraform shape", () => {
    expect(() =>
      describeRule({
        key: "test/empty-path",
        cloud: "gcp",
        require: { some: "xs", where: { attr: "x", op: "exists" } },
        faces: {
          terraform: {
            id: "TF499",
            description: "d",
            level: "warning",
            resources: [{ type: "t", attrs: { xs: { list: "xs", attrs: { x: "" } } } }],
            message: "m",
            notDetermined: "n",
            plan: { message: "m", notDetermined: "n" },
          },
        },
      }),
    ).toThrow(/terraform t gives "xs" the empty path/);
  });
});

describe("operators (Checkov's names)", () => {
  test.each([
    ["equals", "x", "x", true],
    ["equals", ["a", 1], ["a", 1], true],
    ["not_equals", undefined, true, true],
    ["equals_ignore_case", "ON", "on", true],
    ["within", "b", ["a", "b"], true],
    ["not_within", undefined, ["a"], true],
    ["contains", ["implicit", "code"], "implicit", true],
    ["contains", "cloud-platform.read-only", "cloud-platform", true],
    ["not_contains", ["a"], "b", true],
    ["contains_item", ["a", "b"], "b", true],
    ["contains_item", "b", "b", false],
    ["contains_item", ["ab"], "b", false],
    ["contains_item", undefined, "b", false],
    ["starting_with", "ELBSecurityPolicy-TLS13", "ELBSecurityPolicy", true],
    ["regex_match", "p-1-2-x", "-1-[23]-", true],
    ["greater_than", "30", 7, true],
    ["less_than_or_equal", 7, 7, true],
    ["is_empty", [], undefined, true],
    ["is_not_empty", { a: 1 }, undefined, true],
    ["is_true", "true", undefined, false],
    ["intersects", ["10.0.0.0/8", "0.0.0.0/0"], ["0.0.0.0/0", "::/0"], true],
    ["not_intersects", "10.0.0.0/8", ["0.0.0.0/0"], true],
    ["not_intersects", undefined, ["0.0.0.0/0"], true],
    ["subset", ["TLSv1.2"], ["TLSv1.2", "TLSv1.3"], true],
    ["subset", undefined, ["a"], false],
    ["not_subset", ["SSLv3", "TLSv1.2"], ["TLSv1.2"], true],
    ["length_greater_than", "P1D", 0, true],
    ["length_greater_than", undefined, 0, false],
    ["length_less_than_or_equal", [1, 2], 2, true],
    ["number_of_words_equals", "  ", 0, true],
    ["number_of_words_not_equals", "admin user", 0, true],
    ["number_of_words_not_equals", undefined, 0, true],
    ["truthy", "", undefined, false],
    ["falsy", 0, undefined, true],
    ["is_list", [], undefined, true],
    ["is_list", { a: 1 }, undefined, false],
    ["is_list", "ab", undefined, false],
    ["is_list", undefined, undefined, false],
    ["is_object", {}, undefined, true],
    ["is_object", [], undefined, false],
    ["is_object", null, undefined, false],
    ["is_object", "ab", undefined, false],
    ["text_contains", "cloud-platform.read-only", "cloud-platform", true],
    ["text_contains", { scope: "cloud-platform" }, "cloud-platform", true],
    ["text_contains", [["cloud-platform"]], "cloud-platform", true],
    ["text_contains", { cloud: "platform" }, "cloud-platform", false],
    ["text_contains", 7, "7", false],
    ["text_contains", null, "null", false],
    ["text_contains", undefined, "x", false],
    ["text_contains", "ab", 1, false],
  ] as const)("%s(%j, %j) is %s", (op, actual, expected, result) => {
    expect(applyOp(op, actual, expected)).toBe(result);
  });
});

describe("judging and running a template face", () => {
  const d: RuleDescription = describeRule({
    key: "test/x",
    cloud: "aws",
    when: { attr: "kind", op: "not_equals", value: "skip" },
    require: { attr: "on", op: "equals", value: true },
    faces: {
      cloudformation: {
        id: "ZZZ001",
        description: "d",
        level: "warning",
        unknown: "pass",
        message: 'thing "{name}" is off',
        resources: [{ type: "T", attrs: { on: "On", kind: "Kind" } }],
      },
    },
  });

  test("a finding when `when` holds and `require` does not", () => {
    expect(judge(d, scope({ On: false }, { on: "On", kind: "Kind" }))).toEqual({ state: "fail" });
    expect(judge(d, scope({ On: false, Kind: "skip" }, { on: "On", kind: "Kind" }))).toEqual({ state: "pass" });
    expect(judge(d, scope({ On: { Ref: "P" } }, { on: "On", kind: "Kind" })).state).toBe("unknown");
  });

  test("document order, the face's unknown choice, the message template", () => {
    const face = d.faces.cloudformation!;
    const resources = [
      { type: "T", name: "A", root: { On: false } },
      { type: "U", name: "B", root: { On: false } },
      { type: "T", name: "C", root: { On: { Ref: "P" } } },
      { type: "T", name: "D", root: {} },
    ];
    expect(runTemplateFace(d, face, resources, isRef).map((f) => f.entity)).toEqual(["A", "D"]);
    expect(runTemplateFace(d, { ...face, unknown: "fail" }, resources, isRef).map((f) => f.entity)).toEqual(["A", "C", "D"]);
    expect(runTemplateFace(d, face, resources, isRef)[0]).toEqual({ checkId: "ZZZ001", severity: "warning", message: 'thing "A" is off', entity: "A" });
  });

  test("a template message can name the resource type with {type}", () => {
    const face = { ...d.faces.cloudformation!, message: 'thing "{name}" ({type}) is off' };
    const found = runTemplateFace(d, face, [{ type: "T", name: "A", root: { On: false } }], isRef);
    expect(found[0]!.message).toBe('thing "A" (T) is off');
  });

  test("a description with a hole fails at load", () => {
    expect(() =>
      describeRule({ ...d, faces: { cloudformation: { ...d.faces.cloudformation!, resources: [{ type: "T", attrs: { on: "On" } }] } } }),
    ).toThrow(/no path for "kind"/);
    expect(() =>
      describeRule({
        key: "test/y",
        cloud: "aws",
        require: { attr: "on", op: "exists" },
        faces: { terraform: { id: "TF999", description: "d", level: "warning", resources: [{ type: "t", attrs: { on: "on" } }], message: "m", notDetermined: "n", plan: { message: "m", notDetermined: "n" }, set: "aws" } },
      }),
    ).toThrow(/no catalog entry/);
  });
});

describe("a Terraform face's own gate, credits and non-empty reads (#5679, second wave)", () => {
  const tf = {
    id: "TF999",
    description: "d",
    level: "warning" as const,
    message: "m",
    notDetermined: "n",
    plan: { message: "m", notDetermined: "n" },
  };
  const d: RuleDescription = describeRule({
    key: "test/gate",
    cloud: "gcp",
    require: { attr: "on", op: "equals", value: true },
    faces: {
      kcc: { id: "ZZZ002", description: "d", level: "warning", unknown: "pass", message: "m", resources: [{ type: "K", attrs: { on: "on" } }] },
      terraform: { ...tf, resources: [{ type: "t", attrs: { on: "on", replica: "replica" } }], when: { not: { attr: "replica", op: "is_not_empty" } }, ports: ["ZZZ003"] },
    },
  });
  const s = (root: unknown) => scope(root, { on: "on", replica: "replica" });

  test("the face's `when` joins the description's: the template face does not read it", () => {
    expect(judge(d, s({ on: false }), d.faces.terraform!.when)).toEqual({ state: "fail" });
    expect(judge(d, s({ on: false, replica: "primary" }), d.faces.terraform!.when)).toEqual({ state: "pass" });
    expect(judge(d, s({ on: false, replica: "primary" }))).toEqual({ state: "fail" });
  });

  test("a present expression is non-empty: is_not_empty and is_empty settle on it", () => {
    expect(evaluate({ attr: "replica", op: "is_not_empty" }, s({ replica: { Ref: "P" } })).state).toBe("true");
    expect(evaluate({ attr: "replica", op: "is_empty" }, s({ replica: { Ref: "P" } })).state).toBe("false");
    expect(judge(d, s({ on: false, replica: { Ref: "P" } }), d.faces.terraform!.when)).toEqual({ state: "pass" });
  });

  test("a read known not to hold some values settles equality against them", () => {
    const known: Scope = { read: () => ({ kind: "unknown", why: "w", present: true, excludes: ["default"] }), list: () => ({ kind: "elements", elements: [] }) };
    expect(evaluate({ attr: "a", op: "equals", value: "default" }, known).state).toBe("false");
    expect(evaluate({ attr: "a", op: "not_equals", value: "default" }, known).state).toBe("true");
    expect(evaluate({ attr: "a", op: "within", value: ["default", "other"] }, known).state).toBe("unknown");
    expect(evaluate({ attr: "a", op: "equals", value: "other" }, known).state).toBe("unknown");
  });

  test("the lineage credits the template faces, then the face's ports", () => {
    expect(portedIds(d)).toEqual(["ZZZ002", "ZZZ003"]);
  });

  test("the face's `when` must have a path on the Terraform face's shapes only", () => {
    expect(() =>
      describeRule({ ...d, faces: { ...d.faces, terraform: { ...d.faces.terraform!, resources: [{ type: "t", attrs: { on: "on" } }] } } }),
    ).toThrow(/terraform t has no path for "replica"/);
  });
});

describe("the shipped descriptions", () => {
  const all = [...awsRules, ...azureRules, ...gcpRules];

  test("keys and ids are unique, and each key names its cloud", () => {
    expect(new Set(all.map((d) => d.key)).size).toBe(all.length);
    const ids = all.flatMap((d) => Object.values(d.faces).map((f) => f!.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const d of all) expect(d.key.startsWith(`${d.cloud}/`)).toBe(true);
  });

  test("Terraform ids sit in their cloud's block: aws TF200-TF299, azure TF300-TF399, gcp TF400-TF499", () => {
    const block = { aws: 200, azure: 300, gcp: 400 } as const;
    for (const d of all) {
      const tf = d.faces.terraform;
      if (!tf?.set) continue;
      const n = Number(tf.id.slice(2));
      expect(n >= block[d.cloud] && n < block[d.cloud] + 100, `${tf.id} is outside the ${d.cloud} block`).toBe(true);
      expect(tf.set).toBe(d.cloud);
    }
  });
});

describe("template-face extensions for the remaining aws rules (#5679)", () => {
  const face = (over: Partial<import("./rule-description").TemplateFace> = {}) => ({
    id: "ZZZ002",
    description: "d",
    level: "warning" as const,
    unknown: "pass" as const,
    message: "{name}",
    resources: [],
    ...over,
  });

  test("is_type names a value's JSON type; absent has none", () => {
    expect(applyOp("is_type", "s", "string")).toBe(true);
    expect(applyOp("is_type", 1, "number")).toBe(true);
    expect(applyOp("is_type", false, "boolean")).toBe(true);
    expect(applyOp("is_type", null, "null")).toBe(true);
    expect(applyOp("is_type", [], "list")).toBe(true);
    expect(applyOp("is_type", [], "map")).toBe(false);
    expect(applyOp("is_type", {}, ["map", "list"])).toBe(true);
    expect(applyOp("is_type", undefined, ["map", "list", "null"])).toBe(false);
    const s = scope({ a: { Ref: "P" } }, { a: "a" });
    expect(evaluate({ attr: "a", op: "is_type", value: "map" }, s).state).toBe("unknown");
  });

  test("a list path can take a lone object, skip non-objects, and read an element's expressions as absent", () => {
    const l = (xs: unknown, list: Partial<import("./rule-description").ListPath>) =>
      jsonScope({ xs }, { attrs: { xs: { list: "xs", attrs: { v: "v" }, ...list } } }, isRef).list("xs");
    expect(l({ v: 1 }, {})).toEqual({ kind: "elements", elements: [] });
    expect(l({ v: 1 }, { single: true }).kind === "elements" && (l({ v: 1 }, { single: true }) as { elements: Scope[] }).elements.length).toBe(1);
    const filtered = l([null, "x", 5, { v: 1 }, [], { Ref: "P" }], { objects: true }) as { elements: Scope[] };
    expect(filtered.elements.length).toBe(3);
    expect(filtered.elements[2]!.read("v").kind).toBe("unknown");
    const absent = l([{ Ref: "P" }, { v: { Ref: "P" } }], { expressionContainersAsAbsent: true, expressionAsAbsent: ["v"] }) as { elements: Scope[] };
    expect(absent.elements.map((e) => e.read("v").kind)).toEqual(["absent", "absent"]);
  });

  test("a jsonText path parses JSON text; text that does not parse is absent; nothing inside is an expression", () => {
    const shape = { attrs: { doc: "Doc", effect: "Doc.Effect", stmts: { list: "Doc.Statement", attrs: { e: "Effect" } } }, jsonText: ["Doc"] };
    const text = jsonScope({ Doc: JSON.stringify({ Effect: "Deny", Statement: [{ Ref: "x" }, { Effect: "Allow" }] }) }, shape, isRef);
    expect(text.read("effect")).toEqual({ kind: "value", value: "Deny" });
    const els = text.list("stmts") as { elements: Scope[] };
    expect(els.elements.map((e) => e.read("e").kind)).toEqual(["absent", "value"]);
    expect(jsonScope({ Doc: "{bad" }, shape, isRef).read("doc")).toEqual({ kind: "absent" });
    expect(jsonScope({ Doc: { Effect: { Ref: "P" } } }, shape, isRef).read("effect").kind).toBe("unknown");
  });

  test("a nested each judges inner elements, reads the rest from the enclosing element, and makes an expression inner list one unknown subject", () => {
    const d = describeRule({
      key: "test/nested",
      cloud: "aws",
      each: ["outer", "inner"],
      require: { attr: "v", op: "not_equals", value: "bad" },
      faces: {
        cloudformation: face({
          resources: [{ type: "T", attrs: { outer: { list: "Outer", attrs: { label: "Label", inner: { list: "Inner", attrs: { v: "V" } } } } } }],
          message: (m) => `${m.name}/${String(m.value("label"))}/${m.index}`,
        }),
      },
    });
    const root = { Outer: [{ Label: "a", Inner: [{ V: "ok" }, { V: "bad" }] }, { Label: "b", Inner: { Ref: "P" } }, { Label: "c", Inner: [{ V: "bad" }] }] };
    const run = (unknown: "pass" | "fail") => runTemplateFace(d, { ...d.faces.cloudformation!, unknown }, [{ type: "T", name: "R", root }], isRef).map((f) => f.message);
    expect(run("pass")).toEqual(["R/a/2", "R/c/1"]);
    expect(run("fail")).toEqual(["R/a/2", "R/b/undefined", "R/c/1"]);
  });

  test("levels pick a finding's level by subject", () => {
    const d = describeRule({
      key: "test/levels",
      cloud: "aws",
      require: { attr: "v", op: "not_within", value: ["a", "b"] },
      faces: { cloudformation: face({ resources: [{ type: "T", attrs: { v: "V" } }], levels: [{ when: { attr: "v", op: "equals", value: "a" }, level: "error" }] }) },
    });
    const found = runTemplateFace(d, d.faces.cloudformation!, [{ type: "T", name: "A", root: { V: "a" } }, { type: "T", name: "B", root: { V: "b" } }], isRef);
    expect(found.map((f) => f.severity)).toEqual(["error", "warning"]);
  });

  test("parts report further findings on each resource, in order, under the rule's id", () => {
    const part = (flag: string): RuleDescription => ({
      key: `test/parts/${flag}`,
      cloud: "aws",
      require: { attr: "f", op: "not_equals", value: false },
      faces: { cloudformation: face({ resources: [{ type: "T", attrs: { f: `Block.${flag}` } }], message: `{name} ${flag}` }) },
    });
    const d = describeRule({
      key: "test/parts",
      cloud: "aws",
      require: { attr: "block", op: "exists" },
      faces: { cloudformation: face({ resources: [{ type: "T", attrs: { block: "Block" } }], message: "{name} missing" }) },
      parts: [part("A"), part("B")],
    });
    const found = runTemplateFace(d, d.faces.cloudformation!, [
      { type: "T", name: "X", root: { Block: { B: false, A: false } } },
      { type: "T", name: "Y", root: {} },
    ], isRef);
    expect(found.map((f) => f.message)).toEqual(["X A", "X B", "Y missing"]);
    expect(() => describeRule({ ...d, key: "test/parts2", parts: [{ ...part("A"), faces: { cloudformation: face({ id: "ZZZ003", resources: [{ type: "T", attrs: { f: "F" } }] }) } }] })).toThrow(/no cloudformation face ZZZ002/);
  });

  test("nested each and parts are for template faces only", () => {
    const tf = { id: "TF998", description: "d", level: "warning" as const, resources: [{ type: "t", attrs: { xs: { list: "xs", attrs: { ys: { list: "ys", attrs: { v: "v" } } } } } }], message: "m", notDetermined: "n", plan: { message: "m", notDetermined: "n" } };
    expect(() => describeRule({ key: "test/n", cloud: "aws", each: ["xs", "ys"], require: { attr: "v", op: "exists" }, faces: { terraform: tf } })).toThrow(/nested each/);
    const part: RuleDescription = { key: "test/p/1", cloud: "aws", require: { attr: "v", op: "exists" }, faces: { cloudformation: face({ resources: [{ type: "T", attrs: { v: "V" } }] }) } };
    expect(() =>
      describeRule({ key: "test/p", cloud: "aws", require: { attr: "v", op: "exists" }, faces: { terraform: { ...tf, resources: [{ type: "t", attrs: { v: "v" } }] } }, parts: [part] }),
    ).toThrow(/parts are for template faces/);
  });
});

describe("a string message", () => {
  test("puts a name in as written, whatever it contains", () => {
    const args = { name: "a$&b{type}", type: "T", index: 2 } as Parameters<typeof renderMessage>[1];
    expect(renderMessage('"{name}" of {type} at {index}', args)).toBe('"a$&b{type}" of T at 2');
  });
});
