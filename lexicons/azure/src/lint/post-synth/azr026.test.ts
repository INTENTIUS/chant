import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr026 } from "./azr026";

function makeCtx(template: object) {
  return createPostSynthContext({ azure: template });
}

describe("AZR026: AKS Missing Network Policy", () => {
  test("check metadata", () => {
    expect(azr026.id).toBe("AZR026");
    expect(azr026.description).toBeTruthy();
  });

  test("warns when no network policy configured", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.ContainerService/managedClusters",
          apiVersion: "2023-08-01",
          name: "myAks",
          location: "[resourceGroup().location]",
          properties: {
            networkProfile: { networkPlugin: "azure" },
          },
        },
      ],
    });

    const diags = azr026.check(ctx);
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("AZR026");
    expect(diags[0].message).toContain("network policy");
  });

  test("no diagnostic when network policy set", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.ContainerService/managedClusters",
          apiVersion: "2023-08-01",
          name: "myAks",
          location: "[resourceGroup().location]",
          properties: {
            networkProfile: { networkPlugin: "azure", networkPolicy: "azure" },
          },
        },
      ],
    });

    const diags = azr026.check(ctx);
    expect(diags).toHaveLength(0);
  });
});

const T = { $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#", contentVersion: "1.0.0.0" };
const run = (...resources: object[]) => azr026.check(makeCtx({ ...T, resources }));

describe("AZR026 reads networkPolicy none, as TF306 does (#5681)", () => {
  const cluster = (networkProfile: unknown) => ({ type: "Microsoft.ContainerService/managedClusters", apiVersion: "2024-01-01", name: "aks", properties: { networkProfile } });
  test("none fails, in any case", () => {
    expect(run(cluster({ networkPolicy: "none" }))).toHaveLength(1);
    expect(run(cluster({ networkPolicy: "None" }))).toHaveLength(1);
  });
  test("cilium passes", () => {
    expect(run(cluster({ networkPolicy: "cilium" }))).toHaveLength(0);
  });
});
