/**
 * The Azure lister over rows trimmed from a real Resource Graph read
 * (./testdata/azure-small.json): the subscription's own row comes back with
 * the resource groups, and role assignments are read from
 * AuthorizationResources, kept when scoped at or under a listed object, with
 * the table's id spelling as the native id and ARM's beside it. Custom role
 * definitions come from the same table, kept when assignable in the
 * subscription.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listCloud } from "./index";
import { armSpelling, resourceGraphQuery, roleAssignmentQuery, roleDefinitionQuery, ROLE_ASSIGNMENT_TYPE, ROLE_DEFINITION_TYPE, SUBSCRIPTION_TYPE } from "./azure";
import { MASKED } from "./mask";
import { fakeFetcher, json, refusingChains, steppingClock } from "./fakes";
import type { WireCall } from "./guard";

type Row = Record<string, unknown>;
const fixture = JSON.parse(readFileSync(join(__dirname, "testdata", "azure-small.json"), "utf8")) as {
  subscription: string;
  resources: Row[];
  resourceContainers: Row[];
  authorizationResources: Row[];
};
const SUB = fixture.subscription;
const ENDPOINT = "https://localhost:4577";
const QUEUE_RA = `/subscriptions/${SUB}/resourceGroups/cs1-rg/providers/Microsoft.ServiceBus/namespaces/cs1-05e257-bus/queues/jobs/providers/Microsoft.Authorization/RoleAssignments/b61c8a65-3895-ec1d-5843-29272dda0972`;
const OTHER_RA = `/subscriptions/${SUB}/resourceGroups/NetworkWatcherRG/providers/Microsoft.Authorization/RoleAssignments/00000000-0000-0000-0000-0000000000aa`;

/** Answers each table from the fixture; `withSubscription: false` stands for a location filter, which drops the subscription row. */
function graph(opts: { withSubscription: boolean; authorization?: "ok" | "forbidden"; definitions?: Row[] | "forbidden" }) {
  return (call: WireCall) => {
    const { query } = JSON.parse(call.body ?? "{}") as { query: string };
    if (query.startsWith("AuthorizationResources") && query.includes(ROLE_DEFINITION_TYPE)) {
      if (opts.definitions === "forbidden") return json(403, { error: { code: "AuthorizationFailed", message: "no read on Microsoft.Authorization/roleDefinitions" } });
      return json(200, { data: opts.definitions ?? [] });
    }
    if (query.startsWith("AuthorizationResources")) {
      if (opts.authorization === "forbidden") return json(403, { error: { code: "AuthorizationFailed", message: "no read on Microsoft.Authorization/roleAssignments" } });
      return json(200, { data: fixture.authorizationResources });
    }
    const containers = fixture.resourceContainers.filter((r) => opts.withSubscription || r.type !== SUBSCRIPTION_TYPE);
    return json(200, { data: [...fixture.resources, ...containers] });
  };
}

async function list(types: readonly string[] | "*", fetch: ReturnType<typeof fakeFetcher>, locations: readonly string[] | "*" = "*") {
  return listCloud(
    { substrate: "azure", scopeId: SUB, types, locations },
    { substrate: "azure", azure: { endpoint: ENDPOINT, token: "t" } },
    { fetcher: fetch.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
  );
}

describe("the queries", () => {
  it("asks ResourceContainers for the subscription row and the groups", () => {
    expect(resourceGraphQuery({ substrate: "azure", scopeId: SUB, types: "*", locations: "*" })!.split("\n")[0]).toBe(
      "Resources | union (ResourceContainers | where type in~ ('microsoft.resources/subscriptions/resourcegroups', 'microsoft.resources/subscriptions'))",
    );
    expect(resourceGraphQuery({ substrate: "azure", scopeId: SUB, types: [ROLE_ASSIGNMENT_TYPE], locations: "*" })).toBeUndefined();
    expect(roleAssignmentQuery().split("\n").slice(0, 2)).toEqual(["AuthorizationResources", "| where type =~ 'microsoft.authorization/roleassignments'"]);
    expect(resourceGraphQuery({ substrate: "azure", scopeId: SUB, types: [ROLE_DEFINITION_TYPE], locations: "*" })).toBeUndefined();
    expect(roleDefinitionQuery().split("\n").slice(0, 3)).toEqual([
      "AuthorizationResources",
      "| where type =~ 'microsoft.authorization/roledefinitions'",
      "| where properties.type =~ 'CustomRole'",
    ]);
  });

  it("spells an id as ARM does", () => {
    expect(armSpelling(QUEUE_RA)).toBe(QUEUE_RA.replace("/RoleAssignments/", "/roleAssignments/"));
    const sa = `/subscriptions/${SUB}/resourceGroups/cs1-rg/providers/Microsoft.Storage/storageAccounts/cs105e257data`;
    expect(armSpelling(sa)).toBe(sa);
  });
});

describe("listing a subscription with its role assignments", () => {
  it("returns the subscription row and every assignment under it", async () => {
    const fake = fakeFetcher(graph({ withSubscription: true }));
    const result = await list("*", fake);
    expect(fake.calls).toHaveLength(3);

    const sub = result.resources.find((r) => r.listedType === SUBSCRIPTION_TYPE)!;
    expect(sub.nativeId).toBe(`/subscriptions/${SUB}`);
    expect(sub.location).toBe("global");

    const ra = result.resources.filter((r) => r.listedType === ROLE_ASSIGNMENT_TYPE);
    expect(ra.map((r) => r.nativeId)).toEqual([OTHER_RA, QUEUE_RA]);
    const queue = ra.find((r) => r.nativeId === QUEUE_RA)!;
    expect(queue.cloudIds).toEqual([
      { kind: "provider-id", value: QUEUE_RA },
      { kind: "provider-id", value: QUEUE_RA.toLowerCase() },
      { kind: "import-id", value: QUEUE_RA.replace("/RoleAssignments/", "/roleAssignments/") },
    ]);
    expect((queue.properties.properties as Row).scope).toBe(`/subscriptions/${SUB}/resourceGroups/cs1-rg/providers/Microsoft.ServiceBus/namespaces/cs1-05e257-bus/queues/jobs`);
    // The subscription row was listed, so the wildcard entry covers role assignments.
    expect(result.coverage).toEqual([
      { listedType: "*", location: "*", verdict: "listed" },
      { listedType: ROLE_DEFINITION_TYPE, location: "*", verdict: "listed" },
    ]);
  });

  it("keeps only assignments under listed objects when the subscription row is not listed, and says so", async () => {
    const fake = fakeFetcher(graph({ withSubscription: false }));
    const result = await list("*", fake, ["eastus2"]);
    expect(result.resources.filter((r) => r.listedType === ROLE_ASSIGNMENT_TYPE).map((r) => r.nativeId)).toEqual([QUEUE_RA]);
    const entry = result.coverage.find((c) => c.listedType === ROLE_ASSIGNMENT_TYPE)!;
    expect(entry).toMatchObject({ location: "*", verdict: "filtered" });
    expect(entry.detail).toMatch(/1 kept, 1 on objects outside this listing/);
  });

  it("marks role assignments unread when the authorization table refuses, and keeps the rest", async () => {
    const fake = fakeFetcher(graph({ withSubscription: true, authorization: "forbidden" }));
    const result = await list("*", fake);
    expect(result.resources.some((r) => r.listedType === "microsoft.storage/storageaccounts")).toBe(true);
    expect(result.coverage).toContainEqual({ listedType: ROLE_ASSIGNMENT_TYPE, location: "*", verdict: "no-credentials", detail: expect.stringContaining("AuthorizationFailed") });
    expect(result.notes.find((n) => n.listedType === ROLE_ASSIGNMENT_TYPE)?.code).toBe("no-credentials");
  });

  it("reads no authorization table when the types leave role assignments out", async () => {
    const fake = fakeFetcher(graph({ withSubscription: true }));
    await list(["microsoft.storage/storageaccounts"], fake);
    expect(fake.calls).toHaveLength(1);
  });
});

describe("the id to import", () => {
  it("is ARM's spelling for a role assignment at every scope, and the id as returned for every other row", async () => {
    const atSubscription = { ...fixture.authorizationResources[0], id: `/subscriptions/${SUB}/providers/Microsoft.Authorization/RoleAssignments/00000000-0000-0000-0000-0000000000bb`, properties: { scope: `/subscriptions/${SUB}` } };
    const fake = fakeFetcher((call: WireCall) => {
      const { query } = JSON.parse(call.body ?? "{}") as { query: string };
      if (query.startsWith("AuthorizationResources")) return json(200, { data: [...fixture.authorizationResources, atSubscription] });
      return json(200, { data: [...fixture.resources, ...fixture.resourceContainers] });
    });
    const result = await list("*", fake);
    const importId = (r: { cloudIds: Array<{ kind: string; value: string }> }) => r.cloudIds.filter((c) => c.kind === "import-id").map((c) => c.value);
    const ras = result.resources.filter((r) => r.listedType === ROLE_ASSIGNMENT_TYPE);
    // Resource (the queue), resource group, and subscription scope.
    expect(ras).toHaveLength(3);
    for (const ra of ras) {
      expect(ra.nativeId).toContain("/RoleAssignments/");
      expect(importId(ra)).toEqual([ra.nativeId.replace("/RoleAssignments/", "/roleAssignments/")]);
    }
    for (const r of result.resources.filter((r) => r.listedType !== ROLE_ASSIGNMENT_TYPE)) expect(importId(r)).toEqual([r.nativeId]);
    expect(result.notes.find((n) => n.code === "import-id")?.message).toMatch(/import a role assignment by its import-id/);
  });
});

const ZERO = "00000000-0000-0000-0000-000000000000";
const OTHER_SUB = "00000000-0000-0000-0000-0000000000ff";
const CUSTOM_ID = `/subscriptions/${SUB}/providers/Microsoft.Authorization/RoleDefinitions/00000000-0000-0000-0000-0000000000c1`;
const CUSTOM = {
  id: CUSTOM_ID,
  name: "00000000-0000-0000-0000-0000000000c1",
  type: ROLE_DEFINITION_TYPE,
  location: "",
  properties: {
    roleName: "app-secrets-reader",
    type: "CustomRole",
    description: "reads the app's key vault secrets and storage keys",
    assignableScopes: [`/subscriptions/${SUB}/resourceGroups/cs1-rg`],
    permissions: [
      {
        actions: ["Microsoft.KeyVault/vaults/secrets/read", "Microsoft.Storage/storageAccounts/listKeys/action"],
        notActions: [],
        dataActions: ["Microsoft.KeyVault/vaults/secrets/getSecret/action"],
        notDataActions: [],
      },
    ],
    createdBy: "00000000-0000-0000-0000-0000000000d1",
    updatedBy: "00000000-0000-0000-0000-0000000000d1",
    createdOn: "2026-01-01T00:00:00Z",
    updatedOn: "2026-01-01T00:00:00Z",
  },
};
const BUILT_IN = {
  ...CUSTOM,
  id: `/providers/Microsoft.Authorization/RoleDefinitions/${ZERO}`,
  name: ZERO,
  properties: { ...CUSTOM.properties, roleName: "Reader", type: "BuiltInRole", assignableScopes: ["/"] },
};
const ELSEWHERE = {
  ...CUSTOM,
  id: `/subscriptions/${OTHER_SUB}/providers/Microsoft.Authorization/RoleDefinitions/00000000-0000-0000-0000-0000000000c2`,
  name: "00000000-0000-0000-0000-0000000000c2",
  properties: { ...CUSTOM.properties, roleName: "other-team-role", assignableScopes: [`/subscriptions/${OTHER_SUB}`] },
};

describe("custom role definitions", () => {
  it("lists a custom role assignable in the subscription with its properties as read", async () => {
    const fake = fakeFetcher(graph({ withSubscription: true, definitions: [BUILT_IN, CUSTOM, ELSEWHERE] }));
    const result = await list("*", fake);
    const defs = result.resources.filter((r) => r.listedType === ROLE_DEFINITION_TYPE);
    expect(defs.map((r) => r.nativeId)).toEqual([CUSTOM_ID]);
    const def = defs[0]!;
    expect(def.location).toBe("global");
    expect(def.cloudIds).toContainEqual({ kind: "import-id", value: CUSTOM_ID.replace("/RoleDefinitions/", "/roleDefinitions/") });
    expect(def.properties.name).toBe(CUSTOM.name);
    // Role name, scopes, permission actions and the creator's object id are read as the table returns them.
    expect(def.properties.properties).toEqual(CUSTOM.properties);
    expect(JSON.stringify(def.properties)).not.toContain(MASKED);
    expect(def.facts.platformMade).toBeUndefined();
    expect(result.coverage).toContainEqual({ listedType: ROLE_DEFINITION_TYPE, location: "*", verdict: "listed" });
  });

  it("keeps a custom role assignable at the subscription itself", async () => {
    const atSub = { ...CUSTOM, properties: { ...CUSTOM.properties, assignableScopes: [`/subscriptions/${OTHER_SUB}`, `/subscriptions/${SUB.toUpperCase()}`] } };
    const fake = fakeFetcher(graph({ withSubscription: true, definitions: [atSub] }));
    const result = await list([ROLE_DEFINITION_TYPE], fake);
    // Only the authorization table is read when the type is the only one asked for.
    expect(fake.calls).toHaveLength(1);
    expect(result.resources.map((r) => r.nativeId)).toEqual([CUSTOM_ID]);
    expect(result.coverage).toEqual([{ listedType: ROLE_DEFINITION_TYPE, location: "*", verdict: "listed" }]);
  });

  it("marks role definitions unread when the query is refused, and keeps the rest", async () => {
    const fake = fakeFetcher(graph({ withSubscription: true, definitions: "forbidden" }));
    const result = await list("*", fake);
    expect(result.resources.some((r) => r.listedType === ROLE_ASSIGNMENT_TYPE)).toBe(true);
    expect(result.coverage).toContainEqual({ listedType: ROLE_DEFINITION_TYPE, location: "*", verdict: "no-credentials", detail: expect.stringContaining("AuthorizationFailed") });
    expect(result.notes.find((n) => n.listedType === ROLE_DEFINITION_TYPE)?.code).toBe("no-credentials");
  });
});
