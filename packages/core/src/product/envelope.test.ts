import { describe, expect, test } from "vitest";
import { CHANT_EXIT } from "../exit-codes";
import { envelope, type EnvelopeNames } from "./envelope";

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

  test("a flat result cannot replace an envelope field, or be a list", () => {
    expect(() => envelope("ci", 0, { status: "written" }, { names: { ...flat, status: "ok" } })).toThrow(/holds status/);
    expect(envelope("ci", 0, { status: "written" }, { names: flat })).toMatchObject({ status: "written" });
    expect(() => envelope("ci", 0, [], { names: flat })).toThrow(/object of fields/);
  });
});
