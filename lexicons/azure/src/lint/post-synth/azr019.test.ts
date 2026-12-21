import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr019 } from "./azr019";

function makeCtx(template: object) {
  return createPostSynthContext({ azure: template });
}

describe("AZR019: SQL Server Missing TDE", () => {
  test("check metadata", () => {
    expect(azr019.id).toBe("AZR019");
    expect(azr019.description).toBeTruthy();
  });

  test("no diagnostic when a database has no TDE resource: TDE is on by default", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Sql/servers/databases",
          apiVersion: "2022-05-01-preview",
          name: "mySqlServer/myDb",
          location: "[resourceGroup().location]",
          properties: {},
        },
      ],
    });

    const diags = azr019.check(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic when TDE exists", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Sql/servers/databases",
          apiVersion: "2022-05-01-preview",
          name: "mySqlServer/myDb",
          location: "[resourceGroup().location]",
          properties: {},
        },
        {
          type: "Microsoft.Sql/servers/databases/transparentDataEncryption",
          apiVersion: "2022-05-01-preview",
          name: "mySqlServer/myDb/current",
          properties: { status: "Enabled" },
        },
      ],
    });

    const diags = azr019.check(ctx);
    expect(diags).toHaveLength(0);
  });
});

const T = { $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#", contentVersion: "1.0.0.0" };
const run = (...resources: object[]) => azr019.check(makeCtx({ ...T, resources }));

describe("AZR019 reads the TDE state, as TF309 does (#5681)", () => {
  const db = (name: string) => ({ type: "Microsoft.Sql/servers/databases", apiVersion: "2022-05-01-preview", name, properties: {} });
  const tde = (name: string, properties: unknown) => ({ type: "Microsoft.Sql/servers/databases/transparentDataEncryption", apiVersion: "2023-08-01", name, properties });
  test("a child with state Disabled fails", () => {
    const diags = run(db("srv/db"), tde("srv/db/current", { state: "Disabled" }));
    expect(diags.map((d) => d.entity)).toEqual(["srv/db"]);
    expect(diags[0].message).toContain("Transparent Data Encryption disabled");
  });
  test("the 2014-04-01 status field and any case count", () => {
    expect(run(db("srv/db"), tde("srv/db/current", { status: "disabled" }))).toHaveLength(1);
    expect(run(db("srv/db"), tde("srv/db/current", { state: "Enabled" }))).toHaveLength(0);
  });
  test("another database's Disabled child does not count", () => {
    expect(run(db("srv/db"), db("srv/other"), tde("srv/other/current", { state: "Disabled" })).map((d) => d.entity)).toEqual(["srv/other"]);
  });
  test("a name built by an expression is not judged, and makes no false finding", () => {
    const named = { type: "Microsoft.Sql/servers/databases", apiVersion: "2022-05-01-preview", name: "[format('{0}/{1}', parameters('server'), 'db')]", properties: {} };
    expect(run(named, tde("[format('{0}/{1}/current', parameters('server'), 'db')]", { state: "Disabled" }))).toHaveLength(0);
    expect(run(named, tde("[format('{0}/{1}/current', parameters('server'), 'db')]", { state: "Enabled" }))).toHaveLength(0);
  });
});
