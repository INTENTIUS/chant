/**
 * The lexicons' own post-synth checks over a build, as lint findings: what
 * `chant lint` runs after its source rules, and `chant graph` puts on
 * `meta.lint`. No Node import, so `../audit/browser.ts` runs it in a page.
 */

import type { Declarable } from "../declarable";
import { getProvenance } from "../provenance";
import type { SerializerResult } from "../serializer";
import { runPostSynthChecks, type PostSynthCheck, type PostSynthDiagnostic } from "./post-synth";
import type { LintDiagnostic, RuleConfig } from "./rule";
import { applyConfiguredPreset, applyConfiguredSeverity, resolvePresetIds } from "./severity";
import { applyInlineSuppressions } from "./suppressions";

/** What the checks need of a lexicon; a `LexiconPlugin` is one. */
export interface CheckedLexicon {
  name: string;
  serializer: { name: string };
  postSynthChecks?(): PostSynthCheck[];
  lintPresets?(): Record<string, string[]>;
}

/**
 * Run each lexicon plugin's own post-synth checks over a build result, each
 * plugin seeing only its own lexicon's output. Shared by `chant build` and
 * `chant lint` (#3750), so the two run the same checks over the same scoping;
 * each caller then applies `lint.presets`, `lint.rules` and inline
 * suppressions its own way. A plugin with no checks yields no entry.
 */
export function runLexiconPostSynthChecks<P extends CheckedLexicon>(
  plugins: readonly P[],
  result: Parameters<typeof runPostSynthChecks>[1],
  env: string | undefined,
  opts?: Parameters<typeof runPostSynthChecks>[3],
): Array<{ plugin: P; diagnostics: PostSynthDiagnostic[] }> {
  const batches: Array<{ plugin: P; diagnostics: PostSynthDiagnostic[] }> = [];
  for (const plugin of plugins) {
    if (!plugin.postSynthChecks) continue;
    const checks = plugin.postSynthChecks();
    if (checks.length === 0) continue;

    // Scope outputs to this plugin's lexicon so cross-lexicon outputs don't
    // interfere. Outputs are keyed by the serializer's lexicon name (the
    // build partition key), which differs from plugin.name for a dialect like
    // forgejo (plugin "forgejo", serializer "github").
    const outputKey = plugin.serializer.name;
    const scopedOutputs = new Map<string, string | SerializerResult>();
    const pluginOutput = result.outputs.get(outputKey);
    if (pluginOutput !== undefined) {
      scopedOutputs.set(outputKey, pluginOutput);
    }

    const scopedResult = { ...result, outputs: scopedOutputs };
    batches.push({ plugin, diagnostics: runPostSynthChecks(checks, scopedResult, env, opts) });
  }
  return batches;
}

/** `lint.presets` names a preset its lexicon does not have. */
export class UnknownPresetError extends Error {}

export interface LexiconLintOptions {
  plugins: readonly CheckedLexicon[];
  result: Parameters<typeof runPostSynthChecks>[1];
  /** The project's `lint` section. */
  lint: { rules?: Record<string, RuleConfig>; presets?: Record<string, string> };
  /** Where a finding that names no declared entity is reported. */
  fallbackFile: string;
  env?: string;
  context?: Parameters<typeof runPostSynthChecks>[3];
}

type PostSynthFinding = Pick<PostSynthDiagnostic, "checkId" | "severity" | "message" | "entity" | "locator">;

/** A post-synth finding as a lint one: at `1:1` in the file that declared its entity, or in `fallbackFile`. */
export function lintDiagnosticOf(entities: ReadonlyMap<string, Declarable>, fallbackFile: string): (d: PostSynthFinding) => LintDiagnostic {
  return (d) => {
    const declared = d.entity ? entities.get(d.entity) : undefined;
    return {
      file: (declared && getProvenance(declared)?.sourceFile) || fallbackFile,
      line: 1,
      column: 1,
      ruleId: d.checkId,
      severity: d.severity,
      message: `${d.entity ? `[${d.entity}] ` : ""}${d.message}`,
      ...(d.entity ? { entity: d.entity } : {}),
      ...(d.locator ? { locator: d.locator } : {}),
    };
  };
}

/**
 * Run each lexicon's checks and apply `lint.presets`, then `lint.rules`, then
 * inline `chant-ignore` comments, the order `chant build` applies them in.
 * Throws {@link UnknownPresetError}.
 */
export function lexiconLintDiagnostics(opts: LexiconLintOptions): { diagnostics: LintDiagnostic[]; suppressed: Array<LintDiagnostic & { reason?: string }> } {
  const { result, lint } = opts;
  const diagnostics: LintDiagnostic[] = [];
  const suppressed: Array<LintDiagnostic & { reason?: string }> = [];
  const toLint = lintDiagnosticOf(result.entities, opts.fallbackFile);
  for (const { plugin, diagnostics: raw } of runLexiconPostSynthChecks(opts.plugins, result, opts.env, opts.context)) {
    let presetIds: Set<string> | undefined;
    try {
      presetIds = resolvePresetIds(plugin.lintPresets?.(), lint.presets?.[plugin.name] ?? "recommended", plugin.name);
    } catch (err) {
      throw new UnknownPresetError(err instanceof Error ? err.message : String(err));
    }
    const afterPreset = applyConfiguredPreset(raw, presetIds, lint.rules).diagnostics;
    const afterConfig = applyConfiguredSeverity(afterPreset, lint.rules).diagnostics;
    const inline = applyInlineSuppressions(afterConfig, result.entities, lint.rules);
    for (const d of inline.diagnostics) diagnostics.push(toLint(d));
    for (const d of inline.suppressed) suppressed.push({ ...toLint(d), reason: "chant-ignore" });
    for (const m of inline.meta) {
      diagnostics.push({ file: m.file, line: m.line, column: 1, ruleId: m.checkId, severity: m.severity, message: m.message });
    }
  }
  return { diagnostics, suppressed };
}
