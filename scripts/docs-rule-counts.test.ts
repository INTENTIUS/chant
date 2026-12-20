import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vitest";

/**
 * Prose and docs generators do not state how many lint rules, post-synth
 * checks or audit rules a lexicon has. The registry is the count (the
 * generated rules table lists every one), and a number typed into a page or a
 * generator goes stale the day a rule is added: the Azure page said 20 post-synth
 * checks with 24 registered, the GCP skills page 23 with 26, the Terraform
 * page "forty-four" with 46.
 *
 * The test reads the authored pages, READMEs and docs generators of every
 * lexicon, and the core docs, for a count of rules or checks: a number, or a
 * number word, in front of "rules" or "checks" with a rule kind between them
 * ("23 post-synth checks", "13 lint rules", "22 CPL rules", "(20 rules)").
 *
 * Counts that are not a tally of a registry are not matched: "at least 15
 * post-synth checks" is a bar a lexicon must clear, and the release notes
 * record what a release shipped. Both are listed below.
 */
const ROOT = join(import.meta.dirname, "..");

/** Pages where a number is a requirement or a record, not a tally. */
const ALLOWED = new Set([
  "docs/src/content/docs/lexicon-authoring/post-synth-checks.mdx",
  "docs/src/content/docs/lexicon-authoring/completeness-checklist.mdx",
  "docs/src/content/docs/whats-new.mdx",
]);

const WORDS = "one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred";
const CAP = WORDS.split("|").map((w) => w[0].toUpperCase() + w.slice(1)).join("|");
const NUMBER = `(?:\\d+|(?:${WORDS}|${CAP})(?:[- ](?:${WORDS}))?)`;
const KIND = "(?:pre-synth|post-synth|lint|audit|stock|default|built-in|[A-Z]{3,5})";
/** `23 post-synth checks`, `forty-four lint rules`, `22 CPL rules`. */
const KIND_COUNT = new RegExp(`\\b${NUMBER} (?:${KIND} )+(?:rules|checks)\\b`);
/** `(20 rules)`, `(14 checks)`. */
const PAREN_COUNT = new RegExp(`\\(${NUMBER} (?:rules|checks)\\)`);
function files(dir: string, keep: (path: string) => boolean, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry === "node_modules" || entry === "dist" || entry === "generated" || entry.startsWith(".")) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files(path, keep, out);
    else if (keep(path)) out.push(path);
  }
  return out;
}

function candidates(): string[] {
  const lexicons = join(ROOT, "lexicons");
  const out: string[] = [];
  for (const name of readdirSync(lexicons)) {
    const dir = join(lexicons, name);
    if (!statSync(dir).isDirectory()) continue;
    out.push(...files(join(dir, "docs", "pages"), (p) => /\.mdx?$/.test(p)));
    out.push(...files(dir, (p) => p === join(dir, "README.md")));
    out.push(...files(join(dir, "src", "codegen"), (p) => p.endsWith("docs.ts")));
  }
  const core = join(ROOT, "docs", "src", "content", "docs");
  out.push(...files(core, (p) => /\.mdx?$/.test(p) && !p.startsWith(join(core, "lexicons"))));
  out.push(join(ROOT, "README.md"));
  return out.filter((p) => !ALLOWED.has(relative(ROOT, p)));
}

describe("docs state no hand-kept rule counts", () => {
  test("no authored page, README or docs generator counts a lexicon's rules or checks", () => {
    const hits: string[] = [];
    for (const path of candidates()) {
      readFileSync(path, "utf-8")
        .split("\n")
        .forEach((line, i) => {
          if (KIND_COUNT.test(line) || PAREN_COUNT.test(line)) hits.push(`${relative(ROOT, path)}:${i + 1}: ${line.trim().slice(0, 120)}`);
        });
    }
    expect(hits, `a count of rules or checks in prose goes stale; name the registry or the generated rules table instead:\n${hits.join("\n")}`).toEqual([]);
  });

  test("the matcher catches the counts it exists for", () => {
    for (const line of ["20 post-synth checks", "23 post-synth checks", "forty-four post-synth checks", "13 lint rules", "The 22 CPL rules", "(20 rules)", "**4 lint rules**", "3 pre-synth lint rules"]) {
      expect(KIND_COUNT.test(line) || PAREN_COUNT.test(line), line).toBe(true);
    }
    for (const line of ["at least 15 checks run", "two tier-1 checks", "the 3 rules in a group", "a state with 5 lifecycle rules"]) {
      expect(KIND_COUNT.test(line) || PAREN_COUNT.test(line), line).toBe(false);
    }
  });
});
