/**
 * #4521 on the azure lexicon: Resource Graph's lowercase type names mapped to
 * kinds, and a fixture listing typed into nodes through the azure hooks.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { typeListing, type ListingLexicon, type ListingResult } from "@intentius/chant/lifecycle/type-listing";
import { MASKED } from "@intentius/chant/deep-observation";
import { azureKindForListedType, azureListedTypeForKind, azureListedTypeIndex, azureUnlistedChildTypes } from "./listed-types";
import { azurePlugin } from "./plugin";

const here = import.meta.dirname;
const surface = JSON.parse(readFileSync(join(here, "..", "surface.snapshot.json"), "utf-8")) as {
  entries: Record<string, { kind: string; resourceType: string }>;
};
// A kind is a resource type; the surface can name one type under two exports
// (AppService and WebApp are both Microsoft.Web/sites), so the kinds are a set.
const KINDS = [...new Set(Object.values(surface.entries).filter((e) => e.kind === "resource").map((e) => e.resourceType))];
const INDEX = azureListedTypeIndex(KINDS);
const listing = JSON.parse(readFileSync(join(here, "testdata", "indexed", "listing.json"), "utf-8")) as ListingResult;

const azure: ListingLexicon = {
  name: azurePlugin.name,
  deepNormalizationHooks: azurePlugin.deepNormalizationHooks,
  listedTypes: { ...azurePlugin.listedTypes!, kindFor: (t) => azureKindForListedType(t, INDEX), unlistedChildTypes: (t) => azureUnlistedChildTypes(t, INDEX) },
};

describe("Resource Graph types to azure kinds", () => {
  it("every azure resource kind has a lowercase ARM type that maps back to it, and no two kinds share one", () => {
    const missing = KINDS.filter((k) => azureKindForListedType(azureListedTypeForKind(k), INDEX) !== k);
    expect(missing).toEqual([]);
    expect(INDEX.size).toBe(KINDS.length);
  });

  it("child types join with / as ARM spells them, in any case", () => {
    expect(azureListedTypeForKind("Microsoft.Network/virtualNetworks_subnets")).toBe("microsoft.network/virtualnetworks/subnets");
    expect(azureKindForListedType("microsoft.storage/storageaccounts", INDEX)).toBe("Microsoft.Storage/storageAccounts");
    expect(azureKindForListedType("Microsoft.Storage/storageAccounts", INDEX)).toBe("Microsoft.Storage/storageAccounts");
    expect(azureKindForListedType("microsoft.contoso/widgets", INDEX)).toBeUndefined();
  });
});

describe("the azure fixture listing as typed nodes", () => {
  const doc = typeListing(listing, [azure]);

  it("produces typed nodes, and keeps the unmapped type as an unknown-kind node", () => {
    expect(doc.graph.nodes.map((n) => [n.listedType, n.kind, n.lexicon, n.unmappedKind ?? false])).toEqual([
      ["microsoft.contoso/widgets", "microsoft.contoso/widgets", "azure", true],
      ["microsoft.network/virtualnetworks/subnets", "Microsoft.Network/virtualNetworks_subnets", "azure", false],
      ["microsoft.storage/storageaccounts", "Microsoft.Storage/storageAccounts", "azure", false],
    ]);
  });

  it("flattens properties as the deep reader does, and prunes what the azure hooks prune", () => {
    const st = doc.graph.nodes.find((n) => n.listedType === "microsoft.storage/storageaccounts")!;
    expect(st.attrs.minimumTlsVersion).toBe("TLS1_2");
    expect(st.attrs.sku).toEqual({ name: "Standard_LRS", tier: "Standard" });
    expect(st.attrs.properties).toBeUndefined();
    expect(st.attrs.id).toBeUndefined();
    expect(st.attrs.provisioningState).toBeUndefined();
  });

  it("masks a secret on an unmapped node too", () => {
    const w = doc.graph.nodes.find((n) => n.unmappedKind)!;
    expect((w.attrs.properties as Record<string, unknown>).connectionString).toBe(MASKED);
  });
});

describe("children Resource Graph returns no row for", () => {
  // Parents as a real read of a small estate listed them: a storage account
  // whose container and a Service Bus namespace whose queues were declared
  // and existed, but had no row.
  const SUB = "00000000-0000-0000-0000-000000000000";
  const row = (listedType: string, nativeId: string) => ({ listedType, location: "eastus2", nativeId, cloudIds: [], tags: {}, properties: {}, observedAt: "2026-12-13T05:07:53.138Z" });
  const small: ListingResult = {
    listing: "v1",
    scope: { substrate: "azure", scopeId: SUB, locations: "*", types: "*" },
    startedAt: "2026-12-13T05:07:53.138Z",
    completedAt: "2026-12-13T05:07:54.052Z",
    resources: [
      row("microsoft.storage/storageaccounts", `/subscriptions/${SUB}/resourceGroups/cs1-rg/providers/Microsoft.Storage/storageAccounts/cs105e257data`),
      row("microsoft.servicebus/namespaces", `/subscriptions/${SUB}/resourceGroups/cs1-rg/providers/Microsoft.ServiceBus/namespaces/cs1-05e257-bus`),
      row("microsoft.network/virtualnetworks", `/subscriptions/${SUB}/resourceGroups/cs1-rg/providers/Microsoft.Network/virtualNetworks/vnet`),
      row("microsoft.network/virtualnetworks/subnets", `/subscriptions/${SUB}/resourceGroups/cs1-rg/providers/Microsoft.Network/virtualNetworks/vnet/subnets/apps`),
      row("microsoft.resources/subscriptions", `/subscriptions/${SUB}`),
    ],
    coverage: [{ listedType: "*", location: "*", verdict: "listed" }],
    notes: [],
  };
  const doc = typeListing(small, [azure]);
  const unsupported = new Map(doc.coverage.filter((c) => c.verdict === "unsupported-kind").map((c) => [c.listedType, c.detail]));

  it("marks each child type of a listed parent not listed, by the lexicon's kinds", () => {
    expect(unsupported.get("microsoft.servicebus/namespaces/queues")).toBe("a child of microsoft.servicebus/namespaces the listing does not return as a row; not listed");
    expect(unsupported.has("microsoft.storage/storageaccounts/blobservices/containers")).toBe(true);
    expect(doc.coverage[0]).toEqual({ listedType: "*", location: "*", verdict: "listed" });
  });

  it("leaves out a child type the listing returned rows for, and resource groups, which it reads as rows", () => {
    expect(unsupported.has("microsoft.network/virtualnetworks/subnets")).toBe(false);
    expect(unsupported.has("microsoft.resources/subscriptions/resourcegroups")).toBe(false);
  });

  it("names the children once per parent in a needs-parent note", () => {
    const notes = (doc.notes ?? []).filter((n) => n.kind === "needs-parent");
    expect(notes.map((n) => n.listedType)).toEqual(expect.arrayContaining(["microsoft.servicebus/namespaces", "microsoft.storage/storageaccounts"]));
    expect(notes.find((n) => n.listedType === "microsoft.servicebus/namespaces")!.message).toContain("microsoft.servicebus/namespaces/queues");
  });
});
