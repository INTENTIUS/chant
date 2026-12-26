import { describe, expect, it } from "vitest";
import type { OpRuntimeProvider } from "./runtime";
import { findOpRuntime, type RuntimeHostingPlugin } from "./runtime-lookup";

const runtime = (name: string) => ({ name }) as OpRuntimeProvider;
const fly: RuntimeHostingPlugin = { name: "fly", opRuntime: runtime("fly"), opRuntimes: [runtime("sprites")] };
const plain: RuntimeHostingPlugin = { name: "plain" };

function project(...plugins: RuntimeHostingPlugin[]) {
  const asked: string[] = [];
  const load = async (name: string) => { asked.push(name); return plugins.find((p) => p.name === name); };
  return { asked, find: (name: string, loaded: RuntimeHostingPlugin[] = []) => findOpRuntime(name, loaded, plugins.map((p) => p.name), load) };
}

describe("findOpRuntime", () => {
  it("answers a lexicon's own name without loading another", async () => {
    const { asked, find } = project(plain, fly);
    expect(await find("fly")).toEqual({ plugin: fly, runtime: fly.opRuntime });
    expect(asked).toEqual(["fly"]);
  });

  it("finds a runtime a configured or loaded lexicon lists", async () => {
    const { asked, find } = project(plain, fly);
    expect(await find("sprites")).toEqual({ plugin: fly, runtime: fly.opRuntimes![0] });
    asked.length = 0;
    expect((await find("sprites", [fly])).runtime?.name).toBe("sprites");
    expect(asked).toEqual([]);
  });

  it("prefers the lexicon of that name, also when it hosts nothing", async () => {
    const sprites: RuntimeHostingPlugin = { name: "sprites" };
    expect(await project(fly, sprites).find("sprites")).toEqual({ plugin: sprites });
  });

  it("finds nothing for an unknown name, and passes over a lexicon that does not load", async () => {
    expect(await project(plain, fly).find("nope")).toEqual({});
    const load = async (name: string) => { if (name === "broken") throw new Error("no"); return fly; };
    expect((await findOpRuntime<RuntimeHostingPlugin>("sprites", [], ["broken", "fly"], load)).runtime?.name).toBe("sprites");
  });
});
