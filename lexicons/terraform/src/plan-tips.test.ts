import { describe, expect, test } from "vitest";
import type { ChangeSetEntry } from "@intentius/chant/change-set";
import { parseTerraformAddress, terraformChangeSetPart } from "./change-set";
import { terraformPlanTips, terraformTipsDetail } from "./plan-tips";
import { terraformPlugin } from "./plugin";

const change = (address: string, actions: string[], extra: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => {
  const { module, type, name, index } = parseTerraformAddress(address);
  return {
    address,
    ...(module ? { module_address: module } : {}),
    mode: "managed",
    type,
    name,
    ...(index !== undefined ? { index } : {}),
    change: { actions, before: actions.includes("delete") || actions[0] === "update" ? {} : null, after: actions[0] === "delete" && actions.length === 1 ? null : {}, after_unknown: {}, ...extra },
    ...more,
  };
};
const entries = (...changes: unknown[]): ChangeSetEntry[] =>
  terraformChangeSetPart({ member: "network", plan: { format_version: "1.2", planned_values: {}, resource_changes: changes } }).entries;

describe("terraform plan tips", () => {
  test("a delete and a create of one type and name is a rename without a moved block", () => {
    const tips = terraformPlanTips(
      entries(
        change("aws_s3_bucket.assets", ["delete"]),
        change("module.site.aws_s3_bucket.assets", ["create"]),
        change("aws_instance.web[0]", ["delete"]),
        change('aws_instance.web["a"]', ["create"]),
        change("aws_sqs_queue.jobs", ["delete"]),
        change("aws_sqs_queue.jobs_v2", ["create"]),
      ),
    );
    expect(tips.map((t) => [t.address, t.created])).toEqual([
      ["aws_s3_bucket.assets", "module.site.aws_s3_bucket.assets"],
      ["aws_instance.web[0]", 'aws_instance.web["a"]'],
      ["aws_sqs_queue.jobs", "aws_sqs_queue.jobs_v2"],
    ]);
  });

  test("another type, or a name that only starts alike, is no rename; the same name wins over a longer one", () => {
    expect(terraformPlanTips(entries(change("aws_iam_role.app", ["delete"]), change("aws_iam_policy.app", ["create"]), change("aws_iam_role.apple", ["create"])))).toEqual([]);
    const tips = terraformPlanTips(
      entries(change("aws_iam_role.app", ["delete"]), change("aws_iam_role.app_v2", ["create"]), change("module.m.aws_iam_role.app", ["create"])),
    );
    expect(tips.map((t) => t.created)).toEqual(["module.m.aws_iam_role.app"]);
  });

  test("a replacement forced by a name argument", () => {
    const bucket = change("aws_s3_bucket.assets", ["delete", "create"], { before: { bucket: "a" }, after: { bucket: "b" }, replace_paths: [["bucket"]] });
    const subnet = change("aws_subnet.a", ["delete", "create"], { before: { cidr_block: "a" }, after: { cidr_block: "b" }, replace_paths: [["cidr_block"]] });
    expect(terraformPlanTips(entries(bucket, subnet))).toEqual([{ id: "replace-on-name", member: "network", address: "aws_s3_bucket.assets", type: "aws_s3_bucket", arguments: ["bucket"] }]);
  });

  test("the note's section carries the fix, for the plan stage and this member only", async () => {
    const changeSet = { entries: entries(change("aws_s3_bucket.assets", ["delete"]), change("aws_s3_bucket.assets_v2", ["create"])) };
    const detail = terraformTipsDetail({ member: "network", changeSet, noun: "root" })!;
    expect(detail.title).toBe("Tips for root `network` (1)");
    expect(detail.lines[2]).toContain("add a `moved` block from `aws_s3_bucket.assets` to `aws_s3_bucket.assets_v2`");
    expect(terraformTipsDetail({ member: "other", changeSet })).toBeUndefined();
    const hook = (stage: string) => terraformPlugin.prNoteDetail!({ member: "network", changeSet, stage } as never);
    expect((await hook("plan"))?.lines).toEqual(detail.lines);
    expect(await hook("apply")).toBeUndefined();
  });
});
