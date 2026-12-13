/**
 * A listed Kubernetes object keeps its field managers' names (not their field
 * sets) as `facts.fieldManagers`, and typing carries them onto the node as
 * `listedFacts.fieldManagers`. The objects are trimmed from a real listing of
 * the qfl-tracker namespace on kind (the CA bundle elided, the Secret's value
 * replaced); `managedFields` are as the API server writes them for a
 * Terraform-applied object and for the root-CA publisher's ConfigMap.
 */
import { describe, expect, it } from "vitest";
import { listCloud } from "./index";
import { fieldManagersOf } from "./kubernetes";
import { MASKED } from "./mask";
import { fakeFetcher, json, refusingChains, steppingClock } from "./fakes";
import type { WireCall } from "./guard";
import { typeListing } from "../lifecycle/type-listing";

const SERVER = "https://127.0.0.1:6443";
const LABELS = { "app.kubernetes.io/part-of": "quillfield", demo: "qfl-k8s-small", "quillfield.example.com/team": "tracking" };

const terraformApplied = (fields: Record<string, unknown>) => [
  { manager: "Terraform", operation: "Apply", apiVersion: "v1", time: "2026-12-13T04:58:40Z", fieldsType: "FieldsV1", fieldsV1: { "f:metadata": { "f:labels": {} }, ...fields } },
];

function cluster(call: WireCall) {
  switch (new URL(call.url).pathname) {
    case "/api/v1":
      return json(200, {
        resources: [
          { name: "configmaps", kind: "ConfigMap", namespaced: true, verbs: ["list"] },
          { name: "secrets", kind: "Secret", namespaced: true, verbs: ["list"] },
        ],
      });
    case "/apis":
      return json(200, { groups: [] });
    case "/api/v1/configmaps":
      return json(200, {
        items: [
          {
            metadata: {
              name: "kube-root-ca.crt",
              namespace: "qfl-tracker",
              uid: "uid-root-ca",
              annotations: { "kubernetes.io/description": "Contains a CA bundle that can be used to verify the kube-apiserver." },
              managedFields: [
                { manager: "kube-controller-manager", operation: "Update", apiVersion: "v1", time: "2026-12-13T04:58:30Z", fieldsType: "FieldsV1", fieldsV1: { "f:data": { ".": {}, "f:ca.crt": {} }, "f:metadata": { "f:annotations": {} } } },
              ],
            },
            data: { "ca.crt": "-----BEGIN CERTIFICATE-----\n(elided)\n-----END CERTIFICATE-----\n" },
          },
          {
            metadata: {
              name: "tracker-settings",
              namespace: "qfl-tracker",
              uid: "681dbedd-1ae7-4018-b650-139d012b8eb8",
              labels: LABELS,
              managedFields: [
                ...terraformApplied({ "f:data": { "f:POLL_INTERVAL": {} }, "f:immutable": {} }),
                { manager: "kubectl-label", operation: "Update", apiVersion: "v1", time: "2026-12-13T05:01:00Z", fieldsType: "FieldsV1", fieldsV1: { "f:metadata": { "f:labels": { "f:demo": {} } } } },
              ],
            },
            data: { POLL_INTERVAL: "90s" },
            immutable: false,
          },
        ],
      });
    case "/api/v1/secrets":
      return json(200, {
        items: [
          {
            metadata: { name: "partner-token", namespace: "qfl-tracker", uid: "8a11c4ce-c802-48b5-87da-01d49e04cf9d", labels: LABELS, managedFields: terraformApplied({ "f:data": { "f:token": {} }, "f:type": {} }) },
            type: "Opaque",
            data: { token: "c2VjcmV0LXZhbHVl" },
          },
        ],
      });
  }
  return undefined;
}

describe("kubernetes field managers", () => {
  it("keeps manager, operation and authorship per object, never the field sets", async () => {
    const fake = fakeFetcher(cluster);
    const result = await listCloud(
      { substrate: "kubernetes", scopeId: "qfl-coldstart", types: "*", locations: ["qfl-tracker"] },
      { substrate: "kubernetes", kubernetes: { server: SERVER, token: "static" } },
      { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
    );
    const byId = new Map(result.resources.map((r) => [r.nativeId, r]));

    expect(byId.get("qfl-tracker/kube-root-ca.crt")!.facts.fieldManagers).toEqual([{ manager: "kube-controller-manager", operation: "Update", writesContent: true }]);
    expect(byId.get("qfl-tracker/tracker-settings")!.facts.fieldManagers).toEqual([
      { manager: "Terraform", operation: "Apply", writesContent: true },
      { manager: "kubectl-label", operation: "Update", writesContent: false },
    ]);

    const secret = byId.get("qfl-tracker/partner-token")!;
    expect(secret.facts.fieldManagers).toEqual([{ manager: "Terraform", operation: "Apply", writesContent: true }]);
    expect(secret.properties.data).toEqual({ token: MASKED });
    const text = JSON.stringify(result);
    expect(text).not.toContain("c2VjcmV0LXZhbHVl");
    expect(text).not.toContain("f:data");
    expect(text).not.toContain("managedFields");

    const doc = typeListing(result, []);
    const node = doc.graph.nodes.find((n) => n.nativeId === "qfl-tracker/tracker-settings")!;
    expect(node.listedFacts).toEqual({ fieldManagers: byId.get("qfl-tracker/tracker-settings")!.facts.fieldManagers });
  });

  it("reads a status-subresource entry and skips malformed ones", () => {
    expect(
      fieldManagersOf([
        { manager: "kube-controller-manager", operation: "Update", subresource: "status", fieldsV1: { "f:status": {} } },
        { operation: "Update" },
        "x",
      ]),
    ).toEqual([{ manager: "kube-controller-manager", operation: "Update", subresource: "status", writesContent: false }]);
    expect(fieldManagersOf(undefined)).toEqual([]);
  });
});
