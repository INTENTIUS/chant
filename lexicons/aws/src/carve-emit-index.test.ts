/**
 * #5629: `chant carve emit --index` on the aws lexicon. The terraform-carve-out
 * example's bucket is adopted from an index fixture in place of its
 * terraform.tfstate, built with the aws serializer, and compared with the
 * `--state` emit of the same bucket. Then the refusals: two nodes with one
 * identity, an identity written as an expression, a count block, and a queue
 * whose identity the service assigns, without --node.
 *
 * The registry rows are the test's own, as in ./index-import.test.ts, so the
 * identity rule and the read-only properties do not depend on a regenerated
 * lexicon-aws.json.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import { build } from "@intentius/chant/build";
import type { LexiconPlugin } from "@intentius/chant/lexicon";
import { carveEmit, formatCarveEmit, type CarveEmitOptions } from "@intentius/chant/cli/commands/carve-emit";
import { carveBridge } from "@intentius/chant/cli/commands/carve-bridge";
import { carveStatus } from "@intentius/chant/cli/commands/carve-status";
import { loadHcl2json } from "@intentius/chant/terraform/parse";
import { readCarveManifest } from "@intentius/chant/terraform/manifest";
import { awsDeclaredIdentity, awsIndexIdentity, type IdentityManifestEntry } from "./index-identity";
import { createAwsIndexImport, type ImportManifestEntry } from "./index-import";
import { awsPlugin } from "./plugin";
import { awsSerializer } from "./serializer";

let parserAvailable = false;
try {
  await loadHcl2json();
  parserAvailable = true;
} catch {
  parserAvailable = false;
}

type Row = IdentityManifestEntry & ImportManifestEntry;
const ROWS: Row[] = [
  {
    resourceType: "AWS::S3::Bucket",
    kind: "resource",
    primaryIdentifier: ["BucketName"],
    attrs: { Arn: "Arn", DomainName: "DomainName", DualStackDomainName: "DualStackDomainName", RegionalDomainName: "RegionalDomainName", WebsiteURL: "WebsiteURL" },
  },
  { resourceType: "AWS::SQS::Queue", kind: "resource", primaryIdentifier: ["QueueUrl"], attrs: { Arn: "Arn", QueueUrl: "QueueUrl" } },
];
const MANIFEST: ReadonlyMap<string, Row> = new Map(ROWS.map((r) => [r.resourceType, r]));

const plugin = {
  ...awsPlugin,
  indexImport: createAwsIndexImport(MANIFEST),
  indexIdentity: { ...awsIndexIdentity, declaredIdentity: (t: string, p: Record<string, unknown>) => awsDeclaredIdentity(t, p, MANIFEST) },
} as LexiconPlugin;

const EXAMPLE = join(import.meta.dirname, "../../../examples/terraform-carve-out/terraform");
const INDEX = join(import.meta.dirname, "testdata", "carve-out-index", "index.json");
const BUCKET_NODE = "aws/123456789012/us-east-1/AWS::S3::Bucket/myapp-assets-prod";
const QUEUE_NODE = "aws/123456789012/us-east-1/AWS::SQS::Queue/https://sqs.us-east-1.amazonaws.com/123456789012/jobs";

// The index path makes no cloud call, so the live import must never run.
const liveImport = vi.fn(async () => {
  throw new Error("carve emit --index must not import live");
});
const deps = { plugins: [plugin], liveImport };

/** An output dir inside this package, so emitted source resolves the lexicon when built. */
function withOut<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(import.meta.dirname, "../.carve-emit-index-tmp-"));
  return fn(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

/** A throwaway estate holding `tf`, with the index fixture beside it. */
function withEstate<T>(tf: string, fn: (dir: string) => Promise<T>, index: unknown = undefined): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "chant-carve-index-"));
  writeFileSync(join(dir, "main.tf"), tf);
  writeFileSync(join(dir, "index.json"), index === undefined ? readFileSync(INDEX, "utf-8") : JSON.stringify(index));
  return fn(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
}

async function synth(srcDir: string): Promise<Record<string, any>> {
  const result = await build(srcDir, [awsSerializer]);
  expect(result.errors.map((e) => e.message)).toEqual([]);
  return JSON.parse(result.outputs.get("aws") as string);
}

/** Tags in key order, so two sources that list them differently compare equal. */
function normalized(props: Record<string, unknown>): Record<string, unknown> {
  const out = { ...props };
  if (Array.isArray(out.Tags)) out.Tags = [...(out.Tags as Array<{ Key: string }>)].sort((a, b) => (a.Key < b.Key ? -1 : a.Key > b.Key ? 1 : 0));
  return out;
}

function emit(opts: Partial<CarveEmitOptions>) {
  return carveEmit({ from: EXAMPLE, select: "aws_s3_bucket.assets", ...opts }, deps);
}

describe("carve emit --index over examples/terraform-carve-out", () => {
  test("the bucket emits from the index node, builds, and its boundary report equals the --state run's", async () => {
    if (!parserAvailable) return;
    await withOut(async (dir) => {
      const indexOut = join(dir, "from-index");
      const stateOut = join(dir, "from-state");
      const fromIndex = await emit({ index: INDEX, output: indexOut });
      expect(fromIndex.error).toBeUndefined();
      expect(fromIndex.ok).toBe(true);
      expect(fromIndex.source).toBe("index");
      expect(fromIndex.index).toEqual({
        ref: INDEX,
        version: "cloud/aws/123456789012/0a1b2c3d4e5f@20261201T100000Z-abcdef012345",
        node: BUCKET_NODE,
      });
      expect(liveImport).not.toHaveBeenCalled();

      const fromState = await emit({ statePath: join(EXAMPLE, "terraform.tfstate"), output: stateOut });
      expect(fromState.ok).toBe(true);

      expect(fromIndex.report).toEqual(fromState.report);
      // The versioning sub-resource folds in on both paths; here the listing already holds it on the bucket.
      expect(fromIndex.folded).toEqual([{ address: "aws_s3_bucket_versioning.assets", props: ["VersioningConfiguration"] }]);

      // The output is a buildable project, as on the state path.
      expect(fromIndex.scaffolded?.map((f) => f.slice(indexOut.length + 1)).sort()).toEqual(["chant.config.ts", "package.json", "tsconfig.json"]);
      const emitted = readFileSync(fromIndex.emittedFiles![0], "utf-8");
      expect(emitted).toContain("adopted by chant carve emit for aws_s3_bucket.assets");
      // Tags are in the Terraform source and not in the listing: taken from the source, and said so.
      expect(emitted).toContain("Tags is taken from aws_s3_bucket.assets in the Terraform source");

      const manifest = readCarveManifest(fromIndex.manifestPath!)!;
      expect(manifest.emit!.source).toBe("index");
      expect(manifest.emit!.index).toEqual(fromIndex.index);
      expect(manifest.statePath).toBeUndefined();

      expect(formatCarveEmit(fromIndex)).toContain(`Adopted from index node ${BUCKET_NODE}`);

      // Both emits build. They differ only in properties the listing lacks,
      // and each of those is a named parameter of the index emit.
      const indexTemplate = await synth(join(indexOut, "src"));
      const stateTemplate = await synth(join(stateOut, "src"));
      const indexResources = Object.values(indexTemplate.Resources) as Array<{ Type: string; Properties: Record<string, unknown>; DeletionPolicy?: string }>;
      const stateResources = Object.values(stateTemplate.Resources) as Array<{ Type: string; Properties: Record<string, unknown> }>;
      expect(indexResources).toHaveLength(1);
      expect(stateResources).toHaveLength(1);
      expect(indexResources[0].Type).toBe("AWS::S3::Bucket");
      expect(indexResources[0].DeletionPolicy).toBe("Retain");

      const a = normalized(indexResources[0].Properties);
      const b = normalized(stateResources[0].Properties);
      const parameters = new Set(Object.keys(indexTemplate.Parameters ?? {}));
      const differing = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
      for (const key of differing) {
        const ref = (a[key] as { Ref?: string } | undefined)?.Ref;
        expect(ref, `${key} differs between the emits and is not a parameter`).toBeDefined();
        expect(parameters.has(ref!)).toBe(true);
      }
      expect(a.BucketName).toBe("myapp-assets-prod");
      expect(a.VersioningConfiguration).toEqual({ Status: "Enabled" });
    });
  });

  test("carve status shows the index emit's source and version, and bridge's runbook has no terraform state rm", async () => {
    if (!parserAvailable) return;
    await withOut(async (dir) => {
      const out = join(dir, "carveout");
      const res = await emit({ index: INDEX, output: out });
      expect(res.ok).toBe(true);

      const status = carveStatus({ from: dir });
      expect(status.carves).toHaveLength(1);
      expect(status.carves![0].source).toBe("index");
      expect(status.carves![0].indexVersion).toBe(res.index!.version);

      const bridged = await carveBridge({ from: EXAMPLE, select: "aws_s3_bucket.assets", output: out });
      expect(bridged.ok).toBe(true);
      expect(bridged.plan!.runbook).not.toContain("terraform state rm");
      expect(bridged.plan!.runbook).toContain("Stop before `chant carve apply`");
    });
  });

  test("--node adopts the named node; a node of another type is refused", async () => {
    if (!parserAvailable) return;
    await withOut(async (dir) => {
      const res = await emit({ index: INDEX, node: BUCKET_NODE, output: join(dir, "a") });
      expect(res.ok).toBe(true);
      expect(res.index!.node).toBe(BUCKET_NODE);

      const wrong = await emit({ index: INDEX, node: QUEUE_NODE, output: join(dir, "b") });
      expect(wrong.ok).toBe(false);
      expect(wrong.error).toContain("is of type AWS::SQS::Queue");
      expect(wrong.error).toContain(BUCKET_NODE);
    });
  });
});

describe("carve emit --index refusals", () => {
  test("two nodes with one identity are refused, naming both", async () => {
    if (!parserAvailable) return;
    const doc = JSON.parse(readFileSync(INDEX, "utf-8"));
    const bucket = doc.graph.nodes[0];
    const twin = { ...bucket, id: "aws/123456789012/eu-west-1/AWS::S3::Bucket/myapp-assets-prod", location: "eu-west-1" };
    doc.graph.nodes.push(twin);
    await withEstate(
      `resource "aws_s3_bucket" "assets" {\n  bucket = "myapp-assets-prod"\n}\n`,
      async (dir) => {
        const res = await carveEmit({ from: dir, select: "aws_s3_bucket.assets", index: join(dir, "index.json"), output: join(dir, "out") }, deps);
        expect(res.ok).toBe(false);
        expect(res.error).toContain("2 nodes in the index have the identity");
        expect(res.error).toContain(bucket.id);
        expect(res.error).toContain(twin.id);
        expect(res.error).toContain("--node");
      },
      doc,
    );
  });

  test("an identity written as an expression is refused, with the candidates", async () => {
    if (!parserAvailable) return;
    await withEstate(
      `variable "env" {}\nresource "aws_s3_bucket" "assets" {\n  bucket = "myapp-assets-\${var.env}"\n}\n`,
      async (dir) => {
        const res = await carveEmit({ from: dir, select: "aws_s3_bucket.assets", index: join(dir, "index.json"), output: join(dir, "out") }, deps);
        expect(res.ok).toBe(false);
        expect(res.error).toContain("is an expression in the Terraform source");
        expect(res.error).toContain(BUCKET_NODE);
        expect(res.error).toContain("--node");
      },
    );
  });

  test("a count block is refused, even with --node", async () => {
    if (!parserAvailable) return;
    await withEstate(
      `resource "aws_s3_bucket" "assets" {\n  count  = 2\n  bucket = "myapp-assets-prod"\n}\n`,
      async (dir) => {
        for (const node of [undefined, BUCKET_NODE]) {
          const res = await carveEmit(
            { from: dir, select: "aws_s3_bucket.assets", index: join(dir, "index.json"), ...(node ? { node } : {}), output: join(dir, "out") },
            deps,
          );
          expect(res.ok).toBe(false);
          expect(res.error).toContain("has count");
        }
      },
    );
  });

  test("an aws_sqs_queue without --node is refused: the service assigns its identity", async () => {
    if (!parserAvailable) return;
    await withEstate(
      `resource "aws_sqs_queue" "jobs" {\n  name = "jobs"\n}\n`,
      async (dir) => {
        const res = await carveEmit({ from: dir, select: "aws_sqs_queue.jobs", index: join(dir, "index.json"), output: join(dir, "out") }, deps);
        expect(res.ok).toBe(false);
        expect(res.error).toContain("assigned by the service");
        expect(res.error).toContain(QUEUE_NODE);
        expect(res.error).toContain("--node");

        // With --node it emits.
        const named = await carveEmit(
          { from: dir, select: "aws_sqs_queue.jobs", index: join(dir, "index.json"), node: QUEUE_NODE, output: join(dir, "out") },
          deps,
        );
        expect(named.error).toBeUndefined();
        expect(named.ok).toBe(true);
      },
    );
  });

  test("a module-nested address and a second source are refused before anything is read", async () => {
    mkdirSync(join(tmpdir(), "chant-carve-index-empty"), { recursive: true });
    const from = join(tmpdir(), "chant-carve-index-empty");
    const nested = await carveEmit({ from, select: "module.cdn.aws_s3_bucket.assets", index: INDEX }, deps);
    expect(nested.ok).toBe(false);
    expect(nested.error).toContain("is inside a module");

    const both = await carveEmit({ from, select: "aws_s3_bucket.assets", index: INDEX, statePath: "terraform.tfstate" }, deps);
    expect(both.ok).toBe(false);
    expect(both.error).toContain("one adoption source");

    const nodeAlone = await carveEmit({ from, select: "aws_s3_bucket.assets", statePath: "terraform.tfstate", node: BUCKET_NODE }, deps);
    expect(nodeAlone.ok).toBe(false);
    expect(nodeAlone.error).toContain("--node names an index node");
  });
});
