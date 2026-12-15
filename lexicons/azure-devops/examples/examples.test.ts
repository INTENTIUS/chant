import { expect } from "vitest";
import { describeAllExamples } from "@intentius/chant-test-utils/example-harness";
import { azureDevOpsSerializer } from "@intentius/chant-lexicon-azure-devops";

describeAllExamples(
  {
    lexicon: "azure-devops",
    serializer: azureDevOpsSerializer,
    outputKey: "azure-devops",
    examplesDir: import.meta.dirname,
  },
  {
    "nightly-drift": {
      checks: async (output) => {
        expect(output).toContain("schedules:\n  - cron: '0 3 * * *'");
        expect(output).toContain("always: true");
        await expect(output).toMatchFileSnapshot("../src/components/__golden__/example-nightly-drift.azure-devops.yml");
      },
    },
  },
);
