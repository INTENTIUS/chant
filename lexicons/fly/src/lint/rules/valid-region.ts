import type { LintRule, LintDiagnostic, LintContext } from "@intentius/chant/lint/rule";
import { ts } from "@intentius/chant/lint/typescript";

/**
 * Fly.io region codes that take new machines and volumes.
 *
 * Read from Fly's `GET /v1/platform/regions` on 2026-12-25: the codes it
 * serves without `deprecated`. The generated Fly types (#737) type `region`
 * as a plain `string`, so there is no generated enum to import; this static
 * set is the closest stable list a unit test can check without a live
 * platform. Add codes as Fly adds regions.
 */
const KNOWN_REGIONS = new Set<string>(["fra", "iad", "lhr", "nrt", "sin", "sjc"]);

/**
 * Regions where Fly refuses new machines and volumes, each with the region it
 * suggests instead. A machine or volume already there can still be updated.
 * The codes are the ones `GET /v1/platform/regions` marks `deprecated`, read
 * from Fly on 2026-12-25.
 */
const DEPRECATED_REGIONS = new Map<string, string>([
  ["ams", "fra"], ["arn", "fra"], ["cdg", "fra"], ["jnb", "fra"],
  ["dfw", "iad"], ["ewr", "iad"], ["gru", "iad"], ["ord", "iad"], ["yyz", "iad"],
  ["lax", "sjc"], ["syd", "sin"],
]);

/**
 * FLY001: Valid Fly region
 *
 * A machine (or volume/IP) `region` must be a known Fly region code. An unknown
 * region is rejected at apply time; catch it at build with a clearer message.
 * A deprecated region is a warning: creating there fails, updating what is
 * already there does not, and the build cannot tell which an apply will do.
 */
export const validRegionRule: LintRule = {
  id: "FLY001",
  severity: "error",
  category: "correctness",
  description: "A region must be a known Fly region code",

  check(context: LintContext): LintDiagnostic[] {
    const { sourceFile } = context;
    const diagnostics: LintDiagnostic[] = [];

    function visit(node: ts.Node): void {
      if (ts.isPropertyAssignment(node) && node.name.getText(sourceFile) === "region") {
        const init = node.initializer;
        if (ts.isStringLiteral(init) && init.text.length > 0 && !KNOWN_REGIONS.has(init.text)) {
          const { line, character } = sourceFile.getLineAndCharacterOfPosition(init.getStart(sourceFile));
          const alternative = DEPRECATED_REGIONS.get(init.text);
          diagnostics.push({
            file: sourceFile.fileName,
            line: line + 1,
            column: character + 1,
            ruleId: "FLY001",
            severity: alternative ? "warning" : "error",
            message: alternative
              ? `Fly region "${init.text}" is deprecated and takes no new machines or volumes. Use another region, such as ${alternative}.`
              : `Unknown Fly region "${init.text}". Use a known region code, e.g. iad, lhr, sjc, fra, sin.`,
          });
        }
      }
      ts.forEachChild(node, visit);
    }

    visit(sourceFile);
    return diagnostics;
  },
};
