import { deny, policy, warn } from "../../../plan-policy";

/** Untyped: reads the document as it came in. */
export const tooMany = policy("too-many-changes", (doc) => {
  const changes = (doc as { changes?: unknown[] }).changes ?? [];
  return changes.length > 2 ? deny(`${changes.length} changes, at most 2`) : null;
});

export const anyChange = policy((doc) => [[warn("a change", { resource: "thing.one", rule: "noted" })], (doc as { changes?: unknown[] }).changes?.length ? null : false]);
