/**
 * How the Config Connector builder reads an output's documents (#5679): the
 * default trims each document and skips one that does not parse;
 * `documents: "as-written"` parses each untrimmed and stops on one that does
 * not parse, as WGC101 always has.
 */
import { describe, expect, test } from "vitest";
import { makePostSynthCtx } from "@intentius/chant-test-utils";
import { describeRule } from "@intentius/chant/rule-description";
import { configConnectorCheck } from "./described";

const d = describeRule({
  key: "gcp/test-documents",
  cloud: "gcp",
  require: { attr: "on", op: "is_true" },
  faces: {
    kcc: { id: "ZZZ900", description: "d", level: "warning", unknown: "pass", message: (m) => `${m.name} is off`, resources: [{ type: "Thing", attrs: { on: "on" } }] },
  },
});

const trimmed = configConnectorCheck(d, "ZZZ900");
const asWritten = configConnectorCheck(d, "ZZZ900", { documents: "as-written" });
const messages = (check: typeof trimmed, yaml: string) => check(makePostSynthCtx("gcp", yaml)).map((f) => f.message);

describe("configConnectorCheck documents", () => {
  const indented = "  kind: Thing\n  metadata:\n    name: a\n  spec:\n    on: false\n";

  test("both read a plain stream the same way", () => {
    const yaml = "kind: Thing\nmetadata:\n  name: a\nspec:\n  on: false\n---\nkind: Thing\nmetadata:\n  name: b\nspec:\n  on: true\n";
    expect(messages(trimmed, yaml)).toEqual(["a is off"]);
    expect(messages(asWritten, yaml)).toEqual(["a is off"]);
  });

  test("an indented document parses only as written", () => {
    expect(messages(trimmed, indented)).toEqual([]);
    expect(messages(asWritten, indented)).toEqual(["a is off"]);
  });

  test("a document that does not parse is skipped by default and stops the check as written", () => {
    const yaml = "kind: [unclosed\n---\nkind: Thing\nmetadata:\n  name: a\nspec:\n  on: false\n";
    expect(messages(trimmed, yaml)).toEqual(["a is off"]);
    expect(() => messages(asWritten, yaml)).toThrow(/YAML line/);
  });

  test("a JSON scalar document is no resource as written", () => {
    expect(messages(asWritten, '"text"\n---\n5\n---\nnull\n')).toEqual([]);
  });
});
