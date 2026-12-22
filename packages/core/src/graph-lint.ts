/**
 * The `meta.lint` of a graph (INTENTIUS/behold#919), from the findings of a
 * lint. No Node import: `chant graph` fills it from `chant lint`'s result, and
 * `./audit/browser.ts` from the checks a page can run.
 */

import type { AuditSkip } from "./audit/audit-files";
import type { LintDiagnostic } from "./lint/rule";
import { isAbsolute, relative } from "./posix-path";

/** One lint finding as `meta.lint` carries it (INTENTIUS/behold#919). */
export interface GraphLintFinding {
  ruleId: string;
  severity: string;
  message: string;
  /** Relative to the project when inside it, else as lint reported it. */
  file: string;
  line: number;
  column: number;
  /** The entity a post-synth check named, which is the graph node's id. Absent for a source-file rule. */
  entity?: string;
}

/**
 * What a `graph.lint: "report"` project's entity graph carries on `meta.lint`:
 * the counts `chant lint` would print and every finding behind them, warnings
 * included. Present on every graph such a project emits, findings or none, so
 * a reader can tell "linted, clean" from "not looked" (no key).
 */
export interface GraphLintReport {
  errors: number;
  warnings: number;
  findings: GraphLintFinding[];
  /**
   * What the lint left out, as an audit report's `skipped` has it. Set by a
   * page, which can't run every rule; `chant graph` runs them all.
   */
  skipped?: AuditSkip[];
}

export function graphLintReport(lint: { diagnostics?: readonly LintDiagnostic[] }, projectPath: string): GraphLintReport {
  const rel = (file: string) => {
    if (!isAbsolute(file)) return file;
    const r = relative(projectPath, file);
    return r.startsWith("..") ? file : r;
  };
  const findings = (lint.diagnostics ?? []).map((d) => ({
    ruleId: d.ruleId,
    severity: d.severity,
    message: d.message,
    file: rel(d.file),
    line: d.line,
    column: d.column,
    ...(d.entity ? { entity: d.entity } : {}),
  }));
  return {
    errors: findings.filter((f) => f.severity === "error").length,
    warnings: findings.filter((f) => f.severity === "warning").length,
    findings,
  };
}
