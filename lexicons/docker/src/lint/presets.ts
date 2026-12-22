import { postSynthChecks } from "./post-synth";

/** Post-synth checks a build reports only when the project turns them on. */
const OPT_IN_CHECKS = new Set(["DKRD021"]);

/** `dockerPlugin.lintPresets`. */
export function dockerLintPresets(): Record<string, string[]> {
  const all = postSynthChecks.map((c) => c.id);
  return { recommended: all.filter((id) => !OPT_IN_CHECKS.has(id)), all };
}
