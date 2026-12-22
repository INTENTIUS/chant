/** Reading a git remote's URL. No Node import; `./op/activities/gh-host.ts` and `./op/activities/forge-pull-request.ts` export these too. */

/** The host of a git remote URL: `https://host/o/r`, `ssh://git@host:22/o/r`, or `git@host:o/r`. */
export function remoteHost(url: string | undefined): string | undefined {
  const u = url?.trim();
  if (!u) return undefined;
  const scp = /^[^@/\s]+@([^:/\s]+):(?!\/)/.exec(u);
  if (scp) return scp[1].toLowerCase();
  try {
    const parsed = new URL(u);
    // An ssh port is not part of the host gh knows; an http(s) one is.
    return (parsed.protocol === "ssh:" ? parsed.hostname : parsed.host).toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

/** The repository path a git remote URL names: `owner/name`, or `group/sub/name` on GitLab. */
export function remoteRepoPath(url: string | undefined): string | undefined {
  const u = url?.trim();
  if (!u) return undefined;
  const scp = /^[^@/\s]+@[^:/\s]+:(?!\/)(.+)$/.exec(u);
  let path: string;
  if (scp) path = scp[1]!;
  else {
    try {
      path = new URL(u).pathname;
    } catch {
      return undefined;
    }
  }
  const out = path.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/, "");
  return out.includes("/") ? out : undefined;
}
