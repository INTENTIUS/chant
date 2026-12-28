import { Op, phase, shell } from "@intentius/chant/op";

export default Op({
  name: "note",
  overview: "Write one note",
  phases: [phase("Write", [shell("node tool.mjs apply hello")])],
});
