import { describe, test, expect, beforeEach } from "vitest";
import { expandComposite, CompositeRegistry, isCompositeInstance } from "@intentius/chant";
import { AttrRef } from "@intentius/chant/attrref";
import { LambdaFunction, LambdaNode, LambdaPython, NodeLambda, PythonLambda } from "./lambda-function";
import { LambdaApi } from "./lambda-api";
import { LambdaScheduled, ScheduledLambda } from "./scheduled-lambda";
import { LambdaSqs } from "./lambda-sqs";
import { LambdaEventBridge } from "./lambda-eventbridge";
import { LambdaDynamoDB } from "./lambda-dynamodb";
import { LambdaS3 } from "./lambda-s3";
import { LambdaSns } from "./lambda-sns";
import { VpcDefault } from "./vpc-default";
import { FargateAlb } from "./fargate-alb";
import { AlbShared } from "./alb-shared";
import { FargateService } from "./fargate-service";
import { NlbService } from "./nlb-service";
import { RdsInstance } from "./rds-instance";
import { CodeBuildOpRunner } from "./codebuild-op-runner";
import { Ec2InstanceRole } from "./ec2-instance-role";
import { Ec2InstanceBundle } from "./ec2-instance-bundle";
import { MinimalVpc } from "./minimal-vpc";
import { StepFunctionsWorkflow } from "./step-functions-workflow";

const baseProps = {
  name: "TestFunc",
  Runtime: "nodejs20.x",
  Handler: "index.handler",
  Code: { ZipFile: "exports.handler = async () => ({statusCode:200})" },
};

describe("LambdaFunction", () => {
  test("returns role and func members", () => {
    const instance = LambdaFunction(baseProps);
    expect(instance.role).toBeDefined();
    expect(instance.func).toBeDefined();
    expect(Object.keys(instance.members)).toEqual(["role", "func"]);
  });

  test("func.Role references role.Arn via AttrRef", () => {
    const instance = LambdaFunction(baseProps);
    const funcProps = (instance.func as any).props;
    expect(funcProps.Role).toBeInstanceOf(AttrRef);
  });

  test("expandComposite produces correct logical names", () => {
    const instance = LambdaFunction(baseProps);
    const expanded = expandComposite("myLambda", instance);
    expect(expanded.has("myLambdaRole")).toBe(true);
    expect(expanded.has("myLambdaFunc")).toBe(true);
    expect(expanded.size).toBe(2);
  });

  test("default timeout is 30", () => {
    const instance = LambdaFunction(baseProps);
    const funcProps = (instance.func as any).props;
    expect(funcProps.Timeout).toBe(30);
  });

  test("VpcConfig auto-attaches VPCAccessExecutionRole", () => {
    const instance = LambdaFunction({
      ...baseProps,
      VpcConfig: { SubnetIds: ["subnet-1"], SecurityGroupIds: ["sg-1"] },
    });
    const roleProps = (instance.role as any).props;
    expect(roleProps.ManagedPolicyArns).toContain(
      "arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole",
    );
  });

  test("without VpcConfig, no VPCAccessExecutionRole", () => {
    const instance = LambdaFunction(baseProps);
    const roleProps = (instance.role as any).props;
    expect(roleProps.ManagedPolicyArns).not.toContain(
      "arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole",
    );
  });

  test("additional ManagedPolicyArns are appended", () => {
    const customArn = "arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess";
    const instance = LambdaFunction({
      ...baseProps,
      ManagedPolicyArns: [customArn],
    });
    const roleProps = (instance.role as any).props;
    expect(roleProps.ManagedPolicyArns).toContain(customArn);
    expect(roleProps.ManagedPolicyArns).toContain(
      "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
    );
  });
});

describe("LambdaNode / LambdaPython presets", () => {
  test("LambdaNode defaults Runtime and Handler", () => {
    const instance = LambdaNode({
      name: "TestNode",
      Code: { ZipFile: "exports.handler = async () => ({})" },
    });
    const funcProps = (instance.func as any).props;
    expect(funcProps.Runtime).toBe("nodejs20.x");
    expect(funcProps.Handler).toBe("index.handler");
  });

  test("LambdaPython defaults Runtime and Handler", () => {
    const instance = LambdaPython({
      name: "TestPython",
      Code: { ZipFile: "def handler(event, context): return {}" },
    });
    const funcProps = (instance.func as any).props;
    expect(funcProps.Runtime).toBe("python3.12");
    expect(funcProps.Handler).toBe("handler.handler");
  });

  test("preset defaults can be overridden", () => {
    const instance = LambdaNode({
      name: "TestOverride",
      Runtime: "nodejs18.x",
      Code: { ZipFile: "" },
    });
    const funcProps = (instance.func as any).props;
    expect(funcProps.Runtime).toBe("nodejs18.x");
  });

  test("deprecated aliases still work", () => {
    expect(NodeLambda).toBe(LambdaNode);
    expect(PythonLambda).toBe(LambdaPython);
  });
});

describe("LambdaApi", () => {
  test("returns role, func, and permission members", () => {
    const instance = LambdaApi(baseProps);
    expect(Object.keys(instance.members)).toEqual(["role", "func", "permission"]);
  });

  test("permission references func.Arn", () => {
    const instance = LambdaApi(baseProps);
    const permProps = (instance.permission as any).props;
    expect(permProps.FunctionName).toBeInstanceOf(AttrRef);
    expect(permProps.Principal).toBe("apigateway.amazonaws.com");
  });

  test("sourceArn is passed through", () => {
    const instance = LambdaApi({
      ...baseProps,
      sourceArn: "arn:aws:execute-api:us-east-1:123:api/*",
    });
    const permProps = (instance.permission as any).props;
    expect(permProps.SourceArn).toBe("arn:aws:execute-api:us-east-1:123:api/*");
  });

  test("expandComposite produces 3 entries", () => {
    const expanded = expandComposite("api", LambdaApi(baseProps));
    expect(expanded.size).toBe(3);
    expect(expanded.has("apiRole")).toBe(true);
    expect(expanded.has("apiFunc")).toBe(true);
    expect(expanded.has("apiPermission")).toBe(true);
  });
});

describe("LambdaScheduled", () => {
  const scheduledProps = { ...baseProps, schedule: "rate(5 minutes)" };

  test("returns role, func, rule, and permission members", () => {
    const instance = LambdaScheduled(scheduledProps);
    expect(Object.keys(instance.members)).toEqual(["role", "func", "rule", "permission"]);
  });

  test("rule has ScheduleExpression and targets func", () => {
    const instance = LambdaScheduled(scheduledProps);
    const ruleProps = (instance.rule as any).props;
    expect(ruleProps.ScheduleExpression).toBe("rate(5 minutes)");
    expect(ruleProps.State).toBe("ENABLED");
    expect(ruleProps.Targets).toHaveLength(1);
  });

  test("enabled: false sets State to DISABLED", () => {
    const instance = LambdaScheduled({ ...scheduledProps, enabled: false });
    const ruleProps = (instance.rule as any).props;
    expect(ruleProps.State).toBe("DISABLED");
  });

  test("permission principal is events.amazonaws.com", () => {
    const instance = LambdaScheduled(scheduledProps);
    const permProps = (instance.permission as any).props;
    expect(permProps.Principal).toBe("events.amazonaws.com");
  });

  test("expandComposite produces 4 entries", () => {
    const expanded = expandComposite("cron", LambdaScheduled(scheduledProps));
    expect(expanded.size).toBe(4);
    expect(expanded.has("cronRole")).toBe(true);
    expect(expanded.has("cronFunc")).toBe(true);
    expect(expanded.has("cronRule")).toBe(true);
    expect(expanded.has("cronPermission")).toBe(true);
  });

  test("deprecated ScheduledLambda alias still works", () => {
    expect(ScheduledLambda).toBe(LambdaScheduled);
  });
});

describe("LambdaSqs", () => {
  test("returns queue, role, func, eventSourceMapping members", () => {
    const instance = LambdaSqs(baseProps);
    expect(Object.keys(instance.members)).toEqual(["queue", "role", "func", "eventSourceMapping"]);
  });

  test("expandComposite produces 4 entries (queue + role + func + eventSourceMapping)", () => {
    const expanded = expandComposite("worker", LambdaSqs(baseProps));
    expect(expanded.has("workerQueue")).toBe(true);
    expect(expanded.has("workerRole")).toBe(true);
    expect(expanded.has("workerFunc")).toBe(true);
    expect(expanded.has("workerEventSourceMapping")).toBe(true);
    expect(expanded.size).toBe(4);
  });
});

describe("LambdaEventBridge", () => {
  test("returns rule, role, func, permission members", () => {
    const instance = LambdaEventBridge({ ...baseProps, schedule: "rate(1 hour)" });
    expect(Object.keys(instance.members)).toEqual(["rule", "role", "func", "permission"]);
  });

  test("supports eventPattern", () => {
    const instance = LambdaEventBridge({
      ...baseProps,
      eventPattern: { source: ["aws.s3"] },
    });
    const ruleProps = (instance.rule as any).props;
    expect(ruleProps.EventPattern).toEqual({ source: ["aws.s3"] });
  });
});

describe("LambdaDynamoDB", () => {
  test("returns table, role, func members", () => {
    const instance = LambdaDynamoDB({ ...baseProps, partitionKey: "pk" });
    expect(Object.keys(instance.members)).toEqual(["table", "role", "func"]);
  });

  test("creates sort key when specified", () => {
    const instance = LambdaDynamoDB({ ...baseProps, partitionKey: "pk", sortKey: "sk" });
    const tableProps = (instance.table as any).props;
    expect(tableProps.AttributeDefinitions).toHaveLength(2);
    expect(tableProps.KeySchema).toHaveLength(2);
  });
});

describe("LambdaS3", () => {
  test("returns bucket, role, func members", () => {
    const instance = LambdaS3(baseProps);
    expect(Object.keys(instance.members)).toEqual(["bucket", "role", "func"]);
  });

  test("bucket has encryption and public access block", () => {
    const instance = LambdaS3(baseProps);
    const bucketProps = (instance.bucket as any).props;
    expect(bucketProps.BucketEncryption).toBeDefined();
    expect(bucketProps.PublicAccessBlockConfiguration).toBeDefined();
  });
});

describe("LambdaSns", () => {
  test("returns topic, role, func, subscription, permission members", () => {
    const instance = LambdaSns(baseProps);
    expect(Object.keys(instance.members)).toEqual(["topic", "role", "func", "subscription", "permission"]);
  });

  test("subscription uses lambda protocol", () => {
    const instance = LambdaSns(baseProps);
    const subProps = (instance.subscription as any).props;
    expect(subProps.Protocol).toBe("lambda");
  });

  test("permission principal is sns.amazonaws.com", () => {
    const instance = LambdaSns(baseProps);
    const permProps = (instance.permission as any).props;
    expect(permProps.Principal).toBe("sns.amazonaws.com");
  });
});

describe("VpcDefault", () => {
  test("returns 17 members", () => {
    const instance = VpcDefault({});
    expect(Object.keys(instance.members)).toHaveLength(17);
  });

  test("has all expected member names", () => {
    const instance = VpcDefault({});
    const names = Object.keys(instance.members);
    expect(names).toContain("vpc");
    expect(names).toContain("igw");
    expect(names).toContain("igwAttachment");
    expect(names).toContain("publicSubnet1");
    expect(names).toContain("publicSubnet2");
    expect(names).toContain("privateSubnet1");
    expect(names).toContain("privateSubnet2");
    expect(names).toContain("publicRouteTable");
    expect(names).toContain("publicRoute");
    expect(names).toContain("publicRta1");
    expect(names).toContain("publicRta2");
    expect(names).toContain("privateRouteTable");
    expect(names).toContain("privateRta1");
    expect(names).toContain("privateRta2");
    expect(names).toContain("natEip");
    expect(names).toContain("natGateway");
    expect(names).toContain("privateRoute");
  });

  test("VPC has DNS enabled", () => {
    const instance = VpcDefault({});
    const vpcProps = (instance.vpc as any).props;
    expect(vpcProps.EnableDnsSupport).toBe(true);
    expect(vpcProps.EnableDnsHostnames).toBe(true);
  });

  test("public subnets have MapPublicIpOnLaunch", () => {
    const instance = VpcDefault({});
    const pub1Props = (instance.publicSubnet1 as any).props;
    const pub2Props = (instance.publicSubnet2 as any).props;
    expect(pub1Props.MapPublicIpOnLaunch).toBe(true);
    expect(pub2Props.MapPublicIpOnLaunch).toBe(true);
  });

  test("vpc.VpcId is wired to subnets", () => {
    const instance = VpcDefault({});
    const sub1Props = (instance.publicSubnet1 as any).props;
    expect(sub1Props.VpcId).toBeInstanceOf(AttrRef);
  });

  test("NAT gateway is present", () => {
    const instance = VpcDefault({});
    expect(instance.natGateway).toBeDefined();
    expect(instance.natEip).toBeDefined();
  });

  test("expandComposite produces 17 entries", () => {
    const expanded = expandComposite("net", VpcDefault({}));
    expect(expanded.size).toBe(17);
    expect(expanded.has("netVpc")).toBe(true);
    expect(expanded.has("netIgw")).toBe(true);
    expect(expanded.has("netNatGateway")).toBe(true);
  });

  test("custom CIDR overrides defaults", () => {
    const instance = VpcDefault({ cidr: "172.16.0.0/16" });
    const vpcProps = (instance.vpc as any).props;
    expect(vpcProps.CidrBlock).toBe("172.16.0.0/16");
  });
});

describe("FargateAlb", () => {
  const fargateProps = {
    image: "nginx:latest",
    vpcId: "vpc-123",
    publicSubnetIds: ["subnet-pub1", "subnet-pub2"],
    privateSubnetIds: ["subnet-priv1", "subnet-priv2"],
  };

  test("returns 11 members", () => {
    const instance = FargateAlb(fargateProps);
    expect(Object.keys(instance.members)).toHaveLength(11);
  });

  test("has all expected member names", () => {
    const instance = FargateAlb(fargateProps);
    const names = Object.keys(instance.members);
    expect(names).toEqual([
      "cluster", "executionRole", "taskRole", "logGroup", "taskDef",
      "albSg", "taskSg", "alb", "targetGroup", "listener", "service",
    ]);
  });

  test("expandComposite produces correct logical names", () => {
    const expanded = expandComposite("web", FargateAlb(fargateProps));
    expect(expanded.has("webCluster")).toBe(true);
    expect(expanded.has("webExecutionRole")).toBe(true);
    expect(expanded.has("webTaskRole")).toBe(true);
    expect(expanded.has("webLogGroup")).toBe(true);
    expect(expanded.has("webTaskDef")).toBe(true);
    expect(expanded.has("webAlbSg")).toBe(true);
    expect(expanded.has("webTaskSg")).toBe(true);
    expect(expanded.has("webAlb")).toBe(true);
    expect(expanded.has("webTargetGroup")).toBe(true);
    expect(expanded.has("webListener")).toBe(true);
    expect(expanded.has("webService")).toBe(true);
  });

  test("execution role has ECR and Logs policies", () => {
    const instance = FargateAlb(fargateProps);
    const roleProps = (instance.executionRole as any).props;
    expect(roleProps.Policies).toHaveLength(1);
    const policyDoc = (roleProps.Policies[0] as any).props.PolicyDocument;
    expect(policyDoc.Statement).toHaveLength(2);
    expect(policyDoc.Statement[0].Action).toContain("ecr:GetAuthorizationToken");
    expect(policyDoc.Statement[1].Action).toContain("logs:CreateLogStream");
  });

  test("task role receives custom policies", () => {
    const { Role_Policy } = require("../generated");
    const customPolicy = new Role_Policy({
      PolicyName: "Custom",
      PolicyDocument: { Version: "2012-10-17", Statement: [] },
    });
    const instance = FargateAlb({ ...fargateProps, Policies: [customPolicy] });
    const roleProps = (instance.taskRole as any).props;
    expect(roleProps.Policies).toHaveLength(1);
  });

  test("task definition has awsvpc and FARGATE", () => {
    const instance = FargateAlb(fargateProps);
    const tdProps = (instance.taskDef as any).props;
    expect(tdProps.NetworkMode).toBe("awsvpc");
    expect(tdProps.RequiresCompatibilities).toEqual(["FARGATE"]);
  });

  test("ALB SG allows ingress on listener port", () => {
    const instance = FargateAlb(fargateProps);
    const sgProps = (instance.albSg as any).props;
    expect(sgProps.SecurityGroupIngress).toHaveLength(1);
    const ingress = (sgProps.SecurityGroupIngress[0] as any).props;
    expect(ingress.FromPort).toBe(80);
    expect(ingress.CidrIp).toBe("0.0.0.0/0");
  });

  test("task SG references ALB SG GroupId", () => {
    const instance = FargateAlb(fargateProps);
    const sgProps = (instance.taskSg as any).props;
    const ingress = (sgProps.SecurityGroupIngress[0] as any).props;
    expect(ingress.SourceSecurityGroupId).toBeInstanceOf(AttrRef);
  });

  test("default container port is 80", () => {
    const instance = FargateAlb(fargateProps);
    const tdProps = (instance.taskDef as any).props;
    const containerDef = (tdProps.ContainerDefinitions[0] as any).props;
    const portMapping = (containerDef.PortMappings[0] as any).props;
    expect(portMapping.ContainerPort).toBe(80);
  });

  test("default desired count is 2", () => {
    const instance = FargateAlb(fargateProps);
    const svcProps = (instance.service as any).props;
    expect(svcProps.DesiredCount).toBe(2);
  });

  test("custom listener port is applied", () => {
    const instance = FargateAlb({ ...fargateProps, listenerPort: 8080 });
    const sgProps = (instance.albSg as any).props;
    const ingress = (sgProps.SecurityGroupIngress[0] as any).props;
    expect(ingress.FromPort).toBe(8080);
    expect(ingress.ToPort).toBe(8080);
  });
});

describe("AlbShared", () => {
  const sharedProps = {
    vpcId: "vpc-123",
    publicSubnetIds: ["subnet-pub1", "subnet-pub2"],
  };

  test("returns 5 members with correct names", () => {
    const instance = AlbShared(sharedProps);
    const names = Object.keys(instance.members);
    expect(names).toEqual(["cluster", "executionRole", "albSg", "alb", "listener"]);
  });

  test("expandComposite produces correct logical names", () => {
    const expanded = expandComposite("shared", AlbShared(sharedProps));
    expect(expanded.has("sharedCluster")).toBe(true);
    expect(expanded.has("sharedExecutionRole")).toBe(true);
    expect(expanded.has("sharedAlbSg")).toBe(true);
    expect(expanded.has("sharedAlb")).toBe(true);
    expect(expanded.has("sharedListener")).toBe(true);
    expect(expanded.size).toBe(5);
  });

  test("listener default action is fixed-response 404", () => {
    const instance = AlbShared(sharedProps);
    const listenerProps = (instance.listener as any).props;
    expect(listenerProps.DefaultActions).toHaveLength(1);
    const action = (listenerProps.DefaultActions[0] as any).props;
    expect(action.Type).toBe("fixed-response");
    const fixedResponse = (action.FixedResponseConfig as any).props;
    expect(fixedResponse.StatusCode).toBe("404");
    expect(fixedResponse.ContentType).toBe("text/plain");
    expect(fixedResponse.MessageBody).toBe("Not Found");
  });

  test("ALB SG allows ingress on listener port (default 80)", () => {
    const instance = AlbShared(sharedProps);
    const sgProps = (instance.albSg as any).props;
    expect(sgProps.SecurityGroupIngress).toHaveLength(1);
    const ingress = (sgProps.SecurityGroupIngress[0] as any).props;
    expect(ingress.FromPort).toBe(80);
    expect(ingress.ToPort).toBe(80);
    expect(ingress.CidrIp).toBe("0.0.0.0/0");
  });

  test("custom listener port is applied", () => {
    const instance = AlbShared({ ...sharedProps, listenerPort: 443 });
    const sgProps = (instance.albSg as any).props;
    const ingress = (sgProps.SecurityGroupIngress[0] as any).props;
    expect(ingress.FromPort).toBe(443);
    expect(ingress.ToPort).toBe(443);
  });

  test("execution role has ECR + Logs policies", () => {
    const instance = AlbShared(sharedProps);
    const roleProps = (instance.executionRole as any).props;
    expect(roleProps.Policies).toHaveLength(1);
    const policyDoc = (roleProps.Policies[0] as any).props.PolicyDocument;
    expect(policyDoc.Statement).toHaveLength(2);
    expect(policyDoc.Statement[0].Action).toContain("ecr:GetAuthorizationToken");
    expect(policyDoc.Statement[1].Action).toContain("logs:CreateLogStream");
  });

  test("HTTPS adds certificate to listener", () => {
    const instance = AlbShared({
      ...sharedProps,
      protocol: "HTTPS",
      certificateArn: "arn:aws:acm:us-east-1:123:certificate/abc",
    });
    const listenerProps = (instance.listener as any).props;
    expect(listenerProps.Protocol).toBe("HTTPS");
    expect(listenerProps.Certificates).toHaveLength(1);
    const cert = (listenerProps.Certificates[0] as any).props;
    expect(cert.CertificateArn).toBe("arn:aws:acm:us-east-1:123:certificate/abc");
  });
});

describe("FargateService", () => {
  const serviceProps = {
    clusterArn: "arn:aws:ecs:us-east-1:123:cluster/my-cluster",
    listenerArn: "arn:aws:elasticloadbalancing:us-east-1:123:listener/app/my-alb/abc/def",
    albSecurityGroupId: "sg-alb123",
    executionRoleArn: "arn:aws:iam::123:role/execution-role",
    image: "nginx:latest",
    priority: 100,
    pathPatterns: ["/api/*"],
    vpcId: "vpc-123",
    privateSubnetIds: ["subnet-priv1", "subnet-priv2"],
  };

  test("returns 7 members with correct names", () => {
    const instance = FargateService(serviceProps);
    const names = Object.keys(instance.members);
    expect(names).toEqual(["taskRole", "logGroup", "taskDef", "taskSg", "targetGroup", "rule", "service"]);
  });

  test("expandComposite produces correct logical names", () => {
    const expanded = expandComposite("api", FargateService(serviceProps));
    expect(expanded.has("apiTaskRole")).toBe(true);
    expect(expanded.has("apiLogGroup")).toBe(true);
    expect(expanded.has("apiTaskDef")).toBe(true);
    expect(expanded.has("apiTaskSg")).toBe(true);
    expect(expanded.has("apiTargetGroup")).toBe(true);
    expect(expanded.has("apiRule")).toBe(true);
    expect(expanded.has("apiService")).toBe(true);
    expect(expanded.size).toBe(7);
  });

  test("ListenerRule has correct priority and path conditions", () => {
    const instance = FargateService(serviceProps);
    const ruleProps = (instance.rule as any).props;
    expect(ruleProps.Priority).toBe(100);
    expect(ruleProps.Conditions).toHaveLength(1);
    const condition = (ruleProps.Conditions[0] as any).props;
    expect(condition.Field).toBe("path-pattern");
    const pathConfig = (condition.PathPatternConfig as any).props;
    expect(pathConfig.Values).toEqual(["/api/*"]);
  });

  test("host-header routing produces HostHeaderConfig condition", () => {
    const instance = FargateService({
      ...serviceProps,
      pathPatterns: undefined,
      hostHeaders: ["api.example.com"],
    });
    const ruleProps = (instance.rule as any).props;
    expect(ruleProps.Conditions).toHaveLength(1);
    const condition = (ruleProps.Conditions[0] as any).props;
    expect(condition.Field).toBe("host-header");
    const hostConfig = (condition.HostHeaderConfig as any).props;
    expect(hostConfig.Values).toEqual(["api.example.com"]);
  });

  test("combined path + host conditions both present", () => {
    const instance = FargateService({
      ...serviceProps,
      hostHeaders: ["api.example.com"],
    });
    const ruleProps = (instance.rule as any).props;
    expect(ruleProps.Conditions).toHaveLength(2);
    const fields = ruleProps.Conditions.map((c: any) => c.props.Field);
    expect(fields).toContain("path-pattern");
    expect(fields).toContain("host-header");
  });

  test("task SG references ALB SG via SourceSecurityGroupId", () => {
    const instance = FargateService(serviceProps);
    const sgProps = (instance.taskSg as any).props;
    const ingress = (sgProps.SecurityGroupIngress[0] as any).props;
    expect(ingress.SourceSecurityGroupId).toBe("sg-alb123");
  });

  test("service has DependsOn on rule", () => {
    const instance = FargateService(serviceProps);
    const serviceAttributes = (instance.service as any).attributes;
    expect(serviceAttributes.DependsOn).toBeDefined();
    expect(serviceAttributes.DependsOn).toContain(instance.rule);
  });

  test("throws if neither pathPatterns nor hostHeaders provided", () => {
    expect(() =>
      FargateService({
        ...serviceProps,
        pathPatterns: undefined,
      }),
    ).toThrow("FargateService requires at least one of pathPatterns or hostHeaders");
  });

  test("throws if priority is out of range", () => {
    expect(() =>
      FargateService({ ...serviceProps, priority: 0 }),
    ).toThrow("FargateService priority must be between 1 and 50000");
    expect(() =>
      FargateService({ ...serviceProps, priority: 50001 }),
    ).toThrow("FargateService priority must be between 1 and 50000");
  });

  test("default values (cpu, memory, containerPort, desiredCount)", () => {
    const instance = FargateService(serviceProps);
    const tdProps = (instance.taskDef as any).props;
    expect(tdProps.Cpu).toBe("256");
    expect(tdProps.Memory).toBe("512");

    const containerDef = (tdProps.ContainerDefinitions[0] as any).props;
    const portMapping = (containerDef.PortMappings[0] as any).props;
    expect(portMapping.ContainerPort).toBe(80);

    const svcProps = (instance.service as any).props;
    expect(svcProps.DesiredCount).toBe(2);
  });
});

describe("NlbService", () => {
  const nlbProps = {
    vpcId: "vpc-123",
    subnetIds: ["subnet-pub1", "subnet-pub2"],
  };

  test("returns 3 members with correct names", () => {
    const instance = NlbService(nlbProps);
    const names = Object.keys(instance.members);
    expect(names).toEqual(["nlb", "targetGroup", "listener"]);
  });

  test("expandComposite produces correct logical names", () => {
    const expanded = expandComposite("app", NlbService(nlbProps));
    expect(expanded.has("appNlb")).toBe(true);
    expect(expanded.has("appTargetGroup")).toBe(true);
    expect(expanded.has("appListener")).toBe(true);
    expect(expanded.size).toBe(3);
  });

  test("NLB has Type network and given subnets", () => {
    const instance = NlbService(nlbProps);
    const nlbResourceProps = (instance.nlb as any).props;
    expect(nlbResourceProps.Type).toBe("network");
    expect(nlbResourceProps.Scheme).toBe("internet-facing");
    expect(nlbResourceProps.Subnets).toEqual(["subnet-pub1", "subnet-pub2"]);
  });

  test("no security group is created", () => {
    const instance = NlbService(nlbProps);
    expect(Object.keys(instance.members)).not.toContain("albSg");
    expect(Object.keys(instance.members)).not.toContain("nlbSg");
  });

  test("defaults: TCP protocol, port 80, ip target type", () => {
    const instance = NlbService(nlbProps);
    const tgProps = (instance.targetGroup as any).props;
    expect(tgProps.Protocol).toBe("TCP");
    expect(tgProps.Port).toBe(80);
    expect(tgProps.TargetType).toBe("ip");
    expect(tgProps.HealthCheckProtocol).toBe("TCP");

    const listenerProps = (instance.listener as any).props;
    expect(listenerProps.Protocol).toBe("TCP");
    expect(listenerProps.Port).toBe(80);
  });

  test("targetPort defaults to listenerPort but can be overridden", () => {
    const instance = NlbService({ ...nlbProps, listenerPort: 443, targetPort: 8443 });
    const tgProps = (instance.targetGroup as any).props;
    expect(tgProps.Port).toBe(8443);
    const listenerProps = (instance.listener as any).props;
    expect(listenerProps.Port).toBe(443);
  });

  test("listener forwards to the target group", () => {
    const instance = NlbService(nlbProps);
    const listenerProps = (instance.listener as any).props;
    expect(listenerProps.DefaultActions).toHaveLength(1);
    const action = (listenerProps.DefaultActions[0] as any).props;
    expect(action.Type).toBe("forward");
  });

  test("static targets are registered on the target group", () => {
    const instance = NlbService({
      ...nlbProps,
      targetType: "instance",
      targets: [{ id: "i-0123456789abcdef0", port: 8080 }],
    });
    const tgProps = (instance.targetGroup as any).props;
    expect(tgProps.TargetType).toBe("instance");
    expect(tgProps.Targets).toHaveLength(1);
    const target = (tgProps.Targets[0] as any).props;
    expect(target.Id).toBe("i-0123456789abcdef0");
    expect(target.Port).toBe(8080);
  });

  test("internal scheme is respected", () => {
    const instance = NlbService({ ...nlbProps, scheme: "internal" });
    const nlbResourceProps = (instance.nlb as any).props;
    expect(nlbResourceProps.Scheme).toBe("internal");
  });

  test("TLS protocol adds certificate to listener", () => {
    const instance = NlbService({
      ...nlbProps,
      protocol: "TLS",
      certificateArn: "arn:aws:acm:us-east-1:123:certificate/abc",
    });
    const listenerProps = (instance.listener as any).props;
    expect(listenerProps.Protocol).toBe("TLS");
    expect(listenerProps.Certificates).toHaveLength(1);
    const cert = (listenerProps.Certificates[0] as any).props;
    expect(cert.CertificateArn).toBe("arn:aws:acm:us-east-1:123:certificate/abc");

    const tgProps = (instance.targetGroup as any).props;
    expect(tgProps.Protocol).toBe("TLS");
  });

  test("throws when protocol is TLS without a certificateArn", () => {
    expect(() =>
      NlbService({ ...nlbProps, protocol: "TLS" }),
    ).toThrow("NlbService requires certificateArn when protocol is TLS");
  });
});

describe("RdsInstance", () => {
  const rdsProps = {
    vpcId: "vpc-123",
    subnetIds: ["subnet-1", "subnet-2"],
    masterPassword: "secret",
  };

  test("returns subnetGroup, sg, db members", () => {
    const instance = RdsInstance(rdsProps);
    const names = Object.keys(instance.members);
    expect(names).toContain("subnetGroup");
    expect(names).toContain("sg");
    expect(names).toContain("db");
    expect(names).toHaveLength(3);
  });

  test("expandComposite produces correct logical names", () => {
    const expanded = expandComposite("myDb", RdsInstance(rdsProps));
    expect(expanded.has("myDbSubnetGroup")).toBe(true);
    expect(expanded.has("myDbSg")).toBe(true);
    expect(expanded.has("myDbDb")).toBe(true);
    expect(expanded.size).toBe(3);
  });

  test("with parameterGroupFamily, also returns parameterGroup", () => {
    const instance = RdsInstance({
      ...rdsProps,
      parameterGroupFamily: "postgres16",
      parameters: { shared_preload_libraries: "pg_stat_statements" },
    });
    const names = Object.keys(instance.members);
    expect(names).toContain("parameterGroup");
    expect(names).toHaveLength(4);
  });

  test("expandComposite with parameterGroup produces 4 entries", () => {
    const expanded = expandComposite("pg", RdsInstance({
      ...rdsProps,
      parameterGroupFamily: "postgres16",
    }));
    expect(expanded.has("pgSubnetGroup")).toBe(true);
    expect(expanded.has("pgSg")).toBe(true);
    expect(expanded.has("pgDb")).toBe(true);
    expect(expanded.has("pgParameterGroup")).toBe(true);
    expect(expanded.size).toBe(4);
  });

  test("ingress from SG produces SourceSecurityGroupId rule", () => {
    const instance = RdsInstance({
      ...rdsProps,
      ingressSourceSG: "sg-app123",
    });
    const sgProps = (instance.sg as any).props;
    expect(sgProps.SecurityGroupIngress).toHaveLength(1);
    const ingress = (sgProps.SecurityGroupIngress[0] as any).props;
    expect(ingress.SourceSecurityGroupId).toBe("sg-app123");
    expect(ingress.FromPort).toBe(5432);
    expect(ingress.ToPort).toBe(5432);
  });

  test("ingress from CIDR produces CidrIp rule", () => {
    const instance = RdsInstance({
      ...rdsProps,
      ingressCidr: "10.0.0.0/16",
    });
    const sgProps = (instance.sg as any).props;
    expect(sgProps.SecurityGroupIngress).toHaveLength(1);
    const ingress = (sgProps.SecurityGroupIngress[0] as any).props;
    expect(ingress.CidrIp).toBe("10.0.0.0/16");
    expect(ingress.FromPort).toBe(5432);
  });

  test("no ingress when neither SG nor CIDR provided", () => {
    const instance = RdsInstance(rdsProps);
    const sgProps = (instance.sg as any).props;
    expect(sgProps.SecurityGroupIngress).toBeUndefined();
  });

  test("default engine is postgres with correct defaults", () => {
    const instance = RdsInstance(rdsProps);
    const dbProps = (instance.db as any).props;
    expect(dbProps.Engine).toBe("postgres");
    expect(dbProps.EngineVersion).toBe("16.6");
    expect(dbProps.DBInstanceClass).toBe("db.t4g.micro");
    expect(dbProps.AllocatedStorage).toBe("20");
    expect(dbProps.StorageType).toBe("gp3");
    expect(dbProps.StorageEncrypted).toBe(true);
    expect(dbProps.MultiAZ).toBe(false);
    expect(dbProps.BackupRetentionPeriod).toBe(7);
    expect(dbProps.CopyTagsToSnapshot).toBe(true);
    expect(dbProps.AutoMinorVersionUpgrade).toBe(true);
    expect(dbProps.PubliclyAccessible).toBe(false);
    expect(dbProps.DeletionProtection).toBe(false);
    expect(dbProps.MasterUsername).toBe("postgres");
  });

  test("engine: mysql uses mysql-specific defaults", () => {
    const instance = RdsInstance({
      ...rdsProps,
      engine: "mysql",
      ingressCidr: "10.0.0.0/16",
    });
    const dbProps = (instance.db as any).props;
    expect(dbProps.Engine).toBe("mysql");
    expect(dbProps.EngineVersion).toBe("8.0.40");
    expect(dbProps.MasterUsername).toBe("admin");
    expect(dbProps.Port).toBe("3306");
    const ingress = ((instance.sg as any).props.SecurityGroupIngress[0] as any).props;
    expect(ingress.FromPort).toBe(3306);
    expect(ingress.ToPort).toBe(3306);
  });

  test("engine: mariadb uses mariadb-specific defaults", () => {
    const instance = RdsInstance({
      ...rdsProps,
      engine: "mariadb",
    });
    const dbProps = (instance.db as any).props;
    expect(dbProps.Engine).toBe("mariadb");
    expect(dbProps.EngineVersion).toBe("11.4.3");
    expect(dbProps.MasterUsername).toBe("admin");
    expect(dbProps.Port).toBe("3306");
  });

  test("custom port is applied to SG and DB", () => {
    const instance = RdsInstance({
      ...rdsProps,
      port: 3306,
      ingressCidr: "10.0.0.0/8",
    });
    const dbProps = (instance.db as any).props;
    expect(dbProps.Port).toBe("3306");
    const ingress = ((instance.sg as any).props.SecurityGroupIngress[0] as any).props;
    expect(ingress.FromPort).toBe(3306);
    expect(ingress.ToPort).toBe(3306);
  });

  test("db references subnet group and security group", () => {
    const instance = RdsInstance(rdsProps);
    const dbProps = (instance.db as any).props;
    // Subnet group is passed as a resource instance (serializer resolves to { Ref: ... })
    expect(dbProps.DBSubnetGroupName).toBe(instance.subnetGroup);
    expect(dbProps.VPCSecurityGroups).toHaveLength(1);
    expect(dbProps.VPCSecurityGroups[0]).toBeInstanceOf(AttrRef);
  });
});

describe("per-member defaults", () => {
  test("LambdaFunction: role defaults add extra ManagedPolicyArns", () => {
    const instance = LambdaFunction({
      ...baseProps,
      defaults: {
        role: { ManagedPolicyArns: ["arn:aws:iam::aws:policy/Extra"] },
      },
    });
    const roleProps = (instance.role as any).props;
    // Arrays concatenate: base [BasicExecution] + override [Extra]
    expect(roleProps.ManagedPolicyArns).toContain(
      "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole",
    );
    expect(roleProps.ManagedPolicyArns).toContain("arn:aws:iam::aws:policy/Extra");
  });

  test("LambdaFunction: func defaults override Timeout", () => {
    const instance = LambdaFunction({
      ...baseProps,
      defaults: { func: { Timeout: 120 } },
    });
    const funcProps = (instance.func as any).props;
    expect(funcProps.Timeout).toBe(120);
  });

  test("LambdaApi: permission defaults are applied", () => {
    const instance = LambdaApi({
      ...baseProps,
      defaults: {
        permission: { Action: "lambda:InvokeFunction" },
      },
    });
    const permProps = (instance.permission as any).props;
    expect(permProps.Action).toBe("lambda:InvokeFunction");
  });

  test("LambdaSqs: queue defaults are applied", () => {
    const instance = LambdaSqs({
      ...baseProps,
      defaults: {
        queue: { VisibilityTimeout: 60 },
      },
    });
    const queueProps = (instance.queue as any).props;
    expect(queueProps.VisibilityTimeout).toBe(60);
  });

  test("VpcDefault: vpc defaults are applied", () => {
    const instance = VpcDefault({
      defaults: {
        vpc: { EnableDnsHostnames: false },
      },
    });
    const vpcProps = (instance.vpc as any).props;
    // Scalar override wins
    expect(vpcProps.EnableDnsHostnames).toBe(false);
    expect(vpcProps.EnableDnsSupport).toBe(true);
  });

  test("RdsInstance: db defaults are applied", () => {
    const instance = RdsInstance({
      vpcId: "vpc-123",
      subnetIds: ["subnet-1", "subnet-2"],
      masterPassword: "secret",
      defaults: {
        db: { DeletionProtection: true },
      },
    });
    const dbProps = (instance.db as any).props;
    expect(dbProps.DeletionProtection).toBe(true);
  });

  test("defaults with no overrides leaves behavior unchanged", () => {
    const withoutDefaults = LambdaFunction(baseProps);
    const withDefaults = LambdaFunction({ ...baseProps, defaults: {} });
    const funcPropsA = (withoutDefaults.func as any).props;
    const funcPropsB = (withDefaults.func as any).props;
    expect(funcPropsA.FunctionName).toBe(funcPropsB.FunctionName);
    expect(funcPropsA.Timeout).toBe(funcPropsB.Timeout);
  });
});

describe("CodeBuildOpRunner", () => {
  test("is a project with no source that logs to its own group", () => {
    const { project, role, logGroup } = CodeBuildOpRunner({ name: "acme-ops" }) as any;
    expect(project.props).toMatchObject({ Name: "acme-ops", TimeoutInMinutes: 60 });
    expect(project.props.Source.props.Type).toBe("NO_SOURCE");
    expect(project.props.LogsConfig.props.CloudWatchLogs.props).toEqual({ Status: "ENABLED", GroupName: logGroup });
    expect(role.props.AssumeRolePolicyDocument.Statement[0].Principal.Service).toBe("codebuild.amazonaws.com");
    expect(role.props.Policies[0].props.PolicyDocument.Statement).toHaveLength(1);
  });

  test("lets the role read the secrets it is given and nothing more", () => {
    const { role } = CodeBuildOpRunner({ name: "acme-ops", secretArns: ["arn:secret"], parameterArns: ["arn:parameter"] }) as any;
    expect(role.props.Policies[0].props.PolicyDocument.Statement.slice(1)).toEqual([
      { Effect: "Allow", Action: ["secretsmanager:GetSecretValue"], Resource: ["arn:secret"] },
      { Effect: "Allow", Action: ["ssm:GetParameters"], Resource: ["arn:parameter"] },
    ]);
  });
});

describe("Ec2InstanceRole", () => {
  test("returns role and instanceProfile members", () => {
    const instance = Ec2InstanceRole({});
    expect(instance.role).toBeDefined();
    expect(instance.instanceProfile).toBeDefined();
    expect(Object.keys(instance.members)).toEqual(["role", "instanceProfile"]);
  });

  test("role has EC2 trust policy", () => {
    const instance = Ec2InstanceRole({});
    const roleProps = (instance.role as any).props;
    expect(roleProps.AssumeRolePolicyDocument.Statement[0].Principal.Service).toBe("ec2.amazonaws.com");
  });

  test("ManagedPolicyArns are passed through", () => {
    const arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore";
    const instance = Ec2InstanceRole({ ManagedPolicyArns: [arn] });
    const roleProps = (instance.role as any).props;
    expect(roleProps.ManagedPolicyArns).toContain(arn);
  });

  test("expandComposite produces 2 entries", () => {
    const expanded = expandComposite("myRole", Ec2InstanceRole({}));
    expect(expanded.size).toBe(2);
    expect(expanded.has("myRoleRole")).toBe(true);
    expect(expanded.has("myRoleInstanceProfile")).toBe(true);
  });
});

describe("Ec2InstanceBundle", () => {
  const instanceProps = {
    imageId: "ami-0abcdef1234567890",
    vpcId: "vpc-123",
    subnetId: "subnet-456",
  };

  test("returns role, instanceProfile, sg, instance members", () => {
    const instance = Ec2InstanceBundle(instanceProps);
    expect(Object.keys(instance.members)).toEqual(["role", "instanceProfile", "sg", "instance"]);
  });

  test("expandComposite produces correct logical names", () => {
    const expanded = expandComposite("web", Ec2InstanceBundle(instanceProps));
    expect(expanded.has("webRole")).toBe(true);
    expect(expanded.has("webInstanceProfile")).toBe(true);
    expect(expanded.has("webSg")).toBe(true);
    expect(expanded.has("webInstance")).toBe(true);
    expect(expanded.size).toBe(4);
  });

  test("role has EC2 trust policy", () => {
    const instance = Ec2InstanceBundle(instanceProps);
    const roleProps = (instance.role as any).props;
    expect(roleProps.AssumeRolePolicyDocument.Statement[0].Principal.Service).toBe("ec2.amazonaws.com");
  });

  test("instanceProfile references the role", () => {
    const instance = Ec2InstanceBundle(instanceProps);
    const profileProps = (instance.instanceProfile as any).props;
    expect(profileProps.Roles).toHaveLength(1);
  });

  test("ManagedPolicyArns and Policies pass through to the role", () => {
    const arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore";
    const instance = Ec2InstanceBundle({
      ...instanceProps,
      ManagedPolicyArns: [arn],
      Policies: [{ PolicyName: "extra", PolicyDocument: { Version: "2012-10-17", Statement: [] } }],
    });
    const roleProps = (instance.role as any).props;
    expect(roleProps.ManagedPolicyArns).toContain(arn);
    expect(roleProps.Policies).toHaveLength(1);
  });

  test("instance wires ImageId, InstanceType default, subnet, SG, and instance profile", () => {
    const instance = Ec2InstanceBundle(instanceProps);
    const instanceProps_ = (instance.instance as any).props;
    expect(instanceProps_.ImageId).toBe("ami-0abcdef1234567890");
    expect(instanceProps_.InstanceType).toBe("t3.micro");
    expect(instanceProps_.SubnetId).toBe("subnet-456");
    expect(instanceProps_.SecurityGroupIds).toHaveLength(1);
    expect(instanceProps_.IamInstanceProfile).toBeDefined();
  });

  test("custom instanceType is respected", () => {
    const instance = Ec2InstanceBundle({ ...instanceProps, instanceType: "m5.large" });
    expect((instance.instance as any).props.InstanceType).toBe("m5.large");
  });

  test("keyName is passed through when provided", () => {
    const instance = Ec2InstanceBundle({ ...instanceProps, keyName: "my-key" });
    expect((instance.instance as any).props.KeyName).toBe("my-key");
  });

  test("keyName is omitted by default", () => {
    const instance = Ec2InstanceBundle(instanceProps);
    expect((instance.instance as any).props.KeyName).toBeUndefined();
  });

  test("userData is wrapped in Fn::Base64", () => {
    const instance = Ec2InstanceBundle({ ...instanceProps, userData: "#!/bin/bash\necho hi" });
    const userData = (instance.instance as any).props.UserData;
    expect(JSON.stringify(userData)).toContain("Fn::Base64");
  });

  test("no ingress rules by default", () => {
    const instance = Ec2InstanceBundle(instanceProps);
    expect((instance.sg as any).props.SecurityGroupIngress).toBeUndefined();
  });

  test("ingress with cidr produces a CidrIp rule", () => {
    const instance = Ec2InstanceBundle({
      ...instanceProps,
      ingress: [{ fromPort: 22, cidr: "10.0.0.0/16", description: "ssh" }],
    });
    const rules = (instance.sg as any).props.SecurityGroupIngress;
    expect(rules).toHaveLength(1);
    const rule = (rules[0] as any).props;
    expect(rule.CidrIp).toBe("10.0.0.0/16");
    expect(rule.FromPort).toBe(22);
    expect(rule.ToPort).toBe(22);
    expect(rule.IpProtocol).toBe("tcp");
    expect(rule.Description).toBe("ssh");
  });

  test("ingress with sourceSecurityGroupId produces a SG-sourced rule", () => {
    const instance = Ec2InstanceBundle({
      ...instanceProps,
      ingress: [{ fromPort: 80, toPort: 8080, sourceSecurityGroupId: "sg-abc123" }],
    });
    const rule = ((instance.sg as any).props.SecurityGroupIngress[0] as any).props;
    expect(rule.SourceSecurityGroupId).toBe("sg-abc123");
    expect(rule.FromPort).toBe(80);
    expect(rule.ToPort).toBe(8080);
  });

  test("ingress with cidrIpv6 produces an IPv6 rule", () => {
    const instance = Ec2InstanceBundle({
      ...instanceProps,
      ingress: [{ fromPort: 443, cidrIpv6: "::/0" }],
    });
    const rule = ((instance.sg as any).props.SecurityGroupIngress[0] as any).props;
    expect(rule.CidrIpv6).toBe("::/0");
  });

  test("ingress rule with no source throws", () => {
    expect(() =>
      Ec2InstanceBundle({ ...instanceProps, ingress: [{ fromPort: 22 }] }),
    ).toThrow(/needs one of cidr, cidrIpv6, or sourceSecurityGroupId/);
  });

  test("multiple ingress rules are all applied", () => {
    const instance = Ec2InstanceBundle({
      ...instanceProps,
      ingress: [
        { fromPort: 22, cidr: "10.0.0.0/16" },
        { fromPort: 443, cidr: "0.0.0.0/0" },
      ],
    });
    expect((instance.sg as any).props.SecurityGroupIngress).toHaveLength(2);
  });
});

describe("MinimalVpc", () => {
  test("returns 8 members", () => {
    const instance = MinimalVpc({});
    expect(Object.keys(instance.members)).toEqual([
      "vpc", "subnet", "igw", "igwAttachment", "routeTable", "defaultRoute", "subnetRta", "securityGroup",
    ]);
  });

  test("subnet uses Select/GetAZs for AZ (not a plain string)", () => {
    const instance = MinimalVpc({});
    const subnetProps = (instance.subnet as any).props;
    expect(typeof subnetProps.AvailabilityZone).not.toBe("string");
  });

  test("vpc cidr defaults to 10.0.0.0/24", () => {
    const instance = MinimalVpc({});
    const vpcProps = (instance.vpc as any).props;
    expect(vpcProps.CidrBlock).toBe("10.0.0.0/24");
  });

  test("custom cidr is respected", () => {
    const instance = MinimalVpc({ cidr: "192.168.0.0/16", subnetCidr: "192.168.1.0/24" });
    const vpcProps = (instance.vpc as any).props;
    const subnetProps = (instance.subnet as any).props;
    expect(vpcProps.CidrBlock).toBe("192.168.0.0/16");
    expect(subnetProps.CidrBlock).toBe("192.168.1.0/24");
  });

  test("expandComposite produces 8 entries", () => {
    const expanded = expandComposite("net", MinimalVpc({}));
    expect(expanded.size).toBe(8);
  });
});

describe("StepFunctionsWorkflow", () => {
  const passDefinition = { StartAt: "Hello", States: { Hello: { Type: "Pass", End: true } } };

  test("returns role, logGroup, stateMachine members", () => {
    const instance = StepFunctionsWorkflow({ definition: passDefinition });
    expect(Object.keys(instance.members)).toEqual(["role", "logGroup", "stateMachine"]);
  });

  test("role has states.amazonaws.com trust policy", () => {
    const instance = StepFunctionsWorkflow({ definition: passDefinition });
    const roleProps = (instance.role as any).props;
    expect(roleProps.AssumeRolePolicyDocument.Statement[0].Principal.Service).toBe("states.amazonaws.com");
  });

  test("role always carries the log-delivery policy", () => {
    const instance = StepFunctionsWorkflow({ definition: passDefinition });
    const roleProps = (instance.role as any).props;
    const names = roleProps.Policies.map((p: any) => p.props.PolicyName);
    expect(names).toContain("StepFunctionsLogDelivery");
  });

  test("lambdaFunctionArns grants InvokeFunction on those ARNs", () => {
    const instance = StepFunctionsWorkflow({
      definition: passDefinition,
      lambdaFunctionArns: ["arn:aws:lambda:us-east-1:123456789012:function:worker"],
    });
    const roleProps = (instance.role as any).props;
    const invokePolicy = roleProps.Policies.find((p: any) => p.props.PolicyName === "InvokeLambdaTasks");
    expect(invokePolicy).toBeDefined();
    expect(invokePolicy.props.PolicyDocument.Statement[0].Resource).toEqual([
      "arn:aws:lambda:us-east-1:123456789012:function:worker",
    ]);
  });

  test("without lambdaFunctionArns, no InvokeLambdaTasks policy", () => {
    const instance = StepFunctionsWorkflow({ definition: passDefinition });
    const roleProps = (instance.role as any).props;
    const names = roleProps.Policies.map((p: any) => p.props.PolicyName);
    expect(names).not.toContain("InvokeLambdaTasks");
  });

  test("stateMachine carries the definition object as Definition (not a string)", () => {
    const instance = StepFunctionsWorkflow({ definition: passDefinition });
    const smProps = (instance.stateMachine as any).props;
    expect(smProps.Definition).toEqual(passDefinition);
    expect(smProps.DefinitionString).toBeUndefined();
  });

  test("stateMachine references role.Arn and defaults to STANDARD", () => {
    const instance = StepFunctionsWorkflow({ definition: passDefinition });
    const smProps = (instance.stateMachine as any).props;
    expect(smProps.RoleArn).toBeInstanceOf(AttrRef);
    expect(smProps.StateMachineType).toBe("STANDARD");
  });

  test("logGroup defaults to 14-day retention, overridable", () => {
    const defaultInstance = StepFunctionsWorkflow({ definition: passDefinition });
    expect((defaultInstance.logGroup as any).props.RetentionInDays).toBe(14);

    const overridden = StepFunctionsWorkflow({ definition: passDefinition, logRetentionDays: 30 });
    expect((overridden.logGroup as any).props.RetentionInDays).toBe(30);
  });

  test("LoggingConfiguration wires the log group and defaults level to ALL", () => {
    const instance = StepFunctionsWorkflow({ definition: passDefinition });
    const smProps = (instance.stateMachine as any).props;
    const loggingProps = (smProps.LoggingConfiguration as any).props;
    expect(loggingProps.Level).toBe("ALL");
    const destProps = (loggingProps.Destinations[0] as any).props;
    const cwProps = (destProps.CloudWatchLogsLogGroup as any).props;
    expect(cwProps.LogGroupArn).toBeInstanceOf(AttrRef);
  });

  test("expandComposite produces 3 entries", () => {
    const expanded = expandComposite("workflow", StepFunctionsWorkflow({ definition: passDefinition }));
    expect(expanded.has("workflowRole")).toBe(true);
    expect(expanded.has("workflowLogGroup")).toBe(true);
    expect(expanded.has("workflowStateMachine")).toBe(true);
    expect(expanded.size).toBe(3);
  });
});
