import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr018 } from "./azr018";

function makeCtx(template: object) {
  return createPostSynthContext({ azure: template });
}

describe("AZR018: SQL Server Missing Auditing", () => {
  test("check metadata", () => {
    expect(azr018.id).toBe("AZR018");
    expect(azr018.description).toBeTruthy();
  });

  test("warns when no auditing settings exist", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Sql/servers",
          apiVersion: "2022-05-01-preview",
          name: "mySqlServer",
          location: "[resourceGroup().location]",
          properties: {},
        },
      ],
    });

    const diags = azr018.check(ctx);
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("AZR018");
    expect(diags[0].message).toContain("auditing");
  });

  test("no diagnostic when auditing settings exist", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Sql/servers",
          apiVersion: "2022-05-01-preview",
          name: "mySqlServer",
          location: "[resourceGroup().location]",
          properties: {},
        },
        {
          type: "Microsoft.Sql/servers/auditingSettings",
          apiVersion: "2022-05-01-preview",
          name: "mySqlServer/default",
          properties: { state: "Enabled" },
        },
      ],
    });

    const diags = azr018.check(ctx);
    expect(diags).toHaveLength(0);
  });
});

const T = { $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#", contentVersion: "1.0.0.0" };
const run = (...resources: object[]) => azr018.check(makeCtx({ ...T, resources }));

describe("AZR018 reads the auditing state (#5681)", () => {
  const server = (name = "sql") => ({ type: "Microsoft.Sql/servers", apiVersion: "2022-05-01-preview", name, properties: {} });
  const audit = (name: string, properties: unknown) => ({ type: "Microsoft.Sql/servers/auditingSettings", apiVersion: "2022-05-01-preview", name, properties });
  test("settings with state Disabled fail", () => {
    const diags = run(server(), audit("sql/default", { state: "Disabled" }));
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toContain("auditing enabled");
  });
  test("state is read in any case; another server's settings do not count", () => {
    expect(run(server(), audit("sql/default", { state: "enabled" }))).toHaveLength(0);
    expect(run(server(), audit("other/default", { state: "Enabled" }))).toHaveLength(1);
  });
  test("a name built by an expression makes no false finding", () => {
    const named = server("[parameters('serverName')]");
    expect(run(named, audit("[concat(parameters('serverName'), '/default')]", { state: "Enabled" }))).toHaveLength(0);
    expect(run(server(), audit("[format('{0}/default', 'sql')]", { state: "Enabled" }))).toHaveLength(0);
  });
  test("an expression-named child that is Disabled settles nothing", () => {
    expect(run(server(), audit("[format('{0}/default', 'sql')]", { state: "Disabled" }))).toHaveLength(1);
  });
});
