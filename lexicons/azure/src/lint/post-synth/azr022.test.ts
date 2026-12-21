import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr022 } from "./azr022";

function makeCtx(template: object) {
  return createPostSynthContext({ azure: template });
}

describe("AZR022: App Service Missing Minimum TLS 1.2", () => {
  test("check metadata", () => {
    expect(azr022.id).toBe("AZR022");
    expect(azr022.description).toBeTruthy();
  });

  test("no diagnostic when minTlsVersion is not set: the default is 1.2", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Web/sites",
          apiVersion: "2022-09-01",
          name: "myApp",
          location: "[resourceGroup().location]",
          properties: { siteConfig: {} },
        },
      ],
    });

    const diags = azr022.check(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic when minTlsVersion is 1.2", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Web/sites",
          apiVersion: "2022-09-01",
          name: "myApp",
          location: "[resourceGroup().location]",
          properties: { siteConfig: { minTlsVersion: "1.2" } },
        },
      ],
    });

    const diags = azr022.check(ctx);
    expect(diags).toHaveLength(0);
  });
});

const T = { $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#", contentVersion: "1.0.0.0" };
const run = (...resources: object[]) => azr022.check(makeCtx({ ...T, resources }));

describe("AZR022 reads the default, as TF304 does (#5681)", () => {
  const site = (properties: unknown) => ({ type: "Microsoft.Web/sites", apiVersion: "2022-09-01", name: "app", properties });
  test("no siteConfig passes", () => {
    expect(run(site({}))).toHaveLength(0);
  });
  test("1.1 and 1.0 fail; 1.3 passes", () => {
    expect(run(site({ siteConfig: { minTlsVersion: "1.1" } }))).toHaveLength(1);
    expect(run(site({ siteConfig: { minTlsVersion: "1.0" } }))).toHaveLength(1);
    expect(run(site({ siteConfig: { minTlsVersion: "1.3" } }))).toHaveLength(0);
  });
  test("an expression still fails, as before", () => {
    expect(run(site({ siteConfig: { minTlsVersion: "[parameters('tls')]" } }))).toHaveLength(1);
  });
});
