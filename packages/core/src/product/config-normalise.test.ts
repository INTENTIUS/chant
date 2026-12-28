import { describe, expect, test } from "vitest";
import { normaliseProductConfig, type NormaliseOptions, type SpellingRule } from "./config-normalise";

const isMap = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isString = (v: unknown): boolean => typeof v === "string";
const sole = (_: unknown, parent: Record<string, unknown>): boolean => Object.keys(parent).length === 1;

/** The moves of a product that lists projects, and reads some keys in their earlier spelling. */
const projects: NormaliseOptions = {
  product: "terragucci",
  layout: "projects",
  whenBoth: "from",
  rules: [
    { from: "identity", to: "oidc" },
    { from: "forge_url", to: "url" },
    { from: "branches", to: "apply.branches", if: isMap },
    { from: "locks.when", to: "locks", if: sole },
    { from: "notify.relay_name", to: "notify.relay" },
  ],
};

const EVENTS: Record<string, string> = { waiting: "wave-waiting", drift: "drift" };
const single: NormaliseOptions = {
  product: "plywood",
  layout: "single",
  whenBoth: "to",
  rules: [
    { from: "forge", to: "forge.kind", if: isString },
    { from: "forge_url", to: "forge.url" },
    { from: "pass.secrets", to: "pass", if: (v, p) => Array.isArray(v) && sole(v, p) },
    { from: "approval_rules.<rule>.count", to: "approval_rules.<rule>.quorum" },
    { from: "respond.drift", to: "respond.drift", if: (v) => v === "off", value: () => "none" },
    { from: "notify.webhook", to: "notify.webhook.url", if: isString },
    { from: "notify.webhook_key", to: "notify.webhook.key" },
    { from: "notify.events", to: "notify.on", value: (v) => (Array.isArray(v) ? v.map((e) => EVENTS[e as string] ?? e) : v) },
    { from: "runner", to: "runners" },
  ],
};
const config = (c: Record<string, unknown>, o: NormaliseOptions) => normaliseProductConfig(c, o).config;

describe("normaliseProductConfig", () => {
  test("moves a key, into a map, out of a map, and into its own map", () => {
    expect(config({ identity: { a: 1 }, branches: { main: "x" }, locks: { when: "apply" }, notify: { slack: "S", relay_name: "R" } }, projects)).toEqual({
      oidc: { a: 1 },
      apply: { branches: { main: "x" } },
      locks: "apply",
      notify: { slack: "S", relay: "R" },
    });
    expect(config({ forge: "gitlab", forge_url: "https://g", pass: { secrets: ["A"] }, notify: { webhook: "H", webhook_key: "K", events: ["waiting", "own"] } }, single)).toEqual({
      forge: { kind: "gitlab", url: "https://g" },
      pass: ["A"],
      notify: { webhook: { url: "H", key: "K" }, on: ["wave-waiting", "own"] },
    });
  });

  test("a move its condition refuses is left, and a value changes in place", () => {
    expect(config({ locks: { when: "apply", other: 1 } }, projects)).toEqual({ locks: { when: "apply", other: 1 } });
    expect(config({ pass: { secrets: "MY_SECRET" }, respond: { drift: "off" } }, single)).toEqual({ pass: { secrets: "MY_SECRET" }, respond: { drift: "none" } });
  });

  test("each name of a pattern moves on its own", () => {
    expect(config({ approval_rules: { a: { count: 2 }, b: { quorum: 1 }, c: 3 } }, single)).toEqual({ approval_rules: { a: { quorum: 2 }, b: { quorum: 1 }, c: 3 } });
  });

  test("projects: each project and the defaults, with the rest as it was", () => {
    const r = normaliseProductConfig({ version: 1, projects: { app: { identity: "x" }, odd: 3 }, defaults: { forge_url: "u" } }, projects);
    expect(r.config).toEqual({ version: 1, projects: { app: { oidc: "x" }, odd: 3 }, defaults: { url: "u" } });
    expect(config({ identity: "x", defaults: { identity: "y" } }, projects)).toEqual({ oidc: "x", defaults: { oidc: "y" } });
  });

  test("the input is not changed", () => {
    const c = { runner: "r", notify: { events: ["drift"] } };
    const before = structuredClone(c);
    normaliseProductConfig(c, single);
    expect(c).toEqual(before);
  });

  test("a function rule changes the copy it is given", () => {
    const rule: SpellingRule = (s) => void (s.b = s.a);
    expect(config({ a: 1 }, { ...single, rules: [rule] })).toEqual({ a: 1, b: 1 });
  });

  test("whenBoth picks the value kept, and the pair is a problem either way", () => {
    for (const [whenBoth, kept] of [["from", "new"], ["to", "old"]] as const) {
      const r = normaliseProductConfig({ identity: "new", oidc: "old" }, { ...projects, whenBoth });
      expect(r.config).toEqual({ oidc: kept });
      expect(r.problems.filter((p) => p.kind === "pair").map((p) => p.path)).toEqual(["oidc"]);
    }
  });

  test("every problem is reported, tagged, under the map it is in", () => {
    const r = normaliseProductConfig({ projects: { a: { oidc: 1, identity: 2, gate: "sometimes" }, b: { url: "u" } }, defaults: { gate: "never-ever" } }, projects);
    expect(r.problems.map((p) => [p.kind, p.level, p.path])).toEqual([
      ["earlier", "warning", 'projects["a"].oidc'],
      ["pair", "error", 'projects["a"].oidc'],
      ["value", "error", 'projects["a"].gate'],
      ["earlier", "warning", 'projects["b"].url'],
      ["value", "error", "defaults.gate"],
    ]);
  });

  test("the keys beside projects are checked too, and left as they are", () => {
    const r = normaliseProductConfig({ gate: "nonsense", identity: 2, projects: { a: { gate: "sometimes" } } }, projects);
    expect(r.problems.map((p) => [p.kind, p.level, p.path])).toEqual([
      ["value", "error", "gate"],
      ["value", "error", 'projects["a"].gate'],
    ]);
    expect(r.config).toMatchObject({ gate: "nonsense", identity: 2 });
  });

  test("a key the product does not read is unsupported, and no earlier spelling", () => {
    const r = normaliseProductConfig({ forges: ["github"], forge: { url: "https://g" } }, single);
    expect(r.problems.map((p) => [p.kind, p.level, p.path])).toEqual([
      ["earlier", "warning", "forge.url"],
      ["unsupported", "warning", "forges"],
    ]);
  });

  test("a pair under a varying name is found", () => {
    const r = normaliseProductConfig({ approval_rules: { ops: { count: 2, quorum: 3 } } }, single);
    expect(r.config).toEqual({ approval_rules: { ops: { quorum: 3 } } });
    expect(r.problems.filter((p) => p.kind === "pair")).toEqual([
      { level: "error", kind: "pair", path: "approval_rules.ops.quorum", key: "approval_rules.<rule>.count", message: "and approval_rules.ops.count are both set; set approval_rules.ops.count alone" },
    ]);
  });
});
