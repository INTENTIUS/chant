import { describe, test, expect } from "vitest";
import { readdirSync } from "fs";
import { join } from "path";
import { PRIOR_ART, RULE_CATALOG, RULE_CATEGORY, auditRule, resolveAuditCatalog, canonicalRuleId } from "./catalog";
import { loadPlugins } from "../cli/plugins";

/**
 * Every lexicon in the repo, enumerated rather than listed (#1346).
 *
 * This was nine hardcoded names. It missed fountain, which contributes a
 * catalog, and could not notice fly, which did not — so their six
 * post-synth checks reached `chant audit` with no title, tier, fix kind, or
 * category, and the guard meant to catch exactly that was blind to them. A
 * thirteenth lexicon would have been invisible to it on arrival.
 */
const AUDIT_LEXICONS = readdirSync(join(__dirname, "../../../../lexicons"), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

/** Post-synth check ids — what the catalog is required to cover. */
async function realCheckIds(): Promise<Set<string>> {
  const plugins = await loadPlugins(AUDIT_LEXICONS);
  const ids = new Set<string>();
  for (const plugin of plugins) {
    for (const check of plugin.postSynthChecks?.() ?? []) {
      ids.add(check.id);
    }
  }
  return ids;
}

/**
 * Every rule id a lexicon ships, post-synth or lint — what a catalog entry is
 * allowed to name.
 *
 * Wider than {@link realCheckIds} on purpose. A catalog must cover the
 * post-synth checks, because those are what `chant audit` surfaces, but an
 * entry for a lint rule is not stale: fountain documents FTN001, a lint rule,
 * because a reader hitting it wants the same metadata. Requiring the reverse —
 * an entry for every lint rule in every lexicon — would be a much larger claim
 * than the audit makes.
 */
async function shippedRuleIds(): Promise<Set<string>> {
  const plugins = await loadPlugins(AUDIT_LEXICONS);
  const ids = new Set<string>();
  for (const plugin of plugins) {
    for (const check of plugin.postSynthChecks?.() ?? []) ids.add(check.id);
    for (const rule of plugin.lintRules?.() ?? []) ids.add(rule.id);
  }
  return ids;
}

/** The effective catalog the auditor uses — core static + every lexicon's contributed entries (#687). */
const aggregate = () => resolveAuditCatalog(AUDIT_LEXICONS);

describe("RULE_CATALOG (aggregated: core static + lexicon-contributed, #687)", () => {
  test("covers every post-synth check the lexicons ship (no missing ids)", async () => {
    const [real, catalog] = [await realCheckIds(), await aggregate()];
    const missing = [...real].filter((id) => !(id in catalog)).sort();
    expect(missing).toEqual([]);
  });

  test("has no stale entries that aren't real rules", async () => {
    const [shipped, catalog] = [await shippedRuleIds(), await aggregate()];
    const stale = Object.keys(catalog)
      .filter((id) => !shipped.has(id))
      // Core's own cross-cutting ids are not any one lexicon's to ship.
      .filter((id) => !(id in RULE_CATALOG))
      // A deprecated rule is deliberately kept in the catalog after its check
      // stops shipping (chant #2113). That's the whole point of `deprecated`
      // over deleting the entry, so it's not "stale" the way an orphaned
      // entry with no explanation is.
      .filter((id) => !catalog[id]?.deprecated)
      .sort();
    expect(stale).toEqual([]);
  });

  test("every lexicon that ships post-synth checks contributes a catalog for them", async () => {
    const plugins = await loadPlugins(AUDIT_LEXICONS);
    const uncatalogued = plugins
      .map((plugin) => {
        const checks = (plugin.postSynthChecks?.() ?? []).map((c) => c.id);
        const catalog = plugin.auditCatalog?.() ?? {};
        const missing = checks.filter((id) => !(id in catalog) && !(id in RULE_CATALOG));
        return missing.length > 0 ? `${plugin.name}: ${missing.join(", ")}` : undefined;
      })
      .filter((entry): entry is string => entry !== undefined);
    expect(uncatalogued).toEqual([]);
  });

  test("every entry has a title, remediation, and valid tier/fixKind/category", async () => {
    for (const [id, m] of Object.entries(await aggregate())) {
      expect(m.id, `${id} id matches key`).toBe(id);
      expect(m.title.length, `${id} has a title`).toBeGreaterThan(0);
      expect(m.remediation.length, `${id} has remediation`).toBeGreaterThan(0);
      expect(["merge-worthy", "report-only"]).toContain(m.tier);
      expect(["deterministic", "guidance"]).toContain(m.fixKind);
      expect(["security", "correctness", "best-practice", "efficiency"], `${id} has a valid category`).toContain(m.category);
    }
  });

  test("core's own static entries are categorized from the curated map (no fallback)", () => {
    // core's `meta()` falls back to "best-practice" only if RULE_CATEGORY is
    // missing an id. Lexicon-contributed entries carry their own category via
    // `auditRule`, so this invariant applies to the core static map only.
    const uncategorized = Object.keys(RULE_CATALOG).filter((id) => !(id in RULE_CATEGORY)).sort();
    expect(uncategorized, "core static rules missing an explicit RULE_CATEGORY entry").toEqual([]);
  });

  test("an authority entry is well-formed: a name and an https URL", async () => {
    for (const [id, m] of Object.entries(await aggregate())) {
      for (const a of m.authority ?? []) {
        expect(a.name.length, `${id} authority name`).toBeGreaterThan(0);
        expect(a.url.startsWith("https://"), `${id} authority url ${a.url}`).toBe(true);
      }
    }
  });

  test("a rule with an authority and no stated category is security", () => {
    const m = auditRule("ZZZ002", "merge-worthy", "guidance", "t", "r", { authority: [{ name: "A", url: "https://example.invalid/a" }] });
    expect(m.category).toBe("security");
  });

  test("a Terraform set rule keeps a stated non-security category beside its citation", async () => {
    const catalog = await resolveAuditCatalog(["terraform"]);
    for (const id of ["TF202", "TF310", "TF411"]) {
      const m = catalog[id];
      expect(m, `${id} present`).toBeDefined();
      expect(m.authority?.length ?? 0, `${id} cites an authority`).toBeGreaterThan(0);
      expect(m.category, `${id} is not forced to security`).not.toBe("security");
    }
  });

  test("lineage entries key into PRIOR_ART, link over https, and use a known relation", async () => {
    const relations = new Set(["equivalent", "overlaps", "extends"]);
    for (const [id, m] of Object.entries(await aggregate())) {
      for (const l of m.lineage ?? []) {
        expect(l.tool in PRIOR_ART, `${id} credits unregistered tool "${l.tool}"`).toBe(true);
        expect(l.url.startsWith("https://"), `${id} lineage url ${l.url}`).toBe(true);
        expect(relations.has(l.relation), `${id} lineage relation ${l.relation}`).toBe(true);
      }
    }
  });

  test("lineage is credit, not authority: it never forces a category or tier", () => {
    const m = auditRule("ZZZ001", "report-only", "guidance", "t", "r", {
      lineage: [{ tool: Object.keys(PRIOR_ART)[0] as never, url: "https://example.invalid/x", relation: "overlaps" }],
    });
    expect(m.category).toBe("best-practice");
    expect(m.tier).toBe("report-only");
    expect(m.lineage?.length).toBe(1);
  });

  test("every registered prior-art tool is credited by at least one rule", async () => {
    const used = new Set<string>();
    for (const m of Object.values(await aggregate())) for (const l of m.lineage ?? []) used.add(l.tool);
    const idle = Object.keys(PRIOR_ART).filter((k) => !used.has(k)).sort();
    expect(idle, "PRIOR_ART entries no rule credits").toEqual([]);
  });

  test("flagship security rules carry an authority citation", async () => {
    const catalog = await aggregate();
    const flagship = ["GHA017", "GHA021", "GHA029", "GHA033", "GHA034", "GHA036", "GHA037", "WGL016", "WGL029"];
    for (const id of flagship) {
      const m = catalog[id];
      expect(m, `${id} present`).toBeDefined();
      expect(m!.tier).toBe("merge-worthy");
      expect((m!.authority?.length ?? 0), `${id} has authority`).toBeGreaterThan(0);
    }
  });

  test("a deprecated id must still resolve (chant #2113): the inverse of the every-check-has-metadata test above", async () => {
    // A retired check ships no runtime PostSynthCheck any more, so it is
    // absent from `realCheckIds()`/`shippedRuleIds()` — that's what makes it
    // "deprecated" rather than merely renamed. The catalog entry, and its
    // resolution, must survive that removal.
    const catalog = {
      ...RULE_CATALOG,
      ZZZ900: auditRule("ZZZ900", "report-only", "guidance", "Retired check", "No longer applicable.", {
        category: "best-practice",
      }),
    };
    catalog.ZZZ900.deprecated = "superseded by ZZZ901";
    expect(catalog.ZZZ900).toBeDefined();
    expect(catalog.ZZZ900.deprecated).toBe("superseded by ZZZ901");
    expect(canonicalRuleId("ZZZ900", catalog)).toBe("ZZZ900");
  });

  test("deterministic fixes are limited to the safe mechanical set", async () => {
    const deterministic = Object.values(await aggregate())
      .filter((m) => m.fixKind === "deterministic")
      .map((m) => m.id)
      .sort();
    // TF016 and TF019 (#2110) are the first report-only rules in the set: both
    // unquote or delete exactly the flagged line, which is as mechanical as
    // pinning an action, and `report-model.ts` renders them as quick wins for
    // that reason. Every entry here needs a case in `proof.ts`'s `proveFix`.
    expect(deterministic).toEqual(
      ["GHA017", "GHA021", "GHA029", "GHA030", "GHA033", "TF016", "TF019", "WGL031"].sort(),
    );
  });
});

describe("auditRule (lexicon-facing catalog constructor, #687)", () => {
  test("an authority citation keeps a stated category", () => {
    const r = auditRule("WAW999", "merge-worthy", "guidance", "T", "fix", {
      authority: [{ name: "AWS", url: "https://x" }],
      category: "best-practice",
    });
    expect(r.category).toBe("best-practice");
    expect(r.tier).toBe("merge-worthy");
    expect(r.yamlBased).toBe(true);
  });

  test("without authority, the explicit category is used (default best-practice)", () => {
    expect(auditRule("X1", "report-only", "deterministic", "T", "fix", { category: "correctness" }).category).toBe(
      "correctness",
    );
    expect(auditRule("X2", "report-only", "guidance", "T", "fix").category).toBe("best-practice");
  });
});

describe("canonicalRuleId (chant #2113, alias resolution)", () => {
  const catalog: Record<string, ReturnType<typeof auditRule>> = {
    NEW001: { ...auditRule("NEW001", "report-only", "guidance", "T", "r"), aliases: ["OLD001", "LEGACY_OLD"] },
  };

  test("a canonical id passes through unchanged", () => {
    expect(canonicalRuleId("NEW001", catalog)).toBe("NEW001");
  });

  test("an alias resolves to the canonical id", () => {
    expect(canonicalRuleId("OLD001", catalog)).toBe("NEW001");
    expect(canonicalRuleId("LEGACY_OLD", catalog)).toBe("NEW001");
  });

  test("an id that is neither a key nor an alias passes through unchanged", () => {
    expect(canonicalRuleId("NOBODY_KNOWS_THIS", catalog)).toBe("NOBODY_KNOWS_THIS");
  });

  test("defaults to the static core RULE_CATALOG when no catalog is given", () => {
    expect(canonicalRuleId("SEC001")).toBe("SEC001");
  });
});

describe("resolveAuditCatalog (#687 aggregation seam)", () => {
  test("with no lexicons, returns a copy of the static core catalog", async () => {
    const resolved = await resolveAuditCatalog([]);
    expect(resolved).toEqual(RULE_CATALOG);
    expect(resolved).not.toBe(RULE_CATALOG); // a copy, not the same reference
  });

  test("a lexicon's contributed catalog is merged over static, and static ids are preserved", async () => {
    // aws contributes its WAW* block (#687 phase 3): it's absent from the core
    // static catalog but present in the resolved aggregate, and every static id
    // is still intact.
    const resolved = await resolveAuditCatalog(["aws"]);
    expect(RULE_CATALOG.WAW018).toBeUndefined();
    expect(resolved.WAW018?.category).toBe("security"); // authority-backed
    expect(resolved.WAW010?.tier).toBe("report-only");
    for (const [id, m] of Object.entries(RULE_CATALOG)) {
      expect(resolved[id]).toEqual(m);
    }
  });

  test("an unresolvable lexicon package falls back to the static catalog (tolerant)", async () => {
    expect(await resolveAuditCatalog(["definitely-not-a-lexicon"])).toEqual(RULE_CATALOG);
  });
});
