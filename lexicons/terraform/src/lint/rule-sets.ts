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
 *
 * A rule a description cannot state (a join over several resources, a policy
 * held as JSON in a string) is written by hand and joins its set through a
 * {@link HandWrittenSetRule} listed in `../hand-written/<cloud>.ts`: the same
 * catalog half, and the chant rules it ports for the lineage.
 */
import { chantRuleLineage, type RuleMeta } from "@intentius/chant/audit/catalog";
import { portedIds, type RuleDescription, type RuleSet, type TerraformCatalog } from "@intentius/chant/rule-description";
import { awsRules } from "@intentius/chant/rule-description/aws";
import { azureRules } from "@intentius/chant/rule-description/azure";
import { gcpRules } from "@intentius/chant/rule-description/gcp";
import { azureHandWritten } from "../hand-written/azure";
import { gcpHandWritten } from "../hand-written/gcp";

/**
 * A set rule written by hand: a source check in `post-synth/tfNNN.ts` and a
 * plan policy exported from `plan-rules/<set>`, both under `id`.
 */
export interface HandWrittenSetRule {
  id: string;
  set: RuleSet;
  /** The check's one-line description. */
  description: string;
  level: "error" | "warning";
  /** The chant rules this one ports, credited in the lineage. */
  ports: string[];
  catalog: TerraformCatalog;
}

/** Every hand-written set rule. */
export const handWrittenSetRules: readonly HandWrittenSetRule[] = [...azureHandWritten, ...gcpHandWritten];

/** Every rule description a Terraform face may come from. */
export const describedRules: readonly RuleDescription[] = [...awsRules, ...azureRules, ...gcpRules];

/** The sets, in the order a preset list shows them. `checkov` is filled by the Checkov conversion. */
export const RULE_SETS: readonly RuleSet[] = ["aws", "azure", "gcp", "checkov"];

/** The Terraform rule ids of each set. */
export function ruleSetIds(): Record<RuleSet, string[]> {
  const out = Object.fromEntries(RULE_SETS.map((s) => [s, [] as string[]])) as Record<RuleSet, string[]>;
  for (const d of describedRules) {
    const tf = d.faces.terraform;
    if (tf?.set) out[tf.set].push(tf.id);
  }
  for (const h of handWrittenSetRules) out[h.set].push(h.id);
  for (const ids of Object.values(out)) ids.sort();
  return out;
}

function catalogEntry(id: string, c: TerraformCatalog, ported: string[]): RuleMeta {
  return {
    id,
    tier: c.tier,
    fixKind: "guidance",
    category: c.category,
    title: c.title,
    remediation: c.remediation,
    ...(c.authority?.length ? { authority: c.authority } : {}),
    lineage: ported.map((p) => chantRuleLineage(p, c.relation)),
    yamlBased: false,
  };
}

/** Catalog entries of the set rules, built from their descriptions and the hand-written rules' entries. */
export const terraformRuleSetCatalog: Record<string, RuleMeta> = Object.fromEntries([
  ...describedRules.flatMap((d) => {
    const tf = d.faces.terraform;
    if (!tf?.set || !tf.catalog) return [];
    return [[tf.id, catalogEntry(tf.id, tf.catalog, portedIds(d))] as const];
  }),
  ...handWrittenSetRules.map((h) => [h.id, catalogEntry(h.id, h.catalog, h.ports)] as const),
]);
