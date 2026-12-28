// Stands in for an infrastructure tool. The branch `state` stands in for the live infrastructure.
//   node tool.mjs plan <target> <plan file>   write the digest of the target's plan
//   node tool.mjs apply <target>              write out/<target>.txt
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";

const [verb, target, planFile] = process.argv.slice(2);

if (verb === "plan") {
  const [state] = execFileSync("git", ["ls-remote", "origin", "refs/heads/state"], { encoding: "utf8" }).split("\t");
  if (!state) throw new Error("origin has no branch named state");
  const digest = createHash("sha256").update(`write ${target} over ${state}`).digest("hex");
  writeFileSync(planFile, JSON.stringify({ planDigest: `sha256:${digest}`, destructive: false, empty: false }));
} else {
  mkdirSync("out", { recursive: true });
  writeFileSync(`out/${target}.txt`, `${target}\n`);
  console.log(`${target}: wrote out/${target}.txt on ${process.env.FLY_MACHINE_ID ?? "this computer"}`);
}
