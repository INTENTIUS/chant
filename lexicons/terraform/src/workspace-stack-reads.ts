/**
 * State reads between workspace members (#5712), for `chant workspace graph`:
 * a `terraform_remote_state` block that reads the state another member's
 * backend keeps, and a `terraform_estate_outputs` block that reads another
 * member's choudoufu estate. The graph composition asks the lexicon once with
 * every declared member, and two members line up when the address one's
 * backend names is the address the other's read names
 * (`./compose/state-address.ts`), as a composed plan pairs them
 * (`./compose.ts`). A read of a state no member keeps is external.
 *
 * Files only: no engine runs and no state is opened. An address the code does
 * not spell in plain strings lines up with nothing, so that read is left out.
 */
import { isAbsolute, relative, resolve } from "node:path";
import type { LexiconStackReads } from "@intentius/chant/lexicon";
import { estateOutputReads, liveEstate, rootState, rootTexts, sameState, type StateKey } from "./compose/hcl";

/** The node a member's state is drawn as, in its member. */
export const TERRAFORM_STATE_NODE = "terraform:state";

const KINDS = new Set(["terraform", "choudoufu"]);

const stateName = (s: StateKey): string => (s.bucket ? `${s.bucket}/${s.key}` : s.key);

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The outputs the root's text reads through one data block, sorted. */
function outputsRead(text: string, type: string, name: string): string[] {
  const ref = new RegExp(`\\bdata\\.${type}\\.${escapeRe(name)}(?:\\[[^\\]]*\\])?\\.outputs(?:\\.([A-Za-z_][\\w-]*)|\\["([^"]+)"\\])`, "g");
  return [...new Set([...text.matchAll(ref)].map((m) => m[1] ?? m[2]!))].sort();
}

export function terraformWorkspaceStackReads(ctx: { root: string; members: readonly { name: string; dir: string; kind: string }[] }): LexiconStackReads | undefined {
  const members = ctx.members
    .filter((m) => KINDS.has(m.kind))
    .map((m) => {
      const dir = isAbsolute(m.dir) ? m.dir : resolve(ctx.root, m.dir);
      const binary = m.kind === "choudoufu" ? "choudoufu" : undefined;
      const rel = relative(ctx.root, dir).split("\\").join("/") || ".";
      const state = rootState(dir, rel, { ...(binary ? { binary } : {}) });
      const estate = binary ? liveEstate(dir).estate : undefined;
      return { name: m.name, state, estate, estateReads: binary ? estateOutputReads(dir, binary) : [], text: rootTexts(dir, binary).map((t) => t.text).join("\n") };
    });
  if (members.length === 0) return undefined;

  const reads: LexiconStackReads["reads"] = [];
  const add = (reader: string, where: { upstream: string } | { external: string }, outputs: string[]): void => {
    if (outputs.length === 0) reads.push({ reader, ...where });
    else reads.push(...outputs.map((output) => ({ reader, ...where, output })));
  };
  for (const m of members) {
    for (const r of m.state.reads) {
      const upstream = members.find((o) => o.state.own && sameState(o.state.own, r));
      add(m.name, upstream ? { upstream: upstream.name } : { external: stateName(r) }, outputsRead(m.text, "terraform_remote_state", r.name));
    }
    for (const r of m.estateReads) {
      const upstream = members.find((o) => o.estate === r.estate);
      add(m.name, upstream ? { upstream: upstream.name } : { external: r.estate }, outputsRead(m.text, "terraform_estate_outputs", r.name));
    }
  }
  return {
    lexicon: "terraform",
    stacks: members.map((m) => ({
      member: m.name,
      id: TERRAFORM_STATE_NODE,
      kind: TERRAFORM_STATE_NODE,
      attrs: { ...(m.estate ? { estate: m.estate } : {}), ...(m.state.own && !m.estate ? { state: stateName(m.state.own) } : {}) },
    })),
    reads,
  };
}
