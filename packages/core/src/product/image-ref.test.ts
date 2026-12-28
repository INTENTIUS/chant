import { describe, expect, test } from "vitest";
import { carriesImageSet, IMAGE_DIGEST, imageReference, inSet, productImage, productImageTag } from "./image-ref";

const digest = `sha256:${"a".repeat(64)}`;

describe("a product image's name", () => {
  test("the tag holds the version, each tool and the set", () => {
    expect(productImageTag("0.4.2", [["eng", "3.2.1"]])).toBe("0.4.2-eng3.2.1");
    expect(productImageTag("0.4.2", [["wrap", "1.2.0"], ["eng", "3.2.1"]], "chainguard")).toBe("0.4.2-wrap1.2.0-eng3.2.1-chainguard");
    expect(inSet("eng", "debian")).toBe("eng");
  });

  test("a published image is named by digest, with its tag beside it", () => {
    const table = { "ghcr.io/intentius/acme-eng:1": digest };
    const ref = productImage("acme-eng", "1", table);
    expect(ref).toEqual({ repository: "ghcr.io/intentius/acme-eng", tag: "1", digest });
    expect(imageReference(ref)).toBe(`ghcr.io/intentius/acme-eng:1@${digest}`);
    expect(IMAGE_DIGEST.test(imageReference(ref))).toBe(true);
    const other = productImage("acme-eng", "2", table, "registry.example/team");
    expect(imageReference(other)).toBe("registry.example/team/acme-eng:2");
    expect("digest" in other).toBe(false);
  });

  test("a table with no Chainguard image belongs to a release without the set", () => {
    expect(carriesImageSet("chainguard", {})).toBe(true);
    expect(carriesImageSet("chainguard", { "r/x:1": digest })).toBe(false);
    expect(carriesImageSet("debian", { "r/x:1": digest })).toBe(true);
    expect(carriesImageSet("chainguard", { "r/x:1-chainguard": digest })).toBe(true);
  });
});
