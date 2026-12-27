/**
 * Plan tips from a Terraform member's change set (#5712): patterns in a plan
 * that usually want a fix before the apply, shown in the pull request note
 * through the lexicon's `prNoteDetail`. The pulumi lexicon's
 * `preview-tips.ts` is the same over a Pulumi preview.
 *
 * | id | found when |
 * |---|---|
 * | `rename-without-moved` | the plan deletes a resource and creates one of the same type with the same name at another address, or whose name extends it (`assets`, `assets_v2`) |
 * | `replace-on-name` | a replacement forced by a name argument (`name`, `bucket`, `identifier`, `<x>_name`) |
 *
 * A rename with a `moved` block is neither: the engine follows the block and
 * the plan shows one resource at its new address. So a delete and a create of
 * one type and name in one plan is the rename without it, a resource moved
 * into a module or from `count` to `for_each` included. Each delete pairs with
 * one create at most, the same name first.
 *
 * Pulumi's third tip has no counterpart. A Pulumi program can register a
 * resource inside an `apply()` the preview did not run, and a Terraform plan
 * always lists every resource it will change.
 */
import type { ChangeSetDocument, ChangeSetEntry } from "@intentius/chant/change-set";

/** The tip ids this module finds. */
export const TERRAFORM_PLAN_TIP_IDS = ["rename-without-moved", "replace-on-name"] as const;

export type TerraformPlanTipId = (typeof TERRAFORM_PLAN_TIP_IDS)[number];

/** One tip found in a member's change set. */
export interface TerraformPlanTip {
  id: TerraformPlanTipId;
  member: string;
  address: string;
  type: string;
  /** For a rename: the created resource's address. */
  created?: string;
  /** For a replacement: the name arguments that force it. */
  arguments?: string[];
}

/** An argument that names the resource itself. */
const NAME_ARGUMENT = /^(name|bucket|identifier|[a-z0-9_]+_name)$/;

/** Whether one name is the other with a part added: `assets` and `assets_v2`. */
function extendsName(a: string, b: string): boolean {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short !== "" && long.startsWith(short) && /^[-_]/.test(long.slice(short.length));
}

/** The tips in `entries`, renames first. Only terraform entries are read. */
export function terraformPlanTips(entries: readonly ChangeSetEntry[]): TerraformPlanTip[] {
  const mine = entries.filter((e) => e.lexicon === "terraform" && e.deposed === undefined);
  const deletes = mine.filter((e) => e.action === "delete" && e.name !== undefined);
  const creates = mine.filter((e) => e.action === "create" && e.importing !== true && e.name !== undefined);
  const taken = new Set<ChangeSetEntry>();
  const renames = new Map<ChangeSetEntry, ChangeSetEntry>();
  for (const pairs of [(a: string, b: string) => a === b, extendsName]) {
    for (const del of deletes) {
      if (renames.has(del)) continue;
      const match = creates.find((c) => !taken.has(c) && c.member === del.member && c.type === del.type && pairs(del.name!, c.name!));
      if (!match) continue;
      taken.add(match);
      renames.set(del, match);
    }
  }
  const tips = deletes.flatMap((del): TerraformPlanTip[] => {
    const created = renames.get(del);
    return created ? [{ id: "rename-without-moved", member: del.member, address: del.address, type: del.type, created: created.address }] : [];
  });
  for (const e of mine) {
    if (e.action !== "replace") continue;
    const forced = e.attributes.filter((a) => a.forcesReplacement === true && NAME_ARGUMENT.test(a.path)).map((a) => a.path);
    if (forced.length > 0) tips.push({ id: "replace-on-name", member: e.member, address: e.address, type: e.type, arguments: forced });
  }
  return tips;
}

const code = (s: string): string => "`" + s.replace(/`/g, "'").replace(/\|/g, "\\|") + "`";

/** The plan's half of the row, and the fix's. */
function row(t: TerraformPlanTip): [string, string] {
  if (t.id === "rename-without-moved") {
    return [
      `deleted, and ${code(t.created!)} of the same type created`,
      `to keep the resource, add a ${code("moved")} block from ${code(t.address)} to ${code(t.created!)}`,
    ];
  }
  return [`replaced because ${t.arguments!.map(code).join(", ")} changed`, "keep the old name, or expect a new resource without the old one's data"];
}

/**
 * The note's detail section for one member's tips (`prNoteDetail`), or
 * undefined when it has none. `noun` is the product's word for a member.
 */
export function terraformTipsDetail(input: { member: string; changeSet: Pick<ChangeSetDocument, "entries">; noun?: string }): { title: string; lines: string[] } | undefined {
  const tips = terraformPlanTips(input.changeSet.entries.filter((e) => e.member === input.member));
  if (tips.length === 0) return undefined;
  const lines = ["| Tip | Resource | Plan | Fix |", "|---|---|---|---|"];
  for (const t of tips) {
    const [seen, fix] = row(t);
    lines.push(`| ${code(t.id)} | ${code(t.address)} | ${seen} | ${fix} |`);
  }
  return { title: `Tips for ${input.noun ?? "member"} ${code(input.member)} (${tips.length})`, lines };
}
