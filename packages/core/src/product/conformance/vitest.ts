/**
 * The CI product conformance suite for vitest (#5708):
 * {@link describeProductConformance} runs `./index` once and reports each
 * group of checks as a test. This is the only module of the suite that
 * imports vitest.
 */

import { beforeAll, describe, expect, it } from "vitest";
import type { ProductDeclaration } from "../contract";
import { checkProductConformance, PRODUCT_CHECKS, type ProductConformanceOptions, type ProductConformanceReport } from "./index";

export function describeProductConformance(declaration: ProductDeclaration, options: ProductConformanceOptions = {}): void {
  describe(`CI product conformance (#5708): ${declaration.product}`, () => {
    let report: ProductConformanceReport | undefined;
    beforeAll(async () => {
      report = await checkProductConformance(declaration, options);
      const list = (title: string, lines: readonly string[]): string => (lines.length ? `${title}:\n${lines.map((l) => `  ${l}`).join("\n")}` : `${title}: none`);
      console.log([`${declaration.product} against chant's product contract`, list("Waiting on a ruling", report.waiting), list("Gaps", report.gaps)].join("\n"));
    }, 600_000);

    for (const check of PRODUCT_CHECKS) {
      it(check, () => {
        expect(report, "the suite did not run").toBeDefined();
        expect(report!.checks[check]).toEqual([]);
      });
    }
  });
}

export * from "./index";
