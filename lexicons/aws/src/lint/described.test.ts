/**
 * The aws rules built from rule descriptions (#5679): each description with a
 * CloudFormation face is the check the generated barrel registers under the face's
 * id, with the face's description, and has a catalog entry. A moved rule adds
 * its description to `@intentius/chant/rule-description/aws`; this test then
 * covers it. Its own test file stays unchanged and is what proves the output.
 */
import { describe, expect, test } from "vitest";
import { awsRules } from "@intentius/chant/rule-description/aws";
import { postSynthChecks } from "./post-synth";
import { awsAuditCatalog } from "./audit-catalog";

const faces = awsRules.flatMap((d) => (d.faces.cloudformation ? [[d.faces.cloudformation.id, d.faces.cloudformation.description] as const] : []));

describe("aws rules built from descriptions", () => {
  test("at least one", () => {
    expect(faces.length).toBeGreaterThan(0);
  });

  test.each(faces)("%s is registered with the face's description and catalogued", (id, description) => {
    const check = postSynthChecks.find((c) => c.id === id);
    expect(check, `${id} is not in the barrel`).toBeDefined();
    expect(check!.description).toBe(description);
    expect(awsAuditCatalog[id]).toBeDefined();
  });
});
