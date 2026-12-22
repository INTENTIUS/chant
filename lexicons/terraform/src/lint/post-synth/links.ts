/**
 * Links between blocks in `.tf` source, for the hand-written rules that
 * relate several resources (#5679): which block an attribute such as
 * `server_id` names. It exports no `PostSynthCheck`, so the generated barrel
 * skips it.
 *
 * - `<type>.<name>.id` (with an optional index) names that block, in the same
 *   module.
 * - A literal string is an id; it names a block whose literal `name` is the
 *   id's last segment.
 * - Anything else (`var.`, `module.`, `data.`, a function, a template) cannot
 *   be followed.
 */

import type { BlockBody } from "../../hcl/portable/parse";
import { attr } from "../../hcl/value";
import type { TerraformBlock } from "./blocks";

export type SourceLink = { kind: "to"; name: string } | { kind: "literal"; value: string } | { kind: "none" } | { kind: "unresolved"; why: string };

/** What `body[name]` names among blocks of `targetType`. */
export function sourceLink(body: BlockBody, name: string, targetType: string): SourceLink {
  const a = attr(body, name);
  if (a.kind === "absent") return { kind: "none" };
  if (a.kind === "literal") return typeof a.value === "string" ? { kind: "literal", value: a.value } : { kind: "unresolved", why: `\`${name}\` is not a string` };
  if (a.kind === "template") return { kind: "unresolved", why: `\`${name}\` is a template string ("${String(a.raw)}")` };
  const expr = (a.refs?.[0] ?? "").trim();
  const m = new RegExp(`^${targetType}\\.([A-Za-z_][\\w-]*)(?:\\[[^\\]]*\\])?\\.id$`).exec(expr);
  if (m) return { kind: "to", name: m[1]! };
  return { kind: "unresolved", why: `\`${name}\` is an expression (${expr})` };
}

/** The `name` half of a `<type>.<name>` address. */
export function nameOf(block: TerraformBlock): string {
  return block.address.slice(block.address.indexOf(".") + 1);
}

/** Whether a link names `target`: by reference, or by a literal id whose last segment is the target's literal `name`. */
export function linksTo(link: SourceLink, target: TerraformBlock): boolean {
  if (link.kind === "to") return link.name === nameOf(target);
  if (link.kind === "literal") {
    const n = attr(target.body, "name");
    if (n.kind !== "literal" || typeof n.value !== "string") return false;
    const last = link.value.split("/").filter(Boolean).pop() ?? "";
    return last.toLowerCase() === n.value.toLowerCase();
  }
  return false;
}
