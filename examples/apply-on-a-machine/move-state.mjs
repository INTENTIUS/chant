// Push a new commit to the branch `state`, as if someone changed the live infrastructure by hand. This checkout stays at its commit.
import { execFileSync } from "node:child_process";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

git("fetch", "--quiet", "origin", "state");
const commit = git("commit-tree", "FETCH_HEAD^{tree}", "-p", "FETCH_HEAD", "-m", "the live state moved");
git("push", "--quiet", "origin", `${commit}:refs/heads/state`);
console.log(`state is now ${commit.slice(0, 12)}`);
