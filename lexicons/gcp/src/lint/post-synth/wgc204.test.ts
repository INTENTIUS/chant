import { describe, test, expect } from "vitest";
import { makePostSynthCtx } from "@intentius/chant-test-utils";
import { wgc204 } from "./wgc204";

function makeCtx(yaml: string) {
  return makePostSynthCtx("gcp", yaml);
}

describe("WGC204: missing shielded VM config", () => {
  test("flags ComputeInstance without shielded VM", () => {
    const yaml = `apiVersion: compute.cnrm.cloud.google.com/v1beta1
kind: ComputeInstance
metadata:
  name: my-vm
spec:
  machineType: e2-medium
  zone: us-central1-a
`;
    const diags = wgc204.check(makeCtx(yaml));
    expect(diags.length).toBeGreaterThanOrEqual(1);
    expect(diags[0].checkId).toBe("WGC204");
    expect(diags[0].severity).toBe("info");
  });

  test("no diagnostic when shielded VM configured", () => {
    const yaml = `apiVersion: compute.cnrm.cloud.google.com/v1beta1
kind: ComputeInstance
metadata:
  name: my-vm
spec:
  machineType: e2-medium
  zone: us-central1-a
  shieldedInstanceConfig:
    enableSecureBoot: true
    enableVtpm: true
    enableIntegrityMonitoring: true
`;
    const diags = wgc204.check(makeCtx(yaml));
    expect(diags).toHaveLength(0);
  });

  const vm = (block: string) => `apiVersion: compute.cnrm.cloud.google.com/v1beta1
kind: ComputeInstance
metadata:
  name: my-vm
spec:
  machineType: e2-medium
  zone: us-central1-a
${block}`;

  test("a block with every option off is flagged", () => {
    const diags = wgc204.check(makeCtx(vm("  shieldedInstanceConfig:\n    enableSecureBoot: false\n    enableVtpm: false\n    enableIntegrityMonitoring: false\n")));
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain("turns off vTPM or integrity monitoring");
  });

  test("turning off vTPM or integrity monitoring alone is flagged", () => {
    expect(wgc204.check(makeCtx(vm("  shieldedInstanceConfig:\n    enableVtpm: false\n")))).toHaveLength(1);
    expect(wgc204.check(makeCtx(vm("  shieldedInstanceConfig:\n    enableIntegrityMonitoring: false\n")))).toHaveLength(1);
  });

  test("a block that leaves vTPM and integrity monitoring at their defaults (on) passes, secure boot or not", () => {
    expect(wgc204.check(makeCtx(vm("  shieldedInstanceConfig:\n    enableSecureBoot: false\n")))).toHaveLength(0);
    expect(wgc204.check(makeCtx(vm("  shieldedInstanceConfig:\n    enableSecureBoot: true\n")))).toHaveLength(0);
  });
});
