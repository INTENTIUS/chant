/** The pulumi behaviour rows (#5712), and a prediction over a stack's resources through a fixture engine. */
import { describe, expect, test } from "vitest";
import { coverageFor } from "@intentius/chant/behaviour-kinds";
import { terraformBehaviourKinds } from "../../terraform/src/behaviour/kinds";
import { pulumiBehaviourKinds } from "./behaviour-kinds";
import { pulumiPlugin } from "./plugin";

const verdict = (type: string) => coverageFor([pulumiBehaviourKinds], type);

describe("pulumiBehaviourKinds", () => {
  test("a priced type carries its size input, and the region of a volume", () => {
    expect(verdict("aws:ec2/instance:Instance")).toEqual({ status: "mapped", mapping: { kind: "compute", provider: "aws", sizeProp: "instanceType", sizeType: "string" } });
    expect(verdict("aws:ebs/volume:Volume")).toMatchObject({ mapping: { sizeProp: "size", sizeType: "number", regionProp: "availabilityZone" } });
  });

  test("a grant, another provider, a missing aws row and a program's own component each read as themselves", () => {
    expect(verdict("aws:iam/role:Role").status).toBe("declared-unmapped");
    expect(verdict("gcp:storage/bucket:Bucket")).toMatchObject({ status: "provider-not-modelled", substrate: expect.stringContaining("Google Cloud") });
    expect(verdict("aws:made/up:Up")).toEqual({ status: "unknown-type" });
    expect(verdict("my:mod:Web")).toEqual({ status: "unknown-type" });
  });

  test("the priced kinds are the terraform lexicon's for the same provider", () => {
    const kinds = (rows: typeof pulumiBehaviourKinds.mapped) => [...new Set(Object.values(rows ?? {}).map((r) => r.kind))].sort();
    expect(kinds(pulumiBehaviourKinds.mapped)).toEqual(kinds(terraformBehaviourKinds.mapped));
  });

  test("predictBehaviour with no engine configured is core's refusal, naming the variable", async () => {
    const before = process.env.CHANT_BEHAVIOUR_ENGINE;
    delete process.env.CHANT_BEHAVIOUR_ENGINE;
    try {
      const result = await pulumiPlugin.predictBehaviour!({
        environment: "dev",
        buildOutput: "",
        entityNames: ["web"],
        entities: new Map([["web", { entityType: "aws:ec2/instance:Instance", props: { instanceType: "t3.micro" } }]]),
        traffic: "100 rps, p50",
        edges: [],
        edgeCoverage: { verdict: "unknown" },
        from: "declared",
      });
      expect(JSON.stringify(result)).toContain("CHANT_BEHAVIOUR_ENGINE");
    } finally {
      if (before !== undefined) process.env.CHANT_BEHAVIOUR_ENGINE = before;
    }
  });
});
