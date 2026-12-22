/**
 * The check of a quorum's shape, apart from the judging in `./gate-quorum.ts`,
 * which verifies seals with `node:crypto`. The `gate()` builder runs this
 * check, so an Op file also evaluates in a browser (../browser-project).
 * `./gate-quorum.ts` re-exports everything here.
 */

/** How deep `all` and `any` groups nest (#5354): a group in a group in a group, and no further. */
export const QUORUM_MAX_DEPTH = 3;

/** A rule or group's name (#5354): lowercase letters, digits, `-` and `_`. */
export const QUORUM_NAME = /^[a-z0-9][a-z0-9_-]*$/;

/**
 * Everything wrong with a quorum, one line each. `where` names it
 * (`approval.quorum`). With `notAuthor: false`, a rule naming `notAuthor` is
 * refused, since that caller has no author to judge by. Without `proven:
 * true`, a rule naming `proven` is refused (#5349): an Op waves spec's
 * `approvals.quorum` reads it. Without `combine: true`, a group (`all`,
 * `any`) and a `name` are refused (#5354): an Op waves spec's
 * `approvals.quorum` and a pipeline stage's gate read them.
 */
export function quorumProblems(value: unknown, where: string, opts: { notAuthor: boolean; proven?: boolean; combine?: boolean }): string[] {
  const list = Array.isArray(value) ? value : [value];
  const problems: string[] = [];
  if (Array.isArray(value) && value.length === 0) problems.push(`\`${where}\` must name at least one rule`);
  const names = new Set<string>();
  const nameProblem = (q: Record<string, unknown>, at: string): void => {
    if (q.name === undefined) return;
    if (!opts.combine) return;
    if (typeof q.name !== "string" || !QUORUM_NAME.test(q.name)) problems.push(`\`${at}.name\` must be lowercase letters, digits, - and _`);
    else if (names.has(q.name)) problems.push(`\`${at}.name\` is ${JSON.stringify(q.name)}, which another rule of the gate already names`);
    else names.add(q.name);
  };
  const node = (rule: unknown, at: string, depth: number): void => {
    if (typeof rule !== "object" || rule === null || Array.isArray(rule)) {
      problems.push(`\`${at}\` must be an object`);
      return;
    }
    const q = rule as Record<string, unknown>;
    if (opts.combine && ("all" in q || "any" in q)) {
      nameProblem(q, at);
      if ("all" in q && "any" in q) problems.push(`\`${at}\` names both all and any; a group is one of them`);
      const kind = "all" in q ? "all" : "any";
      const kids = q[kind];
      if (depth >= QUORUM_MAX_DEPTH) problems.push(`\`${at}\` nests groups deeper than ${QUORUM_MAX_DEPTH}; all and any nest up to ${QUORUM_MAX_DEPTH} groups deep`);
      else if (!Array.isArray(kids) || kids.length === 0) problems.push(`\`${at}.${kind}\` must list at least one rule`);
      else kids.forEach((k, i) => node(k, `${at}.${kind}[${i}]`, depth + 1));
      for (const key of Object.keys(q)) if (key !== "name" && key !== "all" && key !== "any") problems.push(`\`${at}.${key}\` is not read on a group; a group takes name and one of all or any`);
      return;
    }
    if (typeof q.count !== "number" || !Number.isInteger(q.count) || q.count < 1) problems.push(`\`${at}.count\` must be an integer of at least 1`);
    if (q.roles !== undefined && (!Array.isArray(q.roles) || q.roles.length === 0 || q.roles.some((r) => typeof r !== "string" || r === ""))) {
      problems.push(`\`${at}.roles\` must be a non-empty list of role names`);
    }
    if (q.targets !== undefined && (!Array.isArray(q.targets) || q.targets.length === 0 || q.targets.some((t) => typeof t !== "string" || t === ""))) {
      problems.push(`\`${at}.targets\` must be a non-empty list of globs`);
    }
    if (q.notAuthor !== undefined && typeof q.notAuthor !== "boolean") problems.push(`\`${at}.notAuthor\` must be true or false`);
    if (q.notAuthor === true && !opts.notAuthor) {
      problems.push(`\`${at}.notAuthor\` is not read here: an Op gate has no author to judge by. An Op waves spec's \`approvals.quorum\` reads it from the merged pull request`);
    }
    if (q.proven !== undefined && typeof q.proven !== "boolean") problems.push(`\`${at}.proven\` must be true or false`);
    if (q.proven !== undefined && opts.proven !== true) {
      problems.push(`\`${at}.proven\` is not read here. An Op waves spec's \`approvals.quorum\` reads it`);
    }
    nameProblem(q, at);
    const known = new Set(["targets", "count", "roles", "notAuthor", ...(opts.proven ? ["proven"] : []), ...(opts.combine ? ["name"] : [])]);
    const fields = [...known];
    const words = `${fields.slice(0, -1).join(", ")} or ${fields[fields.length - 1]}`;
    for (const key of Object.keys(q)) if (!known.has(key) && key !== "proven") problems.push(`\`${at}.${key}\` is not a quorum field; use ${words}${opts.combine ? ", or a group of all or any" : ""}`);
  };
  list.forEach((rule, i) => node(rule, Array.isArray(value) ? `${where}[${i}]` : where, 0));
  return problems;
}
