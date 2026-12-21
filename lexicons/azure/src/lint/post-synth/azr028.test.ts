import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { azr028 } from "./azr028";

function makeCtx(template: object) {
  return createPostSynthContext({ azure: template });
}

describe("AZR028: network interface no NSG covers", () => {
  test("check metadata", () => {
    expect(azr028.id).toBe("AZR028");
    expect(azr028.description).toBeTruthy();
  });

  test("no diagnostic when a NIC without an NSG names no subnet of the template", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Network/networkInterfaces",
          apiVersion: "2023-05-01",
          name: "myNic",
          location: "[resourceGroup().location]",
          properties: {
            ipConfigurations: [{ name: "ipconfig1", properties: {} }],
          },
        },
      ],
    });

    const diags = azr028.check(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic when NSG is associated", () => {
    const ctx = makeCtx({
      $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
      contentVersion: "1.0.0.0",
      resources: [
        {
          type: "Microsoft.Network/networkInterfaces",
          apiVersion: "2023-05-01",
          name: "myNic",
          location: "[resourceGroup().location]",
          properties: {
            ipConfigurations: [{ name: "ipconfig1", properties: {} }],
            networkSecurityGroup: { id: "[resourceId('Microsoft.Network/networkSecurityGroups', 'myNsg')]" },
          },
        },
      ],
    });

    const diags = azr028.check(ctx);
    expect(diags).toHaveLength(0);
  });
});

const T = { $schema: "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#", contentVersion: "1.0.0.0" };
const run = (...resources: object[]) => azr028.check(makeCtx({ ...T, resources }));

describe("AZR028 reads the subnet's NSG, as TF313 does (#5681)", () => {
  const nsg = { id: "[resourceId('Microsoft.Network/networkSecurityGroups', 'nsg')]" };
  const nic = (subnetId: string, own?: unknown) => ({
    type: "Microsoft.Network/networkInterfaces",
    apiVersion: "2023-05-01",
    name: "nic",
    properties: { ipConfigurations: [{ name: "ip", properties: { subnet: { id: subnetId } } }], ...(own ? { networkSecurityGroup: own } : {}) },
  });
  const subnet = (name: string, withNsg: boolean) => ({
    type: "Microsoft.Network/virtualNetworks/subnets",
    apiVersion: "2023-05-01",
    name,
    properties: { addressPrefix: "10.0.1.0/24", ...(withNsg ? { networkSecurityGroup: nsg } : {}) },
  });
  const vnet = (subnets: object[]) => ({ type: "Microsoft.Network/virtualNetworks", apiVersion: "2023-05-01", name: "vnet", properties: { subnets } });
  const ref = "[resourceId('Microsoft.Network/virtualNetworks/subnets', 'vnet', 'a')]";

  test("a subnet with an NSG covers the NIC", () => {
    expect(run(nic(ref), subnet("vnet/a", true))).toHaveLength(0);
  });
  test("a subnet without one fails the NIC, naming the subnet", () => {
    const diags = run(nic(ref), subnet("vnet/a", false), subnet("vnet/b", true));
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("AZR028");
    expect(diags[0].message).toBe('Network interface "nic" has no NSG, nor does its subnet vnet/a — set networkSecurityGroup.id on the NIC or the subnet');
  });
  test("the NIC's own NSG covers it", () => {
    expect(run(nic(ref, nsg), subnet("vnet/a", false))).toHaveLength(0);
  });
  test("a subnet declared inline in its virtual network counts", () => {
    expect(run(nic(ref), vnet([{ name: "a", properties: { networkSecurityGroup: nsg } }]))).toHaveLength(0);
    expect(run(nic(ref), vnet([{ name: "a", properties: {} }]))).toHaveLength(1);
  });
  test("a literal subnet id counts; names compare without case", () => {
    const id = "/subscriptions/s/resourceGroups/rg/providers/Microsoft.Network/virtualNetworks/VNET/subnets/A";
    expect(run(nic(id), subnet("vnet/a", false))).toHaveLength(1);
    expect(run(nic(id), subnet("vnet/a", true))).toHaveLength(0);
  });
  test("a subnet id from a parameter is not judged unless a subnet of the template fails it", () => {
    expect(run(nic("[parameters('subnetId')]"), subnet("vnet/a", false))).toHaveLength(0);
  });
});
