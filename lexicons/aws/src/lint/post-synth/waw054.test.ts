import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { waw054, checkEcrTagImmutability } from "./waw054";

function makeCtx(template: object) {
  return createPostSynthContext({ aws: template });
}

describe("WAW054: ECR Tag Mutability Not Immutable", () => {
  test("check metadata", () => {
    expect(waw054.id).toBe("WAW054");
    expect(waw054.description).toContain("immutable");
  });

  test("flags a repository with no ImageTagMutability set (defaults to MUTABLE)", () => {
    const ctx = makeCtx({
      Resources: { MyRepo: { Type: "AWS::ECR::Repository", Properties: { RepositoryName: "app" } } },
    });
    const diags = checkEcrTagImmutability(ctx);
    expect(diags).toHaveLength(1);
    expect(diags[0].checkId).toBe("WAW054");
  });

  test("flags ImageTagMutability: MUTABLE", () => {
    const ctx = makeCtx({
      Resources: { MyRepo: { Type: "AWS::ECR::Repository", Properties: { ImageTagMutability: "MUTABLE" } } },
    });
    expect(checkEcrTagImmutability(ctx)).toHaveLength(1);
  });

  test("no diagnostic when ImageTagMutability: IMMUTABLE", () => {
    const ctx = makeCtx({
      Resources: { MyRepo: { Type: "AWS::ECR::Repository", Properties: { ImageTagMutability: "IMMUTABLE" } } },
    });
    expect(checkEcrTagImmutability(ctx)).toHaveLength(0);
  });

  test("skips intrinsic ImageTagMutability values", () => {
    const ctx = makeCtx({
      Resources: { MyRepo: { Type: "AWS::ECR::Repository", Properties: { ImageTagMutability: { Ref: "MutabilityParam" } } } },
    });
    expect(checkEcrTagImmutability(ctx)).toHaveLength(0);
  });

  test("no diagnostic for non-ECR resources", () => {
    const ctx = makeCtx({ Resources: { MyBucket: { Type: "AWS::S3::Bucket", Properties: {} } } });
    expect(checkEcrTagImmutability(ctx)).toHaveLength(0);
  });
  // #5680: IMMUTABLE_WITH_EXCLUSION keeps only the filtered tags mutable.
  test("no diagnostic for IMMUTABLE_WITH_EXCLUSION with a named exclusion", () => {
    const ctx = makeCtx({
      Resources: {
        Repo: {
          Type: "AWS::ECR::Repository",
          Properties: {
            ImageTagMutability: "IMMUTABLE_WITH_EXCLUSION",
            ImageTagMutabilityExclusionFilters: [{ ImageTagMutabilityExclusionFilterType: "WILDCARD", ImageTagMutabilityExclusionFilterValue: "latest" }],
          },
        },
      },
    });
    expect(checkEcrTagImmutability(ctx)).toHaveLength(0);
  });

  test("flags IMMUTABLE_WITH_EXCLUSION whose filter matches every tag, and MUTABLE_WITH_EXCLUSION", () => {
    const ctx = makeCtx({
      Resources: {
        Star: {
          Type: "AWS::ECR::Repository",
          Properties: {
            ImageTagMutability: "IMMUTABLE_WITH_EXCLUSION",
            ImageTagMutabilityExclusionFilters: [{ ImageTagMutabilityExclusionFilterType: "WILDCARD", ImageTagMutabilityExclusionFilterValue: "*" }],
          },
        },
        Mutable: { Type: "AWS::ECR::Repository", Properties: { ImageTagMutability: "MUTABLE_WITH_EXCLUSION" } },
      },
    });
    const diags = checkEcrTagImmutability(ctx);
    expect(diags.map((d) => d.entity)).toEqual(["Star", "Mutable"]);
    expect(diags[0].message).toContain("matches every tag");
  });
});
