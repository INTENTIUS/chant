import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr029 } from "./azr029";

function disk(properties: Record<string, unknown>, name = "myDisk") {
  return createPostSynthContext({
    azure: {
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Compute/disks",
          apiVersion: "2023-04-02",
          name,
          location: "[resourceGroup().location]",
          properties: { creationData: { createOption: "Empty" }, diskSizeGB: 128, ...properties },
        },
      ],
    },
  });
}

const SET = "[resourceId('Microsoft.Compute/diskEncryptionSets', 'des')]";

describe("AZR029: managed disk not encrypted with a customer-managed key", () => {
  test("check metadata", () => {
    expect(azr029.id).toBe("AZR029");
    expect(azr029.description).toContain("customer-managed key");
  });

  test("reports a disk with no encryption block", () => {
    const diags = azr029.check(disk({}));
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("AZR029");
    expect(diags[0].message).toContain("customer-managed key");
    expect(diags[0].message).not.toContain("unencrypted");
  });

  test("reports a disk with a platform key", () => {
    expect(azr029.check(disk({ encryption: { type: "EncryptionAtRestWithPlatformKey" } }))).toHaveLength(1);
  });

  test("passes a customer key with a disk encryption set", () => {
    expect(azr029.check(disk({ encryption: { type: "EncryptionAtRestWithCustomerKey", diskEncryptionSetId: SET } }))).toHaveLength(0);
  });

  test("reads the type without case", () => {
    expect(azr029.check(disk({ encryption: { type: "encryptionatrestwithcustomerkey", diskEncryptionSetId: SET } }))).toHaveLength(0);
  });

  test("reports a customer key with no disk encryption set", () => {
    expect(azr029.check(disk({ encryption: { type: "EncryptionAtRestWithCustomerKey" } }))).toHaveLength(1);
  });

  test("passes double encryption with a disk encryption set", () => {
    expect(
      azr029.check(disk({ encryption: { type: "EncryptionAtRestWithPlatformAndCustomerKeys", diskEncryptionSetId: SET } })),
    ).toHaveLength(0);
  });

  test("reports double encryption with no disk encryption set", () => {
    expect(azr029.check(disk({ encryption: { type: "EncryptionAtRestWithPlatformAndCustomerKeys" } }))).toHaveLength(1);
  });

  test("does not judge a type given as an expression", () => {
    expect(azr029.check(disk({ encryption: { type: "[parameters('encryptionType')]", diskEncryptionSetId: SET } }))).toHaveLength(0);
  });

  test("does not judge a disk encryption set given as an expression", () => {
    expect(
      azr029.check(disk({ encryption: { type: "EncryptionAtRestWithCustomerKey", diskEncryptionSetId: "[parameters('desId')]" } })),
    ).toHaveLength(0);
  });

  test("reads an encryption block given as an expression as absent, as sibling checks do", () => {
    expect(azr029.check(disk({ encryption: "[parameters('encryption')]" }))).toHaveLength(1);
  });
});
