import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr023 } from "./azr023";

function makeCtx(template: object) {
  return createPostSynthContext({ azure: template });
}

describe("AZR023: VM OS disk is an unmanaged VHD", () => {
  test("check metadata", () => {
    expect(azr023.id).toBe("AZR023");
    expect(azr023.description).toBeTruthy();
  });

  test("no diagnostic when the OS disk names neither managedDisk nor vhd: it is created managed", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Compute/virtualMachines",
          apiVersion: "2023-07-01",
          name: "myVm",
          location: "[resourceGroup().location]",
          properties: {
            storageProfile: {
              osDisk: { createOption: "FromImage" },
            },
          },
        },
      ],
    });

    const diags = azr023.check(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic when managedDisk is configured", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Compute/virtualMachines",
          apiVersion: "2023-07-01",
          name: "myVm",
          location: "[resourceGroup().location]",
          properties: {
            storageProfile: {
              osDisk: {
                createOption: "FromImage",
                managedDisk: { storageAccountType: "Premium_LRS" },
              },
            },
          },
        },
      ],
    });

    const diags = azr023.check(ctx);
    expect(diags).toHaveLength(0);
  });
});

const T = { $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#", contentVersion: "1.0.0.0" };
const run = (...resources: object[]) => azr023.check(makeCtx({ ...T, resources }));

describe("AZR023 judges as TF310 does (#5681)", () => {
  const vm = (osDisk: unknown) => ({ type: "Microsoft.Compute/virtualMachines", apiVersion: "2023-07-01", name: "vm", properties: { storageProfile: { osDisk } } });
  test("an OS disk with a VHD uri fails", () => {
    const diags = run(vm({ createOption: "FromImage", vhd: { uri: "https://st.blob.core.windows.net/vhds/os.vhd" } }));
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("AZR023");
    expect(diags[0].message).toBe('VM "vm" OS disk is an unmanaged VHD — remove storageProfile.osDisk.vhd so the OS disk is a managed disk');
  });
  test("a VHD uri built by an expression still fails: it is set", () => {
    expect(run(vm({ vhd: { uri: "[concat(reference('st').primaryEndpoints.blob, 'vhds/os.vhd')]" } }))).toHaveLength(1);
  });
  test("no storageProfile passes", () => {
    expect(run({ type: "Microsoft.Compute/virtualMachines", apiVersion: "2023-07-01", name: "vm", properties: {} })).toHaveLength(0);
  });
});
