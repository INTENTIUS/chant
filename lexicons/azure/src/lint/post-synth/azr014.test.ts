import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr014 } from "./azr014";

function makeCtx(template: object) {
  return createPostSynthContext({ azure: template });
}

describe("AZR014: Public Blob Access Enabled", () => {
  test("check metadata", () => {
    expect(azr014.id).toBe("AZR014");
    expect(azr014.description).toBeTruthy();
  });

  test("warns when allowBlobPublicAccess is true", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Storage/storageAccounts",
          apiVersion: "2023-05-01",
          name: "myStorage",
          location: "[resourceGroup().location]",
          properties: { allowBlobPublicAccess: true },
        },
      ],
    });

    const diags = azr014.check(ctx);
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("AZR014");
    expect(diags[0].message).toContain("allowBlobPublicAccess");
  });

  test("no diagnostic when allowBlobPublicAccess is not set: it is read as false", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Storage/storageAccounts",
          apiVersion: "2023-05-01",
          name: "myStorage",
          location: "[resourceGroup().location]",
          properties: {},
        },
      ],
    });

    const diags = azr014.check(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic when allowBlobPublicAccess is false", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Storage/storageAccounts",
          apiVersion: "2023-05-01",
          name: "myStorage",
          location: "[resourceGroup().location]",
          properties: { allowBlobPublicAccess: false },
        },
      ],
    });

    const diags = azr014.check(ctx);
    expect(diags).toHaveLength(0);
  });
});

const T = { $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#", contentVersion: "1.0.0.0" };
const run = (...resources: object[]) => azr014.check(makeCtx({ ...T, resources }));

describe("AZR014 judges as TF301 does (#5681)", () => {
  const account = (properties: unknown) => ({ type: "Microsoft.Storage/storageAccounts", apiVersion: "2023-05-01", name: "st", properties });
  test("no properties at all passes", () => {
    expect(run({ type: "Microsoft.Storage/storageAccounts", apiVersion: "2023-05-01", name: "st" })).toHaveLength(0);
  });
  test("an expression is not judged", () => {
    expect(run(account({ allowBlobPublicAccess: "[parameters('public')]" }))).toHaveLength(0);
  });
  test("true still fails, with the message naming it", () => {
    const diags = run(account({ allowBlobPublicAccess: true }));
    expect(diags.map((d) => d.message)).toEqual(['Storage account "st" has allowBlobPublicAccess set to true — disable public blob access']);
  });
});
