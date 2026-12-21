import { describe, test, expect } from "vitest";
import { makePostSynthCtx } from "@intentius/chant-test-utils";
import { wgc108 } from "./wgc108";

function makeCtx(yaml: string) {
  return makePostSynthCtx("gcp", yaml);
}

describe("WGC108: missing backup configuration", () => {
  test("flags SQLInstance without backup", () => {
    const yaml = `apiVersion: sql.cnrm.cloud.google.com/v1beta1
kind: SQLInstance
metadata:
  name: my-db
spec:
  databaseVersion: POSTGRES_15
  settings:
    tier: db-f1-micro
`;
    const diags = wgc108.check(makeCtx(yaml));
    expect(diags.length).toBeGreaterThanOrEqual(1);
    expect(diags[0].checkId).toBe("WGC108");
    expect(diags[0].severity).toBe("warning");
  });

  test("no diagnostic when backup enabled", () => {
    const yaml = `apiVersion: sql.cnrm.cloud.google.com/v1beta1
kind: SQLInstance
metadata:
  name: my-db
spec:
  databaseVersion: POSTGRES_15
  settings:
    tier: db-f1-micro
    backupConfiguration:
      enabled: true
`;
    const diags = wgc108.check(makeCtx(yaml));
    expect(diags).toHaveLength(0);
  });

  const sql = (spec: string) => `apiVersion: sql.cnrm.cloud.google.com/v1beta1
kind: SQLInstance
metadata:
  name: replica
spec:
  databaseVersion: POSTGRES_15
${spec}  settings:
    tier: db-f1-micro
`;

  test("a read replica (masterInstanceRef) is not flagged: it takes no backups of its own", () => {
    expect(wgc108.check(makeCtx(sql("  masterInstanceRef:\n    name: primary\n")))).toHaveLength(0);
    expect(wgc108.check(makeCtx(sql("  masterInstanceRef:\n    external: projects/p/instances/primary\n")))).toHaveLength(0);
  });

  test("a primary with backups disabled is still flagged", () => {
    const yaml = sql("").replace("    tier: db-f1-micro\n", "    tier: db-f1-micro\n    backupConfiguration:\n      enabled: false\n");
    expect(wgc108.check(makeCtx(yaml)).map((d) => d.entity)).toEqual(["replica"]);
  });
});
