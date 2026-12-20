/**
 * The text `allUsers` or `allAuthenticatedUsers` on a line of the output:
 * WGC102 (Config Connector).
 *
 * Each line of each output is judged, wherever the text appears: a member
 * list, a comment, a description. A finding names the line.
 */
import { describeRule } from "../../rule-description";

export const publicIamMemberText = describeRule({
  key: "gcp/public-iam-member-text",
  cloud: "gcp",
  each: "lines",
  require: {
    not: { any: [{ attr: "text", op: "contains", value: "allUsers" }, { attr: "text", op: "contains", value: "allAuthenticatedUsers" }] },
  },
  faces: {
    kcc: {
      id: "WGC102",
      description: "allUsers/allAuthenticatedUsers detected in serialized Config Connector YAML",
      level: "warning",
      resources: [],
      output: { lines: { lines: true, attrs: { text: "" } } },
      unknown: "pass",
      entity: "line:{index}",
      message: (m) => {
        const member = String(m.value("text")).includes("allUsers") ? "allUsers" : "allAuthenticatedUsers";
        return `Public IAM member "${member}" found in output (line ${m.index}) — this grants public access`;
      },
    },
  },
});
