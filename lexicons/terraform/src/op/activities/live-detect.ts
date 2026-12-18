/**
 * A fast, regex-based read of whether a root module directory declares a
 * live estate: an `estate.chdf.hcl` sidecar, or a `live { ... }` block nested
 * inside a `terraform { ... }` block of some configuration file (#2103), the
 * `terraform` object of a `.tf.json` file included (chant#4504).
 *
 * Deliberately separate from `../../hcl/parse.ts`'s AST-accurate detection
 * (`blocksToEntities`'s `liveBlocksIn`), which the build and lint paths use.
 * `op/activities/terraform.ts` is imported by core's activity registry at run
 * time and is dependency-light on purpose, since it shells out to the
 * configured binary and never touches the lexicon's HCL parse or serializer,
 * so it never pulls in
 * the ~1.8 MB `@cdktn/hcl2json` wasm parser just to decide whether an apply
 * should run `apply -auto-approve` with no plan file. Plain text and a
 * hand-rolled brace counter are enough for that narrower question, and the
 * literal sidecar filename below is kept in sync with `LIVE_SIDECAR_FILENAME`
 * in `../../hcl/parse.ts` by hand rather than by importing it, for the same
 * reason.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isJsonConfigFile, jsonLiveBlocks, listConfigFiles } from "../../hcl/files";

/**
 * The configuration files of `dir` a live check reads, in filename order.
 * A `live` block takes effect only under choudoufu, so the set is the one
 * choudoufu reads (`.tf`, `.tf.json`, `.tofu` and `.tofu.json`, `x.tofu`
 * over `x.tf`) from the lexicon's one lister (chant#4457), which reads the
 * directory and nothing else.
 */
function liveFiles(dir: string, binary: string): string[] {
  return listConfigFiles(dir, binary);
}

/**
 * The `live` block bodies of one file: a JSON-syntax file's from its
 * `terraform` blocks (chant#4504), an HCL file's first one by brace counting.
 * HCL bodies come back as text and JSON ones as objects.
 */
function liveBlocksOf(name: string, source: string): Array<string | Record<string, unknown>> {
  if (isJsonConfigFile(name)) return jsonLiveBlocks(source);
  const terraformBlock = extractBalancedBlock(source, "terraform");
  if (terraformBlock === undefined) return [];
  const liveBlock = extractBalancedBlock(terraformBlock, "live");
  return liveBlock === undefined ? [] : [liveBlock];
}

/** A non-empty string, or undefined. */
function nonEmpty(v: unknown): string | undefined {
  return typeof v === "string" && v !== "" ? v : undefined;
}

/** Kept in sync with `LIVE_SIDECAR_FILENAME` in `../../hcl/parse.ts`. */
const LIVE_SIDECAR_FILENAME = "estate.chdf.hcl";

/**
 * Find `keyword {` and return the matching `{ ... }` body's inner text, via
 * brace counting rather than a regex (HCL bodies nest, and a lone regex
 * cannot match balanced braces).
 */
function extractBalancedBlock(source: string, keyword: string): string | undefined {
  const re = new RegExp(`\\b${keyword}\\s*\\{`);
  const opening = re.exec(source);
  if (!opening) return undefined;

  let depth = 0;
  let start = -1;
  for (let i = opening.index; i < source.length; i++) {
    const ch = source[i];
    if (ch === "{") {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i);
    }
  }
  return undefined; // unbalanced, malformed HCL, not this function's problem to diagnose
}

/** Pull a quoted `estate = "..."` attribute's value out of a block's inner text. */
function extractEstateAttr(body: string): string | undefined {
  const match = /estate\s*=\s*"([^"]*)"/.exec(body);
  return match && match[1] !== "" ? match[1] : undefined;
}

/** Pull a quoted `<key> = "..."` attribute's value out of a block's inner text. */
function extractQuotedAttr(body: string, key: string): string | undefined {
  const match = new RegExp(`\\b${key}\\s*=\\s*"([^"]*)"`).exec(body);
  return match && match[1] !== "" ? match[1] : undefined;
}

/**
 * The declared estate name for the root module directory `dir`, or
 * `undefined` when none is declared. Checks the `estate.chdf.hcl` sidecar
 * first (cheaper: one file, no brace matching), then every `.tf` file in
 * directory order for a `live { }` block nested in a `terraform { }` block.
 * Returns the first estate name found; a directory with no `.tf` files and
 * no sidecar (or one this function cannot read) yields `undefined` rather
 * than throwing, since this is a best-effort check, not the authoritative parse.
 */
export function detectLiveEstate(dir: string, binary = "choudoufu"): string | undefined {
  const sidecarPath = join(dir, LIVE_SIDECAR_FILENAME);
  if (existsSync(sidecarPath)) {
    try {
      const estate = extractEstateAttr(readFileSync(sidecarPath, "utf-8"));
      if (estate) return estate;
    } catch {
      // fall through to the in-block form
    }
  }

  let names: string[];
  try {
    names = liveFiles(dir, binary);
  } catch {
    return undefined;
  }

  for (const name of names) {
    let source: string;
    try {
      source = readFileSync(join(dir, name), "utf-8");
    } catch {
      continue;
    }
    for (const liveBlock of liveBlocksOf(name, source)) {
      const estate = typeof liveBlock === "string" ? extractEstateAttr(liveBlock) : nonEmpty(liveBlock.estate);
      if (estate) return estate;
    }
  }

  return undefined;
}

/**
 * The `undeclared_tagged`/`undeclared_untagged` verbs a live root's `policy {
 * }` block assigns, or `undefined` when the directory declares no `policy`
 * block at all (#2106). Same best-effort posture as {@link detectLiveEstate}:
 * a plain read of the in-block form only (the `estate.chdf.hcl` sidecar's own
 * `policy` block, if choudoufu ever admits one there, is not read here — a
 * known, narrower gap than the estate check above, which does read the
 * sidecar). `TerraformApplyOp` (`../../composites/terraform-apply-op.ts`)
 * uses this to refuse a root whose `policy` sets
 * `undeclared_untagged = "delete"` with no scope, at build time, before any
 * activity runs; TF026 (`../../lint/post-synth/tf026.ts`) checks the same
 * block's `undeclared_tagged` verb against a root's declared `delete: "never"`
 * from the parsed HCL entities instead, since a post-synth check already has
 * the block body in hand and has no need of this file-reading version.
 */
export interface LivePolicyVerbs {
  /** The `undeclared_tagged` quadrant's verb, verbatim, or `undefined` when the attribute is absent (defaults to `"delete"`). */
  undeclaredTagged?: string;
  /** The `undeclared_untagged` quadrant's verb, verbatim, or `undefined` when the attribute is absent. */
  undeclaredUntagged?: string;
  /**
   * `true` when the policy block carries a `scope` block that names at least
   * one service, type or region, the narrowing choudoufu's `policy-scope`
   * refusal asks of `undeclared_untagged = "delete"`. An empty `scope` block
   * or empty lists narrow nothing and read as `undefined`.
   */
  scoped?: true;
}

const SCOPE_KEYS = ["services", "types", "regions"];

function scopedText(policyBlock: string): true | undefined {
  const scope = extractBalancedBlock(policyBlock, "scope");
  if (scope === undefined) return undefined;
  return new RegExp(`\\b(?:${SCOPE_KEYS.join("|")})\\s*=\\s*\\[\\s*"`).test(scope) ? true : undefined;
}

function scopedJson(policy: Record<string, unknown>): true | undefined {
  for (const scope of [policy.scope].flat()) {
    if (typeof scope !== "object" || scope === null || Array.isArray(scope)) continue;
    const s = scope as Record<string, unknown>;
    if (SCOPE_KEYS.some((k) => Array.isArray(s[k]) && (s[k] as unknown[]).length > 0)) return true;
  }
  return undefined;
}

export function detectLivePolicyVerbs(dir: string, binary = "choudoufu"): LivePolicyVerbs | undefined {
  let names: string[];
  try {
    names = liveFiles(dir, binary);
  } catch {
    return undefined;
  }

  for (const name of names) {
    let source: string;
    try {
      source = readFileSync(join(dir, name), "utf-8");
    } catch {
      continue;
    }
    for (const liveBlock of liveBlocksOf(name, source)) {
      if (typeof liveBlock === "string") {
        const policyBlock = extractBalancedBlock(liveBlock, "policy");
        if (policyBlock === undefined) continue;
        return {
          undeclaredTagged: extractQuotedAttr(policyBlock, "undeclared_tagged"),
          undeclaredUntagged: extractQuotedAttr(policyBlock, "undeclared_untagged"),
          scoped: scopedText(policyBlock),
        };
      }
      // JSON syntax writes the nested `policy` block as one object or an array of them.
      const policy = [liveBlock.policy].flat().find((p): p is Record<string, unknown> => typeof p === "object" && p !== null && !Array.isArray(p));
      if (!policy) continue;
      return { undeclaredTagged: nonEmpty(policy.undeclared_tagged), undeclaredUntagged: nonEmpty(policy.undeclared_untagged), scoped: scopedJson(policy) };
    }
  }

  return undefined;
}

/**
 * Whether the root module directory `dir` keeps its resources under
 * choudoufu's live markers (chant#4910): an `estate.chdf.hcl` sidecar, or a
 * `live` block in a `terraform` block, whether or not it names an estate.
 */
export function declaresLive(dir: string, binary = "choudoufu"): boolean {
  if (existsSync(join(dir, LIVE_SIDECAR_FILENAME))) return true;
  let names: string[];
  try {
    names = liveFiles(dir, binary);
  } catch {
    return false;
  }
  return names.some((name) => {
    try {
      return liveBlocksOf(name, stripLineComments(name, readFileSync(join(dir, name), "utf-8"))).length > 0;
    } catch {
      return false;
    }
  });
}

/**
 * Each `data "terraform_estate_outputs"` block of the root module directory
 * `dir` (chant#4910): its label and the estate whose recorded outputs it
 * reads. A block that names no estate as a literal is left out.
 */
export function estateOutputReads(dir: string, binary = "choudoufu"): Array<{ name: string; estate: string }> {
  let names: string[];
  try {
    names = liveFiles(dir, binary);
  } catch {
    return [];
  }
  const out: Array<{ name: string; estate: string }> = [];
  for (const name of names) {
    let source: string;
    try {
      source = readFileSync(join(dir, name), "utf-8");
    } catch {
      continue;
    }
    if (isJsonConfigFile(name)) {
      let doc: unknown;
      try {
        doc = JSON.parse(source);
      } catch {
        continue;
      }
      const data = [(doc as { data?: unknown } | null)?.data].flat();
      for (const d of data) {
        const reads = d && typeof d === "object" ? (d as Record<string, unknown>).terraform_estate_outputs : undefined;
        for (const r of [reads].flat()) {
          if (!r || typeof r !== "object") continue;
          for (const [label, body] of Object.entries(r as Record<string, unknown>)) {
            const estate = [body].flat().map((b) => nonEmpty((b as { estate?: unknown } | null)?.estate)).find((e) => e !== undefined);
            if (estate) out.push({ name: label, estate });
          }
        }
      }
      continue;
    }
    const text = stripLineComments(name, source);
    for (const m of text.matchAll(/\bdata\s+"terraform_estate_outputs"\s+"([^"]+)"\s*\{/g)) {
      const body = bodyAt(text, m.index! + m[0].length - 1);
      const estate = body === undefined ? undefined : extractEstateAttr(body);
      if (estate) out.push({ name: m[1]!, estate });
    }
  }
  return out;
}

/** An HCL file's text with its `#` and `//` line comments blanked; a JSON file's as it is. */
function stripLineComments(name: string, source: string): string {
  return isJsonConfigFile(name) ? source : source.replace(/^\s*(#|\/\/).*$/gm, "");
}

/** The inner text of the `{ ... }` block whose opening brace is at `open`, or undefined when it never closes. */
function bodyAt(source: string, open: number): string | undefined {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}" && --depth === 0) return source.slice(open + 1, i);
  }
  return undefined;
}
