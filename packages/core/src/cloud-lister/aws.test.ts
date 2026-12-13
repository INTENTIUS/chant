/**
 * behold#1029: the AWS lister against a fake Cloud Control. Response shapes
 * follow the pinned floci's CloudControlJsonHandler (source c688f52ee):
 * `{ TypeName, ResourceDescriptions: [{ Identifier, Properties }] }`, with
 * `Properties` a JSON string.
 */
import { describe, expect, it } from "vitest";
import { listCloud } from "./index";
import { ListerConfigError } from "./credentials";
import { MASKED } from "./mask";
import { signV4 } from "./sigv4";
import { fakeFetcher, json, refusingChains, steppingClock } from "./fakes";
import type { WireCall } from "./guard";

const ENDPOINT = "http://localhost:4566";
const CREDS = { accessKeyId: "test", secretAccessKey: "test" };

function target() {
  return { substrate: "aws" as const, aws: { endpoint: ENDPOINT, credentials: CREDS } };
}

function typeOf(call: WireCall): { TypeName: string; NextToken?: string } {
  return JSON.parse(call.body ?? "{}");
}

describe("signV4", () => {
  // AWS's published SigV4 test suite, case get-vanilla.
  it("matches the get-vanilla known answer", () => {
    const headers = signV4({
      method: "GET",
      url: "https://example.amazonaws.com/",
      headers: {},
      body: "",
      region: "us-east-1",
      service: "service",
      credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" },
      now: new Date("2015-08-30T12:36:00Z"),
    });
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
  });
});

describe("listing aws", () => {
  it("lists each type per region, pages, and fills the listing-result shape", async () => {
    const fake = fakeFetcher((call) => {
      if (call.method === "GET") {
        return { status: 200, headers: {}, body: "<ListAllMyBucketsResult><Buckets><Bucket><Name>web-assets</Name><BucketRegion>us-east-1</BucketRegion></Bucket><Bucket><Name>logs</Name><BucketRegion>us-east-1</BucketRegion></Bucket></Buckets></ListAllMyBucketsResult>" };
      }
      const { TypeName, NextToken } = typeOf(call);
      if (TypeName === "AWS::S3::Bucket" && !NextToken) {
        return json(200, {
          TypeName,
          ResourceDescriptions: [
            { Identifier: "web-assets", Properties: JSON.stringify({ BucketName: "web-assets", Arn: "arn:aws:s3:::web-assets", Tags: [{ Key: "tofu-estate", Value: "web" }, { Key: "tofu-address", Value: "aws_s3_bucket.assets" }] }) },
          ],
          NextToken: "page2",
        });
      }
      if (TypeName === "AWS::S3::Bucket" && NextToken === "page2") {
        return json(200, { TypeName, ResourceDescriptions: [{ Identifier: "logs", Properties: JSON.stringify({ BucketName: "logs" }) }] });
      }
      if (TypeName === "AWS::RDS::DBInstance") {
        return json(200, {
          TypeName,
          ResourceDescriptions: [{ Identifier: "db1", Properties: JSON.stringify({ DBInstanceIdentifier: "db1", MasterUserPassword: "hunter2", Tags: [{ Key: "api-token", Value: "abc" }] }) }],
        });
      }
      return undefined;
    });
    const result = await listCloud(
      { substrate: "aws", scopeId: "000000000000", locations: ["us-east-1"], types: ["AWS::S3::Bucket", "AWS::RDS::DBInstance"] },
      target(),
      { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [], version: "0.30.2" },
    );

    expect(result.listing).toBe("v1");
    expect(result.source).toEqual({ name: "chant-lister", version: "0.30.2" });
    expect(result.scope.types).toEqual(["AWS::RDS::DBInstance", "AWS::S3::Bucket"]);
    expect(fake.calls.every((c) => new URL(c.url).origin === ENDPOINT)).toBe(true);
    expect(fake.calls[0].headers.authorization).toMatch(/^AWS4-HMAC-SHA256 Credential=test\/\d{8}\/us-east-1\/cloudcontrolapi\/aws4_request/);
    expect(fake.calls[0].headers["x-amz-target"]).toBe("CloudApiService.ListResources");

    const bucket = result.resources.find((r) => r.nativeId === "web-assets")!;
    expect(bucket.id).toBe("aws/000000000000/us-east-1/AWS::S3::Bucket/web-assets");
    expect(bucket.listedType).toBe("AWS::S3::Bucket");
    expect(bucket.location).toBe("us-east-1");
    expect(bucket.cloudIds).toEqual([
      { kind: "arn", value: "arn:aws:s3:::web-assets" },
      { kind: "import-id", value: "web-assets" },
    ]);
    expect(bucket.tags).toEqual({ "tofu-estate": "web", "tofu-address": "aws_s3_bucket.assets" });
    expect(bucket.facts).toEqual({
      markers: { owner: "web", address: "aws_s3_bucket.assets", encoding: "escaped", source: "live" },
      cloudIds: bucket.cloudIds,
      observedAt: bucket.observedAt,
    });
    expect(Object.keys(bucket.facts).sort()).toEqual(["cloudIds", "markers", "observedAt"]);
    expect(result.resources.map((r) => r.nativeId)).toContain("logs");

    const db = result.resources.find((r) => r.nativeId === "db1")!;
    expect(db.properties.MasterUserPassword).toBe(MASKED);
    expect(db.tags["api-token"]).toBe(MASKED);
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(JSON.stringify(result)).not.toContain('"abc"');

    expect(result.coverage).toEqual([
      { listedType: "AWS::RDS::DBInstance", location: "us-east-1", verdict: "listed" },
      { listedType: "AWS::S3::Bucket", location: "us-east-1", verdict: "listed" },
    ]);
    expect(result.notes).toEqual([]);
  });

  it("lists a global type once, as location global", async () => {
    const fake = fakeFetcher(() => json(200, { ResourceDescriptions: [{ Identifier: "app-role", Properties: JSON.stringify({ RoleName: "app-role", Arn: "arn:aws:iam::000000000000:role/app-role" }) }] }));
    const result = await listCloud(
      { substrate: "aws", scopeId: "000000000000", locations: ["us-east-1", "eu-west-1"], types: ["AWS::IAM::Role"] },
      target(),
      { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
    );
    expect(fake.calls.length).toBe(1);
    expect(result.resources[0].id).toBe("aws/000000000000/global/AWS::IAM::Role/app-role");
    expect(result.coverage).toEqual([{ listedType: "AWS::IAM::Role", location: "global", verdict: "listed" }]);
  });

  it("lists an IAM OIDC provider once as global, with its ARN as native id, its tags and its properties", async () => {
    const arn = "arn:aws:iam::123456789012:oidc-provider/oidc.eks.us-east-2.amazonaws.com/id/EXAMPLED539D4633E53DE1B71EXAMPLE";
    const fake = fakeFetcher(() =>
      json(200, {
        ResourceDescriptions: [
          {
            Identifier: arn,
            Properties: JSON.stringify({
              Arn: arn,
              Url: "https://oidc.eks.us-east-2.amazonaws.com/id/EXAMPLED539D4633E53DE1B71EXAMPLE",
              ClientIdList: ["sts.amazonaws.com"],
              ThumbprintList: ["9e99a48a9960b14926bb7f3b02e22da2b0ab7280"],
              Tags: [{ Key: "env", Value: "prod" }],
            }),
          },
        ],
      }),
    );
    const result = await listCloud(
      { substrate: "aws", scopeId: "123456789012", locations: ["us-east-2"], types: ["AWS::IAM::OIDCProvider"] },
      target(),
      { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
    );
    expect(fake.calls.length).toBe(1);
    expect(typeOf(fake.calls[0]).TypeName).toBe("AWS::IAM::OIDCProvider");
    expect(result.resources.length).toBe(1);
    const r = result.resources[0];
    expect(r.nativeId).toBe(arn);
    expect(r.tags).toEqual({ env: "prod" });
    expect(r.cloudIds).toEqual([
      { kind: "arn", value: arn },
      { kind: "import-id", value: arn },
    ]);
    expect(r.properties.Url).toBe("https://oidc.eks.us-east-2.amazonaws.com/id/EXAMPLED539D4633E53DE1B71EXAMPLE");
    expect(r.properties.ClientIdList).toEqual(["sts.amazonaws.com"]);
    expect(r.properties.ThumbprintList).toEqual(["9e99a48a9960b14926bb7f3b02e22da2b0ab7280"]);
    expect(result.coverage).toEqual([{ listedType: "AWS::IAM::OIDCProvider", location: "global", verdict: "listed" }]);
  });

  it("gives an IAM OIDC provider the coverage verdict a denied IAM role listing gets", async () => {
    const run = async (type: string) => {
      const fake = fakeFetcher(() => json(400, { __type: "AccessDeniedException", message: "no" }));
      const result = await listCloud(
        { substrate: "aws", scopeId: "123456789012", locations: ["us-east-2"], types: [type] },
        target(),
        { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
      );
      return result.coverage.map((c) => [c.location, c.verdict]);
    };
    const role = await run("AWS::IAM::Role");
    expect(role).toEqual([["global", "no-credentials"]]);
    expect(await run("AWS::IAM::OIDCProvider")).toEqual(role);
  });

  it("marks a service-linked IAM role platformMade and leaves an ordinary role unmarked", async () => {
    const role = (name: string, path: string, withPath: boolean) => ({
      Identifier: name,
      Properties: JSON.stringify({ RoleName: name, Arn: `arn:aws:iam::123456789012:role${path}${name}`, ...(withPath ? { Path: path } : {}) }),
    });
    const fake = fakeFetcher(() =>
      json(200, {
        ResourceDescriptions: [
          role("AWSServiceRoleForElasticLoadBalancing", "/aws-service-role/elasticloadbalancing.amazonaws.com/", true),
          role("AWSServiceRoleForSupport", "/aws-service-role/support.amazonaws.com/", false),
          role("app-role", "/", true),
        ],
      }),
    );
    const result = await listCloud(
      { substrate: "aws", scopeId: "123456789012", locations: ["us-east-1"], types: ["AWS::IAM::Role"] },
      target(),
      { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
    );
    const by = (n: string) => result.resources.find((r) => r.nativeId === n)!;
    expect(by("AWSServiceRoleForElasticLoadBalancing").facts.platformMade).toMatch(/service-linked role/);
    expect(by("AWSServiceRoleForSupport").facts.platformMade).toMatch(/service-linked role/);
    expect(by("app-role").facts.platformMade).toBeUndefined();
  });

  it("gives an SQS queue its ARN, built from the account, region and name (#5285)", async () => {
    const fake = fakeFetcher((call) => {
      const { TypeName } = typeOf(call);
      if (TypeName !== "AWS::SQS::Queue") return undefined;
      return json(200, {
        TypeName,
        ResourceDescriptions: [
          { Identifier: "app-jobs", Properties: JSON.stringify({ QueueName: "app-jobs" }) },
          { Identifier: "https://sqs.eu-west-1.amazonaws.com/000000000000/by-url", Properties: "{}" },
          { Identifier: "has-arn", Properties: JSON.stringify({ QueueName: "has-arn", Arn: "arn:aws:sqs:eu-west-1:000000000000:has-arn" }) },
        ],
      });
    });
    const result = await listCloud(
      { substrate: "aws", scopeId: "000000000000", locations: ["eu-west-1"], types: ["AWS::SQS::Queue"] },
      target(),
      { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
    );
    const ids = (native: string) => result.resources.find((r) => r.nativeId === native)!.cloudIds;
    expect(ids("app-jobs")).toEqual([
      { kind: "arn", value: "arn:aws:sqs:eu-west-1:000000000000:app-jobs" },
      { kind: "import-id", value: "app-jobs" },
    ]);
    expect(ids("https://sqs.eu-west-1.amazonaws.com/000000000000/by-url")[0]).toEqual({ kind: "arn", value: "arn:aws:sqs:eu-west-1:000000000000:by-url" });
    expect(ids("has-arn").filter((c) => c.kind === "arn")).toEqual([{ kind: "arn", value: "arn:aws:sqs:eu-west-1:000000000000:has-arn" }]);
  });

  it("puts a type it cannot list in the notes, with its reason", async () => {
    const fake = fakeFetcher((call) => {
      const { TypeName } = typeOf(call);
      if (TypeName === "AWS::Foo::Bar") return json(400, { __type: "com.amazon.cloudapiservice#UnsupportedActionException", message: "Resource type AWS::Foo::Bar does not support LIST action" });
      if (TypeName === "AWS::EC2::SubnetRouteTableAssociation") return json(400, { __type: "InvalidRequestException", message: "Missing Or Invalid ResourceModel property in AWS::EC2::SubnetRouteTableAssociation list handler request input" });
      if (TypeName === "AWS::S3::Bucket") return json(400, { __type: "AccessDeniedException", message: "not authorized" });
      return undefined;
    });
    const result = await listCloud(
      { substrate: "aws", scopeId: "000000000000", locations: ["us-east-1"], types: ["AWS::Foo::Bar", "AWS::EC2::SubnetRouteTableAssociation", "AWS::S3::Bucket"] },
      target(),
      { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
    );
    expect(result.resources).toEqual([]);
    expect(result.coverage.map((c) => [c.listedType, c.verdict])).toEqual([
      ["AWS::EC2::SubnetRouteTableAssociation", "unsupported-kind"],
      ["AWS::Foo::Bar", "unsupported-kind"],
      ["AWS::S3::Bucket", "no-credentials"],
    ]);
    expect(result.notes.map((n) => [n.code, n.listedType])).toEqual([
      ["needs-parent", "AWS::EC2::SubnetRouteTableAssociation"],
      ["no-lister", "AWS::Foo::Bar"],
      ["no-credentials", "AWS::S3::Bucket"],
    ]);
    expect(result.notes[1].message).toContain("does not support LIST");
  });

  it("filters by tag after listing, and marks coverage filtered", async () => {
    const fake = fakeFetcher(() =>
      json(200, {
        ResourceDescriptions: [
          { Identifier: "a", Properties: JSON.stringify({ Tags: [{ Key: "env", Value: "prod" }] }) },
          { Identifier: "b", Properties: JSON.stringify({ Tags: [{ Key: "env", Value: "dev" }] }) },
        ],
      }),
    );
    const result = await listCloud(
      { substrate: "aws", scopeId: "000000000000", locations: ["us-east-1"], types: ["AWS::SQS::Queue"], tagFilter: { env: "prod" } },
      target(),
      { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
    );
    expect(result.resources.map((r) => r.nativeId)).toEqual(["a"]);
    expect(result.coverage[0].verdict).toBe("filtered");
    expect(result.notes.map((n) => n.code)).toEqual(["tag-filter"]);
  });

  it('lists the default types for types "*" and says so', async () => {
    const fake = fakeFetcher(() => json(200, { ResourceDescriptions: [] }));
    const result = await listCloud(
      { substrate: "aws", scopeId: "000000000000", locations: ["us-east-1"], types: "*" },
      target(),
      { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
    );
    expect(result.notes[0].code).toBe("default-types");
    expect(fake.calls.length).toBeGreaterThan(20);
  });

  it("refuses every region, which would need a call off the allowlist", async () => {
    const fake = fakeFetcher(() => undefined);
    await expect(
      listCloud({ substrate: "aws", scopeId: "0", locations: "*", types: ["AWS::S3::Bucket"] }, target(), { fetcher: fake.fetcher, chains: refusingChains() }),
    ).rejects.toThrow(ListerConfigError);
    expect(fake.calls).toEqual([]);
  });

  it("never asks the default provider chain when an endpoint is given", async () => {
    const chains = refusingChains();
    const fake = fakeFetcher(() => undefined);
    await expect(
      listCloud(
        { substrate: "aws", scopeId: "0", locations: ["us-east-1"], types: ["AWS::S3::Bucket"] },
        { substrate: "aws", aws: { endpoint: ENDPOINT } },
        { fetcher: fake.fetcher, chains },
      ),
    ).rejects.toThrow(/needs static credentials/);
    expect(chains.count.aws).toBe(0);
    expect(fake.calls).toEqual([]);
  });

  describe("an S3 bucket is recorded under its home region", () => {
    const xml = (body: string) => ({ status: 200, headers: { "content-type": "application/xml" }, body });
    const listAll = (names: string[]) => json(200, { ResourceDescriptions: names.map((n) => ({ Identifier: n, Properties: JSON.stringify({ BucketName: n }) })) });
    const bucketsXml = (rows: Array<[string, string | undefined]>) =>
      xml(`<?xml version="1.0"?><ListAllMyBucketsResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Buckets>${rows
        .map(([n, r]) => `<Bucket><Name>${n}</Name>${r !== undefined ? `<BucketRegion>${r}</BucketRegion>` : ""}</Bucket>`)
        .join("")}</Buckets></ListAllMyBucketsResult>`);
    const run = (fake: ReturnType<typeof fakeFetcher>, locations: string[]) =>
      listCloud(
        { substrate: "aws", scopeId: "000000000000", locations, types: ["AWS::S3::Bucket"] },
        target(),
        { fetcher: fake.fetcher, chains: refusingChains(), now: steppingClock(), retryDelays: [] },
      );
    const where = (r: Awaited<ReturnType<typeof run>>) => Object.fromEntries(r.resources.map((x) => [x.nativeId, x.location]));

    it("lists once for two regions, files each bucket under its own, and leaves out a third region's", async () => {
      const fake = fakeFetcher((call) => {
        if (call.method === "POST") return listAll(["east1", "east2", "west2"]);
        return bucketsXml([["east1", "us-east-1"], ["east2", "us-east-2"], ["west2", "us-west-2"]]);
      });
      const result = await run(fake, ["us-east-2", "us-east-1"]);
      expect(fake.calls.filter((c) => c.method === "POST").length).toBe(1);
      expect(where(result)).toEqual({ east1: "us-east-1", east2: "us-east-2" });
      expect(result.resources.map((r) => r.id)).toEqual(["aws/000000000000/us-east-1/AWS::S3::Bucket/east1", "aws/000000000000/us-east-2/AWS::S3::Bucket/east2"]);
      expect(result.coverage).toEqual([
        { listedType: "AWS::S3::Bucket", location: "us-east-1", verdict: "listed" },
        { listedType: "AWS::S3::Bucket", location: "us-east-2", verdict: "listed" },
      ]);
      expect(result.notes).toHaveLength(1);
      expect(result.notes[0]).toMatchObject({ code: "out-of-scope", listedType: "AWS::S3::Bucket" });
      expect(result.notes[0].message).toContain("us-west-2 (1)");
    });

    it("reads a bucket ListBuckets does not name with GetBucketLocation: null is us-east-1, EU is eu-west-1", async () => {
      const fake = fakeFetcher((call) => {
        if (call.method === "POST") return listAll(["nullish", "legacy", "plain"]);
        const u = new URL(call.url);
        if (u.pathname === "/") return bucketsXml([["nullish", undefined], ["legacy", ""]]);
        if (u.pathname === "/nullish") return xml('<LocationConstraint xmlns="http://s3.amazonaws.com/doc/2006-03-01/"/>');
        if (u.pathname === "/legacy") return xml('<LocationConstraint xmlns="http://s3.amazonaws.com/doc/2006-03-01/">EU</LocationConstraint>');
        if (u.pathname === "/plain") return xml('<LocationConstraint xmlns="http://s3.amazonaws.com/doc/2006-03-01/">us-east-2</LocationConstraint>');
        return undefined;
      });
      const result = await run(fake, ["us-east-1", "eu-west-1", "us-east-2"]);
      expect(where(result)).toEqual({ nullish: "us-east-1", legacy: "eu-west-1", plain: "us-east-2" });
      expect(result.notes).toEqual([]);
    });

    it("records a bucket whose region read is denied as unknown, with a note, and does not fail the listing", async () => {
      const fake = fakeFetcher((call) => {
        if (call.method === "POST") return listAll(["ok", "denied"]);
        const u = new URL(call.url);
        if (u.pathname === "/") return { status: 403, headers: {}, body: "<Error><Code>AccessDenied</Code><Message>no s3:ListAllMyBuckets</Message></Error>" };
        if (u.pathname === "/ok") return xml("<LocationConstraint>us-east-2</LocationConstraint>");
        return { status: 403, headers: {}, body: "<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>" };
      });
      const result = await run(fake, ["us-east-2"]);
      expect(where(result)).toEqual({ ok: "us-east-2", denied: "unknown" });
      expect(result.notes).toHaveLength(1);
      expect(result.notes[0]).toMatchObject({ code: "read-failed", location: "unknown" });
      expect(result.notes[0].message).toContain("AccessDenied");
      expect(result.coverage).toEqual([expect.objectContaining({ location: "us-east-2", verdict: "read-failed" })]);
    });

    it("records a failed Cloud Control list under every region asked for", async () => {
      const fake = fakeFetcher(() => json(400, { __type: "AccessDeniedException", message: "no" }));
      const result = await run(fake, ["us-east-1", "us-east-2"]);
      expect(result.coverage.map((c) => [c.location, c.verdict])).toEqual([["us-east-1", "no-credentials"], ["us-east-2", "no-credentials"]]);
    });
  });
});
