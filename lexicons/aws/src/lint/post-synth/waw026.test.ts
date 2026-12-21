import { describe, test, expect } from "vitest";
import { createPostSynthContext } from "@intentius/chant-test-utils";
import { waw026, checkSqsEncryption } from "./waw026";

function makeCtx(template: object) {
  return createPostSynthContext({ aws: template });
}

describe("WAW026: SQS Queue Not Encrypted", () => {
  test("check metadata", () => {
    expect(waw026.id).toBe("WAW026");
    expect(waw026.description).toContain("encryption off");
  });

  // #5680: SSE-SQS is on when SqsManagedSseEnabled is not defined, so a queue that sets neither property is encrypted.
  test("no diagnostic for a queue that sets neither property (SSE-SQS by default)", () => {
    const ctx = makeCtx({
      Resources: {
        MyQueue: {
          Type: "AWS::SQS::Queue",
          Properties: { QueueName: "my-queue" },
        },
      },
    });
    expect(checkSqsEncryption(ctx)).toHaveLength(0);
    expect(checkSqsEncryption(makeCtx({ Resources: { Bare: { Type: "AWS::SQS::Queue" } } }))).toHaveLength(0);
  });

  test("flags a queue that turns SSE-SQS off with no KMS key", () => {
    for (const off of [false, "false"]) {
      const ctx = makeCtx({
        Resources: {
          MyQueue: {
            Type: "AWS::SQS::Queue",
            Properties: { QueueName: "my-queue", SqsManagedSseEnabled: off },
          },
        },
      });
      const diags = checkSqsEncryption(ctx);
      expect(diags).toHaveLength(1);
      expect(diags[0].checkId).toBe("WAW026");
      expect(diags[0].entity).toBe("MyQueue");
      expect(diags[0].message).toContain("SqsManagedSseEnabled: false");
    }
  });

  test("no diagnostic when SSE-SQS is off but a KMS key is set; an empty key does not count", () => {
    const queue = (props: object) => checkSqsEncryption(makeCtx({ Resources: { Q: { Type: "AWS::SQS::Queue", Properties: props } } }));
    expect(queue({ SqsManagedSseEnabled: false, KmsMasterKeyId: "alias/aws/sqs" })).toHaveLength(0);
    expect(queue({ SqsManagedSseEnabled: false, KmsMasterKeyId: { Ref: "Key" } })).toHaveLength(0);
    expect(queue({ SqsManagedSseEnabled: false, KmsMasterKeyId: "" })).toHaveLength(1);
  });

  test("skips an intrinsic SqsManagedSseEnabled", () => {
    const ctx = makeCtx({ Resources: { Q: { Type: "AWS::SQS::Queue", Properties: { SqsManagedSseEnabled: { Ref: "Sse" } } } } });
    expect(checkSqsEncryption(ctx)).toHaveLength(0);
  });

  test("no diagnostic with SqsManagedSseEnabled", () => {
    const ctx = makeCtx({
      Resources: {
        MyQueue: {
          Type: "AWS::SQS::Queue",
          Properties: { SqsManagedSseEnabled: true },
        },
      },
    });
    const diags = checkSqsEncryption(ctx);
    expect(diags).toHaveLength(0);
  });

  test("no diagnostic with KmsMasterKeyId", () => {
    const ctx = makeCtx({
      Resources: {
        MyQueue: {
          Type: "AWS::SQS::Queue",
          Properties: { KmsMasterKeyId: "alias/my-key" },
        },
      },
    });
    const diags = checkSqsEncryption(ctx);
    expect(diags).toHaveLength(0);
  });
});
