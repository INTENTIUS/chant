/**
 * The azure rules built from rule descriptions (#5679): each description with a
 * ARM face is the check the generated barrel registers under the face's
 * id, with the face's description, and has a catalog entry. A moved rule adds
 * its description to `@intentius/chant/rule-description/azure`; this test then
 * covers it. Its own test file stays unchanged and is what proves the output.
 */
import { describe, expect, test } from "vitest";
import { azureRules } from "@intentius/chant/rule-description/azure";
import { postSynthChecks } from "./post-synth";
import { azureAuditCatalog } from "./audit-catalog";

const faces = azureRules.flatMap((d) => (d.faces.arm ? [[d.faces.arm.id, d.faces.arm.description] as const] : []));

describe("azure rules built from descriptions", () => {
  test("at least one", () => {
    expect(faces.length).toBeGreaterThan(0);
  });

  test.each(faces)("%s is registered with the face's description and catalogued", (id, description) => {
    const check = postSynthChecks.find((c) => c.id === id);
    expect(check, `${id} is not in the barrel`).toBeDefined();
    expect(check!.description).toBe(description);
    expect(azureAuditCatalog[id]).toBeDefined();
  });
});
