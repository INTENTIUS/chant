/** The request and rollout jobs' shell lines, run by `sh` against a command that prints its arguments, and the settings that are refused. */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { assertDeliveryJob, deliveryGitAuthLines, requestLines, rolloutLines, type RolloutJobSettings } from "./ci-delivery-jobs";

const dir = mkdtempSync(join(tmpdir(), "chant-delivery-"));
const bin = join(dir, "acme");
writeFileSync(bin, '#!/bin/sh\nfor a in "$@"; do printf \'<%s>\' "$a"; [ -f "$a" ] && cat "$a"; done\nexit "${ACME_EXIT:-0}"\n');
chmodSync(bin, 0o755);

const sh = (lines: string[], env: Record<string, string>) => {
  const r = spawnSync("sh", ["-c", ["set -eu", ...lines].join("\n")], { encoding: "utf-8", env: { PATH: process.env.PATH!, TMPDIR: dir, ...env } });
  return { code: r.status, out: r.stdout.replace(/<[^>]*\/tmp\.[^>]*>/, "<file>"), err: r.stderr };
};
const rollout: RolloutJobSettings = { product: "acme", schedule: "0 * * * *", continue: [bin, "rollout", "--continue"], start: [bin, "rollout"] };

describe("requestLines", () => {
  const lines = requestLines({ product: "acme", command: [bin, "request"] });
  const asked = { CHANT_REQUEST_TEMPLATE: "acme/bucket/aws", CHANT_REQUEST_NAME: "orders", CHANT_REQUEST_ACTOR: "ana" };

  test("gives the command the values a person typed, each as one argument", () => {
    expect(sh(lines, asked).out).toBe("<request><acme/bucket/aws><--name><orders><--inputs-file><file>{}<--via><form><--requested-by><ana>");
    const inputs = '{"a":"$(id) `id` \'x\'"}';
    const got = sh(lines, { ...asked, CHANT_REQUEST_INPUTS: inputs, CHANT_REQUEST_VERSION: "1.2.0", CHANT_REQUEST_APP: "shop", CHANT_REQUEST_CLAIMED_BY: "bo; id" });
    expect(got.out).toContain(`<file>${inputs}`);
    expect(got.out).toMatch(/<--version><1\.2\.0><--app><shop><--claimed-by><bo; id>$/);
  });

  test("a value that reads as a flag is refused, and the command's failure is the job's", () => {
    expect(sh(lines, { ...asked, CHANT_REQUEST_NAME: "--dry-run" })).toMatchObject({ code: 2, out: "" });
    expect(sh(lines, { ...asked, ACME_EXIT: "1" }).code).toBe(1);
  });
});

describe("rolloutLines", () => {
  const lines = rolloutLines(rollout);

  test("continues every rollout, or starts the one named", () => {
    expect(sh(lines, {})).toMatchObject({ code: 0, out: "<rollout><--continue>" });
    expect(sh(lines, { CHANT_ROLLOUT_PACKAGE: "@acme/net" }).out).toBe("<rollout><@acme/net>");
    expect(sh(lines, { CHANT_ROLLOUT_PACKAGE: "@acme/net", CHANT_ROLLOUT_VERSION: "2.0.0" }).out).toBe("<rollout><@acme/net><2.0.0>");
  });

  test("a rollout that waits passes, and a failed one fails", () => {
    expect(sh(lines, { ACME_EXIT: "3" }).code).toBe(0);
    expect(sh(lines, { ACME_EXIT: "1" }).code).toBe(1);
  });
});

test("git sends the token to the forge's own host alone", () => {
  const show = 'git config --get-urlmatch http.extraheader "$1" || echo none';
  const lines = [...deliveryGitAuthLines("T", "GITHUB_SERVER_URL"), `set -- https://forge.test/acme/infra; ${show}`, `set -- https://other.test/x/y; ${show}`];
  const got = sh(lines, { T: "t0k", GITHUB_SERVER_URL: "https://forge.test/", HOME: dir });
  expect(got.out.trim().split("\n")).toEqual([`AUTHORIZATION: basic ${Buffer.from("x-access-token:t0k").toString("base64")}`, "none"]);
});

test.each([
  [{ product: "Acme; id" }, "not a product's name"],
  [{ tokenEnv: "A-B" }, "not a variable's name"],
  [{ secrets: ["x y"] }, "not a variable's name"],
  [{ start: [] }, "a command is empty"],
  [{ continue: ["acme", "$(id)"] }, "not a plain word"],
  [{ schedule: "hourly" }, "not a five-field cron"],
  [{ gitlabSchedule: { variable: "V", value: 'a" || "' } }, "gitlabSchedule"],
])("refuses %j", (over, why) => {
  expect(() => assertDeliveryJob({ ...rollout, ...over })).toThrow(why);
});
