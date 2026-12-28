/**
 * What a Pulumi stack's resources are worth to a behaviour engine (#5712),
 * contributed through the plugin's `behaviourKinds`.
 *
 * A node's entity type is the Pulumi type token (`aws:ec2/instance:Instance`)
 * and its props are the inputs the stack export records, in Pulumi's
 * camelCase, so rows are keyed by the token and a size is read from
 * `instanceType`. The rows are the ones the terraform lexicon keeps for the
 * AWS provider (`lexicons/terraform/src/behaviour/kinds.ts`), spelled the way
 * the Pulumi AWS provider spells them.
 *
 * A program can register anything any provider offers. An `aws:` type with no
 * row stays `unknown-type`, which is a missing row; a type of a package in
 * {@link UNMODELLED_PULUMI_PACKAGES} is a substrate nothing here models, named
 * through `notModelledWhen`. A component a program defines itself is claimed
 * by nobody and is `unknown-type`; the resources under it carry the figures.
 */
import type { BehaviourKinds } from "@intentius/chant/behaviour-kinds";

/** Types an engine prices, with the input its size is read from. */
const MAPPED: BehaviourKinds["mapped"] = {
  "aws:ec2/instance:Instance": { kind: "compute", sizeProp: "instanceType", sizeType: "string" },
  "aws:ebs/volume:Volume": { kind: "block-store", sizeProp: "size", sizeType: "number", regionProp: "availabilityZone" },
  "aws:lambda/function:Function": { kind: "serverless", sizeProp: "memorySize", sizeType: "number" },
  "aws:rds/instance:Instance": { kind: "database", sizeProp: "instanceClass", sizeType: "string" },
  /** The cluster carries the rate an engine prices; its instances carry the class. */
  "aws:rds/cluster:Cluster": { kind: "database" },
  "aws:rds/clusterInstance:ClusterInstance": { kind: "database", sizeProp: "instanceClass", sizeType: "string" },
  "aws:dynamodb/table:Table": { kind: "database", sizeProp: "billingMode", sizeType: "string" },
  "aws:elasticache/cluster:Cluster": { kind: "cache", sizeProp: "nodeType", sizeType: "string" },
  "aws:sqs/queue:Queue": { kind: "queue" },
  "aws:sns/topic:Topic": { kind: "queue" },
  "aws:s3/bucket:Bucket": { kind: "object-store" },
  "aws:s3/bucketV2:BucketV2": { kind: "object-store" },
  "aws:lb/loadBalancer:LoadBalancer": { kind: "load-balancer", sizeProp: "loadBalancerType", sizeType: "string" },
  /** The provider's older module name for the same resource. */
  "aws:alb/loadBalancer:LoadBalancer": { kind: "load-balancer", sizeProp: "loadBalancerType", sizeType: "string" },
  "aws:cloudfront/distribution:Distribution": { kind: "cdn" },
  "aws:eks/cluster:Cluster": { kind: "control-plane" },
  /** No size: `instanceTypes` is a list, and this contract's `size` is one string. */
  "aws:eks/nodeGroup:NodeGroup": { kind: "compute" },
  "aws:ecs/service:Service": { kind: "compute" },
};

/** Types that are real and carry no rate, with the reason for each. */
const UNMAPPED: BehaviourKinds["unmapped"] = {
  "aws:iam/role:Role": "a role is a grant, not a resource traffic flows through: no rate, no capacity, no verdict under a lost zone",
  "aws:iam/policy:Policy": "a policy document is a statement about permission; nothing about it saturates or accrues",
  "aws:iam/rolePolicy:RolePolicy": "a policy document attached inline to a role; a statement about permission",
  "aws:iam/rolePolicyAttachment:RolePolicyAttachment": "the attachment of a grant to a role; neither end is priced by it",
  "aws:iam/instanceProfile:InstanceProfile": "a wrapper that hands a role to an instance; the instance carries the figures",
  "aws:s3/bucketPolicy:BucketPolicy": "a bucket policy is a grant on the bucket beside it, and the bucket carries the figures",
  "aws:sqs/queuePolicy:QueuePolicy": "a queue policy is a grant on the queue beside it, and the queue carries the figures",
  "aws:lambda/permission:Permission": "a grant letting one service invoke a function; the function carries the figures",
  "aws:ec2/vpc:Vpc": "a network boundary rather than a node: its contribution to a prediction is the zone membership that reaches the engine as containment coverage",
  "aws:ec2/subnet:Subnet": "a network boundary rather than a node: its contribution to a prediction is the zone membership that reaches the engine as containment coverage",
  "aws:ec2/securityGroup:SecurityGroup": "a filter on edges that already exist, not a thing at either end of one",
  "aws:ec2/securityGroupRule:SecurityGroupRule": "one rule of a filter on edges that already exist; the rule is not a thing at either end of one",
  "aws:vpc/securityGroupIngressRule:SecurityGroupIngressRule": "one rule of a filter on edges that already exist; the rule is not a thing at either end of one",
  "aws:vpc/securityGroupEgressRule:SecurityGroupEgressRule": "one rule of a filter on edges that already exist; the rule is not a thing at either end of one",
  "aws:ec2/routeTable:RouteTable": "routing, which decides where an edge goes and is not itself at either end of one",
  "aws:ec2/route:Route": "routing, which decides where an edge goes and is not itself at either end of one",
  "aws:ec2/routeTableAssociation:RouteTableAssociation": "an association between two boundaries; nothing flows through it that does not already flow through them",
  "aws:ec2/internetGateway:InternetGateway": "a boundary crossing rather than a resource: no rate of its own and no capacity to saturate",
  "aws:rds/subnetGroup:SubnetGroup": "the set of subnets a database may sit in; the database carries the figures",
  "aws:elasticache/subnetGroup:SubnetGroup": "the set of subnets a cache may sit in; the cache carries the figures",
  "aws:ecs/cluster:Cluster": "a namespace for services rather than capacity of its own; the services and their nodes carry the figures",
  "aws:ec2/networkInterface:NetworkInterface": "where an instance's networking lives; the instance carries the figures",
  "aws:cloudwatch/logGroup:LogGroup": "priced by the volume ingested into it, which the declaration does not state and no engine can infer from a graph",
  "aws:wafv2/webAcl:WebAcl": "priced by the requests inspected through it, which the declaration does not state",
  "aws:ec2/natGateway:NatGateway": "priced as an hourly rate plus a per-gigabyte meter on everything that crosses it. The declaration states the first and nothing at all about the second, and no engine kind here models a half-known price",
  "aws:ec2/eip:Eip": "priced only while it is attached to nothing, which is a fact about the running account rather than about the declaration",
  "aws:ecr/repository:Repository": "priced by the gigabytes stored in it, which the declaration does not state",
  "aws:kms/key:Key": "priced per key per month plus a per-request meter the declaration does not state, and neither half is an hourly rate",
  "aws:route53/zone:Zone": "priced per zone per month plus a per-query meter the declaration does not state",
  "aws:route53/record:Record": "a record in a zone priced per query; the zone is where the meter is, and the declaration does not state it",
  "aws:sns/topicSubscription:TopicSubscription": "priced by the notifications delivered through it; the topic is what the graph has an edge to",
  "aws:cloudwatch/eventRule:EventRule": "priced by the events matched, which is a fact about traffic the declaration does not state",
  "aws:ecs/taskDefinition:TaskDefinition": "a template a service runs copies of; the service carries the figures, and pricing both would count the estate twice",
  "aws:lambda/eventSourceMapping:EventSourceMapping": "the wiring between a queue and a function, both of which are priced where they are declared",
  "aws:lb/targetGroup:TargetGroup": "a set of targets behind a load balancer; the load balancer carries the rate",
  "aws:lb/targetGroupAttachment:TargetGroupAttachment": "one target's membership of a target group; the target and the load balancer carry the figures",
  "aws:lb/listener:Listener": "a port on a load balancer; the load balancer carries the rate",
  "aws:lb/listenerRule:ListenerRule": "a routing rule on a listener, and a rule is not a thing at either end of an edge",
  "aws:ec2/launchTemplate:LaunchTemplate": "a template instances are launched from; the instances carry the figures",
  "aws:s3/bucketVersioningV2:BucketVersioningV2": "a setting on the bucket beside it; the bucket carries the figures",
  "aws:s3/bucketVersioning:BucketVersioning": "a setting on the bucket beside it; the bucket carries the figures",
  "aws:s3/bucketPublicAccessBlock:BucketPublicAccessBlock": "a setting on the bucket beside it; the bucket carries the figures",
  "aws:s3/bucketServerSideEncryptionConfigurationV2:BucketServerSideEncryptionConfigurationV2": "a setting on the bucket beside it; the bucket carries the figures",
  "aws:s3/bucketServerSideEncryptionConfiguration:BucketServerSideEncryptionConfiguration": "a setting on the bucket beside it; the bucket carries the figures",
  "aws:s3/bucketLifecycleConfigurationV2:BucketLifecycleConfigurationV2": "a setting on the bucket beside it; the bucket carries the figures",
  "aws:s3/bucketLifecycleConfiguration:BucketLifecycleConfiguration": "a setting on the bucket beside it; the bucket carries the figures",
  "aws:s3/bucketOwnershipControls:BucketOwnershipControls": "a setting on the bucket beside it; the bucket carries the figures",
  "aws:s3/bucketAclV2:BucketAclV2": "a grant on the bucket beside it; the bucket carries the figures",
  "aws:s3/bucketAcl:BucketAcl": "a grant on the bucket beside it; the bucket carries the figures",
};

/**
 * Packages that are a substrate boundary, each named as the substrate.
 * Exported so the coverage page can list them from the table
 * `notModelledWhen` reads.
 */
export const UNMODELLED_PULUMI_PACKAGES: ReadonlyArray<{ prefix: string; substrate: string }> = [
  { prefix: "gcp:", substrate: "Google Cloud (the gcp Pulumi package)" },
  { prefix: "google-native:", substrate: "Google Cloud (the google-native Pulumi package)" },
  { prefix: "azure:", substrate: "Azure (the azure Pulumi package)" },
  { prefix: "azure-native:", substrate: "Azure (the azure-native Pulumi package)" },
  { prefix: "azuread:", substrate: "Azure (the azuread Pulumi package)" },
  { prefix: "aws-native:", substrate: "the aws-native Pulumi package, whose types are CloudFormation's and have no row here" },
  { prefix: "kubernetes:", substrate: "the kubernetes Pulumi package. The Kubernetes rows are the k8s lexicon's own types" },
  { prefix: "awsx:", substrate: "the awsx components, whose child resources are aws: types and carry the figures" },
  { prefix: "eks:", substrate: "the eks components, whose child resources are aws: types and carry the figures" },
  { prefix: "random:", substrate: "the random package, a utility with nothing in any account" },
  { prefix: "tls:", substrate: "the tls package, a utility with nothing in any account" },
  { prefix: "command:", substrate: "the command package, a program run by the deployment" },
  { prefix: "pulumi:", substrate: "Pulumi's own records (a stack, a provider, a stack reference), which hold nothing in any account" },
];

/** This lexicon's answer for the resources of a stack. */
export const pulumiBehaviourKinds: BehaviourKinds = {
  provider: "aws",
  prefixes: ["aws:", ...UNMODELLED_PULUMI_PACKAGES.map((p) => p.prefix)],
  mapped: MAPPED,
  unmapped: UNMAPPED,
  notModelledWhen: (type) => UNMODELLED_PULUMI_PACKAGES.find(({ prefix }) => type.startsWith(prefix))?.substrate,
};
