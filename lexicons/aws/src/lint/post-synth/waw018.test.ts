import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { waw018, checkS3PublicAccess } from "./waw018";

function makeCtx(template: object) {
  return createPostSynthContext({ aws: template });
}

describe("WAW018: S3 public access block leaves a setting off", () => {
  test("check metadata", () => {
    expect(waw018.id).toBe("WAW018");
    expect(waw018.description).toContain("public access");
  });

  // #5692: S3 turns Block Public Access on for every new bucket, as TF210 has it for Terraform.
  test("no diagnostic for a bucket without PublicAccessBlockConfiguration", () => {
    const ctx = makeCtx({
      Resources: {
        MyBucket: {
          Type: "AWS::S3::Bucket",
          Properties: { BucketName: "test" },
        },
      },
    });
    expect(checkS3PublicAccess(ctx)).toEqual([]);
  });

  test("flags bucket with a flag set to false", () => {
    const ctx = makeCtx({
      Resources: {
        MyBucket: {
          Type: "AWS::S3::Bucket",
          Properties: {
            PublicAccessBlockConfiguration: {
              BlockPublicAcls: true,
              BlockPublicPolicy: false,
              IgnorePublicAcls: true,
              RestrictPublicBuckets: true,
            },
          },
        },
      },
    });
    const diags = checkS3PublicAccess(ctx);
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("WAW018");
    expect(diags[0].severity).toBe("error");
    expect(diags[0].entity).toBe("MyBucket");
    expect(diags[0].message).toBe('S3 bucket "MyBucket" has a PublicAccessBlockConfiguration where BlockPublicPolicy is false — all public access should be blocked');
  });

  test("no diagnostic when all flags are true", () => {
    const ctx = makeCtx({
      Resources: {
        MyBucket: {
          Type: "AWS::S3::Bucket",
          Properties: {
            PublicAccessBlockConfiguration: {
              BlockPublicAcls: true,
              BlockPublicPolicy: true,
              IgnorePublicAcls: true,
              RestrictPublicBuckets: true,
            },
          },
        },
      },
    });
    const diags = checkS3PublicAccess(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic for non-S3 resources", () => {
    const ctx = makeCtx({
      Resources: {
        MyFunc: {
          Type: "AWS::Lambda::Function",
          Properties: { FunctionName: "test" },
        },
      },
    });
    const diags = checkS3PublicAccess(ctx);
    expect(diags).toHaveLength(0);
  });

  test("skips intrinsic value in PublicAccessBlockConfiguration", () => {
    const ctx = makeCtx({
      Resources: {
        MyBucket: {
          Type: "AWS::S3::Bucket",
          Properties: {
            PublicAccessBlockConfiguration: { Ref: "PublicAccessParam" },
          },
        },
      },
    });
    const diags = checkS3PublicAccess(ctx);
    expect(diags).toHaveLength(0);
  });

  test("handles missing Properties", () => {
    const ctx = makeCtx({
      Resources: {
        MyBucket: { Type: "AWS::S3::Bucket" },
      },
    });
    expect(checkS3PublicAccess(ctx)).toEqual([]);
  });
  // #5680: PutPublicAccessBlock writes the whole configuration, so a flag left out of the block is false.
  test("names each flag left out of the block, in order, in one finding", () => {
    const ctx = makeCtx({
      Resources: {
        MyBucket: {
          Type: "AWS::S3::Bucket",
          Properties: { PublicAccessBlockConfiguration: { BlockPublicAcls: true, IgnorePublicAcls: true } },
        },
      },
    });
    const diags = checkS3PublicAccess(ctx);
    expect(diags.map((d) => d.message)).toEqual([
      'S3 bucket "MyBucket" has a PublicAccessBlockConfiguration where BlockPublicPolicy is left out, so false, RestrictPublicBuckets is left out, so false — all public access should be blocked',
    ]);
  });

  test("flags a flag set to the string \"false\"; the string \"true\" and an intrinsic flag pass", () => {
    const ctx = makeCtx({
      Resources: {
        MyBucket: {
          Type: "AWS::S3::Bucket",
          Properties: {
            PublicAccessBlockConfiguration: { BlockPublicAcls: "true", BlockPublicPolicy: "false", IgnorePublicAcls: { Ref: "P" }, RestrictPublicBuckets: true },
          },
        },
      },
    });
    const diags = checkS3PublicAccess(ctx);
    expect(diags).toHaveLength(1);
    expect(diags[0].message).toBe('S3 bucket "MyBucket" has a PublicAccessBlockConfiguration where BlockPublicPolicy is false — all public access should be blocked');
  });

  test("an empty block is one finding naming all four flags; no block is none", () => {
    const ctx = makeCtx({ Resources: { MyBucket: { Type: "AWS::S3::Bucket", Properties: { PublicAccessBlockConfiguration: {} } } } });
    const diags = checkS3PublicAccess(ctx);
    expect(diags).toHaveLength(1);
    for (const flag of ["BlockPublicAcls", "BlockPublicPolicy", "IgnorePublicAcls", "RestrictPublicBuckets"]) expect(diags[0].message).toContain(`${flag} is left out`);
    expect(checkS3PublicAccess(makeCtx({ Resources: { B: { Type: "AWS::S3::Bucket", Properties: {} } } }))).toEqual([]);
  });
});
