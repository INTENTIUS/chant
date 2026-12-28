import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { terraformPlugin } from "./plugin";
import { terraformWorkspaceStackReads } from "./workspace-stack-reads";

function workspace(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "chant-tf-reads-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const backend = (key: string) => `terraform {\n  backend "s3" {\n    bucket = "state"\n    key    = "${key}"\n    region = "us-east-1"\n  }\n}\n`;
const remote = (name: string, key: string) => `data "terraform_remote_state" "${name}" {\n  backend = "s3"\n  config = {\n    bucket = "state"\n    key    = "${key}"\n  }\n}\n`;
const member = (name: string, kind = "terraform") => ({ name, dir: name, kind });

describe("terraform workspaceStackReads", () => {
  test("a remote state read lines up with the member whose backend keeps it, one read per output", async () => {
    const root = workspace({
      "network/main.tf": backend("network.tfstate"),
      "app/main.tf": `${backend("app.tfstate")}${remote("net", "network.tfstate")}locals {\n  vpc = data.terraform_remote_state.net.outputs.vpc_id\n  ids = data.terraform_remote_state.net.outputs["subnet_ids"]\n  # data.terraform_remote_state.net.outputs.commented\n}\n`,
    });
    const answer = await terraformPlugin.workspaceStackReads!({ root, members: [member("app"), member("network")] });
    expect(answer!.reads).toEqual([
      { reader: "app", upstream: "network", output: "subnet_ids" },
      { reader: "app", upstream: "network", output: "vpc_id" },
    ]);
    expect(answer!.stacks.find((s) => s.member === "network")).toEqual({ member: "network", id: "terraform:state", kind: "terraform:state", attrs: { state: "state/network.tfstate" } });
  });

  test("a state no member keeps is external, and an address written as an expression is left out", () => {
    const root = workspace({ "app/main.tf": `${remote("dns", "dns.tfstate")}${remote("env", "${var.env}.tfstate")}` });
    expect(terraformWorkspaceStackReads({ root, members: [member("app")] })!.reads).toEqual([{ reader: "app", external: "state/dns.tfstate" }]);
  });

  test("a choudoufu member reads another's estate by name", () => {
    const live = (estate: string) => `terraform {\n  live {\n    estate = "${estate}"\n  }\n}\n`;
    const root = workspace({
      "network/main.tf": live("net"),
      "app/main.tf": `${live("app")}data "terraform_estate_outputs" "net" {\n  estate = "net"\n}\noutput "v" {\n  value = data.terraform_estate_outputs.net.outputs.vpc_id\n}\n`,
    });
    const answer = terraformWorkspaceStackReads({ root, members: [member("network", "choudoufu"), member("app", "choudoufu")] })!;
    expect(answer.reads).toEqual([{ reader: "app", upstream: "network", output: "vpc_id" }]);
    expect(answer.stacks[0].attrs).toEqual({ estate: "net" });
  });

  test("a workspace with no Terraform member gets no answer", () => {
    expect(terraformWorkspaceStackReads({ root: "/x", members: [member("app", "pulumi")] })).toBeUndefined();
  });
});
