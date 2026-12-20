/**
 * An audit trail dropped or scoped down: WAW058 (CloudFormation).
 *
 * Per trail, in template order: `IsLogging: false` is a finding, then an
 * organization trail (`IsOrganizationTrail: true`) that is not multi-region.
 * An intrinsic passes. Then, per template, an
 * `AWS::Organizations::Organization` with no `AWS::CloudTrail::Trail` at all
 * is one finding that names no resource.
 */
import { describeRule, type RuleDescription } from "../../rule-description";

const ID = "WAW058";
const DESCRIPTION = "Organization audit trail missing, not logging, or scoped down to a single region";
const TRAIL = "AWS::CloudTrail::Trail";

const singleRegion: RuleDescription = {
  key: "aws/cloudtrail-audit-trail/single-region",
  cloud: "aws",
  when: { attr: "organizationTrail", op: "is_true" },
  require: { attr: "multiRegion", op: "is_true" },
  faces: {
    cloudformation: {
      id: ID,
      description: DESCRIPTION,
      level: "error",
      resources: [{ type: TRAIL, attrs: { organizationTrail: "IsOrganizationTrail", multiRegion: "IsMultiRegionTrail" } }],
      unknown: "pass",
      message: 'Organization trail "{name}" is not multi-region — audit evidence is scoped down to a single region',
    },
  },
};

const noTrail: RuleDescription = {
  key: "aws/cloudtrail-audit-trail/no-trail",
  cloud: "aws",
  when: { some: "organizations" },
  require: { some: "trails" },
  faces: {
    cloudformation: {
      id: ID,
      description: DESCRIPTION,
      level: "error",
      resources: [],
      output: { organizations: { related: ["AWS::Organizations::Organization"], attrs: {} }, trails: { related: [TRAIL], attrs: {} } },
      unknown: "pass",
      message: "Template creates an AWS::Organizations::Organization with no CloudTrail trail — the landing zone has no audit sink",
    },
  },
};

export const cloudtrailAuditTrail = describeRule({
  key: "aws/cloudtrail-audit-trail",
  cloud: "aws",
  require: { not: { attr: "logging", op: "is_false" } },
  faces: {
    cloudformation: {
      id: ID,
      description: DESCRIPTION,
      level: "error",
      resources: [{ type: TRAIL, attrs: { logging: "IsLogging" } }],
      unknown: "pass",
      message: 'Trail "{name}" has IsLogging: false — the audit sink is declared but delivers nothing',
    },
  },
  parts: [singleRegion, noTrail],
});
