import { describe, test, expect } from "vitest";
import { makePostSynthCtx } from "@intentius/chant-test-utils";
import { wgc109 } from "./wgc109";

function makeCtx(yaml: string) {
  return makePostSynthCtx("gcp", yaml);
}

describe("WGC109: open firewall", () => {
  test("flags ComputeFirewall with 0.0.0.0/0", () => {
    const yaml = `apiVersion: compute.cnrm.cloud.google.com/v1beta1
kind: ComputeFirewall
metadata:
  name: allow-all
spec:
  sourceRanges:
    - "0.0.0.0/0"
  allow:
    - protocol: tcp
      ports:
        - "80"
`;
    const diags = wgc109.check(makeCtx(yaml));
    expect(diags.length).toBeGreaterThanOrEqual(1);
    expect(diags[0].checkId).toBe("WGC109");
    expect(diags[0].severity).toBe("warning");
  });

  test("no diagnostic with specific source range", () => {
    const yaml = `apiVersion: compute.cnrm.cloud.google.com/v1beta1
kind: ComputeFirewall
metadata:
  name: allow-internal
spec:
  sourceRanges:
    - "10.0.0.0/8"
  allow:
    - protocol: tcp
      ports:
        - "80"
`;
    const diags = wgc109.check(makeCtx(yaml));
    expect(diags).toHaveLength(0);
  });

  const fw = (spec: string) => `apiVersion: compute.cnrm.cloud.google.com/v1beta1
kind: ComputeFirewall
metadata:
  name: rule
spec:
  networkRef:
    name: net
  sourceRanges:
    - "0.0.0.0/0"
${spec}`;
  const allowTcp = "  allow:\n    - protocol: tcp\n      ports:\n        - \"22\"\n";
  const denyTcp = "  deny:\n    - protocol: tcp\n";

  test("an explicit INGRESS allow rule is flagged, like the default", () => {
    expect(wgc109.check(makeCtx(fw(allowTcp + "  direction: INGRESS\n  disabled: false\n"))).map((d) => d.entity)).toEqual(["rule"]);
  });

  test("a deny rule is not flagged: it blocks the internet", () => {
    expect(wgc109.check(makeCtx(fw(denyTcp)))).toHaveLength(0);
  });

  test("an egress rule is not flagged: sourceRanges does not apply to it", () => {
    expect(wgc109.check(makeCtx(fw(allowTcp + "  direction: EGRESS\n")))).toHaveLength(0);
  });

  test("a disabled rule is not flagged", () => {
    expect(wgc109.check(makeCtx(fw(allowTcp + "  disabled: true\n")))).toHaveLength(0);
  });
});
