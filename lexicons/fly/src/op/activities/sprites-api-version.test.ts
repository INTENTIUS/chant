import { describe, test, expect } from "vitest";
import {
  isUnsupportedOnSprites2,
  ndjsonError,
  resolveSpritesApiVersion,
  spritesApiVersionFor,
} from "./sprites-api-version";
import { SPRITES_CONTRACT } from "./sprites-contract";
import { spriteCreateBody, spritesRequestHeaders } from "./sprites";
import { execPath, listArgv, parseListing, removeArgv } from "./sprite-fs";

const S2 = { SPRITES_API_VERSION: "2026-12-01" };

describe("the version a call names (#5721)", () => {
  test("defaults to the earlier API, takes the override, refuses another value", () => {
    expect(resolveSpritesApiVersion({})).toBe("2026-01-09");
    expect(resolveSpritesApiVersion(S2)).toBe("2026-12-01");
    expect(() => resolveSpritesApiVersion({ SPRITES_API_VERSION: "2" })).toThrow(/use 2026-01-09 or 2026-12-01/);
  });

  test("every contract endpoint names a version; the earlier-shape ones keep it under the override", () => {
    for (const e of SPRITES_CONTRACT) {
      const url = `https://api.sprites.dev${e.path.replace(/\{[^}]+\}/g, "x")}`;
      expect(spritesApiVersionFor(url, {}), url).toBe("2026-01-09");
      expect(spritesApiVersionFor(url, S2), url).toBe(e.sprites2 === "earlier" ? "2026-01-09" : "2026-12-01");
    }
  });

  test("a sprite named services is not the services endpoint", () => {
    expect(spritesApiVersionFor("http://h/v1/sprites/services/exec?cmd=x", S2)).toBe("2026-12-01");
  });

  test("a sprite's own URL gets no version header", () => {
    expect(spritesApiVersionFor("https://box-abc.sprites.app/health", S2)).toBeUndefined();
    expect(spritesRequestHeaders("https://box-abc.sprites.app/", "t")).toEqual({ authorization: "Bearer t" });
  });
});

describe("isUnsupportedOnSprites2", () => {
  const body = (code: string): string => JSON.stringify({ error: "x", code });
  test("only the 409 with the code", () => {
    expect(isUnsupportedOnSprites2({ status: 409, text: body("unsupported_on_sprites_2") })).toBe(true);
    expect(isUnsupportedOnSprites2({ status: 409, text: body("already_exists") })).toBe(false);
    expect(isUnsupportedOnSprites2({ status: 404, text: body("unsupported_on_sprites_2") })).toBe(false);
    expect(isUnsupportedOnSprites2({ status: 409, text: "conflict" })).toBe(false);
    expect(isUnsupportedOnSprites2({ status: 409, text: "null" })).toBe(false);
  });
});

describe("ndjsonError", () => {
  test("reads the top-level and the nested error shapes, and ignores other events", () => {
    expect(ndjsonError('{"type":"info","data":"  ID: v1"}\n{"type":"complete","data":"done"}\n')).toBeUndefined();
    expect(ndjsonError('{"type":"info"}\n{"type":"error","code":"storage_busy","error":"retry"}')).toBe("storage_busy: retry");
    expect(ndjsonError('{"type":"error","error":{"code":"ephemeral_disk","message":"no checkpoints"}}')).toBe(
      "ephemeral_disk: no checkpoints",
    );
    expect(ndjsonError('{"type":"error"}')).toBe('{"type":"error"}');
  });
});

describe("spriteCreateBody per version", () => {
  test("the Sprites 2 API takes the image as config.image_url, and no size or policy", () => {
    expect(spriteCreateBody({ name: "s", image: "a:1" })).toEqual({ name: "s", image: "a:1" });
    expect(spriteCreateBody({ name: "s", image: "a:1" }, "2026-12-01")).toEqual({ name: "s", config: { image_url: "a:1" } });
    expect(spriteCreateBody({ name: "s" }, "2026-12-01")).toEqual({ name: "s" });
    expect(() => spriteCreateBody({ name: "s", size: "big" }, "2026-12-01")).toThrow(/takes no size/);
  });
});

describe("file commands", () => {
  test("execPath resolves against workingDir and shields a leading dash", () => {
    expect(execPath("/a b", "/w")).toBe("/a b");
    expect(execPath("x", "/w/")).toBe("/w/x");
    expect(execPath("-rf")).toBe("./-rf");
  });
  test("removeArgv", () => {
    expect(removeArgv("/x")).toEqual(["rm", "-f", "/x"]);
    expect(removeArgv("/x", { recursive: true, asRoot: true }).slice(-3)).toEqual(["rm", "-rf", "/x"]);
  });
  test("parseListing keeps odd names and refuses output that is not a listing", () => {
    expect(parseListing("dir\t\tsub\0file\t3\ta\tb\nc\0")).toEqual([
      { name: "sub", type: "dir" },
      { name: "a\tb\nc", type: "file", size: 3 },
    ]);
    expect(parseListing("")).toEqual([]);
    // A scripted interpreter echoes a command it does not know and exits 0.
    expect(() => parseListing(listArgv("/x").join(" "))).toThrow(/not a listing/);
    expect(() => parseListing("junk\0")).toThrow(/not a listing/);
  });
});
