import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { declaresLive, detectLiveEstate, detectLivePolicyVerbs, estateOutputReads } from "./live-detect";

const dirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "chant-tf-live-detect-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("detectLiveEstate (#2103)", () => {
  test("reads the estate from an estate.chdf.hcl sidecar", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "estate.chdf.hcl"), 'estate = "prod-networking"\n');
    writeFileSync(join(dir, "main.tf"), 'resource "null_resource" "x" {}\n');
    expect(detectLiveEstate(dir)).toBe("prod-networking");
  });

  test("reads the estate from a live block nested in a terraform block", () => {
    const dir = tempDir();
    writeFileSync(
      dir + "/main.tf",
      [
        "terraform {",
        "  required_version = \">= 1.5.0\"",
        "  live {",
        '    estate = "fixture-estate"',
        "  }",
        "}",
        "",
        'resource "null_resource" "x" {}',
        "",
      ].join("\n"),
    );
    expect(detectLiveEstate(dir)).toBe("fixture-estate");
  });

  test("ignores an unrelated nested block with its own braces", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "main.tf"),
      [
        "terraform {",
        "  required_providers {",
        '    aws = { source = "hashicorp/aws" }',
        "  }",
        "  live {",
        '    estate = "still-found"',
        "    record_store \"local\" {",
        '      path = ".tofu-records"',
        "    }",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(detectLiveEstate(dir)).toBe("still-found");
  });

  test("undefined when neither form is present", () => {
    const dir = tempDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "main.tf"), 'resource "null_resource" "x" {}\n');
    expect(detectLiveEstate(dir)).toBeUndefined();
  });

  test("undefined for a directory that does not exist", () => {
    expect(detectLiveEstate(join(tmpdir(), "chant-tf-live-detect-does-not-exist"))).toBeUndefined();
  });

  test("the sidecar wins when both forms are present", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "estate.chdf.hcl"), 'estate = "from-sidecar"\n');
    writeFileSync(
      join(dir, "main.tf"),
      ["terraform {", "  live {", '    estate = "from-block"', "  }", "}", ""].join("\n"),
    );
    expect(detectLiveEstate(dir)).toBe("from-sidecar");
  });
});

describe("detectLivePolicyVerbs (#2106)", () => {
  test("reads undeclared_tagged and undeclared_untagged out of a nested policy block", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "main.tf"),
      [
        "terraform {",
        "  live {",
        '    estate = "fixture-estate"',
        "    policy {",
        '      undeclared_tagged   = "keep"',
        '      undeclared_untagged = "delete"',
        "      scope {",
        '        services = ["ec2"]',
        "      }",
        "    }",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(detectLivePolicyVerbs(dir)).toEqual({ undeclaredTagged: "keep", undeclaredUntagged: "delete", scoped: true });
  });

  test("an empty scope block does not count as scoped", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "main.tf"),
      ["terraform {", "  live {", '    estate = "e"', "    policy {", '      undeclared_untagged = "delete"', "      scope {", "        services = []", "      }", "    }", "  }", "}", ""].join("\n"),
    );
    expect(detectLivePolicyVerbs(dir)?.scoped).toBeUndefined();
  });

  test("reads a scope inside the policy block of a .tf.json file", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "main.tf.json"),
      JSON.stringify({ terraform: { live: { estate: "e", policy: [{ undeclared_untagged: "delete", scope: [{ regions: ["us-east-1"] }] }] } } }),
    );
    expect(detectLivePolicyVerbs(dir)?.scoped).toBe(true);
  });

  test("undefined fields when the policy block sets only one of the two", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "main.tf"),
      ["terraform {", "  live {", '    estate = "fixture-estate"', "    policy {", '      undeclared_tagged = "untag"', "    }", "  }", "}", ""].join(
        "\n",
      ),
    );
    expect(detectLivePolicyVerbs(dir)).toEqual({ undeclaredTagged: "untag", undeclaredUntagged: undefined });
  });

  test("undefined when the live block declares no policy block", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "main.tf"),
      ["terraform {", "  live {", '    estate = "fixture-estate"', "  }", "}", ""].join("\n"),
    );
    expect(detectLivePolicyVerbs(dir)).toBeUndefined();
  });

  test("undefined when the directory declares no live block at all", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "main.tf"), 'resource "null_resource" "x" {}\n');
    expect(detectLivePolicyVerbs(dir)).toBeUndefined();
  });

  test("undefined for a directory that does not exist", () => {
    expect(detectLivePolicyVerbs(join(tmpdir(), "chant-tf-live-detect-does-not-exist"))).toBeUndefined();
  });
});

describe("detectLivePolicyVerbs reads HCL as HCL (#5664)", () => {
  const policyFile = (policyBody: string, before = "", after = ""): string =>
    [before, "terraform {", "  live {", '    estate = "e"', "    policy {", '      undeclared_untagged = "delete"', policyBody, "    }", "  }", "}", after, ""].join("\n");
  const scopedOf = (source: string, name = "main.tf"): true | undefined => {
    const dir = tempDir();
    writeFileSync(join(dir, name), source);
    return detectLivePolicyVerbs(dir)?.scoped;
  };

  test("a scope block commented out with # does not count", () => {
    expect(scopedOf(policyFile('      # scope {\n      #   services = ["ec2"]\n      # }'))).toBeUndefined();
  });

  test("a scope block commented out with // or /* */ does not count", () => {
    expect(scopedOf(policyFile('      // scope {\n      //   services = ["ec2"]\n      // }'))).toBeUndefined();
    expect(scopedOf(policyFile('      /* scope {\n        services = ["ec2"]\n      } */'))).toBeUndefined();
  });

  test("a scope block after a trailing comment on the same line as other text does not hide behind it", () => {
    expect(scopedOf(policyFile('      scope { services = ["ec2"] } # trailing'))).toBe(true);
  });

  test("a scope keyword inside a string is not a scope block", () => {
    expect(scopedOf(policyFile('      undeclared_tagged = "scope { services = [\\"ec2\\"] }"'))).toBeUndefined();
  });

  test("a brace inside a string or comment does not end the block early", () => {
    expect(scopedOf(policyFile('      undeclared_tagged = "}"\n      # }\n      scope { services = ["ec2"] }'))).toBe(true);
    expect(scopedOf(policyFile('      scope {\n        # {\n        services = ["ec2"]\n      }'))).toBe(true);
  });

  test("a commented-out terraform, live or policy block is not read", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "main.tf"),
      ['# terraform {', '#   live {', '#     estate = "e"', '#     policy { undeclared_untagged = "delete" }', "#   }", "# }", ""].join("\n"),
    );
    expect(detectLivePolicyVerbs(dir)).toBeUndefined();
    expect(detectLiveEstate(dir)).toBeUndefined();
    expect(declaresLive(dir)).toBe(false);
  });

  test("a live block in a second terraform block of the file is found", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "main.tf"),
      ['terraform {', '  required_version = ">= 1.5.0"', "}", policyFile('      scope { services = ["ec2"] }')].join("\n"),
    );
    expect(detectLivePolicyVerbs(dir)?.scoped).toBe(true);
    expect(detectLiveEstate(dir)).toBe("e");
  });

  test("a commented-out attribute is not read", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "main.tf"), ["terraform {", "  live {", '    # estate = "old"', '    estate = "new"', "  }", "}", ""].join("\n"));
    expect(detectLiveEstate(dir)).toBe("new");
  });

  test("two scope blocks in the policy read as not scoped, since choudoufu refuses to parse them", () => {
    expect(scopedOf(policyFile('      scope {}\n      scope { services = ["ec2"] }'))).toBeUndefined();
    expect(scopedOf(policyFile('      scope { services = ["ec2"] }\n      scope { regions = ["us-east-1"] }'))).toBeUndefined();
  });

  test("two scope objects in a .tf.json policy read as not scoped", () => {
    const json = JSON.stringify({ terraform: { live: { estate: "e", policy: { undeclared_untagged: "delete", scope: [{}, { services: ["ec2"] }] } } } });
    expect(scopedOf(json, "main.tf.json")).toBeUndefined();
  });

  test("lists holding only empty strings do not count as scoped", () => {
    expect(scopedOf(policyFile('      scope { services = [""] }'))).toBeUndefined();
    expect(scopedOf(policyFile('      scope { types = ["", ""]\n regions = [] }'))).toBeUndefined();
    const json = JSON.stringify({ terraform: { live: { estate: "e", policy: { undeclared_untagged: "delete", scope: { services: [""] } } } } });
    expect(scopedOf(json, "main.tf.json")).toBeUndefined();
  });

  test("a scope beside the policy block does not count", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "main.tf"),
      ["terraform {", "  live {", '    estate = "e"', '    policy { undeclared_untagged = "delete" }', '    scope { services = ["ec2"] }', "  }", "}", ""].join("\n"),
    );
    expect(detectLivePolicyVerbs(dir)?.scoped).toBeUndefined();
  });
});

describe("estateOutputReads and declaresLive skip comments (#5664)", () => {
  test("a block comment and a trailing-line comment hide a data block", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, "main.tf"),
      ['/* data "terraform_estate_outputs" "a" {\n  estate = "one"\n} */', 'data "terraform_estate_outputs" "b" { # {\n  estate = "two" # "three"\n}', ""].join("\n"),
    );
    expect(estateOutputReads(dir)).toEqual([{ name: "b", estate: "two" }]);
  });
});
