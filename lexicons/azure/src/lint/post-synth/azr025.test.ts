import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr025 } from "./azr025";

function makeCtx(template: object) {
  return createPostSynthContext({ azure: template });
}

describe("AZR025: AKS Missing RBAC", () => {
  test("check metadata", () => {
    expect(azr025.id).toBe("AZR025");
    expect(azr025.description).toBeTruthy();
  });

  test("no diagnostic when enableRBAC is not set: RBAC is on by default", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.ContainerService/managedClusters",
          apiVersion: "2023-08-01",
          name: "myAks",
          location: "[resourceGroup().location]",
          properties: {},
        },
      ],
    });

    const diags = azr025.check(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic when RBAC enabled", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.ContainerService/managedClusters",
          apiVersion: "2023-08-01",
          name: "myAks",
          location: "[resourceGroup().location]",
          properties: { enableRBAC: true },
        },
      ],
    });

    const diags = azr025.check(ctx);
    expect(diags).toHaveLength(0);
  });
});

const T = { $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#", contentVersion: "1.0.0.0" };
const run = (...resources: object[]) => azr025.check(makeCtx({ ...T, resources }));

describe("AZR025 reads the default, as TF305 does (#5681)", () => {
  const cluster = (properties: unknown) => ({ type: "Microsoft.ContainerService/managedClusters", apiVersion: "2024-01-01", name: "aks", properties });
  test("an explicit false fails", () => {
    const diags = run(cluster({ enableRBAC: false }));
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain("RBAC");
  });
  test("an expression still fails, as before", () => {
    expect(run(cluster({ enableRBAC: "[parameters('rbac')]" }))).toHaveLength(1);
  });
});
