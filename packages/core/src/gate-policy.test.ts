import { beforeAll, describe, expect, test } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installPolicyEngine } from "./policy-engine";
import {
  assertGatePolicySettings,
  checkGatePolicy,
  conftestFindings,
  exportGatePolicy,
  gatePolicyArgv,
  gatePolicyRulesProblem,
  regoRules,
  opaFindings,
  type GatePolicyExec,
  type GatePolicyTree,
} from "./gate-policy";

/** conftest's JSON for one input: a deny with its query, an older deny without one, and a warning. */
const CONFTEST_DENY = JSON.stringify([
  {
    filename: "input.json",
    namespace: "main",
    successes: 2,
    failures: [
      { msg: "bucket logs is public", metadata: { query: "data.main.deny_public_bucket" } },
      { msg: { msg: "no owner tag" } },
    ],
    warnings: [{ msg: "the plan deletes 3 resources" }],
  },
]);

const opa = (value: unknown): string => JSON.stringify({ result: [{ expressions: [{ value, text: "data.main", location: { row: 1, col: 1 } }] }] });

describe("reading the engine's answer (#4294)", () => {
  test("conftest: failures deny by their query, warnings are advice", () => {
    expect(conftestFindings(CONFTEST_DENY)).toEqual({
      denials: [
        { rule: "main.deny_public_bucket", message: "bucket logs is public" },
        { rule: "main.deny", message: "no owner tag" },
      ],
      holds: [],
      warnings: ["the plan deletes 3 resources"],
    });
    expect(conftestFindings(JSON.stringify([{ filename: "input.json", namespace: "main", successes: 1 }]))).toEqual({ denials: [], holds: [], warnings: [] });
    expect(conftestFindings("not json")).toBeUndefined();
    expect(conftestFindings(JSON.stringify({ result: [] }))).toBeUndefined();
  });

  test("opa: deny, violation, hold and warn rules by name; a child package one level down; allow_unattended is no rule", () => {
    const found = opaFindings(
      opa({
        deny: ["public bucket"],
        violation_size: "too many deletes",
        hold_iam: ["an IAM role changes"],
        hold: true,
        warn: ["consider tags"],
        allow_unattended: true,
        allow_unattended_docs: ["docs only"],
        other: 3,
        aws: { deny_region: ["us-west-1 is not allowed"] },
      }),
    );
    expect(found).toEqual({
      denials: [
        { rule: "main.aws.deny_region", message: "us-west-1 is not allowed" },
        { rule: "main.deny", message: "public bucket" },
        { rule: "main.violation_size", message: "too many deletes" },
      ],
      holds: [
        { rule: "main.hold", message: "hold" },
        { rule: "main.hold_iam", message: "an IAM role changes" },
      ],
      warnings: ["consider tags"],
    });
  });

  test("opa: an undefined query matches nothing, an array is a deny set, errors and other shapes are no answer", () => {
    expect(opaFindings(JSON.stringify({}))).toEqual({ denials: [], holds: [], warnings: [] });
    expect(opaFindings(opa(["a", { msg: "b" }]), "policy.deny")).toEqual({ denials: [{ rule: "policy.deny", message: "a" }, { rule: "policy.deny", message: "b" }], holds: [], warnings: [] });
    expect(opaFindings(JSON.stringify({ errors: [{ message: "rego_parse_error" }] }))).toBeUndefined();
    expect(opaFindings(opa(7))).toBeUndefined();
    expect(opaFindings("{")).toBeUndefined();
  });

  test("opa: a deny or hold value that is not a set, true or a message is a problem naming the rule (#5662)", () => {
    const found = opaFindings(
      opa({
        deny: { size: "too big" },
        violation: { msg: "too big" },
        deny_n: 3,
        deny_null: null,
        hold_o: { a: true },
        aws: { deny_x: { x: "m" } },
        // what does not match: an empty object, false, an empty message, an empty set
        deny_empty: {},
        deny_f: false,
        deny_s: "",
        deny_set: [],
        // warn rules fail nothing: other shapes are not read
        warn_o: { a: "w" },
        warn_n: 3,
      }),
    );
    expect(found?.denials).toEqual([]);
    expect(found?.holds).toEqual([]);
    expect(found?.warnings).toEqual([]);
    expect(found?.problems).toEqual([
      expect.stringMatching(/^main\.aws\.deny_x is an object/),
      expect.stringMatching(/^main\.deny is an object \{"size":"too big"\}/),
      expect.stringMatching(/^main\.deny_n is the number 3/),
      expect.stringMatching(/^main\.deny_null is null/),
      expect.stringMatching(/^main\.hold_o is an object/),
      expect.stringMatching(/^main\.violation is an object/),
    ]);
    expect(opaFindings(opa({ deny: ["a"], deny_empty: {} }))).toEqual({ denials: [{ rule: "main.deny", message: "a" }], holds: [], warnings: [] });
  });

  test("opa: a namespace that names a rule reads its value as one deny rule's, never as a package (#5665)", () => {
    const read = (value: unknown) => opaFindings(opa(value), "main.deny", { rule: true });
    expect(read({ size: "too big" })).toEqual({ denials: [], holds: [], warnings: [], problems: ['main.deny is an object {"size":"too big"}'] });
    expect(read({ deny: ["a"] })?.problems).toEqual(['main.deny is an object {"deny":["a"]}']);
    expect(read(3)?.problems).toEqual(["main.deny is the number 3"]);
    expect(read(null)?.problems).toEqual(["main.deny is null"]);
    expect(read(true)?.denials).toEqual([{ rule: "main.deny", message: "deny" }]);
    expect(read("too big")?.denials).toEqual([{ rule: "main.deny", message: "too big" }]);
    expect(read(["a", { msg: "b" }])?.denials).toEqual([{ rule: "main.deny", message: "a" }, { rule: "main.deny", message: "b" }]);
    for (const none of [false, "", [], {}]) expect(read(none)).toEqual({ denials: [], holds: [], warnings: [] });
    // without the option an object is a package, as before
    expect(opaFindings(opa({ deny: ["a"] }), "main.deny")?.denials).toEqual([{ rule: "main.deny.deny", message: "a" }]);
  });

  test("opa: a problem is an error that names the rule and the shapes that are read, even beside a denial (#5662)", () => {
    const exec: GatePolicyExec = () => ({ status: 0, stdout: opa({ deny: ["a"], deny_k: { size: "too big" } }), stderr: "" });
    const v = checkGatePolicy({ settings: { engine: "opa" }, input: {}, policyDir: "/p", exec });
    expect(v.result).toBe("error");
    expect(v.error).toContain("main.deny_k is an object");
    expect(v.error).toContain("a set or an array of messages, true, or a message");
  });
});

describe("running the engine (#4294)", () => {
  const fake = (out: { status: number | null; stdout?: string; stderr?: string }, seen: string[][] = []): GatePolicyExec => (argv) => {
    seen.push(argv);
    return { status: out.status, stdout: out.stdout ?? "", stderr: out.stderr ?? "" };
  };

  test("the engines' own argv, and a command's placeholders filled", () => {
    expect(gatePolicyArgv({}, { policy: "/p", input: "/i.json" })).toEqual(["conftest", "test", "--no-color", "--output", "json", "--show-builtin-errors", "--policy", "/p", "--all-namespaces", "/i.json"]);
    expect(gatePolicyArgv({ engine: "conftest", namespace: "infra" }, { policy: "/p", input: "/i.json" })).toContain("--namespace");
    // #5665: chant's item check is a second policy directory, for conftest only.
    expect(gatePolicyArgv({}, { policy: "/p", input: "/i.json", checks: "/c" }).slice(6, 10)).toEqual(["--policy", "/p", "--policy", "/c"]);
    expect(gatePolicyArgv({ engine: "opa" }, { policy: "/p", input: "/i.json", checks: "/c" })).not.toContain("/c");
    expect(gatePolicyArgv({ engine: "opa" }, { policy: "/p", input: "/i.json" })).toEqual(["opa", "eval", "--format", "json", "--strict-builtin-errors", "--data", "/p", "--input", "/i.json", "data.main"]);
    expect(gatePolicyArgv({ engine: "opa", command: ["./bin/check", "--rules={policy}", "{input}"] }, { policy: "/p", input: "/i.json" })).toEqual(["./bin/check", "--rules=/p", "/i.json"]);
    // #4774: an installed engine runs from where it was installed; a command ignores it.
    expect(gatePolicyArgv({ engine: "opa" }, { policy: "/p", input: "/i.json", binary: "/cache/opa-1.21.4-linux-x64/opa" })[0]).toBe("/cache/opa-1.21.4-linux-x64/opa");
    expect(gatePolicyArgv({}, { policy: "/p", input: "/i.json", binary: "/cache/conftest" })[0]).toBe("/cache/conftest");
    expect(gatePolicyArgv({ command: ["./bin/check", "{input}"] }, { policy: "/p", input: "/i.json", binary: "/cache/conftest" })[0]).toBe("./bin/check");
  });

  test("the input is written to the file the engine reads, and a denial is a verdict with its sorted rules", () => {
    let input: unknown;
    const exec: GatePolicyExec = (argv) => {
      input = JSON.parse(readFileSync(argv[argv.length - 1]!, "utf-8"));
      return { status: 1, stdout: CONFTEST_DENY, stderr: "" };
    };
    const verdict = checkGatePolicy({ settings: {}, input: { changeSet: { entries: [] } }, policyDir: "/p", exec });
    expect(input).toEqual({ changeSet: { entries: [] } });
    expect(verdict).toMatchObject({ result: "denied", engine: "conftest", rules: ["main.deny", "main.deny_public_bucket"], warnings: ["the plan deletes 3 resources"] });
  });

  test("a hold with no denial is held; nothing is passed", () => {
    expect(checkGatePolicy({ settings: { engine: "opa" }, input: {}, policyDir: "/p", exec: fake({ status: 0, stdout: opa({ hold_iam: ["iam"] }) }) })).toMatchObject({ result: "held", holds: [{ rule: "main.hold_iam" }] });
    expect(checkGatePolicy({ settings: { engine: "opa" }, input: {}, policyDir: "/p", exec: fake({ status: 0, stdout: opa({ deny: [], warn: [] }) }) })).toMatchObject({ result: "passed", denials: [], holds: [] });
    expect(checkGatePolicy({ settings: { engine: "opa" }, input: {}, policyDir: "/p", exec: fake({ status: 0, stdout: opa({ deny: ["x"], hold: true }) }) }).result).toBe("denied");
  });

  test("an engine that does not start, prints no result or fails without a denial is an error", () => {
    expect(checkGatePolicy({ settings: {}, input: {}, policyDir: "/p", exec: fake({ status: null, stderr: "spawn conftest ENOENT" }) })).toMatchObject({ result: "error", error: expect.stringContaining("did not run") });
    expect(checkGatePolicy({ settings: {}, input: {}, policyDir: "/p", exec: fake({ status: 2, stdout: "Error: rego_parse_error" }) })).toMatchObject({ result: "error", error: expect.stringContaining("gave no conftest result") });
    expect(checkGatePolicy({ settings: {}, input: {}, policyDir: "/p", exec: fake({ status: 2, stdout: "[]", stderr: "could not load policy" }) })).toMatchObject({ result: "error", error: expect.stringContaining("exited 2") });
  });
});

describe("the policy at base (#4294)", () => {
  const files: Record<string, string> = { "policy/main.rego": "package main\n", "policy/lib/util.rego": "package lib\n", "src/app.ts": "" };
  const tree: GatePolicyTree = {
    stat: (p) => (files[p] !== undefined ? "file" : Object.keys(files).some((f) => f.startsWith(`${p}/`)) ? "dir" : undefined),
    list: (p) => {
      const names = new Map<string, "file" | "dir">();
      for (const f of Object.keys(files).filter((f) => f.startsWith(`${p}/`))) {
        const rest = f.slice(p.length + 1).split("/");
        names.set(rest[0]!, rest.length > 1 ? "dir" : "file");
      }
      return names.size ? [...names].map(([name, type]) => ({ name, type })) : undefined;
    },
    read: (p) => files[p]!,
  };

  test("the directory is copied out of the tree, and removed again", () => {
    const out = exportGatePolicy(tree, "./policy/");
    if ("error" in out) throw new Error(out.error);
    expect(readFileSync(join(out.dir, "main.rego"), "utf-8")).toBe("package main\n");
    expect(readFileSync(join(out.dir, "lib", "util.rego"), "utf-8")).toBe("package lib\n");
    expect(existsSync(join(out.dir, "app.ts"))).toBe(false);
    out.cleanup();
    expect(existsSync(out.dir)).toBe(false);
  });

  test("a directory the base does not have is an error", () => {
    expect(exportGatePolicy(tree, "rules")).toEqual({ error: "the policy directory rules does not exist at base" });
  });
});

describe("ci.policy settings (#4294)", () => {
  test("the four settings are read, and an unattended outcome is refused", () => {
    expect(() => assertGatePolicySettings("ci.policy", { engine: "opa", path: "policy", namespace: "main", command: ["opa", "eval", "{input}"] })).not.toThrow();
    expect(() => assertGatePolicySettings("ci.policy", {})).not.toThrow();
    expect(() => assertGatePolicySettings("ci.policy", { engine: "sentinel" })).toThrow(/conftest or opa/);
    expect(() => assertGatePolicySettings("ci.policy", { path: "../elsewhere" })).toThrow(/inside the workspace/);
    expect(() => assertGatePolicySettings("ci.policy", { command: ["check"] })).toThrow(/\{input\}/);
    expect(() => assertGatePolicySettings("ci.policy", { outcomes: ["deny", "allow_unattended"] })).toThrow(/no unattended outcome/);
    expect(() => assertGatePolicySettings("ci.policy", { allow_unattended: true })).toThrow(/no unattended outcome/);
    expect(() => assertGatePolicySettings("ci.policy", { rules: [] })).toThrow(/not a setting/);
    expect(() => assertGatePolicySettings("ci.policy", { engine: "opa", install: true })).not.toThrow();
    expect(() => assertGatePolicySettings("ci.policy", { install: "yes" })).toThrow(/install must be true or false/);
    expect(() => assertGatePolicySettings("ci.policy", { install: true, command: ["./check", "{input}"] })).toThrow(/install and ci.policy.command cannot both be set/);
    expect(() => assertGatePolicySettings("ci.policy", [])).toThrow(/must be/);
  });
});

describe("rules read from the source (#5653)", () => {
  test("package and rule heads in every style; comments, strings and bodies do not count", () => {
    const found = regoRules(`package infra.aws
import rego.v1
# deny_in_a_comment contains x if { true }
default hold := false
deny contains msg if {
  msg := "deny_in_a_string contains x if {"
}
violation_size[msg] { msg := "old" }
warn = msg { msg := "older" }
deny_complete := true if input.x
helper(x) := x
`);
    expect(found.packages).toEqual(["infra.aws"]);
    expect(found.rules.sort()).toEqual(["infra.aws.deny", "infra.aws.deny_complete", "infra.aws.helper", "infra.aws.hold", "infra.aws.violation_size", "infra.aws.warn"]);
  });

  test("each rule head's kind (#5661)", () => {
    const kinds = (src: string) => regoRules(`package main\n${src}`).heads.map((h) => `${h.rule}:${h.kind}`);
    expect(kinds('deny contains msg if { msg := "x" }')).toEqual(["main.deny:set"]);
    expect(kinds('deny_c := "x" if { true }\ndeny_b if { true }\ndefault hold := false\nwarn = m { m := 1 }')).toEqual(["main.deny_c:complete", "main.deny_b:complete", "main.hold:complete", "main.warn:complete"]);
    expect(kinds('deny := [m | m := "x"]\nviolation := {m | m := "x"}\nwarn := {"a", "b"}\nhold := set()')).toEqual(["main.deny:collection", "main.violation:collection", "main.warn:collection", "main.hold:collection"]);
    expect(kinds('deny := {"msg": "x"} if { true }\nviolation := {}\nwarn := {k: v | some k, v in input}')).toEqual(["main.deny:object", "main.violation:object", "main.warn:object"]);
    expect(kinds('deny[k] := "x" if { k := 1 }\ndeny_r.x := "x" if { true }\nviolation[msg] if { msg := "x" }\nhold.a contains "x" if { true }')).toEqual(["main.deny:object", "main.deny_r:object", "main.violation:object", "main.hold:object"]);
    expect(kinds("deny(x) := x\ndeny_big(x) if { x > 10 }")).toEqual(["main.deny:function", "main.deny_big:function"]);
    expect(kinds("deny :=\n  [1]")).toEqual(["main.deny:collection"]);
  });

  test("conftest counts set rules only, opa counts complete rules too, neither counts a function or hold under conftest (#5661)", () => {
    const set = dir({ "a.rego": 'package main\ndeny contains "x" if { false }\n' });
    const complete = dir({ "a.rego": 'package main\ndeny_c := "x" if { false }\n' });
    const hold = dir({ "a.rego": 'package main\nhold contains "x" if { false }\n' });
    const fn = dir({ "a.rego": 'package main\ndeny(x) := "x"\n' });
    expect(gatePolicyRulesProblem(set, { engine: "conftest" })).toBeUndefined();
    expect(gatePolicyRulesProblem(set, { engine: "opa" })).toBeUndefined();
    expect(gatePolicyRulesProblem(complete, { engine: "opa" })).toBeUndefined();
    expect(gatePolicyRulesProblem(complete, { engine: "conftest" })).toMatch(/main\.deny_c.*conftest reads only set rules/);
    expect(gatePolicyRulesProblem(hold, { engine: "opa" })).toBeUndefined();
    expect(gatePolicyRulesProblem(hold, { engine: "conftest" })).toMatch(/main\.hold.*engine opa/);
    expect(gatePolicyRulesProblem(fn, { engine: "opa" })).toMatch(/none has a rule ci\.policy reads.*deny, violation, hold or warn,/);
    expect(gatePolicyRulesProblem(fn, { engine: "conftest" })).toMatch(/none has a rule ci\.policy reads/);
    // a default alone never matches; with another head the rule counts.
    expect(gatePolicyRulesProblem(dir({ "a.rego": 'package main\ndefault deny_x := false\ndenny contains "x" if { true }\n' }), { engine: "opa" })).toMatch(/none has a rule ci\.policy reads/);
    expect(gatePolicyRulesProblem(dir({ "a.rego": "package main\ndefault deny_x := false\ndeny_x if { input.x }\n" }), { engine: "opa" })).toBeUndefined();
    expect(regoRules("package main\ndefault deny_x := false\n").heads).toEqual([{ rule: "main.deny_x", kind: "complete", line: 2, default: true }]);
    // a warn rule conftest cannot read does not count, and is no error of its own.
    expect(gatePolicyRulesProblem(dir({ "a.rego": 'package main\nwarn := "x"\n' }), { engine: "conftest" })).toMatch(/none has a rule ci\.policy reads/);
    expect(gatePolicyRulesProblem(dir({ "a.rego": 'package main\ndeny contains "x" if { false }\nwarn := "x"\n' }), { engine: "conftest" })).toBeUndefined();
  });

  const dir = (files: Record<string, string>): string => {
    const d = mkdtempSync(join(tmpdir(), "chant-rules-test-"));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(d, name, ".."), { recursive: true });
      writeFileSync(join(d, name), text);
    }
    return d;
  };

  test("a rule in another package, a package with no rule it reads, and an empty directory are problems", () => {
    expect(gatePolicyRulesProblem(dir({ "a.rego": "package other\ndeny contains m if { m := 1 }\n" }), { engine: "opa" })).toMatch(/package other.*opa reads package main.*deny, violation, hold or warn/);
    expect(gatePolicyRulesProblem(dir({ "a.rego": "package main\nallow := true\n" }), { engine: "opa" })).toMatch(/package main/);
    expect(gatePolicyRulesProblem(dir({}), { engine: "opa" })).toMatch(/holds no Rego package/);
    expect(gatePolicyRulesProblem(dir({ "a.rego": "package main\nallow := true\n" }), { engine: "conftest", namespace: "infra" })).toMatch(/conftest reads package infra/);
  });

  test("rules that exist pass the check, whatever their style; conftest reads every package", () => {
    expect(gatePolicyRulesProblem(dir({ "a.rego": "package main\nwarn = m { m := 1 }\n" }), { engine: "opa" })).toBeUndefined();
    expect(gatePolicyRulesProblem(dir({ "a.rego": "package main\ndeny_x := true if false\n" }), { engine: "opa" })).toBeUndefined();
    expect(gatePolicyRulesProblem(dir({ "lib/a.rego": "package main.aws\nhold_iam contains m if { m := 1 }\n" }), { engine: "opa" })).toBeUndefined();
    expect(gatePolicyRulesProblem(dir({ "a.rego": "package other\ndeny contains m if { m := 1 }\n" }), { engine: "conftest" })).toBeUndefined();
    expect(gatePolicyRulesProblem(dir({ "a.rego": "package policy\ndeny contains m if { m := 1 }\n" }), { engine: "opa", namespace: "policy.deny" })).toBeUndefined();
    // a directory that cannot be listed is the engine's to report
    expect(gatePolicyRulesProblem("/no/such/dir", { engine: "opa" })).toBeUndefined();
  });
});

describe("the pinned engines (#5652, #5653)", () => {
  const bins = {} as Record<"opa" | "conftest", string>;
  beforeAll(async () => {
    bins.opa = await installPolicyEngine("opa");
    bins.conftest = await installPolicyEngine("conftest");
  }, 120_000);

  const policy = (files: Record<string, string>): string => {
    const d = mkdtempSync(join(tmpdir(), "chant-gate-policy-real-"));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(d, name, ".."), { recursive: true });
      writeFileSync(join(d, name), text);
    }
    return d;
  };
  const run = (engine: "opa" | "conftest", policyDir: string, input: unknown = {}, namespace?: string) =>
    checkGatePolicy({ settings: { engine, ...(namespace ? { namespace } : {}) }, input, policyDir, binary: bins[engine] });

  const TOO_BIG = `package main
deny contains msg if {
  to_number(input.size) > 10
  msg := "too big"
}
`;

  test.each(["opa", "conftest"] as const)("%s: a builtin that fails in a deny rule is an error naming it; a good value is denied", (engine) => {
    const dir = policy({ "a.rego": TOO_BIG });
    expect(run(engine, dir, { size: "20" }).result).toBe("denied");
    expect(run(engine, dir, { size: "5" }).result).toBe("passed");
    const bad = run(engine, dir, { size: "big" });
    expect(bad.result).toBe("error");
    expect(bad.error).toContain("to_number");
  });

  test.each(["opa", "conftest"] as const)("%s: a guard before the builtin keeps the rule defined", (engine) => {
    const dir = policy({
      "a.rego": `package main
deny contains msg if {
  regex.match("^[0-9]+$", input.size)
  to_number(input.size) > 10
  msg := "too big"
}
`,
    });
    expect(run(engine, dir, { size: "big" }).result).toBe("passed");
    expect(run(engine, dir, { size: "20" }).result).toBe("denied");
  });

  test("a deny in another package: opa errors, conftest reads every package and denies", () => {
    const dir = policy({ "a.rego": 'package other\ndeny contains msg if { msg := "no" }\n' });
    expect(run("opa", dir)).toMatchObject({ result: "error", error: expect.stringContaining("package other") });
    expect(run("conftest", dir).result).toBe("denied");
  });

  test.each(["opa", "conftest"] as const)("%s: a package with no deny, hold or warn rule is an error", (engine) => {
    const dir = policy({ "a.rego": "package main\nallow := true\n" });
    expect(run(engine, dir)).toMatchObject({ result: "error", error: expect.stringContaining("none has a rule ci.policy reads") });
  });

  test.each(["opa", "conftest"] as const)("%s: an empty directory is an error", (engine) => {
    expect(run(engine, policy({})).result).toBe("error");
  });

  test.each(["opa", "conftest"] as const)("%s: set rules that exist and do not match pass", (engine) => {
    const dir = policy({ "a.rego": 'package main\ndeny contains msg if { input.x == 1; msg := "a set" }\nwarn_x contains "w" if input.x == 1\n' });
    expect(run(engine, dir, { x: 2 })).toMatchObject({ result: "passed" });
    expect(run(engine, dir, { x: 1 }).result).toBe("denied");
  });

  // #5661: with no set rule beside them, complete rules count for opa only.
  const COMPLETE = {
    "a.rego": `package main
violation_complete := msg if { input.x == 1; msg := "a complete rule" }
deny_flag := true if input.x == 1
`,
    "b.rego": "package main\nhold_flag := true if input.x == 2\n",
  };

  test("opa: complete rules alone count; they pass when they do not match, and deny or hold when they do", () => {
    const dir = policy(COMPLETE);
    expect(run("opa", dir, { x: 3 })).toMatchObject({ result: "passed" });
    expect(run("opa", dir, { x: 1 })).toMatchObject({ result: "denied", rules: ["main.deny_flag", "main.violation_complete"] });
    expect(run("opa", dir, { x: 2 })).toMatchObject({ result: "held", holds: [{ rule: "main.hold_flag" }] });
  });
});

describe("what each engine reads (#5661)", () => {
  const bins = {} as Record<"opa" | "conftest", string>;
  beforeAll(async () => {
    bins.opa = await installPolicyEngine("opa");
    bins.conftest = await installPolicyEngine("conftest");
  }, 120_000);

  const policy = (files: Record<string, string>): string => {
    const d = mkdtempSync(join(tmpdir(), "chant-gate-policy-reads-"));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(d, name, ".."), { recursive: true });
      writeFileSync(join(d, name), text);
    }
    return d;
  };
  const run = (engine: "opa" | "conftest", policyDir: string, input: unknown = {}) => checkGatePolicy({ settings: { engine }, input, policyDir, binary: bins[engine] });

  test("conftest: complete rules alone are an error naming them, whether or not they match", () => {
    const dir = policy({ "p.rego": 'package main\ndeny_c := "too big" if { input.size > 10 }\n' });
    for (const size of [1, 20]) {
      const v = run("conftest", dir, { size });
      expect(v.result).toBe("error");
      expect(v.error).toContain("main.deny_c");
      expect(v.error).toContain("conftest reads only set rules");
    }
    expect(gatePolicyRulesProblem(dir, { engine: "conftest" })).toContain("main.deny_c");
    // opa reads it.
    expect(run("opa", dir, { size: 1 }).result).toBe("passed");
    expect(run("opa", dir, { size: 20 })).toMatchObject({ result: "denied", rules: ["main.deny_c"] });
  });

  test("conftest: a complete deny rule beside a set rule is an error when the run would pass", () => {
    const dir = policy({ "p.rego": 'package main\ndeny contains "set" if { input.size > 100 }\ndeny_b if { input.size > 10 }\n' });
    expect(run("conftest", dir, { size: 20 })).toMatchObject({ result: "error", error: expect.stringContaining("main.deny_b") });
    expect(run("conftest", dir, { size: 1 })).toMatchObject({ result: "error", error: expect.stringContaining("main.deny_b") });
    expect(run("conftest", dir, { size: 200 })).toMatchObject({ result: "denied", rules: ["main.deny"] });
  });

  test("conftest: a complete rule whose value is written as an array or set is read", () => {
    const dir = policy({ "p.rego": 'package main\ndeny := [m | input.size > 10; m := "too big"]\nviolation := {m | input.size > 15; m := "far too big"}\n' });
    for (const engine of ["opa", "conftest"] as const) {
      expect(run(engine, dir, { size: 1 }).result).toBe("passed");
      expect(run(engine, dir, { size: 20 })).toMatchObject({ result: "denied", rules: ["main.deny", "main.violation"] });
    }
  });

  test("conftest: hold rules do not count, and beside a deny rule they are an error that names engine opa", () => {
    const only = policy({ "p.rego": 'package main\nhold contains "needs a person" if { input.size }\n' });
    expect(run("conftest", only, { size: 1 })).toMatchObject({ result: "error", error: expect.stringContaining("main.hold") });
    expect(run("conftest", only, { size: 1 }).error).toContain("engine opa");
    expect(run("opa", only, { size: 1 }).result).toBe("held");
    const beside = policy({ "p.rego": 'package main\ndeny contains "x" if { input.size > 10 }\nhold_iam contains "iam" if { input.size }\n' });
    expect(run("conftest", beside, { size: 1 })).toMatchObject({ result: "error", error: expect.stringContaining("main.hold_iam") });
    expect(run("conftest", beside, { size: 20 }).result).toBe("denied");
  });

  // #5662: a deny rule whose value is an object, a number or null.
  const OBJECT_FORMS: Record<string, string> = {
    "deny[k] := msg": 'deny[k] := "too big" if { k := "size"; input.size > 10 }',
    "deny[msg] if": 'deny[msg] if { input.size > 10; msg := "too big" }',
    "deny.x := msg": 'deny.size := "too big" if { input.size > 10 }',
    "deny.x contains msg": 'deny.size contains "too big" if { input.size > 10 }',
    'deny := {"msg": ...}': 'deny := {"msg": "too big"} if { input.size > 10 }',
    "violation[k] := msg": 'violation[k] := "too big" if { k := "size"; input.size > 10 }',
    "hold[k] := msg": 'hold[k] := "too big" if { k := "size"; input.size > 10 }',
  };
  test.each(Object.entries(OBJECT_FORMS).flatMap(([form, rule]) => (["opa", "conftest"] as const).map((engine) => [engine, form, rule] as const)))(
    "%s: %s is an error naming the rule, whether or not it matches",
    (engine, form, rule) => {
      const dir = policy({ "p.rego": `package main\ndeny_set contains "set" if { input.size > 100 }\n${rule}\n` });
      // conftest refuses to load `deny[msg] if` itself, and never runs a hold rule (#5661).
      const loadError = engine === "conftest" && form === "deny[msg] if";
      const said = loadError ? /'if' keyword without 'contains'/ : engine === "conftest" && form.startsWith("hold") ? /main\.hold\b.*engine opa/ : /main\.(deny|violation|hold)\b.*contains msg if/;
      for (const size of [1, 20]) {
        const v = run(engine, dir, { size });
        expect(v.result, `size ${size}`).toBe("error");
        expect(v.error, `size ${size}`).toMatch(said);
      }
      // beside a denial: opa reads the object and errors; conftest denies on the set rule it reads.
      expect(run(engine, dir, { size: 200 }).result).toBe(engine === "opa" || loadError ? "error" : "denied");
    },
  );

  test("opa: a namespace that names an object rule is an error, matched or not (#5662)", () => {
    const dir = policy({ "p.rego": 'package main\ndeny[k] := "too big" if { k := "size"; input.size > 10 }\n' });
    for (const size of [1, 20]) {
      const v = checkGatePolicy({ settings: { engine: "opa", namespace: "main.deny" }, input: { size }, policyDir: dir, binary: bins.opa });
      expect(v.result).toBe("error");
      expect(v.error).toContain("main.deny");
    }
  });

  test.each(["opa", "conftest"] as const)("%s: a deny rule whose value is a number or null is an error when it matches, and passes when it does not", (engine) => {
    for (const value of ["3", "null"]) {
      const dir = policy({ "p.rego": `package main\ndeny_set contains "set" if { input.size > 100 }\ndeny_v := ${value} if { input.size > 10 }\n` });
      expect(run(engine, dir, { size: 20 })).toMatchObject({ result: "error", error: expect.stringContaining("main.deny_v") });
      // conftest never reads a complete deny rule (#5661); opa reads it, and it did not match.
      expect(run(engine, dir, { size: 1 }).result).toBe(engine === "opa" ? "passed" : "error");
    }
  });

  // #5665: a set item conftest skips. conftest 0.71.1 prints the same success for a match as for no match.
  const SKIPPED_ITEMS: Record<string, string> = {
    number: "deny contains 3 if { input.size > 10 }",
    true: "deny contains true if { input.size > 10 }",
    false: "deny contains false if { input.size > 10 }",
    null: "deny contains null if { input.size > 10 }",
    array: "deny contains [1, 2] if { input.size > 10 }",
    "empty string": 'deny contains "" if { input.size > 10 }',
    'object whose msg is ""': 'deny contains {"msg": ""} if { input.size > 10 }',
    "a number through a variable": "deny contains x if { input.size > 10; x := input.size }",
    "a collection rule": "deny := [3] if { input.size > 10 }",
    "a violation rule": "violation_v contains true if { input.size > 10 }",
  };
  test.each(Object.entries(SKIPPED_ITEMS).flatMap(([item, rule]) => [undefined, "main"].map((namespace) => [item, namespace ?? "every namespace", rule, namespace] as const)))(
    "conftest: a matched set item that is a %s (%s) is an error naming the rule; unmatched it passes; opa denies",
    (_item, _ns, rule, namespace) => {
      const dir = policy({ "p.rego": `package main\n${rule}\n` });
      const name = /^(\w+)/.exec(rule)![1]!;
      const settings = (engine: "opa" | "conftest") => ({ engine, ...(namespace ? { namespace } : {}) });
      const v = checkGatePolicy({ settings: settings("conftest"), input: { size: 20 }, policyDir: dir, binary: bins.conftest });
      expect(v.result).toBe("error");
      expect(v.error).toContain(`main.${name} gives`);
      expect(v.error).toContain("conftest skips");
      expect(checkGatePolicy({ settings: settings("conftest"), input: { size: 1 }, policyDir: dir, binary: bins.conftest }).result).toBe("passed");
      expect(checkGatePolicy({ settings: settings("opa"), input: { size: 20 }, policyDir: dir, binary: bins.opa }).result).toBe("denied");
    },
  );

  test("conftest: a skipped item beside a message is an error, and an object with no msg is conftest's own error", () => {
    const beside = policy({ "p.rego": 'package main\ndeny contains "too big" if { input.size > 10 }\ndeny contains 3 if { input.size > 10 }\n' });
    expect(run("conftest", beside, { size: 20 })).toMatchObject({ result: "error", error: expect.stringContaining("main.deny gives 3") });
    for (const item of ['{"a": 1}', '{"msg": 3}']) {
      const dir = policy({ "p.rego": `package main\ndeny contains ${item} if { input.size > 10 }\n` });
      expect(run("conftest", dir, { size: 20 })).toMatchObject({ result: "error", error: expect.stringContaining('"msg" field must be present and a string') });
      expect(run("conftest", dir, { size: 1 }).result).toBe("passed");
    }
    // messages pass through untouched, in a child package too
    const fine = policy({ "p.rego": 'package infra.aws\ndeny contains {"msg": "m"} if { input.size > 10 }\nviolation := ["v"] if { input.size > 10 }\n' });
    expect(run("conftest", fine, { size: 20 })).toMatchObject({ result: "denied", rules: ["infra.aws.deny", "infra.aws.violation"] });
    expect(run("conftest", fine, { size: 1 }).result).toBe("passed");
  });

  // #5665: a namespace that names a complete rule; opa gives the rule's value, which is no package.
  const RULE_VALUES: Array<[string, string, "error" | "denied"]> = [
    ["an object through a variable", 'x := {"size": "too big"}', "error"],
    ["an object that looks like a package", 'x := {"deny": ["a"]}', "error"],
    ["a number", "x := 3", "error"],
    ["null", "x := null", "error"],
    ["true", "x := true", "denied"],
    ["a message", 'x := "too big"', "denied"],
    ["an array of messages", 'x := ["too big"]', "denied"],
  ];
  test.each(RULE_VALUES.flatMap(([what, body, result]) => ["deny", "hold_x", "violation_y"].map((name) => [name, what, body, result] as const)))(
    "opa: namespace main.%s, a complete rule whose value is %s",
    (name, _what, body, result) => {
      const dir = policy({ "p.rego": `package main\n${name} := x if { input.size > 10; ${body} }\n` });
      const at = (size: number) => checkGatePolicy({ settings: { engine: "opa", namespace: `main.${name}` }, input: { size }, policyDir: dir, binary: bins.opa });
      const v = at(20);
      expect(v.result).toBe(result);
      if (result === "error") expect(v.error).toContain(`main.${name} is`);
      else expect(v.rules).toEqual([`main.${name}`]);
      expect(at(1).result).toBe("passed");
    },
  );

  test("opa: a namespace that names a package is still read as one, and the empty object a rule gives is no match (#5665)", () => {
    const dir = policy({ "p.rego": 'package main.sub\ndeny contains "too big" if { input.size > 10 }\nchecks := x if { x := {} }\n' });
    expect(checkGatePolicy({ settings: { engine: "opa", namespace: "main.sub" }, input: { size: 20 }, policyDir: dir, binary: bins.opa })).toMatchObject({ result: "denied", rules: ["main.sub.deny"] });
    const empty = policy({ "p.rego": "package main\ndeny := x if { input.size > 10; x := {} }\n" });
    expect(checkGatePolicy({ settings: { engine: "opa", namespace: "main.deny" }, input: { size: 20 }, policyDir: empty, binary: bins.opa }).result).toBe("passed");
  });

  test.each(["opa", "conftest"] as const)("%s: a function named deny is no rule", (engine) => {
    const dir = policy({ "p.rego": 'package main\ndeny(x) := msg if { msg := sprintf("bad %v", [x]) }\ndeny_big(x) if { x > 10 }\n' });
    expect(gatePolicyRulesProblem(dir, { engine })).toContain("none has a rule ci.policy reads");
    expect(run(engine, dir, { size: 20 }).result).toBe("error");
  });

  test.each(["opa", "conftest"] as const)("%s: a single .rego file given as the path is checked like a directory holding it", (engine) => {
    const none = policy({ "p.rego": "package main\nallow := true\n" });
    expect(gatePolicyRulesProblem(join(none, "p.rego"), { engine })).toContain("none has a rule ci.policy reads");
    expect(run(engine, join(none, "p.rego"))).toMatchObject({ result: "error", error: expect.stringContaining("none has a rule ci.policy reads") });
    const some = policy({ "p.rego": 'package main\ndeny contains "too big" if { input.size > 10 }\n' });
    expect(gatePolicyRulesProblem(join(some, "p.rego"), { engine })).toBeUndefined();
    expect(run(engine, join(some, "p.rego"), { size: 1 }).result).toBe("passed");
    expect(run(engine, join(some, "p.rego"), { size: 20 }).result).toBe("denied");
  });

  test.each(["opa", "conftest"] as const)("%s: rules in dot files and dot directories, and in _test.rego files, are read as the engine reads them", (engine) => {
    for (const name of [".p.rego", ".sub/p.rego", ".git/p.rego", "a/.b/p.rego", "p_test.rego"]) {
      const dir = policy({ [name]: 'package main\ndeny contains "too big" if { input.size > 10 }\n' });
      expect(gatePolicyRulesProblem(dir, { engine }), name).toBeUndefined();
      expect(run(engine, dir, { size: 1 }).result, name).toBe("passed");
      expect(run(engine, dir, { size: 20 }).result, name).toBe("denied");
    }
  });
});
