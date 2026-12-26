import { describe, expect, test } from "vitest";
import { auditFiles } from "@intentius/chant/audit/core";
import type { AuditInput } from "@intentius/chant/audit/audit-files";
import { PULUMI_SECRET_SIG, PULUMI_SIG_KEY } from "../values";
import { setLastMemberRead, setLastMemberReport } from "../member-report";
import { looksLikePulumi, pulumiLintPresets } from "./lexicon-checks";
import { pulumiAuditCatalog } from "./audit-catalog";

const project = (path: string, name: string, exported?: string): AuditInput => ({
  path,
  content: `name: ${name}\nruntime: nodejs\n`,
  lexicon: "pulumi",
  files: { "Pulumi.yaml": `name: ${name}\nruntime: nodejs\n`, ...(exported !== undefined ? { "stack-export.json": exported } : {}) },
});
const exportOf = (name: string, extra: object = {}, inputs: object = {}): string =>
  JSON.stringify({ version: 3, deployment: { resources: [{ urn: `urn:pulumi:dev::${name}::aws:s3/bucketV2:BucketV2::assets`, type: "aws:s3/bucketV2:BucketV2", inputs, ...extra }] } });
const found = async (...inputs: AuditInput[]) => (await auditFiles(inputs)).map((f) => `${f.file} ${f.checkId}`).sort();

describe("chant audit over Pulumi projects", () => {
  test("a clean export has no finding", async () => {
    expect(await found(project("app", "app", exportOf("app")))).toEqual([]);
  });

  test("each project is judged by its own export, and a finding names its directory", async () => {
    const secret = { password: { [PULUMI_SIG_KEY]: PULUMI_SECRET_SIG, plaintext: "\"hunter2\"" } };
    const findings = await auditFiles([project("a", "a", exportOf("a", {}, secret)), project("b", "b", exportOf("other")), project("c", "c", exportOf("c"))]);
    expect(findings.map((f) => `${f.file} ${f.checkId}`).sort()).toEqual(["a PUL003", "b PUL009"]);
    expect(findings.find((f) => f.checkId === "PUL003")?.entity).toBe("a/aws:s3/bucketV2:BucketV2::assets");
    expect(JSON.stringify(findings)).not.toContain("hunter2");
  });

  test("a project whose stack was not read says so, with the reason", async () => {
    const findings = await auditFiles([project("none", "none"), project("broken", "broken", "{"), project("big", "big", "")]);
    const by = Object.fromEntries(findings.map((f) => [f.file, `${f.checkId} ${f.message}`]));
    expect(by.none).toMatch(/^PUL001 .*there is no stack-export\.json beside Pulumi\.yaml/);
    expect(by.broken).toMatch(/^PUL001 .*is not readable JSON/);
    expect(by.big).toMatch(/^PUL001 .*is empty, or larger than chant audit reads/);
  });

  test("a member a build read in this process is not taken for an audited project", async () => {
    setLastMemberRead({ dir: "/x", label: "x", doc: { version: 2, deployment: { resources: [] } } });
    setLastMemberReport({ objects: 0, exported: false });
    try {
      expect(await found(project("app", "app", exportOf("app")))).toEqual([]);
    } finally {
      setLastMemberRead(undefined);
      setLastMemberReport(undefined);
    }
  });
});

test("the presets follow the catalog's tiers", () => {
  expect(pulumiLintPresets()).toEqual({ recommended: ["PUL003"], all: Object.keys(pulumiAuditCatalog) });
});

test("looksLikePulumi knows an export and a Pulumi.yaml", () => {
  expect(looksLikePulumi(JSON.parse(exportOf("a")) as unknown)).toBe(true);
  expect(looksLikePulumi({ name: "a", runtime: { name: "nodejs" } })).toBe(true);
  expect(looksLikePulumi({ name: "a", runtime: "ios" })).toBe(false);
});
