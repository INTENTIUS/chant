import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr016 } from "./azr016";

function makeCtx(template: object) {
  return createPostSynthContext({ azure: template });
}

describe("AZR016: Key Vault Soft Delete", () => {
  test("check metadata", () => {
    expect(azr016.id).toBe("AZR016");
    expect(azr016.description).toBeTruthy();
  });

  test("no diagnostic when enableSoftDelete is not set: a new vault defaults to true", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.KeyVault/vaults",
          apiVersion: "2023-02-01",
          name: "myVault",
          location: "[resourceGroup().location]",
          properties: {},
        },
      ],
    });

    const diags = azr016.check(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic when soft delete is enabled", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.KeyVault/vaults",
          apiVersion: "2023-02-01",
          name: "myVault",
          location: "[resourceGroup().location]",
          properties: { enableSoftDelete: true },
        },
      ],
    });

    const diags = azr016.check(ctx);
    expect(diags).toHaveLength(0);
  });
});

const T = { $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#", contentVersion: "1.0.0.0" };
const run = (...resources: object[]) => azr016.check(makeCtx({ ...T, resources }));

describe("AZR016 reads the default (#5681)", () => {
  const vault = (properties: unknown) => ({ type: "Microsoft.KeyVault/vaults", apiVersion: "2023-02-01", name: "kv", properties });
  test("an explicit false fails", () => {
    const diags = run(vault({ enableSoftDelete: false }));
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("AZR016");
    expect(diags[0].message).toContain("soft-delete");
  });
  test("an expression still fails, as before", () => {
    expect(run(vault({ enableSoftDelete: "[parameters('softDelete')]" }))).toHaveLength(1);
  });
});
