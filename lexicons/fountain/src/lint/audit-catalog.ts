/**
 * The fountain lexicon's chant audit catalog — metadata for the FTN rules,
 * contributed via `fountainPlugin.auditCatalog()` (#687).
 *
 * All of fountain's checks read the chant model (`ctx.entities`), not the
 * emitted manifests (`ctx.outputs`), because the facts they need — which
 * Environment an Agent references, which keys a Vault shadows — live in the
 * typed graph and are flattened by the time YAML exists. They still fire on
 * an audit of standalone fountain YAML: the audit parses classified
 * `fountain.dev/v1` documents back into the entity graph via the plugin's
 * `auditEntities` (parse-to-graph, #1567), so the post-synth entries are
 * `yamlBased: true` — one rule implementation serves both paths. The one
 * exception is FTN001, a declarative lint rule over TypeScript source that
 * the audit never runs; it stays `yamlBased: false`. `auditRule()` hardcodes
 * `yamlBased: true`, so these are constructed directly.
 */

import type { Authority, RuleMeta } from "@intentius/chant/audit/catalog-core";
import { fountainAuditLineage } from "./audit-lineage";
import { applyLineage } from "@intentius/chant/audit/catalog-core";

const FOUNTAIN_PRIMITIVES: Authority = {
  name: "Managoat: Environment, Vault and Agent primitives",
  url: "https://github.com/managoat/managoat/blob/main/docs/primitives.md",
};

const OWASP_LLM_INJECTION: Authority = {
  name: "OWASP Top 10 for LLM Applications — LLM01: Prompt Injection",
  url: "https://owasp.org/www-project-top-10-for-large-language-model-applications/",
};

/**
 * Entity-based rule. `yamlBased` defaults to true: the post-synth checks fire
 * on audited standalone YAML via parse-to-graph (#1567). Pass false only for
 * a rule the audit genuinely cannot run (FTN001, a source-level lint rule).
 */
function rule(
  id: string,
  tier: RuleMeta["tier"],
  category: RuleMeta["category"],
  title: string,
  remediation: string,
  authority?: Authority[],
  yamlBased = true,
): RuleMeta {
  return { id, tier, fixKind: "guidance", category, title, remediation, authority, yamlBased };
}

export const fountainAuditCatalog: Record<string, RuleMeta> = {
  FTN001: rule(
    "FTN001",
    "merge-worthy",
    "security",
    "Literal credential in a fountain declaration",
    "Use a ${VAR} substitution reference or an environment secret; never a literal in source.",
    [OWASP_LLM_INJECTION],
    false, // lint rule over TypeScript source — the audit never runs it
  ),
  FTN010: rule(
    "FTN010",
    "merge-worthy",
    "security",
    "Environment does not set networking_type explicitly",
    "Set networking_type — an open sandbox by silence is not a reviewed decision.",
    [FOUNTAIN_PRIMITIVES],
  ),
  FTN011: rule(
    "FTN011",
    "merge-worthy",
    "security",
    "Environment uses networking_type: unrestricted",
    "Prefer limited with an allowed_hosts allowlist; an empty list denies all egress.",
    [FOUNTAIN_PRIMITIVES],
  ),
  FTN012: rule(
    "FTN012",
    "merge-worthy",
    "security",
    "Cloud-credential-shaped key or value in Environment env_vars",
    "env_vars is plaintext config — move credentials to a secret, or serve the capability outside the sandbox.",
    [OWASP_LLM_INJECTION],
  ),
  FTN013: rule(
    "FTN013",
    "report-only",
    "correctness",
    "Agent ${VAR} reference does not resolve against its environment",
    "Declare the key on the environment, or confirm a vault supplies it at conversation create.",
  ),
  FTN014: rule(
    "FTN014",
    "report-only",
    "correctness",
    "Vault key shadows a declared Environment key",
    "Vault values win on key collision silently — rename the key or confirm the override is intended.",
  ),
  FTN015: rule(
    "FTN015",
    "merge-worthy",
    "security",
    "Secret-shaped MCP env key is a literal, not a ${VAR} reference",
    "Reference the value with ${VAR} so it resolves at spawn instead of living in source.",
    [OWASP_LLM_INJECTION],
  ),
  FTN016: rule(
    "FTN016",
    "merge-worthy",
    "correctness",
    "Agent runtime or model is not a valid value",
    "Use a known runtime and a canonical provider/model_id.",
  ),
  FTN017: rule(
    "FTN017",
    "merge-worthy",
    "correctness",
    "Two declarations of one kind resolve to the same fountain name",
    "fountain reconciles by name, so rename one. Otherwise the second silently overwrites the first.",
  ),
  FTN023: rule(
    "FTN023",
    "merge-worthy",
    "correctness",
    'Agent runtime "acp" is missing runtime_command, or another runtime carries one',
    "Pair the acp runtime with the command it speaks the protocol over, and drop the field elsewhere.",
  ),
  FTN024: rule(
    "FTN024",
    "merge-worthy",
    "correctness",
    "Environment setup_timeout_seconds is outside 1 to 900, or not a whole number",
    "Use an integer from 1 to 900, or omit the field for fountain's default of 120. Changing the value " +
      "invalidates the environment's checkpoints.",
  ),
  FTN025: rule(
    "FTN025",
    "merge-worthy",
    "correctness",
    "A declaration uses a kind or value Managoat removed",
    "Replace a Teammate, Schedule or Webhook, a persistent sandbox_mode, a daytona or runner provider, or the " +
      "opencode runtime with what the message names. Managoat answers each with 404 or 422.",
  ),
};

// Prior art credits live beside the rules in ./audit-lineage.ts (see core audit/prior-art.ts).
applyLineage(fountainAuditCatalog, fountainAuditLineage);
