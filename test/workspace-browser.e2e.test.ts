/**
 * `@intentius/chant/workspace/browser` with the lexicons' own browser readers
 * gives the document `chant workspace graph --discover` gives, over a folder
 * with a member of each lexicon that has one: a Terraform root and the module
 * it calls, manifests, a kustomization, an Argo CD Application, a chart, a
 * CloudFormation template, a Pulumi project with a checked-in export, and goose
 * migrations. The same folder is read with a declaration too, and a chart
 * alone. Core tests import no lexicon, so this one is here.
 *
 * What only the command has is taken off both documents: `meta.lint`, the
 * Terraform roots' `meta.stateLocations`, the member cache's fields, and the
 * words for a renderer that is not there.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { loadHcl2json } from "@intentius/chant/terraform/hcl2json";
import { readerVersion } from "@intentius/chant/workspace/declaration";
import { memoryFs, readWorkspaceGraph, type MemberReader, type ReadWorkspaceGraphOptions, type WorkspaceGraphDocument } from "@intentius/chant/workspace/browser";
import { workspaceGraph } from "@intentius/chant/workspace/graph-cli";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { readCloudFormationMemberGraph, type AwsMemberConfig } from "../lexicons/aws/src/browser";
import { awsReferenceCatalog } from "../lexicons/aws/src/reference-catalog";
import awsKinds from "../lexicons/aws/workspace-kinds.json";
import { readHelmMemberGraph, type HelmMemberConfig } from "../lexicons/helm/src/browser";
import { helmReferenceCatalog } from "../lexicons/helm/src/reference-catalog";
import helmKinds from "../lexicons/helm/workspace-kinds.json";
import { readK8sMemberGraph, type K8sMemberConfig } from "../lexicons/k8s/src/browser";
import { k8sReferenceCatalog } from "../lexicons/k8s/src/reference-catalog";
import k8sKinds from "../lexicons/k8s/workspace-kinds.json";
import { readPulumiMemberGraph, type PulumiMemberConfig } from "../lexicons/pulumi/src/browser";
import { PULUMI_REFERENCE_CATALOG } from "../lexicons/pulumi/src/reference-catalog";
import pulumiKinds from "../lexicons/pulumi/workspace-kinds.json";
import sqlKinds from "../lexicons/sql/workspace-kinds.json";
import { TERRAFORM_REFERENCE_CATALOG } from "../lexicons/terraform/src/behaviour/reference-catalog";
import { readTerraformGraph, type TerraformRootConfig } from "../lexicons/terraform/src/browser";
import terraformKinds from "../lexicons/terraform/workspace-kinds.json";
import { cleanScratch, REPO, scratchDir, writeFiles } from "../packages/core/src/workspace/__fixtures__/contract-repo";

const TIMEOUT = 240_000;

const read = (path: string) => readFileSync(join(REPO, path), "utf-8");

const FILES: Record<string, string> = {
  "infra/net/main.tf":
    'provider "aws" {\n  region = "us-east-1"\n}\n\nresource "aws_s3_bucket" "logs" {\n  bucket = "logs"\n}\n\nresource "aws_s3_bucket_policy" "logs" {\n  bucket = aws_s3_bucket.logs.id\n  policy = "{}"\n}\n\nmodule "vpc" {\n  source = "../modules/vpc"\n}\n',
  "infra/modules/vpc/main.tf": 'resource "aws_vpc" "main" {\n  cidr_block = "10.0.0.0/16"\n}\n',
  "argo/app.yaml":
    "apiVersion: argoproj.io/v1alpha1\nkind: Application\nmetadata:\n  name: web\n  namespace: argocd\nspec:\n  project: default\n  source:\n    repoURL: https://example.com/repo.git\n    path: manifests\n  destination:\n    server: https://kubernetes.default.svc\n    namespace: web\n",
  "manifests/web.yaml":
    "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: settings\n  namespace: web\ndata:\n  a: b\n---\napiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: web\n  namespace: web\nspec:\n  selector:\n    matchLabels:\n      app: web\n  template:\n    metadata:\n      labels:\n        app: web\n    spec:\n      containers:\n        - name: web\n          image: nginx:1.27\n          envFrom:\n            - configMapRef:\n                name: settings\n            - secretRef:\n                name: missing\n",
  "overlay/kustomization.yaml": "apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\nresources:\n  - cm.yaml\n",
  "overlay/cm.yaml": "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: other\n",
  "chart/Chart.yaml": "apiVersion: v2\nname: web\nversion: 0.1.0\n",
  "chart/values.yaml": "replicas: 1\n",
  "stack/template.yaml":
    "AWSTemplateFormatVersion: '2010-09-09'\nResources:\n  Logs:\n    Type: AWS::S3::Bucket\n  LogsPolicy:\n    Type: AWS::S3::BucketPolicy\n    Properties:\n      Bucket: !Ref Logs\n      PolicyDocument: {}\n",
  "db/00001_init.sql": "-- +goose Up\ncreate table orders (id int);\n",
};

/** Every file under `dir`, by path relative to it. */
function filesUnder(dir: string, at = "", out: Record<string, string> = {}): Record<string, string> {
  for (const name of readdirSync(join(dir, at))) {
    const path = at ? `${at}/${name}` : name;
    if (statSync(join(dir, path)).isDirectory()) filesUnder(dir, path, out);
    else out[path] = readFileSync(join(dir, path), "utf-8");
  }
  return out;
}

let readers: Record<string, MemberReader>;
const before: Record<string, string | undefined> = {};
beforeAll(async () => {
  for (const key of ["PATH", "PULUMI_BACKEND_URL"]) before[key] = process.env[key];
  // A machine with no helm, kustomize or kubectl, as a page is.
  const bin = scratchDir("chant-browser-bin-");
  mkdirSync(bin, { recursive: true });
  for (const tool of ["git", "npx"]) {
    const found = (process.env.PATH ?? "").split(":").map((d) => join(d, tool)).find((p) => existsSync(p));
    if (found) symlinkSync(found, join(bin, tool));
  }
  symlinkSync(process.execPath, join(bin, "node"));
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  delete process.env.PULUMI_BACKEND_URL;

  for (const [path, text] of Object.entries(filesUnder(join(REPO, "lexicons/pulumi/src/testdata/pulumi-member")))) FILES[`cloud/${path}`] = text;

  const hcl2json = await loadHcl2json();
  readers = {
    terraform: ({ fs, config, detail, member }) => {
      const c = config as { roots: Record<string, TerraformRootConfig>; moduleRoot?: string; binary?: string };
      return readTerraformGraph({ fs, hcl2json, projectRoot: member.dir, roots: c.roots, moduleRoot: c.moduleRoot, binary: c.binary, detail });
    },
    k8s: ({ fs, config, detail }) => readK8sMemberGraph({ fs, member: (config as { member: K8sMemberConfig }).member, detail }),
    helm: ({ fs, config, detail }) => readHelmMemberGraph({ fs, member: (config as { member: HelmMemberConfig }).member, detail }),
    aws: ({ fs, config, detail }) => readCloudFormationMemberGraph({ fs, member: (config as { member: AwsMemberConfig }).member, detail }),
    pulumi: ({ fs, config, detail }) => readPulumiMemberGraph({ fs, member: (config as { member: PulumiMemberConfig }).member, detail }),
  };
});
afterAll(() => {
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  cleanScratch();
});

const page = (root: string, files: Record<string, string>, extra: Partial<ReadWorkspaceGraphOptions> = {}) =>
  readWorkspaceGraph({
    fs: memoryFs(Object.entries(files).map(([p, t]) => [`${root}/${p}`, t] as const)),
    root,
    kinds: [terraformKinds, k8sKinds, helmKinds, awsKinds, pulumiKinds, sqlKinds],
    readers,
    catalogs: { terraform: TERRAFORM_REFERENCE_CATALOG, k8s: k8sReferenceCatalog, helm: helmReferenceCatalog, aws: awsReferenceCatalog, pulumi: PULUMI_REFERENCE_CATALOG },
    chant: readerVersion(),
    ...extra,
  });

type Result = Extract<WorkspaceGraphDocument, { nodes: unknown }>;

function comparable(doc: WorkspaceGraphDocument): Result {
  if ("error" in doc) throw new Error(`${doc.error.code}: ${doc.error.message}`);
  const { warnings: _warnings, ...d } = JSON.parse(JSON.stringify(doc)) as Result & { warnings?: string[] };
  for (const m of d.members) {
    delete m.cached;
    delete m.stamp;
    if (m.meta) {
      delete m.meta.lint;
      if (m.kind === "terraform") delete m.meta.stateLocations;
      for (const key of ["helmMember", "k8sMember"]) {
        const report = m.meta[key] as { rendered?: boolean; reason?: string } | undefined;
        if (report?.rendered === false) report.reason = "not rendered";
      }
      if (Object.keys(m.meta).length === 0) delete m.meta;
    }
  }
  return d as Result;
}

function write(files: Record<string, string>): string {
  const root = scratchDir("chant-browser-estate-");
  writeFiles(root, files);
  return root;
}

describe("the page's document is the command's", () => {
  for (const detail of [1, 2, 3] as const) {
    test(`discovered, --detail ${detail}`, async () => {
      const root = write(FILES);
      const node = comparable((await workspaceGraph({ cwd: root, discover: true, noCache: true, args: { detail }, catalog: true })).doc);
      const read = comparable(await page(root, FILES, { detail }));
      expect(node.members.map((m) => [m.name, m.kind, m.status])).toEqual([
        ["argo", "argo-app", "composed"],
        ["chart", "helm-chart", "composed"],
        ["cloud", "pulumi", "composed"],
        ["db", "goose", "skipped"],
        ["infra-net", "terraform", "composed"],
        ["manifests", "manifests", "composed"],
        ["overlay", "kustomize", "composed"],
        ["stack", "cloudformation", "composed"],
      ]);
      expect(read.members).toEqual(node.members);
      expect(read).toEqual(node);
    }, TIMEOUT);
  }

  test("declared", async () => {
    const pin = (l: string) => ({ package: `@intentius/chant-lexicon-${l}`, version: (JSON.parse(read(`lexicons/${l}/package.json`)) as { version: string }).version });
    const files = {
      ...FILES,
      "chant.workspace.json": JSON.stringify({
        name: "estate",
        schema: 1,
        pins: [pin("terraform"), pin("k8s"), pin("sql")],
        members: [
          { name: "net", dir: "infra/net", kind: "terraform" },
          { name: "web", dir: "manifests", kind: "manifests" },
          { name: "db", dir: "db", kind: "goose" },
          { name: "stack", dir: "stack", kind: "cloudformation" },
        ],
      }),
    };
    const root = write(files);
    // The pinned lexicons are this checkout's, found from the workspace root as an install would be.
    symlinkSync(join(REPO, "node_modules"), join(root, "node_modules"), "dir");
    const node = comparable((await workspaceGraph({ cwd: root, noCache: true, catalog: true })).doc);
    const seen = comparable(await page(root, files));
    // `stack` has no pin to supply its kind: both say so, and each names what it has.
    for (const d of [node, seen]) {
      const stack = d.members.find((m) => m.name === "stack")!;
      expect(stack).toMatchObject({ status: "failed", reason: { code: "unknown-kind" } });
      stack.reason = null;
    }
    expect(node.members.map((m) => [m.status, m.reason?.message]).slice(0, 2)).toEqual([["composed", undefined], ["composed", undefined]]);
    expect(node.members.map((m) => m.status)).toEqual(["composed", "composed", "skipped", "failed"]);
    expect(seen).toEqual(node);
  }, TIMEOUT);

  test("a chart alone", async () => {
    const files = { "Chart.yaml": FILES["chart/Chart.yaml"]!, "values.yaml": FILES["chart/values.yaml"]! };
    const root = write(files);
    const node = comparable((await workspaceGraph({ cwd: root, discover: true, noCache: true, catalog: true })).doc);
    const seen = comparable(await page(root, files));
    expect(node.members.map((m) => [m.name, m.dir, m.kind])).toEqual([["root", ".", "helm-chart"]]);
    expect(seen).toEqual(node);
  }, TIMEOUT);
});
