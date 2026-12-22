/**
 * The steps of an audit between its files and its report, as `chant audit`
 * (../cli/commands/audit.ts) takes them. No Node import, so `./browser.ts`
 * takes the same steps in a page: classify the files, scan the ones no lexicon
 * reads, read what the project's config turns on, and place the findings.
 */

import { unknownPresetMessage, unknownPresetNames } from "../lint/severity";
import type { AuditFinding, AuditInput } from "./audit-files";
import { RULE_CATALOG, type RuleMeta } from "./catalog-core";
import { classifyFiles, unclaimedFiles, type CandidateWalk, type DetectPlugin, type RepoFile, type UnclaimedFile } from "./discover-core";
import { auditNginxConfigs } from "./nginx";
import { applyRulePreset, type PresetResult, type RulePreset } from "./pull-request-preset";
import { scanForSecrets, type SecretsScanOptions } from "./secrets";
import { auditTerraformState } from "./terraform-state";
import { auditWranglerConfigs } from "./wrangler";

export function isMergeWorthy(f: AuditFinding, catalog: Record<string, RuleMeta> = RULE_CATALOG): boolean {
  return catalog[f.checkId]?.tier === "merge-worthy";
}

/** Merge the local `.chant-audit.json` config under any explicitly-passed options (options win). */
export function resolveSecretsOptions(fileConfig: SecretsScanOptions, explicit?: SecretsScanOptions): SecretsScanOptions {
  return {
    entropyThreshold: explicit?.entropyThreshold ?? fileConfig.entropyThreshold,
    entropyMinLength: explicit?.entropyMinLength ?? fileConfig.entropyMinLength,
    allow: [...(fileConfig.allow ?? []), ...(explicit?.allow ?? [])],
  };
}

/** Coverage caveats about what the audit could and couldn't see. */
export function coverageNotes(inputs: AuditInput[]): string[] {
  const notes: string[] = [];
  const withIncludes = inputs.filter((i) => i.lexicon === "gitlab" && /^include:/m.test(i.content)).length;
  if (withIncludes > 0) {
    notes.push(
      `${withIncludes} GitLab pipeline${withIncludes === 1 ? " uses" : "s use"} \`include:\` — included files are not fetched, so findings cover the root file only.`,
    );
  }
  return notes;
}

/** The flag that raises the local walk's file limit, named wherever a truncated scan is reported. */
export const MAX_FILES_FLAG = "--max-files";

/** How a report states that the local walk stopped at its limit (#2528). JSON carries it as `truncated`. */
export interface AuditTruncation {
  limit: number;
  flag: typeof MAX_FILES_FLAG;
}

/** The truncation a walk reports, or undefined for a whole scan. */
export function walkTruncation(walk: CandidateWalk): AuditTruncation | undefined {
  return walk.truncated ? { limit: walk.maxFiles, flag: MAX_FILES_FLAG } : undefined;
}

/** What the candidate files are, and what the scans that need no lexicon found in them. */
export interface ScannedFiles {
  inputs: AuditInput[];
  unclaimed: UnclaimedFile[];
  findings: AuditFinding[];
}

/**
 * Classify the candidates and run the scans that need no lexicon.
 *
 * Secrets detection (#443) reads every candidate file's raw text, not just the
 * ones a lexicon claimed. The Wrangler (#446), nginx (#1979) and committed
 * Terraform state (TF023, #2110) audits have detectors of their own: no
 * lexicon package holds those formats.
 *
 * With a `baseDir` an input whose path names a directory carries the directory
 * itself (#2217): terraform's parse-to-graph follows a root module's local
 * `module` calls from there. A URL target has no local tree.
 */
export function scanFiles(candidates: RepoFile[], plugins: DetectPlugin[], opts: { baseDir?: string; secrets: SecretsScanOptions }): ScannedFiles {
  const inputs = classifyFiles(candidates, plugins, opts.baseDir === undefined ? {} : { baseDir: opts.baseDir });
  return {
    inputs,
    unclaimed: unclaimedFiles(candidates, inputs, plugins),
    findings: [
      ...scanForSecrets(candidates, opts.secrets),
      ...auditWranglerConfigs(candidates),
      ...auditNginxConfigs(candidates),
      ...auditTerraformState(candidates),
    ],
  };
}

const recordOf = (section: unknown, key: string): Record<string, unknown> => {
  const value = (section as Record<string, unknown> | null | undefined)?.[key];
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
};

/** The rule ids a config's `lint` section enables: every `lint.rules` entry but the `"off"` ones (#3190). */
export function enabledRulesOf(lint: unknown): Set<string> {
  return new Set(Object.entries(recordOf(lint, "rules")).flatMap(([id, value]) => ((Array.isArray(value) ? value[0] : value) !== "off" ? [id] : [])));
}

/** The rule sets a config's `lint.presets` turns on, per lexicon: `"recommended+aws"` is `recommended` and `aws` (#5679). */
export function enabledSetsOf(lint: unknown): Map<string, Set<string>> {
  const enabled = new Map<string, Set<string>>();
  for (const [lexicon, value] of Object.entries(recordOf(lint, "presets"))) {
    if (typeof value === "string") enabled.set(lexicon, new Set(value.split("+").map((n) => n.trim()).filter((n) => n !== "")));
  }
  return enabled;
}

/** The error for a `lint.presets` name a lexicon with presets does not define; see `unknownConfiguredPresets` in ../cli/commands/audit.ts. */
export function unknownPresetsOf(lint: unknown, plugins: readonly DetectPlugin[]): string | undefined {
  for (const [lexicon, names] of Object.entries(recordOf(lint, "presets"))) {
    const presets = typeof names === "string" ? plugins.find((p) => p.name === lexicon)?.lintPresets?.() : undefined;
    if (!presets) continue;
    const bad = unknownPresetNames(presets, names as string);
    if (bad.length > 0) return unknownPresetMessage(presets, bad, lexicon);
  }
  return undefined;
}

/**
 * The findings a report shows: those of `tier`, and under a preset the ones it
 * places, less those the `baseline` had (#5118). Identities are computed before
 * anything is left out, so they match a whole run's.
 */
export function selectFindings(
  found: AuditFinding[],
  opts: { tier?: "merge-worthy" | "all"; preset?: RulePreset; baseline?: ReadonlySet<string>; catalog: Record<string, RuleMeta> },
): { findings: AuditFinding[]; placed?: PresetResult<AuditFinding> } {
  const findings = opts.tier === "merge-worthy" ? found.filter((f) => isMergeWorthy(f, opts.catalog)) : found;
  if (!opts.preset) return { findings };
  const placed = applyRulePreset(opts.preset, findings, opts.baseline);
  return { findings: [...placed.mergeBlocking, ...placed.reportOnly], placed };
}
