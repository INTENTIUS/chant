import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "./posix-path";

const samples = [
  "",
  ".",
  "..",
  "/",
  "//",
  "//a/b",
  "/a//b",
  "a///b//",
  "a",
  "a/",
  "./a",
  "../a",
  "a/b/../c",
  "a/./b",
  "a//b",
  "/a",
  "/a/",
  "/a/b",
  "/a/b/",
  "/a/../b",
  "/a/b/../../..",
  "/../a",
  "a/../..",
  "../../x/y",
  ".../a",
  "a/..b/c",
  "/a/b/c/d",
  "/a/bc",
  "/ab/c",
  "modules/cdn",
  "../shared",
];

describe("posix-path", () => {
  it("normalize, isAbsolute, dirname and basename match node:path posix", () => {
    for (const p of samples) {
      expect(normalize(p), p).toBe(posix.normalize(p));
      expect(isAbsolute(p), p).toBe(posix.isAbsolute(p));
      expect(dirname(p), p).toBe(posix.dirname(p));
      expect(basename(p), p).toBe(posix.basename(p));
    }
  });

  it("join, resolve and relative match node:path posix on every pair", () => {
    for (const a of samples) {
      for (const b of samples) {
        expect(join(a, b), `join ${a} ${b}`).toBe(posix.join(a, b));
        expect(resolve(a, b), `resolve ${a} ${b}`).toBe(posix.resolve(a, b));
        expect(relative(a, b), `relative ${a} ${b}`).toBe(posix.relative(a, b));
      }
    }
    expect(join()).toBe(posix.join());
    expect(resolve()).toBe(posix.resolve());
    expect(resolve("/x", "y", "/z", "w")).toBe(posix.resolve("/x", "y", "/z", "w"));
  });
});
