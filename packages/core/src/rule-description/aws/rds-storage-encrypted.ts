/**
 * An RDS instance or cluster whose storage is not encrypted: WAW021
 * (CloudFormation). Its Terraform counterpart is the hand-written TF033, which
 * also settles replicas, snapshot restores and Aurora members; this
 * description carries the CloudFormation face only.
 */
import { describeRule } from "../../rule-description";

export const rdsStorageEncrypted = describeRule({
  key: "aws/rds-storage-encrypted",
  cloud: "aws",
  types: { storageEncrypted: "bool" },
  require: { attr: "storageEncrypted", op: "equals", value: true },
  faces: {
    cloudformation: {
      id: "WAW021",
      description: "RDS instance or cluster storage is not encrypted — enable encryption at rest",
      level: "error",
      resources: [
        { type: "AWS::RDS::DBInstance", attrs: { storageEncrypted: "StorageEncrypted" } },
        { type: "AWS::RDS::DBCluster", attrs: { storageEncrypted: "StorageEncrypted" } },
      ],
      unknown: "pass",
      message: 'RDS resource "{name}" ({type}) does not have StorageEncrypted: true — enable encryption at rest',
    },
  },
});
