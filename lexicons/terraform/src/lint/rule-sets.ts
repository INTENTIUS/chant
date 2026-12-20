/**
 * The Terraform rule sets (#5679): the rules a person turns on per cloud
 * (`aws`, `azure`, `gcp`) and per outside source (`checkov`), on top of the
 * `recommended` preset, which keeps its own rules.
 *
 * A set's members come two ways. A rule description (in core,
 * `@intentius/chant/rule-description/<cloud>`, or a converted Checkov rule)
 * joins through its Terraform face's `set` and `catalog`; its lineage credits
 * the CloudFormation, ARM or Config Connector faces it carries and the face's
 * `ports`. Any other rule, written by hand or built from a Terraform-only
 * description in this lexicon, joins through a {@link SetRule} listed in
 * `./set-rules-<cloud>.ts`. The hand-written catalog (`./audit-catalog.ts`)
 * stays as it is, so `recommended` and `all` do not move when a set grows.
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
import { azureSetRules } from "./set-rules-azure";
import { gcpSetRules } from "./set-rules-gcp";

/** Every rule description a Terraform face may come from. */
export const describedRules: readonly RuleDescription[] = [...awsRules, ...azureRules, ...gcpRules];

/**
 * A set rule that is not built from a description carrying its set: a
 * hand-written rule (a join between resources, JSON in a string), or one built
 * from a Terraform-only description because its CloudFormation, ARM or Config
 * Connector check is still hand-written. Its source check (an opt-in
 * `PostSynthCheck` with `ruleSet`) and its plan policy (exported from
 * `plan-rules/<set>`) are written beside it, both under `id`; this entry gives
 * its set, its catalog entry and the chant rules it ports, for the lineage.
 */
export interface SetRule {
  id: string;
  set: RuleSet;
  /** The check's one-line description, as on its `PostSynthCheck`. */
  description: string;
  level: "error" | "warning";
  /** The chant rules it ports (`WAW018`), credited in the lineage. */
  ports: string[];
  catalog: TerraformCatalog;
}

/** Every {@link SetRule}, across sets. */
export const setRules: readonly SetRule[] = [...awsSetRules, ...azureSetRules, ...gcpSetRules];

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

/**
 * A set rule's catalog entry. The audit catalog reads an authority citation as
 * a merge-worthy security finding, so `authority` is carried only on such an
 * entry; on any other it stays in the source and is left out here.
 */
function catalogEntry(id: string, c: TerraformCatalog, ported: string[]): RuleMeta {
  const cites = c.category === "security" && c.tier === "merge-worthy" && (c.authority?.length ?? 0) > 0;
  return {
    id,
    tier: c.tier,
    fixKind: "guidance",
    category: c.category,
    title: c.title,
    remediation: c.remediation,
    ...(cites ? { authority: c.authority } : {}),
    lineage: [
      ...ported.map((p) => chantRuleLineage(p, c.relation)),
      ...(checkovLineage.has(id) ? [{ ...checkovLineage.get(id)!, relation: c.relation }] : []),
    ],
    yamlBased: false,
  };
}

/** Catalog entries of the set rules: from their descriptions, and from the {@link SetRule} entries. */
export const terraformRuleSetCatalog: Record<string, RuleMeta> = Object.fromEntries([
  ...setDescriptions.flatMap((d) => {
    const tf = d.faces.terraform;
    if (!tf?.set || !tf.catalog) return [];
    return [[tf.id, catalogEntry(tf.id, tf.catalog, portedIds(d))] as const];
  }),
  ...setRules.map((r) => [r.id, catalogEntry(r.id, r.catalog, r.ports)] as const),
]);
