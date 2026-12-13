/**
 * A stored listing holds no credential. Each lister gets a row with
 * credential-shaped properties beside plain neighbours (every value here is a
 * placeholder): the listing holds the marker for the first and the value for
 * the second. The paths other readers take off a stored listing survive, and
 * a whole stored listing written from these fakes holds none of the planted
 * strings.
 */
import { describe, expect, it } from "vitest";
import { listCloud, type CloudScope, type ListingResult, type SubstrateTarget } from "./index";
import { isCredentialName, isListingCredentialKey, maskValue, MASKED } from "./mask";
import { fakeFetcher, json, refusingChains, steppingClock } from "./fakes";
import type { WireCall } from "./guard";
import type { WireResponse } from "./transport";
import { indexCloud, type IndexStore } from "../lifecycle/cloud-index";
import type { IndexDocument } from "../lifecycle/index-document";

const ACCOUNT = "123456789012";
const SUB = "00000000-0000-0000-0000-000000000000";
const PROJECT = "example-project";
const CF_ACCOUNT = "0123456789abcdef0123456789abcdef";

/** Every planted credential carries this prefix, so a walk can find any that leaked. */
const P = "PLANTED-";

// ── AWS: Cloud Control ─────────────────────────────────────────────────

const LAMBDA = {
  FunctionName: "orders",
  Arn: `arn:aws:lambda:us-east-1:${ACCOUNT}:function:orders`,
  KmsKeyArn: `arn:aws:kms:us-east-1:${ACCOUNT}:key/00000000-0000-0000-0000-000000000000`,
  Environment: { Variables: { DATABASE_URL: `${P}aws-database-url`, LOG_LEVEL: `${P}aws-log-level` } },
  Tags: [
    { Key: "team", Value: "orders" },
    { Key: "api-key", Value: `${P}aws-tag-api-key` },
  ],
};
const TASK = {
  Family: "web",
  TaskDefinitionArn: `arn:aws:ecs:us-east-1:${ACCOUNT}:task-definition/web:1`,
  ContainerDefinitions: [{ Name: "web", Image: "nginx:1.27", Environment: [{ Name: "MODE", Value: `${P}aws-ecs-env` }] }],
};
const TEMPLATE = {
  LaunchTemplateName: "web",
  LaunchTemplateId: "lt-0123456789abcdef0",
  LaunchTemplateData: { InstanceType: "t3.micro", KeyName: "deploy", UserData: `${P}aws-user-data` },
};

function awsCloud(call: WireCall): WireResponse | undefined {
  const { TypeName } = JSON.parse(call.body ?? "{}") as { TypeName: string };
  const one = (Identifier: string, props: unknown) => json(200, { TypeName, ResourceDescriptions: [{ Identifier, Properties: JSON.stringify(props) }] });
  if (TypeName === "AWS::Lambda::Function") return one("orders", LAMBDA);
  if (TypeName === "AWS::ECS::TaskDefinition") return one(TASK.TaskDefinitionArn, TASK);
  if (TypeName === "AWS::EC2::LaunchTemplate") return one(TEMPLATE.LaunchTemplateId, TEMPLATE);
  return undefined;
}

const AWS: { scope: CloudScope; target: SubstrateTarget; route: (c: WireCall) => WireResponse | undefined } = {
  scope: { substrate: "aws", scopeId: ACCOUNT, locations: ["us-east-1"], types: ["AWS::EC2::LaunchTemplate", "AWS::ECS::TaskDefinition", "AWS::Lambda::Function"] },
  target: { substrate: "aws", aws: { endpoint: "http://localhost:4566", credentials: { accessKeyId: "test", secretAccessKey: "test" } } },
  route: awsCloud,
};

// ── Azure: Resource Graph ──────────────────────────────────────────────

const RG = `/subscriptions/${SUB}/resourceGroups/rg-web`;
const INSIGHTS_ID = `${RG}/providers/Microsoft.Insights/components/web-insights`;
const STORAGE_ID = `${RG}/providers/Microsoft.Storage/storageAccounts/webassets`;
const ASSIGNMENT_ID = `/subscriptions/${SUB}/providers/Microsoft.Authorization/RoleAssignments/00000000-0000-0000-0000-000000000001`;
const INSIGHTS = {
  id: INSIGHTS_ID,
  name: "web-insights",
  type: "microsoft.insights/components",
  location: "eastus",
  tags: {},
  properties: {
    ApplicationId: "web-insights",
    InstrumentationKey: `${P}azure-instrumentation-key`,
    ConnectionString: `${P}azure-connection-string`,
    IngestionMode: "LogAnalytics",
  },
};
const STORAGE = {
  id: STORAGE_ID,
  name: "webassets",
  type: "microsoft.storage/storageaccounts",
  location: "eastus",
  tags: { team: "web" },
  properties: {
    allowSharedKeyAccess: false,
    allowCrossTenantDelegationSas: false,
    encryption: { keySource: "Microsoft.Storage", services: { blob: { keyType: "Account" } } },
    primaryEndpoints: { blob: "https://webassets.blob.core.windows.net/" },
    containerSasUri: `${P}azure-sas-uri`,
    networkAcls: { defaultAction: "Deny", ipRules: [{ value: "203.0.113.0/24", action: "Allow" }] },
  },
};
const SITE = {
  id: `${RG}/providers/Microsoft.Web/sites/web`,
  name: "web",
  type: "microsoft.web/sites",
  location: "eastus",
  tags: {},
  properties: {
    defaultHostName: "web.azurewebsites.net",
    siteConfig: { appSettings: [{ name: "FEATURE_FLAG", value: `${P}azure-app-setting` }], linuxFxVersion: "NODE|20-lts" },
  },
};
const ASSIGNMENT = {
  id: ASSIGNMENT_ID,
  name: "00000000-0000-0000-0000-000000000001",
  type: "microsoft.authorization/roleassignments",
  location: "",
  properties: {
    scope: STORAGE_ID,
    principalId: "00000000-0000-0000-0000-0000000000aa",
    roleDefinitionId: `/subscriptions/${SUB}/providers/Microsoft.Authorization/roleDefinitions/00000000-0000-0000-0000-0000000000bb`,
  },
};

const ROLE_DEFINITION_ID = `/subscriptions/${SUB}/providers/Microsoft.Authorization/RoleDefinitions/00000000-0000-0000-0000-0000000000cc`;
const ROLE_DEFINITION = {
  id: ROLE_DEFINITION_ID,
  name: "00000000-0000-0000-0000-0000000000cc",
  type: "microsoft.authorization/roledefinitions",
  location: "",
  properties: {
    roleName: "web-keys-reader",
    type: "CustomRole",
    description: "reads the web app's storage keys and vault secrets",
    assignableScopes: [RG],
    permissions: [
      {
        actions: ["Microsoft.Storage/storageAccounts/listKeys/action", "Microsoft.KeyVault/vaults/secrets/read"],
        notActions: [],
        dataActions: ["Microsoft.KeyVault/vaults/secrets/getSecret/action"],
        notDataActions: [],
      },
    ],
    createdBy: "00000000-0000-0000-0000-0000000000dd",
    updatedBy: "00000000-0000-0000-0000-0000000000dd",
  },
};

const AZURE: typeof AWS = {
  scope: { substrate: "azure", scopeId: SUB, locations: "*", types: "*" },
  target: { substrate: "azure", azure: { endpoint: "https://localhost:4577", token: "static-token" } },
  route: (call) => {
    const body = JSON.parse(call.body ?? "{}") as { query: string };
    if (body.query.startsWith("AuthorizationResources") && body.query.includes("roledefinitions")) return json(200, { data: [ROLE_DEFINITION] });
    if (body.query.startsWith("AuthorizationResources")) return json(200, { data: [ASSIGNMENT] });
    return json(200, { data: [INSIGHTS, STORAGE, SITE] });
  },
};

// ── Google Cloud: Cloud Asset ──────────────────────────────────────────

const FUNCTION_NAME = `//cloudfunctions.googleapis.com/projects/${PROJECT}/locations/us-central1/functions/orders`;
const GCP: typeof AWS = {
  scope: { substrate: "gcp", scopeId: PROJECT, locations: "*", types: "*" },
  target: { substrate: "gcp", gcp: { endpoint: "http://localhost:4588/cloudasset", token: null } },
  route: (call) => {
    const url = new URL(call.url);
    if (url.pathname.endsWith(":searchAllIamPolicies")) return json(200, { results: [] });
    return json(200, {
      results: [
        {
          name: FUNCTION_NAME,
          assetType: "cloudfunctions.googleapis.com/CloudFunction",
          project: "projects/000000000000",
          location: "us-central1",
          labels: { team: "orders" },
          additionalAttributes: {
            projectId: PROJECT,
            runtime: "nodejs20",
            environmentVariables: { REGION: `${P}gcp-env-region` },
            apiKey: `${P}gcp-api-key`,
            serviceAccountEmail: `orders@${PROJECT}.iam.gserviceaccount.com`,
          },
        },
      ],
    });
  },
};

// ── Kubernetes ─────────────────────────────────────────────────────────

const DEPLOYMENT = {
  metadata: {
    name: "web",
    namespace: "app",
    uid: "00000000-0000-0000-0000-0000000000d1",
    labels: { "app.kubernetes.io/name": "web" },
    ownerReferences: [],
    annotations: {
      "kubectl.kubernetes.io/last-applied-configuration": JSON.stringify({
        kind: "Deployment",
        metadata: { name: "web" },
        spec: { template: { spec: { containers: [{ name: "web", env: [{ name: "API_KEY", value: `${P}k8s-last-applied-api-key` }] }] } } },
      }),
    },
  },
  spec: {
    template: {
      spec: {
        containers: [
          {
            name: "web",
            image: "nginx:1.27",
            env: [
              { name: "API_KEY", value: `${P}k8s-env-api-key` },
              { name: "ORDERS_URL", value: "http://orders.app.svc.cluster.local:8080" },
              { name: "DB_PASSWORD", valueFrom: { secretKeyRef: { name: "db", key: "password" } } },
            ],
          },
        ],
      },
    },
  },
};
const CONFIG_MAP = {
  metadata: { name: "web-config", namespace: "app", uid: "00000000-0000-0000-0000-0000000000c1" },
  data: { "upstream.host": "orders.app.svc", "stripe.api-key": `${P}k8s-configmap-api-key` },
};
const SECRET = {
  metadata: { name: "db", namespace: "app", uid: "00000000-0000-0000-0000-0000000000e1" },
  type: "Opaque",
  data: { username: Buffer.from(`${P}k8s-secret-user`).toString("base64"), password: Buffer.from(`${P}k8s-secret-password`).toString("base64") },
};

const KUBERNETES: typeof AWS = {
  scope: { substrate: "kubernetes", scopeId: "example-cluster", locations: "*", types: "*" },
  target: { substrate: "kubernetes", kubernetes: { server: "https://127.0.0.1:6443", token: "static" } },
  route: (call) => {
    switch (new URL(call.url).pathname) {
      case "/api/v1":
        return json(200, {
          resources: [
            { name: "configmaps", kind: "ConfigMap", namespaced: true, verbs: ["get", "list"] },
            { name: "secrets", kind: "Secret", namespaced: true, verbs: ["get", "list"] },
          ],
        });
      case "/apis":
        return json(200, { groups: [{ name: "apps", preferredVersion: { groupVersion: "apps/v1", version: "v1" }, versions: [{ groupVersion: "apps/v1", version: "v1" }] }] });
      case "/apis/apps/v1":
        return json(200, { resources: [{ name: "deployments", kind: "Deployment", namespaced: true, verbs: ["get", "list"] }] });
      case "/api/v1/configmaps":
        return json(200, { items: [CONFIG_MAP] });
      case "/api/v1/secrets":
        return json(200, { items: [SECRET] });
      case "/apis/apps/v1/deployments":
        return json(200, { items: [DEPLOYMENT] });
    }
    return undefined;
  },
};

// ── Cloudflare ─────────────────────────────────────────────────────────

const TUNNEL = {
  id: "00000000-0000-0000-0000-0000000000f1",
  account_tag: CF_ACCOUNT,
  name: "origin",
  deleted_at: null,
  tun_type: "cfd_tunnel",
  status: "inactive",
  tunnel_secret: `${P}cloudflare-tunnel-secret`,
  credentials_file: { AccountTag: CF_ACCOUNT, TunnelSecret: `${P}cloudflare-credentials-file` },
  origin: { api_key: `${P}cloudflare-api-key`, service: "http://localhost:8080" },
};

const CLOUDFLARE: typeof AWS = {
  scope: { substrate: "cloudflare", scopeId: CF_ACCOUNT, locations: "*", types: ["cfd_tunnel"] },
  target: { substrate: "cloudflare", cloudflare: { endpoint: "http://localhost:4010/client/v4", token: "cf-test-token", minIntervalMs: 0 } },
  route: (call) => {
    const path = new URL(call.url).pathname;
    const ok = (result: unknown) => json(200, { success: true, errors: [], messages: [], result, result_info: { page: 1, per_page: 1000, count: 1, total_count: 1, total_pages: 1 } });
    if (path === `/client/v4/accounts/${CF_ACCOUNT}/cfd_tunnel`) return ok([TUNNEL]);
    if (path === "/client/v4/zones") return ok([]);
    return undefined;
  },
};

const SUBSTRATES = { aws: AWS, azure: AZURE, gcp: GCP, kubernetes: KUBERNETES, cloudflare: CLOUDFLARE };

async function list(s: typeof AWS): Promise<ListingResult> {
  const fake = fakeFetcher(s.route);
  return listCloud(s.scope, s.target, { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] });
}

function props(result: ListingResult, nativeId: string): Record<string, any> {
  const r = result.resources.find((x) => x.nativeId === nativeId);
  if (!r) throw new Error(`no resource ${nativeId} among ${result.resources.map((x) => x.nativeId).join(", ")}`);
  return r.properties as Record<string, any>;
}

/** Every planted string found anywhere in `value`, base64 payloads decoded. */
function planted(value: unknown): string[] {
  const text = JSON.stringify(value);
  const found = new Set<string>();
  for (const m of text.matchAll(/PLANTED-[a-z0-9-]+/g)) found.add(m[0]);
  for (const m of text.matchAll(/[A-Za-z0-9+/]{16,}={0,2}/g)) {
    const decoded = Buffer.from(m[0], "base64").toString("utf8");
    for (const d of decoded.matchAll(/PLANTED-[a-z0-9-]+/g)) found.add(d[0]);
  }
  return [...found].sort();
}

describe("the credential key names", () => {
  it("match a provider's credential names and leave identifiers, references and switches", () => {
    for (const k of ["InstrumentationKey", "primaryKey", "apiKey", "apikey", "storage_account_access_key", "containerSasUri", "sharedAccessSignature", "certificateData", "client-certificate-data", "pfxBlob", "userData", "customData", "passphrase"]) {
      expect(isListingCredentialKey(k), k).toBe(true);
    }
    for (const k of ["key", "Key", "KeyName", "KmsKeyId", "KmsKey", "keySource", "keyType", "publicKeys", "keyData", "ssh-keys", "S3Key", "partitionKey", "accessKeyId", "CertificateArn", "keyVaultUri", "name", "value"]) {
      expect(isListingCredentialKey(k), k).toBe(false);
    }
    expect(isCredentialName("ConnectionString")).toBe(true);
  });

  it("mask text only: a switch keeps its value, a container is walked, a resource reference stays", () => {
    expect(
      maskValue({
        allowSharedKeyAccess: true,
        EncryptionKey: { Id: "alias/aws/s3", Type: "KMS", AccountKey: `${P}nested` },
        CodeEncryptionKey: `arn:aws:kms:us-east-1:${ACCOUNT}:key/00000000-0000-0000-0000-000000000000`,
        primaryKey: "",
        secondaryKey: null,
      }),
    ).toEqual({
      allowSharedKeyAccess: true,
      EncryptionKey: { Id: "alias/aws/s3", Type: "KMS", AccountKey: MASKED },
      CodeEncryptionKey: `arn:aws:kms:us-east-1:${ACCOUNT}:key/00000000-0000-0000-0000-000000000000`,
      primaryKey: "",
      secondaryKey: null,
    });
  });
});

describe("each lister masks credential-shaped values and keeps their neighbours", () => {
  it("aws: function environment values, ECS environment values, user data, a credential-named tag", async () => {
    const result = await list(AWS);
    const fn = props(result, "orders");
    expect(fn.Environment.Variables).toEqual({ DATABASE_URL: MASKED, LOG_LEVEL: MASKED });
    expect(fn.FunctionName).toBe("orders");
    expect(fn.KmsKeyArn).toBe(LAMBDA.KmsKeyArn);
    expect(fn.Tags).toEqual([
      { Key: "team", Value: "orders" },
      { Key: "api-key", Value: MASKED },
    ]);
    expect(result.resources.find((r) => r.nativeId === "orders")!.tags).toEqual({ team: "orders", "api-key": MASKED });
    const task = props(result, TASK.TaskDefinitionArn);
    expect(task.ContainerDefinitions[0]).toEqual({ Name: "web", Image: "nginx:1.27", Environment: [{ Name: "MODE", Value: MASKED }] });
    const lt = props(result, TEMPLATE.LaunchTemplateId);
    expect(lt.LaunchTemplateData).toEqual({ InstanceType: "t3.micro", KeyName: "deploy", UserData: MASKED });
  });

  it("azure: an instrumentation key, a connection string, a SAS URI and app settings", async () => {
    const result = await list(AZURE);
    const ai = props(result, INSIGHTS_ID).properties;
    expect(ai).toEqual({ ApplicationId: "web-insights", InstrumentationKey: MASKED, ConnectionString: MASKED, IngestionMode: "LogAnalytics" });
    const sa = props(result, STORAGE_ID).properties;
    expect(sa.containerSasUri).toBe(MASKED);
    expect(sa.allowSharedKeyAccess).toBe(false);
    expect(sa.allowCrossTenantDelegationSas).toBe(false);
    expect(sa.encryption).toEqual(STORAGE.properties.encryption);
    expect(sa.networkAcls).toEqual(STORAGE.properties.networkAcls);
    const site = props(result, SITE.id).properties;
    expect(site.siteConfig).toEqual({ appSettings: [{ name: "FEATURE_FLAG", value: MASKED }], linuxFxVersion: "NODE|20-lts" });
    expect(site.defaultHostName).toBe("web.azurewebsites.net");
  });

  it("gcp: additional attributes' environment values and an API key", async () => {
    const result = await list(GCP);
    const attrs = props(result, FUNCTION_NAME).additionalAttributes;
    expect(attrs).toEqual({ projectId: PROJECT, runtime: "nodejs20", environmentVariables: { REGION: MASKED }, apiKey: MASKED, serviceAccountEmail: `orders@${PROJECT}.iam.gserviceaccount.com` });
  });

  it("kubernetes: a credential-named env value, a ConfigMap key, last-applied, a Secret's payload", async () => {
    const result = await list(KUBERNETES);
    const deploy = props(result, "app/web");
    expect(deploy.spec.template.spec.containers[0].env).toEqual([
      { name: "API_KEY", value: MASKED },
      { name: "ORDERS_URL", value: "http://orders.app.svc.cluster.local:8080" },
      { name: "DB_PASSWORD", valueFrom: { secretKeyRef: { name: "db", key: MASKED } } },
    ]);
    const lastApplied = JSON.parse(deploy.metadata.annotations["kubectl.kubernetes.io/last-applied-configuration"]);
    expect(lastApplied.spec.template.spec.containers[0].env).toEqual([{ name: "API_KEY", value: MASKED }]);
    expect(lastApplied.metadata).toEqual({ name: "web" });
    const cm = props(result, "app/web-config");
    expect(cm.data).toEqual({ "upstream.host": "orders.app.svc", "stripe.api-key": MASKED });
    expect(props(result, "app/db").data).toEqual({ username: MASKED, password: MASKED });
  });

  it("cloudflare: a tunnel secret, its credentials file and an API key", async () => {
    const result = await list(CLOUDFLARE);
    const t = props(result, TUNNEL.id);
    expect(t.tunnel_secret).toBe(MASKED);
    expect(t.credentials_file).toBe(MASKED);
    expect(t.origin).toEqual({ api_key: MASKED, service: "http://localhost:8080" });
    expect(t.name).toBe("origin");
    expect(t.status).toBe("inactive");
  });
});

describe("the paths other readers take off a stored listing survive", () => {
  it("keeps pairing's and the components pass's reads", async () => {
    // choudoufu pairing: an Azure role assignment's properties.scope, principalId, roleDefinitionId.
    const azure = await list(AZURE);
    expect(props(azure, ASSIGNMENT_ID).properties).toEqual(ASSIGNMENT.properties);
    // A custom role definition's role name, assignable scopes and permission actions (secrets/read, listKeys/action).
    expect(props(azure, ROLE_DEFINITION_ID).properties).toEqual(ROLE_DEFINITION.properties);
    // Names and tags, read for the name route and for pairing by tag.
    expect(props(azure, STORAGE_ID).name).toBe("webassets");
    expect(azure.resources.find((r) => r.nativeId === STORAGE_ID)!.tags).toEqual({ team: "web" });
    // A GCP row's additionalAttributes.projectId and project, read for a family's project.
    const gcp = await list(GCP);
    expect(props(gcp, FUNCTION_NAME).additionalAttributes.projectId).toBe(PROJECT);
    expect(props(gcp, FUNCTION_NAME).project).toBe("projects/000000000000");
    // Kubernetes: env values and ConfigMap data that name a Service (dependsOn), ownerReferences, the Secret reference's name.
    const k8s = await list(KUBERNETES);
    const deploy = props(k8s, "app/web");
    expect(deploy.metadata.ownerReferences).toEqual([]);
    expect(deploy.spec.template.spec.containers[0].env[1].value).toBe("http://orders.app.svc.cluster.local:8080");
    expect(deploy.spec.template.spec.containers[0].env[2].valueFrom.secretKeyRef.name).toBe("db");
    expect(props(k8s, "app/web-config").data["upstream.host"]).toBe("orders.app.svc");
    // An ExternalSecret's remoteRef.key and secretStoreRef name what the components pass joins on.
    expect(maskValue({ spec: { secretStoreRef: { name: "gcp", kind: "ClusterSecretStore" }, data: [{ remoteRef: { key: "db-password" } }] } })).toEqual({
      spec: { secretStoreRef: { name: "gcp", kind: "ClusterSecretStore" }, data: [{ remoteRef: { key: "db-password" } }] },
    });
    // AWS: names, ARNs and the KMS key a function names (an edge), and the key pair name.
    const aws = await list(AWS);
    expect(props(aws, "orders").Arn).toBe(LAMBDA.Arn);
    expect(props(aws, TEMPLATE.LaunchTemplateId).LaunchTemplateData.KeyName).toBe("deploy");
    // Cloudflare: the tunnel's name, read by pairing through the kind's attribute map.
    const cf = await list(CLOUDFLARE);
    expect(props(cf, TUNNEL.id).name).toBe("origin");
  });
});

describe("a whole stored listing", () => {
  it("holds none of the planted strings, for any lister", async () => {
    // Each fixture does plant every string the walk looks for.
    expect(planted([LAMBDA, TASK, TEMPLATE, INSIGHTS, STORAGE, SITE, GCP.route({ method: "GET", url: "http://localhost:4588/cloudasset/v1/projects/x:searchAllResources", headers: {} } as WireCall)!.body, DEPLOYMENT, CONFIG_MAP, SECRET, TUNNEL]).length).toBe(19);
    for (const [name, s] of Object.entries(SUBSTRATES)) {
      const writes: IndexDocument[] = [];
      const store: IndexStore = {
        kind: "local",
        where: "memory",
        writable: true,
        async writeIndex(doc) {
          writes.push(doc);
          return { written: true, path: "memory" };
        },
        async listIndex() {
          return [];
        },
      };
      const fake = fakeFetcher(s.route);
      const { listing, doc } = await indexCloud(
        { scope: s.scope, target: s.target, store, lexicons: [] },
        { listOptions: { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] } },
      );
      expect(listing.resources.length, name).toBeGreaterThan(0);
      expect(writes, name).toEqual([doc]);
      expect(planted(writes), name).toEqual([]);
      expect(planted(listing), name).toEqual([]);
    }
  });
});
