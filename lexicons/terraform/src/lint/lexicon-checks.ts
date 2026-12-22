/**
 * What `terraformPlugin` answers about its checks, for the plugin and for
 * `./browser.ts`, which loads in a page. The plugin's members say what each is
 * for.
 */

import type { PostSynthCheck } from "@intentius/chant/lint/post-synth";
import type { RuleMeta } from "@intentius/chant/audit/catalog-core";
import { checkovChecks } from "../checkov/checks";
import { terraformAuditCatalog } from "./audit-catalog";
import { postSynthChecks } from "./post-synth";
import { withCallersChain } from "./post-synth/scope";
import { ruleSetIds, terraformRuleSetCatalog } from "./rule-sets";

/**
 * The only top-level names Terraform's JSON syntax admits
 * (developer.hashicorp.com/terraform/language/syntax/json). Used as a
 * whole-document test in `detectTemplate`: a `.tf.json` file has these keys
 * and nothing else.
 */
const TF_JSON_BLOCK_TYPES = new Set([
  "terraform",
  "provider",
  "variable",
  "output",
  "locals",
  "module",
  "resource",
  "data",
  "moved",
  "import",
  "check",
  "removed",
]);

/**
 * Whether raw text is HCL a Terraform root or module is written in. One
 * top-level block header is enough, and every one of these headers is
 * Terraform's own: `terraform {`, and the labelled `resource`/`data`
 * (two labels), `provider`/`module`/`variable`/`output` (one label). `locals`
 * is left out on purpose, since it is the one block a non-Terraform HCL
 * dialect is also likely to carry.
 */
function looksLikeHcl(text: string): boolean {
  return (
    /^[ \t]*terraform[ \t]*\{/m.test(text) ||
    /^[ \t]*(resource|data)[ \t]+"[^"]+"[ \t]+"[^"]+"[ \t]*\{/m.test(text) ||
    /^[ \t]*(provider|module|variable|output)[ \t]+"[^"]+"[ \t]*\{/m.test(text)
  );
}

/** `terraformPlugin.detectTemplate`. */
export function looksLikeTerraform(data: unknown): boolean {
  if (typeof data === "string") return looksLikeHcl(data);
  if (typeof data !== "object" || data === null || Array.isArray(data)) return false;
  const keys = Object.keys(data as Record<string, unknown>);
  return keys.length > 0 && keys.every((k) => TF_JSON_BLOCK_TYPES.has(k));
}

export const terraformChecks = (): PostSynthCheck[] => withCallersChain([...postSynthChecks, ...checkovChecks]);

export const terraformFullCatalog = (): Record<string, RuleMeta> => ({ ...terraformAuditCatalog, ...terraformRuleSetCatalog });

export function terraformLintPresets(): Record<string, string[]> {
  const ids = Object.keys(terraformAuditCatalog);
  const recommended = ids.filter((id) => terraformAuditCatalog[id].tier === "merge-worthy");
  // The rule sets (#5679): `aws`, `azure`, `gcp` and `checkov` are each
  // `recommended` plus the set, and `"aws+gcp"` joins presets. The sets'
  // rules are not in `terraformAuditCatalog`, so `recommended` and `all` do
  // not change when a set grows.
  const sets = Object.fromEntries(Object.entries(ruleSetIds()).map(([set, members]) => [set, [...recommended, ...members]]));
  return { recommended, all: ids, ...sets };
}
