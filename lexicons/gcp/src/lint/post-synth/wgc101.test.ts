import { describe, test, expect } from "vitest";
import { makePostSynthCtx } from "@intentius/chant-test-utils";
import { wgc101 } from "./wgc101";

function makeCtx(yaml: string) {
  return makePostSynthCtx("gcp", yaml);
}

describe("WGC101: missing encryption", () => {
  test("flags StorageBucket without encryption", () => {
    const yaml = `apiVersion: storage.cnrm.cloud.google.com/v1beta1
kind: StorageBucket
metadata:
  name: my-bucket
spec:
  location: US
`;
    const diags = wgc101.check(makeCtx(yaml));
    expect(diags.length).toBeGreaterThanOrEqual(1);
    expect(diags[0].checkId).toBe("WGC101");
    expect(diags[0].severity).toBe("warning");
  });

  test("no diagnostic when encryption present", () => {
    const yaml = `apiVersion: storage.cnrm.cloud.google.com/v1beta1
kind: StorageBucket
metadata:
  name: my-bucket
spec:
  location: US
  encryption:
    kmsKeyRef:
      external: projects/p/locations/l/keyRings/kr/cryptoKeys/k
`;
    const diags = wgc101.check(makeCtx(yaml));
    const bucketDiags = diags.filter(d => d.entity === "my-bucket");
    expect(bucketDiags).toHaveLength(0);
  });

  const sql = (spec: string) => `apiVersion: sql.cnrm.cloud.google.com/v1beta1
kind: SQLInstance
metadata:
  name: my-db
spec:
  databaseVersion: POSTGRES_15
${spec}  settings:
    tier: db-f1-micro
`;

  test("flags a SQLInstance with ipConfiguration and backups but no key: it judges encryption, not those blocks", () => {
    const yaml = sql("").replace("    tier: db-f1-micro\n", "    tier: db-f1-micro\n    ipConfiguration:\n      ipv4Enabled: false\n    backupConfiguration:\n      enabled: true\n");
    const diags = wgc101.check(makeCtx(yaml));
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain("encryptionKMSCryptoKeyRef");
  });

  test("a SQLInstance with a key reference passes without ipConfiguration or backupConfiguration", () => {
    expect(wgc101.check(makeCtx(sql("  encryptionKMSCryptoKeyRef:\n    external: projects/p/locations/l/keyRings/kr/cryptoKeys/k\n")))).toHaveLength(0);
    expect(wgc101.check(makeCtx(sql("  encryptionKMSCryptoKeyRef:\n    name: key\n")))).toHaveLength(0);
  });
});
