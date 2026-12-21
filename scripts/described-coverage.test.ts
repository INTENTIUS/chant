import { describe, expect, test } from "vitest";
import { awsRules } from "../packages/core/src/rule-description/aws";
import { azureRules } from "../packages/core/src/rule-description/azure";
import { gcpRules } from "../packages/core/src/rule-description/gcp";
import type { RuleDescription } from "../packages/core/src/rule-description";
import { postSynthChecks as aws } from "../lexicons/aws/src/lint/post-synth";
import { postSynthChecks as azure } from "../lexicons/azure/src/lint/post-synth";
import { postSynthChecks as gcp } from "../lexicons/gcp/src/lint/post-synth";

/**
 * The checks that are written by hand, and why. Every other registered check
 * is built from a rule description. A new check either has a description or is
 * added here with its reason.
 *
 * - format: about the template format, chant or the application, not a cloud rule.
 * - several: relates several resources in a way a description does not state
 *   without changing the output or without a part made for that one rule:
 *   - WAW059 follows a role's consumers through any number of instance
 *     profiles, scans every string they hold for an ARN of the statement's
 *     services, and prints the declared ARNs it would allow instead.
 *   - WAW063 reports each pair of a Deny and an Allow action attached to a
 *     role, gathered from three kinds of attachment, matched by glob and
 *     resource, deduplicated, and names both policies.
 *   - WAW067 keeps the last association of a subnet and the last default
 *     route of a route table, keyed by the names they refer to, declared or
 *     not, and orders gateways by those names.
 */
const HAND_WRITTEN: Record<string, { format: string[]; several: string[] }> = {
  aws: {
    format: ["COR020", "EXT001", "WAW010", "WAW013", "WAW014", "WAW015", "WAW016", "WAW029", "WAW030", "WAW033", "WAW034", "WAW035", "WAW036", "WAW037", "WAW062", "WAW069", "WAW070", "WAW071"],
    several: ["WAW059", "WAW063", "WAW067"],
  },
  azure: {
    format: ["AZR010", "AZR011", "AZR012", "AZR013", "AZR030"],
    several: [],
  },
  gcp: {
    format: ["WGC103", "WGC106", "WGC111", "WGC112", "WGC113", "WGC201", "WGC401", "WGC402", "WGC403"],
    several: [],
  },
};

const faceIds = (rules: readonly RuleDescription[], face: "cloudformation" | "arm" | "kcc") =>
  rules.flatMap((d) => (d.faces[face] ? [d.faces[face]!.id] : []));

describe("checks built from rule descriptions", () => {
  test.each([
    ["aws", aws, faceIds(awsRules, "cloudformation")],
    ["azure", azure, faceIds(azureRules, "arm")],
    ["gcp", gcp, faceIds(gcpRules, "kcc")],
  ] as const)("%s: every registered check has a description or is listed as hand-written", (lexicon, checks, described) => {
    const registered = checks.map((c) => c.id).sort();
    const hand = [...HAND_WRITTEN[lexicon]!.format, ...HAND_WRITTEN[lexicon]!.several].sort();
    expect(registered.filter((id) => !described.includes(id))).toEqual(hand);
    expect(hand.filter((id) => described.includes(id))).toEqual([]);
  });
});
