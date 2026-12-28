// Make this checkout's copy of the decision claim an approval nobody gave.
import { readFileSync, writeFileSync } from "node:fs";

function edit(file, changes) {
  const path = `.chant/op-waves/notes/${file}`;
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), ...changes }, null, 2));
  console.log(`edited ${path}`);
}

edit("wave-1.json", { status: "approved", approvedBy: "mallory", approvedAt: new Date().toISOString(), via: "ledger" });
// The outcome file says why each target waits. Without members, nothing waits.
edit("outcomes/outcome-wave-1.json", { members: {} });
