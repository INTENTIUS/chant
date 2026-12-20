/**
 * The Checkov converter (#5679): the committed record, rule files and docs
 * page agree with each other, conditions convert with Checkov's path
 * semantics, and a checkout at another version is refused.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { evaluate, jsonScope, type Condition } from "../../packages/core/src/rule-description";
import { CHECKOV_PIN } from "../../lexicons/terraform/src/checkov/pin";
import { CONVERSION, REPLAY, REPO, RULES_DIR, checkVersion, convertDefinition, fileName, renderPage, type Conversion, type ReplayVerdict } from "./convert";

const conversion = JSON.parse(readFileSync(CONVERSION, "utf-8")) as Conversion;
const replay = JSON.parse(readFileSync(REPLAY, "utf-8")) as Record<string, ReplayVerdict>;

describe("the committed conversion", () => {
  test("is of the pinned release", () => {
    expect(conversion).toMatchObject({ version: CHECKOV_PIN.version, commit: CHECKOV_PIN.commit });
  });

  test("every converted policy has a rule file naming its source and licence; every other policy has a reason", () => {
    for (const p of conversion.policies) {
      if (p.status === "converted") {
        const text = readFileSync(join(RULES_DIR, fileName(p.id)), "utf-8");
        expect(text).toContain(`Converted from Checkov ${CHECKOV_PIN.version}`);
        expect(text).toContain(p.file);
        expect(text).toContain("Copyright 2019 Palo Alto Networks");
        expect(text).toContain("This file was changed");
        expect(replay[p.id], `${p.id} has no replay verdict`).toBeDefined();
      } else {
        expect(p.reason).toBeTruthy();
        expect(existsSync(join(RULES_DIR, fileName(p.id)))).toBe(false);
      }
    }
  });

  test("a policy that does not ship says why", () => {
    for (const [id, v] of Object.entries(replay)) if (!v.ships) expect(v.reason, id).toBeTruthy();
  });

  test("the docs page is the one the converter renders", () => {
    const page = readFileSync(join(REPO, "lexicons/terraform/docs/pages/checkov.mdx"), "utf-8");
    expect(page).toBe(renderPage(conversion, replay));
  });
});

describe("conditions", () => {
  const route = (routes: unknown[]) => jsonScope({ route: routes }, { attrs: convertDefinition(def).attrs }, () => false);
  const def = {
    or: [
      { cond_type: "attribute", resource_types: ["aws_route_table"], attribute: "route.*.instance_id", operator: "not_exists" },
      { cond_type: "attribute", resource_types: ["aws_route_table"], attribute: "route.*.cidr_block", operator: "not_contains", value: "0.0.0.0/0" },
    ],
  };
  const c = convertDefinition(def);
  const holds = (routes: unknown[]) => evaluate(c.require, route(routes)).state;

  test("a * path: no element setting the attribute makes not_exists hold", () => {
    expect(holds([])).toBe("true");
    expect(holds([{ cidr_block: "0.0.0.0/0" }])).toBe("true");
  });

  test("a * path: not_contains must hold for every element that sets the attribute", () => {
    expect(holds([{ instance_id: "i-1", cidr_block: "10.0.0.0/8" }])).toBe("true");
    expect(holds([{ instance_id: "i-1", cidr_block: "10.0.0.0/8" }, { instance_id: "i-2", cidr_block: "0.0.0.0/0" }])).toBe("false");
  });

  test("a * path: equals holds for one matching element, and is false with no element", () => {
    const eq = convertDefinition({ cond_type: "attribute", resource_types: ["t"], attribute: "rule.*.action", operator: "equals", value: "deny" });
    const at = (rules: unknown[]) => evaluate(eq.require, jsonScope({ rule: rules }, { attrs: eq.attrs }, () => false)).state;
    expect(at([{ action: "allow" }, { action: "deny" }])).toBe("true");
    expect(at([])).toBe("false");
  });

  test("text values are typed: \"true\" against a bool, ignore-case equality on a bool becomes equality", () => {
    const b = convertDefinition({ cond_type: "attribute", resource_types: ["t"], attribute: "deletion_protection", operator: "equals_ignore_case", value: "TRUE" });
    expect(b.attrTypes).toEqual({ deletion_protection: "bool" });
    expect(b.require).toEqual({ attr: "deletion_protection", op: "equals", value: true });
  });

  test("blocks naming different types are guarded by the resource's type", () => {
    const g = convertDefinition({
      or: [
        { cond_type: "attribute", resource_types: ["aws_route"], attribute: "instance_id", operator: "not_exists" },
        { cond_type: "attribute", resource_types: ["aws_route_table"], attribute: "propagating_vgws", operator: "exists" },
      ],
    });
    expect(g.guarded).toBe(true);
    expect(g.types).toEqual(["aws_route", "aws_route_table"]);
    const on = (type: string, root: unknown) => evaluate(g.require as Condition, jsonScope(root, { attrs: g.attrs, defaults: { "@resource_type": type } }, () => false)).state;
    expect(on("aws_route", { instance_id: "i-1", propagating_vgws: ["v"] })).toBe("false");
    expect(on("aws_route_table", { instance_id: "i-1", propagating_vgws: ["v"] })).toBe("true");
  });

  test("a top-level resource_type filter narrows the judged types", () => {
    const f = convertDefinition({
      and: [
        { cond_type: "filter", attribute: "resource_type", operator: "within", value: ["aws_lb_listener"] },
        { cond_type: "attribute", resource_types: ["aws_lb_listener", "aws_alb_listener"], attribute: "protocol", operator: "equals", value: "HTTPS" },
      ],
    });
    expect(f.types).toEqual(["aws_lb_listener"]);
  });
});

describe("the pinned version", () => {
  test("a checkout at another version is refused, and allowed when told", () => {
    const dir = mkdtempSync(join(tmpdir(), "checkov-pin-"));
    mkdirSync(join(dir, "checkov"));
    writeFileSync(join(dir, "checkov", "version.py"), "version = '3.0.0'\n");
    expect(() => checkVersion(dir, false)).toThrow(/version\.py says 3\.0\.0, the pin is 3\.4\.15/);
    expect(() => checkVersion(dir, true)).not.toThrow();
  });
});
