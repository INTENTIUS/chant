import { describe, expect, test } from "vitest";
import { orderTargetWaves, type OrderedTarget, type WaveOrderInput } from "./wave-order";

const t = (target: string): OrderedTarget => (target.includes("/") ? { target, environment: target.split("/")[0]! } : { target });
const after = (reader: string, upstream: string) => ({ reader, upstream });
const order = (names: string[], edges: WaveOrderInput<OrderedTarget>["edges"] = [], options: Partial<WaveOrderInput<OrderedTarget>> = {}) => {
  const r = orderTargetWaves({ targets: names.map(t), edges, ...options });
  return { ...r, waves: r.waves.map((w) => [w.name, ...w.targets.map((x) => x.target)]) };
};

describe("the order of a product's waves", () => {
  test("is the environment, then dependency inside each", () => {
    expect(order(["prod/app", "prod/net", "dev/app", "dev/net", "staging/net"], [after("prod/app", "prod/net"), after("dev/app", "dev/net")]).waves).toEqual([
      ["dev", "dev/net"],
      ["dev-2", "dev/app"],
      ["staging", "staging/net"],
      ["prod", "prod/net"],
      ["prod-2", "prod/app"],
    ]);
  });

  test("an environment the usual order does not know comes before prod, and the config's own order wins", () => {
    expect(order(["prod/a", "eu/a", "staging/a"]).waves.map((w) => w[0])).toEqual(["staging", "eu", "prod"]);
    expect(order(["prod/a", "eu/a", "staging/a"], [], { environments: ["eu", "prod"] }).waves.map((w) => w[0])).toEqual(["eu", "prod", "staging"]);
  });

  test("a target of no environment applies first, and with none at all the waves are the dependency's", () => {
    expect(order(["dev/app", "network"], [after("dev/app", "network")]).waves).toEqual([["wave-1", "network"], ["dev", "dev/app"]]);
    expect(order(["app", "net", "dns"], [after("app", "net")]).waves).toEqual([["wave-1", "net", "dns"], ["wave-2", "app"]]);
  });

  test("a target that reads a later environment moves to it, and so does one that reads the moved target", () => {
    const r = order(["dev/app", "dev/web", "prod/dns"], [after("dev/app", "prod/dns"), after("dev/web", "dev/app")]);
    expect(r.waves).toEqual([["prod", "prod/dns"], ["prod-2", "dev/app"], ["prod-3", "dev/web"]]);
    expect(r.moved.map((m) => [m.target, m.from, m.to, m.because])).toEqual([["dev/app", "dev", "prod", "prod/dns"], ["dev/web", "dev", "prod", "dev/app"]]);
    expect(r.unmet).toEqual([]);
  });

  test("the canary applies first, and what it cannot wait for is said", () => {
    const r = order(["dev/app", "dev/net", "prod/app"], [after("dev/app", "dev/net")], { canary: ["dev/app"] });
    expect(r.waves).toEqual([["canary", "dev/app"], ["dev", "dev/net"], ["prod", "prod/app"]]);
    expect(r.unmet).toEqual([{ reader: "dev/app", upstream: "dev/net", why: "dev/app is a canary, which applies before dev/net" }]);
  });

  test("a cycle is named and every target still has a wave", () => {
    const r = order(["dev/a", "dev/b"], [after("dev/a", "dev/b"), after("dev/b", "dev/a")]);
    expect(r.unmet).toHaveLength(1);
    expect(r.waves.flatMap((w) => w.slice(1)).sort()).toEqual(["dev/a", "dev/b"]);
  });

  test("by dependency, the environments are not read", () => {
    expect(order(["prod/net", "dev/app", "dev/net"], [after("dev/app", "dev/net")], { by: "dependency" }).waves).toEqual([["wave-1", "prod/net", "dev/net"], ["wave-2", "dev/app"]]);
  });
});
