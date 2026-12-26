// Parameter
export { Parameter } from "./parameter";

// Condition (#2068) — the Conditions-section declarable
export { Condition, isCondition, CONDITION_ENTITY_TYPE } from "./condition";
// Mapping — the Mappings-section declarable, read with FindInMap
export { Mapping, isMapping, MAPPING_ENTITY_TYPE } from "./mapping";

// Default Tags
export { defaultTags, isDefaultTags, DEFAULT_TAGS_MARKER } from "./default-tags";
export type { DefaultTags, TagEntry } from "./default-tags";
export { templateTransform, isTemplateTransform, TEMPLATE_TRANSFORM_MARKER } from "./template-transform";
export type { TemplateTransform } from "./template-transform";
export { templateDescription, templateMetadata, isTemplateSection, TEMPLATE_SECTION_MARKER } from "./template-sections";
export type { TemplateSection } from "./template-sections";

// The `aws` config namespace: the profiles `chant run <op> --on aws` runs with.
export { awsConfigSchema, awsProfileSchema, type AwsConfig, type AwsProfile } from "./config";

// Effect receipts (#1835, epic #1703): the aws materialization row
// (`AWS::SSM::Parameter`, plain String, path derived from the ownership
// marker) and the SSM-backed receipt store behind the `effect()` op step.
export {
  EffectReceipt,
  receiptParameterName,
  AWS_EFFECT_RECEIPT_ENTITY_TYPE,
  EFFECT_RECEIPTS_METADATA_KEY,
  RECEIPT_PATH_PREFIX,
  RECEIPT_UNRESOLVED_VALUE_NOTE,
} from "./effect-receipt-row";
export type { AwsEffectReceiptDeclaration } from "./effect-receipt-row";
export { awsReceiptStore, observeReceiptRows, ssmGetParameter, ssmPutParameter } from "./receipt-store";
export type { AwsReceiptStoreOptions, ReceiptRowObservation } from "./receipt-store";

// Typed Op step-builder wrappers (chant #1288 Stage 2) — awsApply/awsDelete/
// flociUp/flociDown with authoring-time types derived from this lexicon's
// own *Args interfaces (see ./op/builders.ts's module doc for why these live
// here rather than in core). Opt-in: `@intentius/chant/op`'s same-named
// exports are core's original untyped builders, unchanged, for
// cloud-agnostic authoring.
export { awsApply, awsDelete, flociUp, flociDown } from "./op/builders";

// Serializer
export { awsSerializer } from "./serializer";

// Nested Stacks
export { nestedStack, isNestedStackInstance, NestedStackOutputRef, isNestedStackOutputRef, NESTED_STACK_MARKER } from "./nested-stack";
export type { NestedStackOptions, NestedStackInstance } from "./nested-stack";

// Re-export core child project, stack output, and lexicon output primitives
export { isChildProject, CHILD_PROJECT_MARKER } from "@intentius/chant/child-project";
export type { ChildProjectInstance } from "@intentius/chant/child-project";
export { stackOutput, isStackOutput, STACK_OUTPUT_MARKER } from "@intentius/chant/stack-output";
export type { StackOutput } from "@intentius/chant/stack-output";
export { output, isLexiconOutput } from "@intentius/chant/lexicon-output";
export type { LexiconOutput } from "@intentius/chant/lexicon-output";

// Plugin
export { awsPlugin } from "./plugin";

// Deep observation (#1015): the Cloud Control reader and the noise rules it
// shares with core's normalization pass.
export {
  observeResourcesDeepAws,
  awsDeepNormalizationHooks,
  hasOwnershipMarker,
  DEEP_READABLE_TYPES,
  AWS_READ_ONLY_NAMES,
  AWS_SERVICE_DEFAULTS,
} from "./deep-observe";

// The native read transport (#1206) — the applier's own transport, pointed at
// CloudFormation Query and Cloud Control. `parseCloudControlResource` used to
// live in ./deep-observe and parsed AWS CLI stdout; the reader no longer speaks
// that wire format, so `parseResourceDescription` (which takes the API's own
// `ResourceDescription` object) replaces it.
export {
  describeStackResources,
  describeStackOutputs,
  describeStackDetail,
  getResource,
  listResources,
  parseResourceDescription,
  resolveEndpointOverride,
  serviceEndpointEnvVar,
  AwsReadError,
  type AwsReadHttp,
  type AwsReadClientOptions,
  type CloudControlDescription,
  type StackResource,
  type StackDetail,
  type AwsCredentials,
  type AwsCredentialResolver,
  type AwsCredentialSource,
} from "./api/read-client";

// SigV4 (#1686). Exported as its own surface because it is deliberately not
// specific to this transport: cedar's AVP client is the next caller, and the
// point of the module is that there is one signer rather than one per lexicon.
export {
  signRequest,
  resolveCredentials,
  EMPTY_PAYLOAD_SHA256,
  type SigV4Request,
} from "./api/signing";

// Intrinsics
export {
  Sub,
  Ref,
  GetAtt,
  If,
  Join,
  Select,
  Split,
  Base64,
  GetAZs,
  Equals,
  And,
  Or,
  Not,
  SubIntrinsic,
  RefIntrinsic,
  GetAttIntrinsic,
  IfIntrinsic,
  JoinIntrinsic,
  SelectIntrinsic,
  SplitIntrinsic,
  Base64Intrinsic,
  GetAZsIntrinsic,
  EqualsIntrinsic,
  AndIntrinsic,
  OrIntrinsic,
  NotIntrinsic,
  FindInMap,
  FindInMapIntrinsic,
  ImportValue,
  ImportValueIntrinsic,
  Cidr,
  CidrIntrinsic,
} from "./intrinsics";
export type { ConditionOperand } from "./intrinsics";

// Pseudo-parameters
export {
  AWS,
  StackName,
  Region,
  AccountId,
  StackId,
  URLSuffix,
  NoValue,
  NotificationARNs,
  Partition,
} from "./pseudo";

// Generated resources — export everything from generated index
// After running `chant generate`, this re-exports all 1000+ resource classes
export * from "./generated/index";

// Spec utilities (for tooling)
export { fetchSchemaZip } from "./spec/fetch";
export type { CFNSchema, SchemaProperty, SchemaDefinition } from "./spec/fetch";
export { parseCFNSchema, cfnShortName, cfnServiceName } from "./spec/parse";
export type { SchemaParseResult, ParsedResource, ParsedProperty, ParsedAttribute, ParsedPropertyType, ParsedEnum, PropertyConstraints } from "./spec/parse";

// Action constants
export { S3Actions, LambdaActions, DynamoDBActions, SQSActions, SNSActions, IAMActions, ECRActions, LogsActions, ECSActions } from "./actions/index";

// Built-in composites
export {
  LambdaFunction, LambdaNode, LambdaPython, NodeLambda, PythonLambda,
  LambdaApi,
  LambdaScheduled, ScheduledLambda,
  LambdaSqs, LambdaEventBridge, LambdaDynamoDB, DynamoDBTable, EcrRepository, LambdaS3, LambdaSns,
  VpcDefault, FargateAlb, AlbShared, FargateService, FARGATE_SERVICE_LIMITS, NlbService, RdsInstance, RdsPostgres,
  EfsWithAccessPoint,
  CodeBuildOpRunner, Ec2InstanceRole, Ec2InstanceBundle, MinimalVpc, EksCluster,
  SolrFargateService,
  MicrovmApp, MICROVM_LIMITS,
  AgentCoreAgent, agentCoreDefaultEndpointArn, AGENTCORE_LIMITS,
  OrganizationRoot, GovernanceFoundation, RegionRestriction, OrganizationTrail,
  StepFunctionsWorkflow,
  MonitoringStack,
  BucketDeployment,
  HostnameEntry, AddressEntry,
} from "./composites/index";
export type {
  LambdaFunctionProps, LambdaApiProps, ScheduledLambdaProps,
  LambdaSqsProps, LambdaEventBridgeProps, LambdaDynamoDBProps, DynamoDBTableProps, DynamoDBKey, DynamoDBCapacity, DynamoDBGlobalSecondaryIndex, EcrRepositoryProps, EcrLifecycleRule, EcrEncryption, LambdaS3Props, LambdaSnsProps,
  VpcDefaultProps, FargateAlbProps, AlbSharedProps, FargateServiceProps, NlbServiceProps, RdsInstanceProps, RdsPostgresProps,
  EfsWithAccessPointProps,
  CodeBuildOpRunnerProps, Ec2InstanceRoleProps, Ec2InstanceBundleProps, Ec2InstanceBundleIngressRule, MinimalVpcProps, EksClusterProps,
  SolrFargateServiceProps,
  MicrovmAppProps, MicrovmAppResult, MicrovmAppBuildConnectorProps, MicrovmMemoryMiB,
  AgentCoreAgentProps, AgentCoreAgentResult,
  OrganizationRootProps, GovernanceFoundationProps, RegionRestrictionProps, OrganizationTrailProps,
  StepFunctionsWorkflowProps,
  MonitoringStackProps, MonitoringMetricSpec,
  BucketDeploymentProps, BucketDeploymentResult,
  HostnameEntryProps, AddressEntryProps, LatencyEntryCheck,
} from "./composites/index";

// Code generation pipeline
export { generate, writeGeneratedFiles } from "./codegen/generate";
export { packageLexicon } from "./codegen/package";
export type { PackageOptions, PackageResult } from "./codegen/package";

// Component/release capabilities — the AWS operational leaves (cfn-deploy,
// emr-*, code-deploy, …) contributed to core's capability-plugin seam. Core
// loads `awsCapabilityPlugin` when a project's chant.config lists this lexicon.
export { awsCapabilityPlugin } from "./components/capability-plugin";

// AWS governance authoring: the desired-state config the AWS cloud
// external governance reconciler applies, and the typed landing-zone authoring layer.
export { landingZoneConfig, regionRestriction, DENY_AUDIT_TAMPER, DENY_LEAVE_ORGANIZATION, FOUNDATION_OUS } from "./governance";
export type {
  AwsGovernanceConfig,
  LandingZoneConfigProps,
  OuConfig,
  ScpConfig,
  AccountConfig,
  IdentityConfig,
  PermissionSetConfig,
  AssignmentConfig,
} from "./governance";
export { AWS_STACK_MEMBER_FLOOR, AWS_STATE_LOCATIONS_FLOOR, AWS_ECS_TASKS_FLOOR } from "./chant-floors";
