import type { ChantConfig } from "@intentius/chant/config";
import "@intentius/chant-lexicon-fly";

export default {
  lexicons: ["fly"],
  fly: {
    profiles: {
      local: {
        app: "machine-tutorial",
        // This computer reaches the local Fly emulator here.
        apiUrl: "http://127.0.0.1:4280",
        // The machine reaches the Git server by its name on the app's network.
        repo: "git://git/project.git",
      },
    },
    defaultProfile: "local",
  },
} satisfies ChantConfig;
