/**
 * The Terraform rule sets (#5679): the rules a person turns on per cloud
 * (`aws`, `azure`, `gcp`) and per outside source (`checkov`), on top of the
 * `recommended` preset, which keeps its own rules.
 *
 * A set's members are the rule descriptions in core
 * (`@intentius/chant/rule-description/<cloud>`) whose Terraform face names
 * the set. Each member's catalog entry is built here from its description, with
 * a lineage credit to the CloudFormation, ARM or Config Connector rule it
 * ports. The hand-written catalog (`./audit-catalog.ts`) stays as it is, so
 * `recommended` and `all` do not move when a set grows.
 *
 * Turning a set on: `lint: { presets: { terraform: "aws" } }` in
 * `chant.config.ts` runs `recommended` and the aws set in `chant build` and
 * `chant lint`; `"aws+gcp"` joins two. `chant audit` reads the same value and
 * runs the set's checks, which are otherwise opt-in there (`auditOptIn`,
 * `ruleSet`). The plan side is `@intentius/chant-lexicon-terraform/plan-rules/<set>`.
 */
import { chantRuleLineage, type RuleMeta } from "@intentius/chant/audit/catalog";
import { portedIds, type RuleDescription, type RuleSet, type TerraformCatalog } from "@intentius/chant/rule-description";
import { awsRules } from "@intentius/chant/rule-description/aws";
import { azureRules } from "@intentius/chant/rule-description/azure";
import { gcpRules } from "@intentius/chant/rule-description/gcp";
import { checkovRules } from "../checkov";
import { awsSetRules } from "./set-rules-aws";

/** Every rule description a Terraform face may come from. */
export const describedRules: readonly RuleDescription[] = [...awsRules, ...azureRules, ...gcpRules];

/**
 * A set rule that is not built from a description carrying the template face
 * it ports: a hand-written rule (a join between resources, JSON in a string),
 * or one built from a Terraform-only description because its CloudFormation,
 * ARM or Config Connector check is still hand-written. Its source check (an
 * opt-in `PostSynthCheck` with `ruleSet`) and its plan policy (exported from
 * `plan-rules/<set>`) are written beside it; this entry gives its catalog
 * entry and the chant rules it ports, for the lineage credit.
 */
export interface SetRule {
  id: string;
  set: RuleSet;
  /** The check's one-line description, as on its `PostSynthCheck`. */
  description: string;
  level: "error" | "warning";
  /** The chant rules it ports (`WAW018`). */
  ports: string[];
  catalog: TerraformCatalog;
}

/** Every {@link SetRule}, across sets. */
export const setRules: readonly SetRule[] = [...awsSetRules];

/** The sets, in the order a preset list shows them. `checkov` is filled by the Checkov conversion. */
export const RULE_SETS: readonly RuleSet[] = ["aws", "azure", "gcp", "checkov"];

/**
 * The rules converted from Checkov's YAML policies (`../checkov/`), in the
 * `checkov` set. They live in this lexicon rather than in core because they
 * have Terraform faces only. Each credits its Checkov policy in its lineage.
 */
const checkovLineage = new Map(
  checkovRules.map((r) => [r.description.faces.terraform!.id, { tool: "checkov" as const, rule: r.source.id, url: r.source.url }]),
);

/** Every rule description a Terraform set rule is built from: the core descriptions and the converted Checkov rules. */
const setDescriptions: readonly RuleDescription[] = [...describedRules, ...checkovRules.map((r) => r.description)];

/** The Terraform rule ids of each set. */
export function ruleSetIds(): Record<RuleSet, string[]> {
  const out = Object.fromEntries(RULE_SETS.map((s) => [s, [] as string[]])) as Record<RuleSet, string[]>;
  for (const d of setDescriptions) {
    const tf = d.faces.terraform;
    if (tf?.set) out[tf.set].push(tf.id);
  }
  for (const r of setRules) out[r.set].push(r.id);
  for (const ids of Object.values(out)) ids.sort();
  return out;
}

/** Catalog entries of the set rules, built from their descriptions. */
export const terraformRuleSetCatalog: Record<string, RuleMeta> = Object.fromEntries(
  setDescriptions.flatMap((d) => {
    const tf = d.faces.terraform;
    if (!tf?.set || !tf.catalog) return [];
    const c = tf.catalog;
    const meta: RuleMeta = {
      id: tf.id,
      tier: c.tier,
      fixKind: "guidance",
      category: c.category,
      title: c.title,
      remediation: c.remediation,
      ...(c.authority?.length ? { authority: c.authority } : {}),
      lineage: [
        ...portedIds(d).map((id) => chantRuleLineage(id, c.relation)),
        ...(checkovLineage.has(tf.id) ? [{ ...checkovLineage.get(tf.id)!, relation: c.relation }] : []),
      ],
      yamlBased: false,
    };
    return [[tf.id, meta]];
  }),
);

for (const r of setRules) {
  const c = r.catalog;
  terraformRuleSetCatalog[r.id] = {
    id: r.id,
    tier: c.tier,
    fixKind: "guidance",
    category: c.category,
    title: c.title,
    remediation: c.remediation,
    ...(c.authority?.length ? { authority: c.authority } : {}),
    lineage: r.ports.map((id) => chantRuleLineage(id, c.relation)),
    yamlBased: false,
  };
}
