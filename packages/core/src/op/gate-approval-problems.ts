/**
 * The check of a gate's `approval` block, apart from the policy evaluation in
 * `./gate-approval.ts`, which loads a lexicon. The `gate()` builder runs this
 * check, so an Op file also evaluates in a browser (../browser-project).
 * `./gate-approval.ts` re-exports it.
 */

import { CHANGE_RISK_CONTEXT_KEY, changeRiskProblems } from "../change-risk";
import type { GateApprovalMode } from "./gate-approval";
import { AGENT_PASSES_ALONE_KEY, GATE_APPROVAL_MODES, gatePolicyVersion, isContextValue, isGatePolicyRef } from "./gate-approval-base";
import { GATE_PLAN_CONTEXT_KEY } from "./gate-plan-context";
import { quorumProblems } from "./gate-quorum-problems";

/**
 * Everything wrong with an `approval` block, one line each. The `gate()`
 * builder throws on the first; OPS015 reports all of them over the build
 * output, where a block could have been written without the builder.
 */
export function gateApprovalProblems(approval: unknown): string[] {
  if (typeof approval !== "object" || approval === null || Array.isArray(approval)) {
    return ["`approval` must be an object"];
  }
  const a = approval as Record<string, unknown>;
  const problems: string[] = [];

  if (a.quorum !== undefined) {
    if (typeof a.quorum !== "object" || a.quorum === null) problems.push("`approval.quorum` must be an object or a list of rules");
    else problems.push(...quorumProblems(a.quorum, "approval.quorum", { notAuthor: false }));
  }

  if (a.policy !== undefined) {
    if (!isGatePolicyRef(a.policy)) {
      problems.push(
        "`approval.policy` does not resolve to a gate policy set. Build it with the lexicon's helper, " +
          "for example `gatePolicy(\"ship\", policies)` from @intentius/chant-lexicon-cedar",
      );
    } else if (a.policy.version !== gatePolicyVersion(a.policy.text)) {
      problems.push(
        `\`approval.policy\` "${a.policy.name}" has a version that is not the digest of its text, ` +
          "so a recorded decision could not be traced to the rule that made it",
      );
    }
  }

  if (a.mode !== undefined && !GATE_APPROVAL_MODES.includes(a.mode as GateApprovalMode)) {
    problems.push(`\`approval.mode\` must be one of ${GATE_APPROVAL_MODES.map((m) => `"${m}"`).join(", ")}`);
  }
  if (a.mode === "enforce" && a.policy === undefined) {
    problems.push("`approval.mode: \"enforce\"` needs an `approval.policy` to enforce");
  }

  if (a[AGENT_PASSES_ALONE_KEY] !== undefined) {
    problems.push(`\`approval.${AGENT_PASSES_ALONE_KEY}\` is read only at base: set \`identity.gates.<gate>.${AGENT_PASSES_ALONE_KEY}\` in chant.workspace.json (#5388)`);
  }

  if (a.risk !== undefined) {
    problems.push(...changeRiskProblems("approval.risk", a.risk, { quorum: true, questions: false }, (rules, at) => quorumProblems(rules, at, { notAuthor: false })));
  }

  if (a.context !== undefined) {
    if (typeof a.context !== "object" || a.context === null || Array.isArray(a.context)) {
      problems.push("`approval.context` must be an object of plan attributes");
    } else if (a.policy === undefined) {
      problems.push("`approval.context` is only read by a policy, and this gate declares none");
    } else {
      for (const [key, value] of Object.entries(a.context)) {
        if (key === CHANGE_RISK_CONTEXT_KEY) {
          problems.push(`\`approval.context.${key}\` is reserved: the run fills it with the change risk (#5325) when the gate sets \`approval.risk\``);
          continue;
        }
        if (key === GATE_PLAN_CONTEXT_KEY) {
          problems.push(
            `\`approval.context.${key}\` is reserved: the run fills it with the plan's change-set summary (#3182) ` +
              "when the gate's `plan` names the step that planned it",
          );
          continue;
        }
        if (!isContextValue(value)) {
          problems.push(
            `\`approval.context.${key}\` must be a string, number, boolean, list of strings, or a step output reference`,
          );
        }
      }
    }
  }

  return problems;
}
