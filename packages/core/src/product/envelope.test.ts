import { describe, expect, test } from "vitest";
import { CHANT_EXIT } from "../exit-codes";
import { envelope, PRODUCT_ENVELOPE_NAMES, type EnvelopeNames } from "./envelope";

const nested: EnvelopeNames = { schema: true, status: "ok", exit: "exit", ok: false, results: "nested" };
const flat: EnvelopeNames = { schema: false, status: false, exit: "exitCode", ok: true, results: "flat" };

describe("envelope", () => {
  test("nested: byte for byte the object with results under one field", () => {
    expect(JSON.stringify(envelope("plan", 0, { roots: [] }, { names: nested }))).toBe('{"schema":1,"command":"plan","exit":0,"status":"ok","results":{"roots":[]}}');
    expect(JSON.stringify(envelope("plan", 1, null, { names: nested, error: "no config" }))).toBe('{"schema":1,"command":"plan","exit":1,"status":"failed","results":null,"error":"no config"}');
  });

  test("flat: the result's fields beside ok and exitCode", () => {
    expect(JSON.stringify(envelope("drift", 2, { respond: "issue" }, { names: flat }))).toBe('{"command":"drift","ok":false,"exitCode":2,"respond":"issue"}');
    expect(JSON.stringify(envelope("ci", 1, null, { names: flat, error: "x" }))).toBe('{"command":"ci","ok":false,"exitCode":1,"error":"x"}');
  });

  test("every product's shape: ok, exitCode and status, with exit kept beside exitCode where a product had it", () => {
    expect(JSON.stringify(envelope("plan", 0, { a: 1 }, { names: PRODUCT_ENVELOPE_NAMES }))).toBe('{"schema":1,"command":"plan","ok":true,"exitCode":0,"status":"ok","results":{"a":1}}');
    expect(envelope("plan", 3, { a: 1 }, { names: { ...PRODUCT_ENVELOPE_NAMES, exit: "both" } })).toEqual({ schema: 1, command: "plan", ok: false, exit: 3, exitCode: 3, status: "waiting", results: { a: 1 } });
  });

  test("a command's own status or results stays at the top, and the envelope's goes under run", () => {
    const names: EnvelopeNames = { ...PRODUCT_ENVELOPE_NAMES, results: "both" };
    expect(envelope("drift", 2, { respond: "issue" }, { names })).toEqual({ schema: 1, command: "drift", ok: false, exitCode: 2, status: "drift", results: { respond: "issue" }, respond: "issue" });
    expect(envelope("ci", 0, { status: "written" }, { names })).toEqual({ schema: 1, command: "ci", ok: true, exitCode: 0, status: "written", results: { status: "written" }, run: { status: "ok" } });
    expect(envelope("control import", 1, { results: [1] }, { names })).toEqual({ schema: 1, command: "control import", ok: false, exitCode: 1, status: "failed", results: [1], run: { results: { results: [1] } } });
    expect(envelope("ci", 0, { status: "written" }, { names: { ...flat, status: "ok" } })).toEqual({ command: "ci", ok: true, exitCode: 0, status: "written", run: { status: "ok" } });
    // Nested, a command's own fields never meet the envelope's.
    expect("run" in envelope("ci", 0, { status: "written" }, { names: PRODUCT_ENVELOPE_NAMES })).toBe(false);
  });

  test("every code of the table has a status", () => {
    const words = Array.from({ length: 10 }, (_, code) => envelope("c", code, null, { names: { ...nested, status: "done" } }).status);
    expect(words).toEqual(Object.keys(CHANT_EXIT));
  });

  test("a code outside the table has none", () => {
    expect("status" in envelope("c", 78, null, { names: nested })).toBe(false);
  });

  test("both exit fields while a product moves", () => {
    expect(envelope("c", 3, null, { names: { ...nested, exit: "both" } })).toMatchObject({ exit: 3, exitCode: 3 });
  });

  test("what a command said before it wrote is under notices, and a command that said nothing prints an empty list", () => {
    expect(envelope("init", 0, {}, { names: PRODUCT_ENVELOPE_NAMES, notices: ["a moved"] })).toMatchObject({ notices: ["a moved"], results: {} });
    expect(envelope("init", 0, {}, { names: PRODUCT_ENVELOPE_NAMES, notices: [] }).notices).toEqual([]);
    expect("notices" in envelope("init", 0, {}, { names: PRODUCT_ENVELOPE_NAMES })).toBe(false);
  });

  test("a flat result cannot replace an envelope field, or be a list", () => {
    expect(() => envelope("ci", 0, { command: "x" }, { names: flat })).toThrow(/holds command/);
    expect(() => envelope("ci", 0, { status: "written", run: 1 }, { names: { ...flat, status: "ok" } })).toThrow(/holds run/);
    expect(envelope("ci", 0, { status: "written" }, { names: flat })).toMatchObject({ status: "written" });
    expect(() => envelope("ci", 0, [], { names: flat })).toThrow(/object of fields/);
  });
});
