/**
 * A requester's own approval never counts (#4551), under each name one
 * person has: the bare login a CI job records (`alice`) and the forge
 * principal the approve line and a chat relay record (`gitlab:alice`).
 */
import { describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { withTestDir } from "@intentius/chant-test-utils";
import { requestGate } from "./gated-request";
import { appendGateResolution } from "./gate-ledger";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe" });

async function approvedBy(requester: string, approver: string) {
  let out: Awaited<ReturnType<typeof requestGate>> | undefined;
  await withTestDir(async (cwd) => {
    git(cwd, "init", "-q", "-b", "main");
    git(cwd, "config", "user.email", "t@example.com");
    git(cwd, "config", "user.name", "T");
    git(cwd, "commit", "-q", "--allow-empty", "-m", "init");
    const input = { op: "pulumi-stack-ops", request: { kind: "stack-action", subject: "action:dev:rotate", by: requester, at: "2026-12-26T10:00:00Z", fields: {} }, rules: { mode: "ledger" as const }, cwd };
    const asked = await requestGate(input);
    expect(asked.status).toBe("waiting");
    await appendGateResolution({ op: input.op, gate: input.request.subject, resolvedBy: approver, timestamp: new Date().toISOString(), planDigest: asked.digest }, { cwd });
    out = await requestGate(input);
  });
  return out!;
}

describe("a requester's own approval", () => {
  test.each([["alice", "alice"], ["alice", "Alice"], ["alice", "gitlab:alice"], ["alice", "gitlab@git.acme.com:alice"], ["github:alice", "alice"]])("%s asked, %s approved: refused", async (requester, approver) => {
    expect(await approvedBy(requester, approver)).toMatchObject({ status: "refused", by: approver });
  });

  test("someone else's counts", async () => {
    expect(await approvedBy("alice", "gitlab:bob")).toMatchObject({ status: "approved" });
  });
});
