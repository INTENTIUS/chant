/**
 * What a project's `lint.rules` and `lint.presets` make of findings already
 * produced. No Node import: `./config.ts` reads the config off a disk and
 * re-exports this, and `../audit/browser.ts` runs it in a page.
 */

import { canonicalRuleId, type RuleMeta } from "../audit/catalog-core";
import type { PostSynthDiagnostic } from "./post-synth";
import type { RuleConfig, Severity } from "./rule";

/**
 * Parsed rule configuration with severity and optional options
 */
export interface ParsedRuleConfig {
  severity: "off" | Severity;
  options?: Record<string, unknown>;
}

/**
 * Parse a rule config value into severity and options
 */
export function parseRuleConfig(value: RuleConfig): ParsedRuleConfig {
  if (typeof value === "string") {
    return { severity: value as "off" | Severity };
  }

  if (!Array.isArray(value) || value.length !== 2) {
    throw new Error(`Invalid rule config: expected a severity string or [severity, options] tuple`);
  }

  const [severity, options] = value;

  if (typeof severity !== "string" || !isValidSeverity(severity)) {
    throw new Error(
      `Invalid rule config: severity "${severity}" must be "off", "error", "warning", or "info"`
    );
  }

  if (typeof options !== "object" || options === null || Array.isArray(options)) {
    throw new Error(`Invalid rule config: options must be a plain object`);
  }

  return { severity, options };
}

/**
 * Resolve one check/rule id's effective severity (and options) against an
 * already-resolved `lint.rules` map — the ONE place `"off"`/severity-override
 * resolution happens, so a rule id behaves identically regardless of which
 * phase produced it.
 *
 * chant #1138 — before this, the same `lint.rules: { ID: "off" }` config was
 * resolved by two independent call sites that had grown their own copy of
 * this logic (`../cli/commands/lint.ts`'s `getDefaultRules` for AST COR/EVL
 * rules, and its `runComponentCheckDiagnostics` for whole-component COMP*
 * checks) — identical in effect, but a rule id's suppression having two
 * places to (potentially, eventually) diverge is itself the bug class #1138
 * is about. Both were converted to call this instead, and post-synth checks/
 * policies (`./post-synth.ts`'s `applyConfiguredSeverity`) now go through it
 * too, closing the gap the issue reports: a post-synth check id honors
 * `lint.rules` exactly like an AST rule id does.
 *
 * `rules` takes the already-resolved map (`config.rules`, or
 * `resolveRulesForFile`'s per-file merge) rather than a whole `LintConfig` —
 * callers that need per-file `overrides` resolve that first; post-synth
 * checks have no per-file scope to begin with (see {@link
 * ./post-synth.ts!PostSynthDiagnostic}'s doc for why), so they always pass
 * `config.rules` directly.
 *
 * `catalog` (chant #2113) is optional and off by default: pass a resolved
 * audit catalog to also honor a `rules` key that names one of `id`'s
 * `RuleMeta.aliases` rather than `id` itself. A project's
 * `lint.rules: { OLD_ID: "off" }` then keeps suppressing the rule after it
 * is renamed/renumbered, instead of silently starting to match nothing. Every
 * existing call site omits `catalog` and is unaffected; a caller that has one
 * handy (an audit-shaped consumer, not `chant build`'s post-synth loop, which
 * has no catalog readily resolved at that point) opts in by passing it.
 */
export function resolveConfiguredSeverity(
  rules: Record<string, RuleConfig> | undefined,
  id: string,
  defaultSeverity: Severity,
  catalog?: Record<string, RuleMeta>,
): ParsedRuleConfig {
  const configValue = rules?.[id];
  if (configValue !== undefined) return parseRuleConfig(configValue);
  if (catalog && rules) {
    for (const [key, value] of Object.entries(rules)) {
      if (canonicalRuleId(key, catalog) === id) return parseRuleConfig(value);
    }
  }
  return { severity: defaultSeverity };
}

/**
 * Validate that a severity string is valid
 */
function isValidSeverity(value: string): value is "off" | Severity {
  return value === "off" || value === "error" || value === "warning" || value === "info";
}

/** Result of applying `lint.rules` to a set of post-synth diagnostics. */
export interface PostSynthSeverityResult {
  /** Diagnostics after config resolution — `"off"`-suppressed ones removed, everything else at its resolved severity. */
  diagnostics: PostSynthDiagnostic[];
  /**
   * Diagnostics `lint.rules` turned `"off"`, unaltered — present so a caller
   * can report a count (chant #1138) rather than the finding simply
   * vanishing, mirroring `../lint/engine.ts`'s `LintRunResult.suppressed` for
   * AST rules.
   */
  suppressed: PostSynthDiagnostic[];
}

/**
 * Apply `lint.rules` severity overrides to already-produced post-synth
 * diagnostics — one lexicon-shipped check's findings, or one project's
 * `lint.policies` findings, it doesn't matter which: both are plain
 * `PostSynthDiagnostic[]` by the time they reach this function, so both go
 * through the identical resolution an AST rule id or a COMP* check id gets
 * (`resolveConfiguredSeverity`, above), keyed by `diag.checkId` instead of
 * `LintRule.id`/`ComponentCheck.id`. `"off"` suppresses (moved to
 * `suppressed`); any other configured severity replaces `diag.severity`,
 * exactly as a config override changes an AST diagnostic's reported level.
 *
 * Lives here rather than in `./post-synth.ts` (where `PostSynthDiagnostic` is
 * declared) on purpose: `post-synth.ts` is a leaf every lexicon's checks
 * import as a real runtime module, and this file brings the rule catalog with
 * it. Only the TYPE (`PostSynthDiagnostic`) crosses, which costs nothing at
 * runtime.
 *
 * chant #1138 — deliberately does NOT also honor `chant-disable` source
 * comments. `PostSynthDiagnostic` has no source anchor to disable AT — see
 * its doc comment (`./post-synth.ts`) for why `entity` doesn't supply one —
 * so there is no coherent site to check for a directive. Even in the one case
 * a real anchor sometimes exists (a live, in-process `ctx.entities` value
 * stamped with build provenance, `../provenance.ts`'s `getProvenance`), it
 * would not generalize: not every check sets `entity`, `entity` isn't
 * guaranteed to be an entities-map key (it's a name in the synthesized
 * OUTPUT — a CFN logical id, a k8s `metadata.name` — which a serializer is
 * free to have derived, prefixed, or renamed from the source-level entity
 * name), and that provenance never crosses the `--sandbox` policy child's
 * JSON wire (`../discovery/entity-wire-codec.ts` doesn't carry it, and
 * re-deriving it on the far side would mean sending source file paths into a
 * channel that's supposed to carry only the resolved build). Building
 * directive suppression on a sometimes-present, sometimes-not anchor would
 * make `chant build` and `chant build --sandbox` disagree about the
 * identical finding depending on which path happened to still have the
 * entity object around — precisely the kind of inconsistency #1138 exists to
 * remove. Config severity (`"off"`) is the one suppression surface this can
 * offer uniformly; a check that wants a per-instance escape hatch can read
 * `ctx.env`/its own options to decide not to emit a diagnostic at all.
 *
 * chant #2111 adds a second, narrower surface next to this one:
 * `./suppressions.ts`'s `applyInlineSuppressions` matches `diag.entity`
 * against `ctx.entities` (a source-level map key every `PostSynthContext`
 * carries) instead of a name in the synthesized output, so it sidesteps the
 * exact mismatch this comment describes. It is opt-in per lexicon (an entity
 * has to carry a `suppressions` field) and runs as its own pass, right after
 * this one, in both `chant build` and `chant audit`. See that module's doc
 * for the full reasoning.
 *
 * `catalog` (chant #2113, optional) passes straight through to
 * `resolveConfiguredSeverity` above for alias resolution; see its doc for
 * what that buys and why it's opt-in.
 */
export function applyConfiguredSeverity(
  diagnostics: readonly PostSynthDiagnostic[],
  rules: Record<string, RuleConfig> | undefined,
  catalog?: Record<string, RuleMeta>,
): PostSynthSeverityResult {
  const kept: PostSynthDiagnostic[] = [];
  const suppressed: PostSynthDiagnostic[] = [];

  for (const diag of diagnostics) {
    const resolved = resolveConfiguredSeverity(rules, diag.checkId, diag.severity, catalog);
    if (resolved.severity === "off") {
      suppressed.push(diag);
      continue;
    }
    kept.push(resolved.severity === diag.severity ? diag : { ...diag, severity: resolved.severity });
  }

  return { diagnostics: kept, suppressed };
}

/**
 * Result of applying a lexicon preset to a set of post-synth diagnostics.
 * Shaped like {@link PostSynthSeverityResult} so a caller threading both
 * through (a preset filter, then a severity override) handles them the same
 * way. See `applyConfiguredPreset` below.
 */
export interface PostSynthPresetResult {
  /** Diagnostics whose check id the active preset enables (or that `rules` explicitly configures, see below). */
  diagnostics: PostSynthDiagnostic[];
  /** Diagnostics the active preset excluded, unaltered. Countable rather than silently dropped, mirroring `PostSynthSeverityResult.suppressed`. */
  suppressed: PostSynthDiagnostic[];
}

/**
 * Resolve `lint.presets`' name for one lexicon into the set of check ids that
 * preset enables (chant #2113). Names joined with `+` are unioned (#5679). `presets` is what a lexicon plugin's
 * `lintPresets()` returns (`../lexicon.ts`). A lexicon that ships none
 * passes `undefined` here, in which case this returns `undefined` and
 * `applyConfiguredPreset` below becomes a no-op (every rule reports, exactly
 * today's behavior for a lexicon this feature doesn't touch).
 *
 * An unrecognized preset name, alone or as one part of a `+` union, throws an
 * error naming the bad name, the lexicon and the names it has. It never
 * widens what runs. A lexicon with no presets ignores the name (`undefined`).
 */
export function resolvePresetIds(
  presets: Record<string, string[]> | undefined,
  presetName: string,
  lexicon = "the lexicon",
): Set<string> | undefined {
  if (!presets) return undefined;
  const bad = unknownPresetNames(presets, presetName);
  if (bad.length > 0) throw new Error(unknownPresetMessage(presets, bad, lexicon));
  const out = new Set<string>();
  for (const name of presetName.split("+").map((n) => n.trim())) {
    for (const id of presets[name]!) out.add(id);
  }
  return out;
}

/** The parts of a (possibly `+`-joined) preset name that `presets` does not define. */
export function unknownPresetNames(presets: Record<string, string[]>, presetName: string): string[] {
  return presetName.split("+").map((n) => n.trim()).filter((n) => !Object.prototype.hasOwnProperty.call(presets, n));
}

/** The error for an unknown preset name: the bad name(s), the lexicon, and the names it has. */
export function unknownPresetMessage(presets: Record<string, string[]>, bad: string[], lexicon: string): string {
  const names = bad.map((n) => `"${n}"`).join(", ");
  return `lint.presets.${lexicon}: unknown preset ${names} for lexicon "${lexicon}". Its presets are: ${Object.keys(presets).join(", ")}. Join names with "+" to combine them.`;
}

/**
 * Filter post-synth diagnostics down to an active preset's ids (chant
 * #2113). `presetIds` is `resolvePresetIds`'s output. `undefined` disables
 * filtering entirely (a lexicon with no presets), matching tflint's own precedence chain (`--only` / rule config,
 * then preset, then `disabled_by_default`, `tflint-ruleset-terraform`'s
 * config docs): an explicit `lint.rules` entry for a check id always keeps
 * that id's findings, whether or not the active preset includes it, so a
 * project can opt a single report-only rule back in under `recommended`
 * without switching its whole lexicon to `all`.
 */
export function applyConfiguredPreset(
  diagnostics: readonly PostSynthDiagnostic[],
  presetIds: Set<string> | undefined,
  rules: Record<string, RuleConfig> | undefined,
): PostSynthPresetResult {
  if (!presetIds) return { diagnostics: [...diagnostics], suppressed: [] };

  const kept: PostSynthDiagnostic[] = [];
  const suppressed: PostSynthDiagnostic[] = [];
  for (const diag of diagnostics) {
    if (presetIds.has(diag.checkId) || rules?.[diag.checkId] !== undefined) kept.push(diag);
    else suppressed.push(diag);
  }
  return { diagnostics: kept, suppressed };
}
