import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr015 } from "./azr015";

function makeCtx(template: object) {
  return createPostSynthContext({ azure: template });
}

describe("AZR015: storage account turns off encryption", () => {
  test("check metadata", () => {
    expect(azr015.id).toBe("AZR015");
    expect(azr015.description).toBeTruthy();
  });

  test("no diagnostic when no encryption is configured: Azure Storage always encrypts", () => {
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

    const diags = azr015.check(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic when encryption services leave out blob", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Storage/storageAccounts",
          apiVersion: "2023-05-01",
          name: "myStorage",
          location: "[resourceGroup().location]",
          properties: {
            encryption: {
              services: { file: { enabled: true } },
            },
          },
        },
      ],
    });

    const diags = azr015.check(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic with full encryption", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Storage/storageAccounts",
          apiVersion: "2023-05-01",
          name: "myStorage",
          location: "[resourceGroup().location]",
          properties: {
            encryption: {
              services: {
                blob: { enabled: true },
                file: { enabled: true },
              },
            },
          },
        },
      ],
    });

    const diags = azr015.check(ctx);
    expect(diags).toHaveLength(0);
  });
});

const T = { $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#", contentVersion: "1.0.0.0" };
const run = (...resources: object[]) => azr015.check(makeCtx({ ...T, resources }));

describe("AZR015 reads services.*.enabled (#5681)", () => {
  const account = (services: unknown) => ({ type: "Microsoft.Storage/storageAccounts", apiVersion: "2023-05-01", name: "st", properties: { encryption: { services } } });
  test("blob enabled: false fails, naming the service", () => {
    const diags = run(account({ blob: { enabled: false }, file: { enabled: true } }));
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("AZR015");
    expect(diags[0].message).toBe('Storage account "st" sets encryption enabled to false for: blob — remove it; Azure Storage encryption cannot be disabled');
  });
  test("both off are named together", () => {
    expect(run(account({ blob: { enabled: false }, file: { enabled: false } }))[0]!.message).toContain("for: blob, file");
  });
  test("an expression is not judged", () => {
    expect(run(account({ blob: { enabled: "[parameters('on')]" } }))).toHaveLength(0);
  });
});
