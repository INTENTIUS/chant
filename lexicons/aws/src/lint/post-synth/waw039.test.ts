import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { waw039, checkRdsBackupRetention } from "./waw039";

function makeCtx(template: object) {
  return createPostSynthContext({ aws: template });
}

describe("WAW039: RDS Backup Retention Not Set", () => {
  test("check metadata", () => {
    expect(waw039.id).toBe("WAW039");
    expect(waw039.description).toContain("backups");
  });

  test("flags DBInstance with BackupRetentionPeriod: 0", () => {
    const ctx = makeCtx({
      Resources: {
        MyDB: {
          Type: "AWS::RDS::DBInstance",
          Properties: { DBInstanceClass: "db.t3.micro", BackupRetentionPeriod: 0 },
        },
      },
    });
    const diags = checkRdsBackupRetention(ctx);
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("WAW039");
    expect(diags[0].severity).toBe("error");
  });

  // #5680: an unset BackupRetentionPeriod is 1 day on both types.
  test("no diagnostic for an unset BackupRetentionPeriod (the default is 1)", () => {
    const ctx = makeCtx({
      Resources: {
        MyCluster: {
          Type: "AWS::RDS::DBCluster",
          Properties: { Engine: "aurora-mysql" },
        },
        MyDB: { Type: "AWS::RDS::DBInstance", Properties: { DBInstanceClass: "db.t3.micro" } },
      },
    });
    expect(checkRdsBackupRetention(ctx)).toHaveLength(0);
  });

  test("flags DBCluster with BackupRetentionPeriod: 0, and \"0\" as a string", () => {
    const ctx = makeCtx({
      Resources: {
        MyCluster: { Type: "AWS::RDS::DBCluster", Properties: { Engine: "aurora-mysql", BackupRetentionPeriod: 0 } },
        MyDB: { Type: "AWS::RDS::DBInstance", Properties: { BackupRetentionPeriod: "0" } },
      },
    });
    const diags = checkRdsBackupRetention(ctx);
    expect(diags.map((d) => d.entity)).toEqual(["MyCluster", "MyDB"]);
    expect(diags[0].message).toContain("AWS::RDS::DBCluster");
  });

  test("no diagnostic for a read replica or an Aurora member with retention 0; a standalone instance is still judged", () => {
    const ctx = makeCtx({
      Resources: {
        Replica: { Type: "AWS::RDS::DBInstance", Properties: { SourceDBInstanceIdentifier: { Ref: "Primary" }, BackupRetentionPeriod: 0 } },
        ClusterReplica: { Type: "AWS::RDS::DBInstance", Properties: { SourceDBClusterIdentifier: "multi-az", BackupRetentionPeriod: 0 } },
        Member: { Type: "AWS::RDS::DBInstance", Properties: { DBClusterIdentifier: { Ref: "Cluster" }, Engine: "aurora-postgresql", BackupRetentionPeriod: 0 } },
        Standalone: { Type: "AWS::RDS::DBInstance", Properties: { BackupRetentionPeriod: 0 } },
      },
    });
    expect(checkRdsBackupRetention(ctx).map((d) => d.entity)).toEqual(["Standalone"]);
  });

  test("no diagnostic with a positive BackupRetentionPeriod", () => {
    const ctx = makeCtx({
      Resources: {
        MyDB: {
          Type: "AWS::RDS::DBInstance",
          Properties: { BackupRetentionPeriod: 7 },
        },
      },
    });
    expect(checkRdsBackupRetention(ctx)).toHaveLength(0);
  });

  test("skips intrinsic value for BackupRetentionPeriod", () => {
    const ctx = makeCtx({
      Resources: {
        MyDB: {
          Type: "AWS::RDS::DBInstance",
          Properties: { BackupRetentionPeriod: { Ref: "RetentionParam" } },
        },
      },
    });
    expect(checkRdsBackupRetention(ctx)).toHaveLength(0);
  });

  test("no diagnostic for non-RDS resources", () => {
    const ctx = makeCtx({
      Resources: { MyBucket: { Type: "AWS::S3::Bucket", Properties: {} } },
    });
    expect(checkRdsBackupRetention(ctx)).toHaveLength(0);
  });
});
