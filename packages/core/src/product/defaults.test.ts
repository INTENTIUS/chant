import { describe, expect, test } from "vitest";
import { PLYWOOD, TERRAGUCCI } from "../__fixtures__/product-words";
import { resolveProductWords } from "../ci-product-words";
import type { ForgeKind } from "../pr-forge";
import { PRODUCT_CONFIG_DEFAULTS, PRODUCT_CONTRACT } from "./contract";
import { MOVED_DEFAULT_IDS, movedProductDefaults, productDefault } from "./defaults";

const words = { plywood: resolveProductWords(PLYWOOD), terragucci: resolveProductWords(TERRAGUCCI) };
const moved = (product: "plywood" | "terragucci", config: Record<string, unknown>, forge: ForgeKind = "github") => movedProductDefaults(config, { words: words[product], forge });
const one = (id: string, ...args: Parameters<typeof moved>) => moved(...args).find((m) => m.id === id);
const DRIFT = { drift: { schedule: "0 6 * * *" } };

describe("the shared defaults", () => {
  test("each default the contract says moved has a notice, and each notice a default that moved", () => {
    const ids = [
      ...PRODUCT_CONTRACT.flatMap((c) => (c.default && "moved" in c.default && c.default.moved ? [c.id] : [])),
      ...Object.entries(PRODUCT_CONFIG_DEFAULTS).flatMap(([key, d]) => ("moved" in d && d.moved ? [`config.${key}`] : [])),
    ];
    expect([...MOVED_DEFAULT_IDS].sort()).toEqual(ids.sort());
  });

  test("a default is read by its capability, and an unknown one is refused", () => {
    expect(productDefault("config.apply.when", "plywood", { promotion: ["dev"] })).toBe("release");
    expect(() => productDefault("config.none", "plywood")).toThrow(/no default for config.none/);
  });

  test("a config that uses nothing that moved has no notice", () => {
    for (const product of ["plywood", "terragucci"] as const) for (const m of moved(product, {})) expect(m.notice.startsWith(`${product}: `)).toBe(true);
  });
});

describe("locks.when", () => {
  test("is the apply stage, and plywood's repositories are told in its own words, apart from GitLab's", () => {
    expect(productDefault("config.locks.when", "plywood")).toBe("apply");
    expect(one("config.locks.when", "plywood", {})!.notice).toBe("plywood: locks are taken at up, so an open pull request holds none; they were taken at preview; set locks.when: preview to keep it");
    expect(one("config.locks.when", "plywood", {}, "gitlab")).toBeUndefined();
    expect(one("config.locks.when", "plywood", { locks: { when: "preview" } })).toBeUndefined();
    expect(one("config.locks.when", "plywood", { locks: { grain: "stack" } })).toBeDefined();
    expect(one("config.locks.when", "terragucci", {})).toBeUndefined();
  });
});

describe("respond.drift", () => {
  test("is an issue, and terragucci's repositories with a schedule and no response are told", () => {
    expect(productDefault("config.respond.drift", "terragucci")).toBe("issue");
    expect(one("config.respond.drift", "terragucci", DRIFT)!.notice).toBe("terragucci: drift the scheduled check finds is kept as an issue; it opened a pull-request; set respond.drift: pull-request to keep it");
    expect(one("config.respond.drift", "terragucci", { ...DRIFT, respond: { drift: "off" } })).toBeUndefined();
    expect(one("config.respond.drift", "terragucci", {})).toBeUndefined();
    expect(one("config.respond.drift", "plywood", DRIFT)).toBeUndefined();
  });
});

describe("exit.guard", () => {
  test("is 1 in every product, and a checkout with terragucci's guard is told", () => {
    for (const product of ["plywood", "terragucci"] as const) expect(productDefault("exit.guard", product)).toBe(1);
    expect(movedProductDefaults({}, { words: words.terragucci, guard: true }).map((m) => [m.id, m.from, m.to])).toContainEqual(["exit.guard", 3, 1]);
    expect(movedProductDefaults({}, { words: words.terragucci }).some((m) => m.id === "exit.guard")).toBe(false);
    expect(movedProductDefaults({}, { words: words.plywood, guard: true }).some((m) => m.id === "exit.guard")).toBe(false);
  });
});

describe("exit.drift", () => {
  test("is 2 in every product, and terragucci's repositories with a schedule are told", () => {
    for (const product of ["plywood", "terragucci"] as const) expect(productDefault("exit.drift", product)).toBe(2);
    expect(one("exit.drift", "terragucci", DRIFT)).toMatchObject({ from: 0, to: 2, notice: expect.stringContaining("exits 2; it exited 0") });
    expect(one("exit.drift", "terragucci", { drift: "0 6 * * *" })).toBeDefined();
    expect(one("exit.drift", "terragucci", {})).toBeUndefined();
    expect(one("exit.drift", "plywood", DRIFT)).toBeUndefined();
  });
});
