// @ts-nocheck
// Written by scripts/workspace-validators.ts from declaration.schema.json and
// workspace-kinds.schema.json. Do not edit; run npx tsx scripts/workspace-validators.ts
import * as func0Module from "ajv/dist/runtime/equal.js";
import * as func3Module from "ajv/dist/runtime/ucs2length.js";

export const validateDeclaration = validate20;
const schema31 = {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://intentius.io/chant/schemas/workspace/declaration/v1/chant.workspace.schema.json","title":"chant.workspace.json","type":"object","required":["name","schema","members"],"properties":{"$schema":{"type":"string"},"$comment":{"type":"string"},"name":{"$ref":"#/$defs/name"},"schema":{"const":1},"minReader":{"$ref":"#/$defs/version"},"scope":{"enum":["repo","org"]},"members":{"type":"array","items":{"$ref":"#/$defs/entry"}},"pins":{"type":"array","items":{"$ref":"#/$defs/pin"}},"quorum":{"type":"integer","minimum":0},"records":{"type":"array","items":{"$ref":"#/$defs/recordKind"}},"hosts":{"type":"array","items":{"$ref":"#/$defs/host"}},"diagrams":{"type":"array","items":{"$ref":"#/$defs/diagram"}},"checks":{"type":"object","propertyNames":{"pattern":"^WSP[0-9]{3}$"},"additionalProperties":{"$ref":"#/$defs/severity"}},"changes":{"type":"object","additionalProperties":false,"properties":{"severity":{"enum":["off","warn","fail"]},"ignore":{"type":"array","items":{"$ref":"#/$defs/fileGlob"}}}},"writeScope":{"type":"object","propertyNames":{"$ref":"#/$defs/className"},"additionalProperties":{"$ref":"#/$defs/classScope"},"properties":{"human":{"$ref":"#/$defs/classScope"},"agent":{"$ref":"#/$defs/agentScope"},"runner":{"$ref":"#/$defs/classScope"},"service":{"$ref":"#/$defs/classScope"}}},"agents":{"type":"array","items":{"$ref":"#/$defs/agent"}},"identity":{"type":"object","additionalProperties":false,"properties":{"attribution":{"enum":["any","identified"]},"gates":{"type":"object","propertyNames":{"type":"string","minLength":1},"additionalProperties":{"type":"object","additionalProperties":false,"properties":{"class":{"$ref":"#/$defs/className"},"quorum":{"oneOf":[{"$ref":"#/$defs/gateQuorumRule"},{"type":"array","minItems":1,"items":{"$ref":"#/$defs/gateQuorumRule"}}]},"policy":{"$ref":"#/$defs/gatePolicyRef"},"mode":{"enum":["log-only","enforce"]},"agentPassesAlone":{"type":"boolean"},"context":{"type":"object","additionalProperties":{"oneOf":[{"type":"string"},{"type":"number"},{"type":"boolean"},{"type":"array","items":{"type":"string"}}]}}}}}}},"ci":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"forge":{"enum":["github","gitlab","forgejo"]},"system":{"enum":["github","gitlab","forgejo","prow"]},"green":{"$ref":"#/$defs/ciGreen"},"workflow":{"$ref":"#/$defs/ciWorkflow"},"hooks":{"$ref":"#/$defs/ciHooks"},"lockGrain":{"$ref":"#/$defs/ciLockGrain"},"locks":{"enum":["apply","plan"]},"policy":{"$ref":"#/$defs/ciPolicy"},"cost":{"$ref":"#/$defs/ciCost"},"risk":{"$ref":"#/$defs/ciRisk"},"reportUrl":{"type":"string","minLength":1},"branches":{"type":"object","patternProperties":{"^x-":true,"^(?!x-)[^\\s]+$":{"$ref":"#/$defs/ciMemberGlobs"}},"additionalProperties":false},"labels":{"type":"object","patternProperties":{"^x-":true,"^(?!x-).+$":{"$ref":"#/$defs/ciMemberGlobs"}},"additionalProperties":false},"identity":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"applyTrust":{"const":"separate"},"cloud":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"aws":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"required":["rules"],"properties":{"region":{"type":"string","minLength":1},"audience":{"type":"string","minLength":1},"applyAudience":{"type":"string","minLength":1},"endpoint":{"type":"string","pattern":"^https?://"},"rules":{"$ref":"#/$defs/ciCloudIdentityRules"}}},"gcp":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"required":["provider","rules"],"properties":{"provider":{"type":"string","pattern":"^(//iam\\.googleapis\\.com/)?projects/[^/]+/locations/global/workloadIdentityPools/[^/]+/providers/[^/]+$"},"audience":{"type":"string","minLength":1},"applyAudience":{"type":"string","minLength":1},"stsEndpoint":{"type":"string","pattern":"^https?://"},"iamEndpoint":{"type":"string","pattern":"^https?://"},"rules":{"$ref":"#/$defs/ciCloudIdentityRules"}}},"azure":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"required":["tenantId","rules"],"properties":{"tenantId":{"type":"string","minLength":1},"subscriptionId":{"type":"string","minLength":1},"audience":{"type":"string","minLength":1},"applyAudience":{"type":"string","minLength":1},"authority":{"type":"string","pattern":"^https?://"},"database":{"type":"boolean"},"rules":{"$ref":"#/$defs/ciCloudIdentityRules"}}},"pulumi":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"required":["organization","rules"],"properties":{"organization":{"type":"string","minLength":1},"audience":{"type":"string","minLength":1},"apiUrl":{"type":"string","pattern":"^https?://"},"rules":{"$ref":"#/$defs/ciCloudIdentityRules"}}}}}}},"environmentSets":{"type":"object","required":["environments"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"environments":{"type":"object"},"configSets":{"type":"object"}}},"prEnvironment":{"type":"object","required":["template"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"template":{"type":"string","pattern":"^[a-z0-9][a-z0-9-]*(/[a-z0-9][a-z0-9-]*)?$"},"ttl":{"type":"string","pattern":"^[1-9][0-9]*(m|h|d)$"},"identity":{"enum":["plan-then-apply","apply"]},"teardown":{"type":"object","required":["command"],"additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"name":{"type":"string","pattern":"^[a-z0-9][a-z0-9-]*$"},"command":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}},"lexicons":{"type":"array","items":{"type":"string","minLength":1}}}}}}}},"retention":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"changeSets":{"type":"object","additionalProperties":false,"properties":{"days":{"$ref":"#/$defs/retentionDays"}}},"releases":{"type":"object","additionalProperties":false,"properties":{"days":{"$ref":"#/$defs/retentionDays"},"keep":{"$ref":"#/$defs/retentionKeep"}}},"runEvents":{"type":"object","additionalProperties":false,"properties":{"days":{"$ref":"#/$defs/retentionDays"},"keep":{"$ref":"#/$defs/retentionKeep"}}}}},"metrics":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"failureWindowDays":{"type":"integer","minimum":1,"maximum":365}}},"security":{"type":"array","uniqueItems":true,"items":{"enum":["verified-releases","supply-chain","who-ran-it","review-rules","isolated-runners","fedramp-moderate","cccs-medium"]}}},"patternProperties":{"^x-":true},"additionalProperties":false,"$defs":{"ciCloudIdentityRules":{"type":"array","minItems":1,"items":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"required":["plan","apply"],"properties":{"environments":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}},"members":{"$ref":"#/$defs/ciMemberGlobs"},"targets":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}},"name":{"type":"string","pattern":"^[a-z0-9_-]+$"},"plan":{"type":"string","minLength":1},"apply":{"type":"string","minLength":1}}}},"ciMemberGlobs":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^[a-z0-9*?\\[\\]{},!-]+$"}},"retentionDays":{"type":"integer","minimum":0,"maximum":36500},"retentionKeep":{"type":"integer","minimum":0,"maximum":100000},"name":{"type":"string","pattern":"^[a-z0-9][a-z0-9-]{0,39}$"},"kindName":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,39}$"},"gatePolicyRef":{"type":"object","additionalProperties":false,"required":["kind","lexicon","name","version","text"],"properties":{"kind":{"const":"gate-policy"},"lexicon":{"type":"string","minLength":1},"name":{"type":"string","minLength":1},"version":{"type":"string","minLength":1},"text":{"type":"string","minLength":1}}},"gateQuorumRule":{"type":"object","additionalProperties":false,"required":["count"],"properties":{"targets":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}},"count":{"type":"integer","minimum":1},"roles":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}},"notAuthor":{"type":"boolean"}}},"className":{"type":"string","pattern":"^(?!x-)[a-z][a-z0-9-]{0,39}$"},"version":{"type":"string","pattern":"^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"},"dir":{"type":"string","pattern":"^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$"},"glob":{"type":"string","pattern":"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},"severity":{"enum":["error","warning","info","off"]},"suppress":{"type":"array","items":{"type":"object","required":["check","because"],"properties":{"check":{"type":"string","pattern":"^WSP[0-9]{3}$"},"because":{"type":"string","minLength":1}},"patternProperties":{"^x-":true},"additionalProperties":false}},"outputName":{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\u0000-\\u001f]+$"},"link":{"type":"object","required":["member","output"],"properties":{"member":{"$ref":"#/$defs/name"},"output":{"$ref":"#/$defs/outputName"},"kind":{"$ref":"#/$defs/kindName"},"protocol":{"enum":["grpc","http/protobuf","http/json"]}},"patternProperties":{"^x-":true},"additionalProperties":false},"entry":{"type":"object","required":["kind"],"properties":{"kind":{"$ref":"#/$defs/kindName"}},"if":{"type":"object","properties":{"kind":{"const":"examples"}},"required":["kind"]},"then":{"$ref":"#/$defs/group"},"else":{"$ref":"#/$defs/member"}},"member":{"type":"object","required":["name","kind"],"properties":{"name":{"$ref":"#/$defs/name"},"dir":{"$ref":"#/$defs/dir"},"kind":{"$ref":"#/$defs/kindName"},"kindPackage":{"type":"string","minLength":1},"repo":{"$ref":"#/$defs/repoRef"},"roles":{"type":"array","items":{"oneOf":[{"$ref":"#/$defs/kindName"},{"type":"object","required":["name"],"properties":{"name":{"$ref":"#/$defs/kindName"},"path":{"$ref":"#/$defs/dir"}},"patternProperties":{"^x-":true},"additionalProperties":false}]}},"generated":{"type":"array","items":{"$ref":"#/$defs/generatedFile"}},"outputs":{"type":"array","uniqueItems":true,"items":{"$ref":"#/$defs/outputName"}},"fields":{"$ref":"#/$defs/memberFields"},"runsOn":{"type":"string","minLength":1,"pattern":"^[^/\\s]+/\\S+$"},"links":{"type":"array","items":{"$ref":"#/$defs/link"}},"records":{"type":"array","items":{"$ref":"#/$defs/recordKind"}},"diagrams":{"type":"array","items":{"$ref":"#/$defs/diagram"}},"box":{"$ref":"#/$defs/box"},"upstream":{"type":"string","minLength":1},"ci":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"workflow":{"$ref":"#/$defs/ciWorkflow"},"hooks":{"$ref":"#/$defs/ciHooks"},"lockGrain":{"$ref":"#/$defs/ciLockGrain"}}},"travel":{"type":"boolean"},"acceptWorkspaceGates":{"type":"boolean"},"security":{"type":"array","uniqueItems":true,"items":{"enum":["verified-releases","supply-chain","who-ran-it","review-rules","isolated-runners"]}},"because":{"type":"string","minLength":1},"suppress":{"$ref":"#/$defs/suppress"}},"patternProperties":{"^x-":true},"additionalProperties":false,"allOf":[{"if":{"type":"object","properties":{"kind":{"const":"other"}},"required":["kind"]},"then":{"type":"object","properties":{"because":{"type":"string"}},"required":["because"]}},{"if":{"type":"object","properties":{"kind":{"const":"repo"}},"required":["kind"]},"then":{"required":["repo"],"properties":{"repo":true,"dir":false}},"else":{"required":["dir"],"properties":{"dir":true,"repo":false}}}]},"repoRef":{"type":"object","required":["url","rev"],"properties":{"url":{"type":"string","pattern":"^[^\\s]+$"},"rev":{"type":"string","pattern":"^([0-9a-f]{40}|[0-9a-f]{64})$"},"workspace":{"$ref":"#/$defs/dir"}},"patternProperties":{"^x-":true},"additionalProperties":false},"memberFields":{"type":"object","propertyNames":{"pattern":"^[a-z][A-Za-z0-9]{0,39}$"},"additionalProperties":{"oneOf":[{"type":"string"},{"type":"integer"},{"type":"boolean"},{"type":"object","propertyNames":{"pattern":"^[a-z][A-Za-z0-9]{0,39}$"},"additionalProperties":{"oneOf":[{"type":"string"},{"type":"integer"},{"type":"boolean"}]}}]}},"group":{"type":"object","required":["name","kind","glob"],"properties":{"name":{"$ref":"#/$defs/name"},"kind":{"const":"examples"},"glob":{"oneOf":[{"$ref":"#/$defs/glob"},{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/glob"}}]},"suppress":{"$ref":"#/$defs/suppress"}},"patternProperties":{"^x-":true},"additionalProperties":false},"path":{"type":"string","pattern":"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},"box":{"type":"object","properties":{"intent":{"type":"string","minLength":1},"services":{"type":"array","items":{"$ref":"#/$defs/boxService"}},"factory":{"$ref":"#/$defs/boxFactory"},"listing":{"$ref":"#/$defs/boxListing"},"publisher":{"type":"string","minLength":1,"pattern":"\\S"},"replicate":{"$ref":"#/$defs/boxReplicate"},"ship":{"$ref":"#/$defs/boxShip"},"capabilities":{"type":"array","items":{"$ref":"#/$defs/capability"}},"host":{"$ref":"#/$defs/name"},"slot":{"type":"integer","minimum":0},"ports":{"type":"object","propertyNames":{"$ref":"#/$defs/kindName"},"additionalProperties":{"type":"integer","minimum":0,"maximum":65534}},"state":{"type":"object","propertyNames":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_-]{0,63}$"},"additionalProperties":{"type":"string","minLength":1}},"cookies":{"type":"array","uniqueItems":true,"items":{"type":"string","pattern":"^[A-Za-z][A-Za-z0-9_-]{0,63}$"}}},"dependentRequired":{"host":["slot"],"slot":["host"],"ports":["host"],"state":["host"],"cookies":["host"]},"patternProperties":{"^x-":true},"additionalProperties":false},"boxFactory":{"type":"object","required":["builds"],"properties":{"builds":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/name"}},"check":{"oneOf":[{"type":"string","minLength":1},{"type":"object","required":["run"],"properties":{"run":{"type":"string","minLength":1},"kind":{"enum":["test","build","lint","plan","conformance"]}},"patternProperties":{"^x-":true},"additionalProperties":false}]},"checks":{"$ref":"#/$defs/path"},"builders":{"$ref":"#/$defs/name"},"tiers":{"type":"array","minItems":1,"items":{"type":"object","required":["tier","agent"],"properties":{"tier":{"$ref":"#/$defs/kindName"},"agent":{"type":"string","minLength":1,"pattern":"^[^\\u0000-\\u001f]+$"},"kinds":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/kindName"}},"session":{"$ref":"#/$defs/name"}},"patternProperties":{"^x-":true},"additionalProperties":false}},"publish":{"type":"object","required":["repo"],"properties":{"forge":{"enum":["github"]},"repo":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$"},"base":{"type":"string","minLength":1},"branchPrefix":{"type":"string","minLength":1,"pattern":"^[A-Za-z0-9._/-]+$"},"head":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$"}},"patternProperties":{"^x-":true},"additionalProperties":false}},"patternProperties":{"^x-":true},"additionalProperties":false},"boxListing":{"type":"object","properties":{"published":{"type":"boolean"},"title":{"type":"string","maxLength":60,"pattern":"^[^\\u0000-\\u001f\\u007f-\\u009f]*$"},"line":{"type":"string","maxLength":140,"pattern":"^[^\\u0000-\\u001f\\u007f-\\u009f]*$"},"cover":{"$ref":"#/$defs/path"}},"patternProperties":{"^x-":true},"additionalProperties":false},"boxReplicate":{"type":"object","properties":{"remote":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},"refs":{"type":"array","minItems":1,"uniqueItems":true,"items":{"enum":["work","kept","wip","ledger"]}},"on":{"type":"array","uniqueItems":true,"items":{"enum":["save","release"]}},"every":{"type":"string","pattern":"^[1-9][0-9]*(s|m|h)$"}},"patternProperties":{"^x-":true},"additionalProperties":false},"boxShip":{"type":"object","required":["op"],"properties":{"op":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},"gate":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},"env":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},"bookkeeping":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^(?!/)(?!.*(^|/)\\.\\.(/|$))[^\\n]+$"}}},"patternProperties":{"^x-":true},"additionalProperties":false},"boxService":{"type":"object","required":["name","cmd"],"properties":{"name":{"$ref":"#/$defs/kindName"},"cmd":{"type":"string","minLength":1},"needs":{"type":"array","uniqueItems":true,"items":{"$ref":"#/$defs/kindName"}},"httpPort":{"$ref":"#/$defs/port"},"duration":{"type":"string","pattern":"^[0-9]+(\\.[0-9]+)?(ms|s|m)$"},"health":{"type":"string","pattern":"^https?://"},"optional":{"type":"boolean"}},"patternProperties":{"^x-":true},"additionalProperties":false},"capability":{"type":"object","required":["name"],"properties":{"name":{"$ref":"#/$defs/kindName"},"broker":{"type":"string","minLength":1},"scope":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^[^\\u0000-\\u001f]+$"}}},"patternProperties":{"^x-":true},"additionalProperties":false},"recordKind":{"type":"object","required":["kind"],"properties":{"kind":{"$ref":"#/$defs/path"},"name":{"$ref":"#/$defs/kindName"}},"patternProperties":{"^x-":true},"additionalProperties":false},"diagram":{"type":"object","required":["name","title","renderer"],"if":{"type":"object","properties":{"renderer":{"type":"object","properties":{"tool":{"enum":["mermaid","excalidraw"]}},"required":["tool"]}},"required":["renderer"]},"then":{"type":"object","properties":{"source":{"$ref":"#/$defs/path"}},"required":["source"]},"else":{"type":"object","properties":{"render":{"$ref":"#/$defs/path"}},"required":["render"]},"properties":{"name":{"$ref":"#/$defs/name"},"title":{"type":"string","minLength":1},"source":{"oneOf":[{"$ref":"#/$defs/path"},{"type":"null"}]},"render":{"oneOf":[{"$ref":"#/$defs/path"},{"type":"null"}]},"renderer":{"$ref":"#/$defs/diagramRenderer"},"sourceHash":{"type":["string","null"],"pattern":"^[0-9a-f]{64}$"}},"patternProperties":{"^x-":true},"additionalProperties":false},"diagramRenderer":{"type":"object","required":["tool","version"],"properties":{"tool":{"enum":["d2","mermaid","graphviz","excalidraw"]},"version":{"$ref":"#/$defs/version"},"args":{"type":"array","items":{"type":"string"}}},"patternProperties":{"^x-":true},"additionalProperties":false},"generatedFile":{"type":"object","required":["path","generator"],"properties":{"path":{"$ref":"#/$defs/path"},"generator":{"type":"string","minLength":1},"sources":{"type":"array","items":{"$ref":"#/$defs/path"}},"handWritten":{"type":"object","required":["because"],"properties":{"because":{"type":"string","minLength":1}},"patternProperties":{"^x-":true},"additionalProperties":false}},"patternProperties":{"^x-":true},"additionalProperties":false},"pin":{"oneOf":[{"type":"object","required":["package","version"],"properties":{"package":{"type":"string","pattern":"^(@[a-z0-9-~][a-z0-9-._~]*/)?[a-z0-9-~][a-z0-9-._~]*$"},"version":{"$ref":"#/$defs/version"},"integrity":{"type":"string","pattern":"^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$"}},"patternProperties":{"^x-":true},"additionalProperties":false},{"type":"object","required":["path"],"properties":{"path":{"$ref":"#/$defs/dir"},"integrity":{"type":"string","pattern":"^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$"}},"patternProperties":{"^x-":true},"additionalProperties":false}]},"host":{"type":"object","required":["name","ports"],"properties":{"name":{"$ref":"#/$defs/name"},"ports":{"type":"object","required":["from","to","perBox"],"properties":{"from":{"$ref":"#/$defs/port"},"to":{"$ref":"#/$defs/port"},"perBox":{"type":"integer","minimum":1,"maximum":65535}},"additionalProperties":false},"stateRoot":{"type":"string","minLength":1}},"patternProperties":{"^x-":true},"additionalProperties":false},"port":{"type":"integer","minimum":1,"maximum":65535},"fileGlob":{"type":"string","pattern":"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},"recordScope":{"type":"object","propertyNames":{"$ref":"#/$defs/kindName"},"additionalProperties":{"type":"array","uniqueItems":true,"items":{"enum":["new","amend","review","close"]}}},"protectedPath":{"oneOf":[{"$ref":"#/$defs/fileGlob"},{"type":"object","required":["path"],"properties":{"path":{"$ref":"#/$defs/fileGlob"},"except":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}}},"patternProperties":{"^x-":true},"additionalProperties":false}]},"classScope":{"type":"object","properties":{"members":{"oneOf":[{"const":"*"},{"type":"array","uniqueItems":true,"items":{"$ref":"#/$defs/name"}}]},"protected":{"type":"array","items":{"$ref":"#/$defs/protectedPath"}},"records":{"$ref":"#/$defs/recordScope"}},"patternProperties":{"^x-":true},"additionalProperties":false},"agentScope":{"type":"object","properties":{"protected":{"type":"array","items":{"$ref":"#/$defs/protectedPath"}},"records":{"$ref":"#/$defs/recordScope"}},"patternProperties":{"^x-":true},"additionalProperties":false},"agent":{"type":"object","required":["name"],"oneOf":[{"properties":{"member":true},"required":["member"]},{"properties":{"members":true},"required":["members"]}],"properties":{"name":{"$ref":"#/$defs/name"},"member":{"$ref":"#/$defs/name"},"members":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/name"}},"principals":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1}}},"patternProperties":{"^x-":true},"additionalProperties":false},"ciGreen":{"type":"object","required":["branch","phases","require"],"properties":{"branch":{"oneOf":[{"type":"string","minLength":1,"pattern":"^[^\\s~^:?*\\[\\\\]+$"},{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^[^\\s~^:?*\\[\\\\]+$"}}]},"window":{"type":"string","pattern":"^[1-9][0-9]*(m|h|d)$"},"phases":{"type":"object","minProperties":1,"propertyNames":{"$ref":"#/$defs/ciPhaseName"},"additionalProperties":{"$ref":"#/$defs/ciPhase"}},"require":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/ciPhaseName"}},"preMerge":{"type":"array","uniqueItems":true,"items":{"$ref":"#/$defs/ciPhaseName"}},"signedSince":{"type":"string","pattern":"^[0-9a-f]{40}([0-9a-f]{24})?$"},"mergeQueue":{"oneOf":[{"type":"boolean"},{"type":"object","additionalProperties":false,"minProperties":1,"properties":{"only":{"type":"boolean"},"retries":{"type":"integer","minimum":0,"maximum":5}}}]},"notify":{"type":"object","properties":{"webhook":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_]*$"},"key":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_]*$"},"slack":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_]*$"},"teams":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_]*$"},"events":{"type":"array","uniqueItems":true,"items":{"enum":["ci.red","ci.culprit","ci.green","ci.quarantine-passed","ci.stale"]}},"staleAfter":{"type":"number","exclusiveMinimum":0}},"additionalProperties":false},"quarantine":{"type":"object","required":["phases"],"properties":{"maxDays":{"type":"integer","minimum":1},"phases":{"type":"object","minProperties":1,"propertyNames":{"$ref":"#/$defs/ciPhaseName"},"additionalProperties":{"type":"array","minItems":1,"items":{"type":"object","required":["test","issue","until","why"],"properties":{"test":{"type":"string","minLength":1},"file":{"type":"string","minLength":1},"issue":{"type":"string","pattern":"^(#?[0-9]+|https?://\\S+)$"},"until":{"type":"string","pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"},"why":{"type":"string","minLength":1}},"patternProperties":{"^x-":true},"additionalProperties":false}}}},"patternProperties":{"^x-":true},"additionalProperties":false},"lanes":{"type":"object","minProperties":1,"propertyNames":{"type":"string","pattern":"^[a-z0-9][a-z0-9-]*$"},"additionalProperties":{"type":"object","required":["require"],"properties":{"require":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/ciPhaseName"}}},"patternProperties":{"^x-":true},"additionalProperties":false}},"source":{"enum":["checks","runs"]}},"patternProperties":{"^x-":true},"additionalProperties":false},"ciWorkflow":{"enum":["trunk-curated","trunk-curated+apply-on-merge","apply-before-merge"]},"ciLockGrain":{"enum":["target","resource","repo"]},"ciHooks":{"type":"object"},"ciPolicy":{"type":"object"},"ciCost":{"type":"object","additionalProperties":false,"required":["command"],"properties":{"command":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}},"format":{"enum":["infracost","chant"]},"currency":{"type":"string","pattern":"^[A-Z]{3}$"},"approveAbove":{"type":"number","minimum":0}}},"ciRisk":{"type":"object","additionalProperties":false,"properties":{"approveAbove":{"type":"number","minimum":0,"maximum":1},"questions":{"type":"array","items":{"type":"object","required":["id","text","weight"],"additionalProperties":false,"properties":{"id":{"type":"string","pattern":"^[a-z0-9][a-z0-9_-]{0,63}$"},"text":{"type":"string","minLength":1},"weight":{"type":"number","minimum":0,"maximum":1},"approveAbove":{"type":"number","minimum":0,"maximum":1}}}}}},"ciPhaseName":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"},"ciPhase":{"oneOf":[{"$ref":"#/$defs/ciRunPatterns"},{"type":"object","required":["runs"],"properties":{"runs":{"$ref":"#/$defs/ciRunPatterns"},"skipped":{"enum":["pass","fail"]},"build":{"enum":["every","newest"]}},"patternProperties":{"^x-":true},"additionalProperties":false}]},"ciRunPatterns":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}}}};
const schema32 = {"type":"string","pattern":"^[a-z0-9][a-z0-9-]{0,39}$"};
const schema33 = {"type":"string","pattern":"^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"};
const schema101 = {"enum":["error","warning","info","off"]};
const schema102 = {"type":"string","pattern":"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"};
const schema103 = {"type":"string","pattern":"^(?!x-)[a-z][a-z0-9-]{0,39}$"};
const schema117 = {"type":"object","additionalProperties":false,"required":["count"],"properties":{"targets":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}},"count":{"type":"integer","minimum":1},"roles":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}},"notAuthor":{"type":"boolean"}}};
const schema119 = {"type":"object","additionalProperties":false,"required":["kind","lexicon","name","version","text"],"properties":{"kind":{"const":"gate-policy"},"lexicon":{"type":"string","minLength":1},"name":{"type":"string","minLength":1},"version":{"type":"string","minLength":1},"text":{"type":"string","minLength":1}}};
const schema89 = {"enum":["trunk-curated","trunk-curated+apply-on-merge","apply-before-merge"]};
const schema90 = {"type":"object"};
const schema91 = {"enum":["target","resource","repo"]};
const schema132 = {"type":"object"};
const schema133 = {"type":"object","additionalProperties":false,"required":["command"],"properties":{"command":{"type":"array","minItems":1,"items":{"type":"string","minLength":1}},"format":{"enum":["infracost","chant"]},"currency":{"type":"string","pattern":"^[A-Z]{3}$"},"approveAbove":{"type":"number","minimum":0}}};
const schema134 = {"type":"object","additionalProperties":false,"properties":{"approveAbove":{"type":"number","minimum":0,"maximum":1},"questions":{"type":"array","items":{"type":"object","required":["id","text","weight"],"additionalProperties":false,"properties":{"id":{"type":"string","pattern":"^[a-z0-9][a-z0-9_-]{0,63}$"},"text":{"type":"string","minLength":1},"weight":{"type":"number","minimum":0,"maximum":1},"approveAbove":{"type":"number","minimum":0,"maximum":1}}}}}};
const schema135 = {"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^[a-z0-9*?\\[\\]{},!-]+$"}};
const schema139 = {"type":"integer","minimum":0,"maximum":36500};
const schema141 = {"type":"integer","minimum":0,"maximum":100000};
const func1 = Object.prototype.hasOwnProperty;
const func3 = func3Module.default.default ?? func3Module.default;
const func0 = func0Module.default.default ?? func0Module.default;
const pattern4 = new RegExp("^x-", "u");
const pattern5 = new RegExp("^[a-z0-9][a-z0-9-]{0,39}$", "u");
const pattern6 = new RegExp("^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$", "u");
const pattern12 = new RegExp("^WSP[0-9]{3}$", "u");
const pattern9 = new RegExp("^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$", "u");
const pattern104 = new RegExp("^(?!x-)[a-z][a-z0-9-]{0,39}$", "u");
const pattern139 = new RegExp("^[A-Z]{3}$", "u");
const pattern140 = new RegExp("^[a-z0-9][a-z0-9_-]{0,63}$", "u");
const pattern142 = new RegExp("^(?!x-)[^\\s]+$", "u");
const pattern145 = new RegExp("^[a-z0-9*?\\[\\]{},!-]+$", "u");
const pattern147 = new RegExp("^(?!x-).+$", "u");
const pattern54 = new RegExp("^https?://", "u");
const pattern159 = new RegExp("^(//iam\\.googleapis\\.com/)?projects/[^/]+/locations/global/workloadIdentityPools/[^/]+/providers/[^/]+$", "u");
const pattern168 = new RegExp("^[a-z0-9][a-z0-9-]*(/[a-z0-9][a-z0-9-]*)?$", "u");
const pattern121 = new RegExp("^[1-9][0-9]*(m|h|d)$", "u");
const pattern136 = new RegExp("^[a-z0-9][a-z0-9-]*$", "u");
const schema34 = {"type":"object","required":["kind"],"properties":{"kind":{"$ref":"#/$defs/kindName"}},"if":{"type":"object","properties":{"kind":{"const":"examples"}},"required":["kind"]},"then":{"$ref":"#/$defs/group"},"else":{"$ref":"#/$defs/member"}};
const schema43 = {"type":"string","pattern":"^[a-z][a-z0-9-]{0,39}$"};
const schema35 = {"type":"object","required":["name","kind","glob"],"properties":{"name":{"$ref":"#/$defs/name"},"kind":{"const":"examples"},"glob":{"oneOf":[{"$ref":"#/$defs/glob"},{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/glob"}}]},"suppress":{"$ref":"#/$defs/suppress"}},"patternProperties":{"^x-":true},"additionalProperties":false};
const schema37 = {"type":"string","pattern":"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"};
const schema39 = {"type":"array","items":{"type":"object","required":["check","because"],"properties":{"check":{"type":"string","pattern":"^WSP[0-9]{3}$"},"because":{"type":"string","minLength":1}},"patternProperties":{"^x-":true},"additionalProperties":false}};

function validate22(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate22.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.name === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.kind === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data.glob === undefined){
const err2 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "glob"},message:"must have required property '"+"glob"+"'"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
for(const key0 in data){
if(!(((((key0 === "name") || (key0 === "kind")) || (key0 === "glob")) || (key0 === "suppress")) || (pattern4.test(key0)))){
const err3 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.name !== undefined){
let data0 = data.name;
if(typeof data0 === "string"){
if(!pattern5.test(data0)){
const err4 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
else {
const err5 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
if(data.kind !== undefined){
if("examples" !== data.kind){
const err6 = {instancePath:instancePath+"/kind",schemaPath:"#/properties/kind/const",keyword:"const",params:{allowedValue: "examples"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.glob !== undefined){
let data2 = data.glob;
const _errs7 = errors;
let valid2 = false;
let passing0 = null;
const _errs8 = errors;
if(typeof data2 === "string"){
if(!pattern9.test(data2)){
const err7 = {instancePath:instancePath+"/glob",schemaPath:"#/$defs/glob/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/glob",schemaPath:"#/$defs/glob/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
var _valid0 = _errs8 === errors;
if(_valid0){
valid2 = true;
passing0 = 0;
}
const _errs11 = errors;
if(Array.isArray(data2)){
if(data2.length < 1){
const err9 = {instancePath:instancePath+"/glob",schemaPath:"#/properties/glob/oneOf/1/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
const len0 = data2.length;
for(let i0=0; i0<len0; i0++){
let data3 = data2[i0];
if(typeof data3 === "string"){
if(!pattern9.test(data3)){
const err10 = {instancePath:instancePath+"/glob/" + i0,schemaPath:"#/$defs/glob/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
else {
const err11 = {instancePath:instancePath+"/glob/" + i0,schemaPath:"#/$defs/glob/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
let i1 = data2.length;
let j0;
if(i1 > 1){
outer0:
for(;i1--;){
for(j0 = i1; j0--;){
if(func0(data2[i1], data2[j0])){
const err12 = {instancePath:instancePath+"/glob",schemaPath:"#/properties/glob/oneOf/1/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err13 = {instancePath:instancePath+"/glob",schemaPath:"#/properties/glob/oneOf/1/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
var _valid0 = _errs11 === errors;
if(_valid0 && valid2){
valid2 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid2 = true;
passing0 = 1;
}
}
if(!valid2){
const err14 = {instancePath:instancePath+"/glob",schemaPath:"#/properties/glob/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
else {
errors = _errs7;
if(vErrors !== null){
if(_errs7){
vErrors.length = _errs7;
}
else {
vErrors = null;
}
}
}
}
if(data.suppress !== undefined){
let data4 = data.suppress;
if(Array.isArray(data4)){
const len1 = data4.length;
for(let i2=0; i2<len1; i2++){
let data5 = data4[i2];
if(data5 && typeof data5 == "object" && !Array.isArray(data5)){
if(data5.check === undefined){
const err15 = {instancePath:instancePath+"/suppress/" + i2,schemaPath:"#/$defs/suppress/items/required",keyword:"required",params:{missingProperty: "check"},message:"must have required property '"+"check"+"'"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
if(data5.because === undefined){
const err16 = {instancePath:instancePath+"/suppress/" + i2,schemaPath:"#/$defs/suppress/items/required",keyword:"required",params:{missingProperty: "because"},message:"must have required property '"+"because"+"'"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
for(const key1 in data5){
if(!(((key1 === "check") || (key1 === "because")) || (pattern4.test(key1)))){
const err17 = {instancePath:instancePath+"/suppress/" + i2,schemaPath:"#/$defs/suppress/items/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
if(data5.check !== undefined){
let data6 = data5.check;
if(typeof data6 === "string"){
if(!pattern12.test(data6)){
const err18 = {instancePath:instancePath+"/suppress/" + i2+"/check",schemaPath:"#/$defs/suppress/items/properties/check/pattern",keyword:"pattern",params:{pattern: "^WSP[0-9]{3}$"},message:"must match pattern \""+"^WSP[0-9]{3}$"+"\""};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
else {
const err19 = {instancePath:instancePath+"/suppress/" + i2+"/check",schemaPath:"#/$defs/suppress/items/properties/check/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
if(data5.because !== undefined){
let data7 = data5.because;
if(typeof data7 === "string"){
if(func3(data7) < 1){
const err20 = {instancePath:instancePath+"/suppress/" + i2+"/because",schemaPath:"#/$defs/suppress/items/properties/because/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
else {
const err21 = {instancePath:instancePath+"/suppress/" + i2+"/because",schemaPath:"#/$defs/suppress/items/properties/because/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
}
else {
const err22 = {instancePath:instancePath+"/suppress/" + i2,schemaPath:"#/$defs/suppress/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
}
else {
const err23 = {instancePath:instancePath+"/suppress",schemaPath:"#/$defs/suppress/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
}
else {
const err24 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
validate22.errors = vErrors;
return errors === 0;
}
validate22.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema40 = {"type":"object","required":["name","kind"],"properties":{"name":{"$ref":"#/$defs/name"},"dir":{"$ref":"#/$defs/dir"},"kind":{"$ref":"#/$defs/kindName"},"kindPackage":{"type":"string","minLength":1},"repo":{"$ref":"#/$defs/repoRef"},"roles":{"type":"array","items":{"oneOf":[{"$ref":"#/$defs/kindName"},{"type":"object","required":["name"],"properties":{"name":{"$ref":"#/$defs/kindName"},"path":{"$ref":"#/$defs/dir"}},"patternProperties":{"^x-":true},"additionalProperties":false}]}},"generated":{"type":"array","items":{"$ref":"#/$defs/generatedFile"}},"outputs":{"type":"array","uniqueItems":true,"items":{"$ref":"#/$defs/outputName"}},"fields":{"$ref":"#/$defs/memberFields"},"runsOn":{"type":"string","minLength":1,"pattern":"^[^/\\s]+/\\S+$"},"links":{"type":"array","items":{"$ref":"#/$defs/link"}},"records":{"type":"array","items":{"$ref":"#/$defs/recordKind"}},"diagrams":{"type":"array","items":{"$ref":"#/$defs/diagram"}},"box":{"$ref":"#/$defs/box"},"upstream":{"type":"string","minLength":1},"ci":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"properties":{"workflow":{"$ref":"#/$defs/ciWorkflow"},"hooks":{"$ref":"#/$defs/ciHooks"},"lockGrain":{"$ref":"#/$defs/ciLockGrain"}}},"travel":{"type":"boolean"},"acceptWorkspaceGates":{"type":"boolean"},"security":{"type":"array","uniqueItems":true,"items":{"enum":["verified-releases","supply-chain","who-ran-it","review-rules","isolated-runners"]}},"because":{"type":"string","minLength":1},"suppress":{"$ref":"#/$defs/suppress"}},"patternProperties":{"^x-":true},"additionalProperties":false,"allOf":[{"if":{"type":"object","properties":{"kind":{"const":"other"}},"required":["kind"]},"then":{"type":"object","properties":{"because":{"type":"string"}},"required":["because"]}},{"if":{"type":"object","properties":{"kind":{"const":"repo"}},"required":["kind"]},"then":{"required":["repo"],"properties":{"repo":true,"dir":false}},"else":{"required":["dir"],"properties":{"dir":true,"repo":false}}}]};
const schema42 = {"type":"string","pattern":"^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$"};
const schema52 = {"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\u0000-\\u001f]+$"};
const schema53 = {"type":"object","propertyNames":{"pattern":"^[a-z][A-Za-z0-9]{0,39}$"},"additionalProperties":{"oneOf":[{"type":"string"},{"type":"integer"},{"type":"boolean"},{"type":"object","propertyNames":{"pattern":"^[a-z][A-Za-z0-9]{0,39}$"},"additionalProperties":{"oneOf":[{"type":"string"},{"type":"integer"},{"type":"boolean"}]}}]}};
const pattern15 = new RegExp("^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$", "u");
const pattern16 = new RegExp("^[a-z][a-z0-9-]{0,39}$", "u");
const pattern29 = new RegExp("^[^\\u0000-\\u001f]+$", "u");
const pattern30 = new RegExp("^[a-z][A-Za-z0-9]{0,39}$", "u");
const pattern32 = new RegExp("^[^/\\s]+/\\S+$", "u");
const schema44 = {"type":"object","required":["url","rev"],"properties":{"url":{"type":"string","pattern":"^[^\\s]+$"},"rev":{"type":"string","pattern":"^([0-9a-f]{40}|[0-9a-f]{64})$"},"workspace":{"$ref":"#/$defs/dir"}},"patternProperties":{"^x-":true},"additionalProperties":false};
const pattern18 = new RegExp("^[^\\s]+$", "u");
const pattern19 = new RegExp("^([0-9a-f]{40}|[0-9a-f]{64})$", "u");

function validate25(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate25.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.url === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "url"},message:"must have required property '"+"url"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.rev === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "rev"},message:"must have required property '"+"rev"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
for(const key0 in data){
if(!((((key0 === "url") || (key0 === "rev")) || (key0 === "workspace")) || (pattern4.test(key0)))){
const err2 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.url !== undefined){
let data0 = data.url;
if(typeof data0 === "string"){
if(!pattern18.test(data0)){
const err3 = {instancePath:instancePath+"/url",schemaPath:"#/properties/url/pattern",keyword:"pattern",params:{pattern: "^[^\\s]+$"},message:"must match pattern \""+"^[^\\s]+$"+"\""};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/url",schemaPath:"#/properties/url/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.rev !== undefined){
let data1 = data.rev;
if(typeof data1 === "string"){
if(!pattern19.test(data1)){
const err5 = {instancePath:instancePath+"/rev",schemaPath:"#/properties/rev/pattern",keyword:"pattern",params:{pattern: "^([0-9a-f]{40}|[0-9a-f]{64})$"},message:"must match pattern \""+"^([0-9a-f]{40}|[0-9a-f]{64})$"+"\""};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/rev",schemaPath:"#/properties/rev/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.workspace !== undefined){
let data2 = data.workspace;
if(typeof data2 === "string"){
if(!pattern15.test(data2)){
const err7 = {instancePath:instancePath+"/workspace",schemaPath:"#/$defs/dir/pattern",keyword:"pattern",params:{pattern: "^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$"},message:"must match pattern \""+"^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$"+"\""};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/workspace",schemaPath:"#/$defs/dir/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
}
else {
const err9 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
validate25.errors = vErrors;
return errors === 0;
}
validate25.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema49 = {"type":"object","required":["path","generator"],"properties":{"path":{"$ref":"#/$defs/path"},"generator":{"type":"string","minLength":1},"sources":{"type":"array","items":{"$ref":"#/$defs/path"}},"handWritten":{"type":"object","required":["because"],"properties":{"because":{"type":"string","minLength":1}},"patternProperties":{"^x-":true},"additionalProperties":false}},"patternProperties":{"^x-":true},"additionalProperties":false};
const schema50 = {"type":"string","pattern":"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"};

function validate27(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate27.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.path === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "path"},message:"must have required property '"+"path"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.generator === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "generator"},message:"must have required property '"+"generator"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
for(const key0 in data){
if(!(((((key0 === "path") || (key0 === "generator")) || (key0 === "sources")) || (key0 === "handWritten")) || (pattern4.test(key0)))){
const err2 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.path !== undefined){
let data0 = data.path;
if(typeof data0 === "string"){
if(!pattern9.test(data0)){
const err3 = {instancePath:instancePath+"/path",schemaPath:"#/$defs/path/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/path",schemaPath:"#/$defs/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.generator !== undefined){
let data1 = data.generator;
if(typeof data1 === "string"){
if(func3(data1) < 1){
const err5 = {instancePath:instancePath+"/generator",schemaPath:"#/properties/generator/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/generator",schemaPath:"#/properties/generator/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.sources !== undefined){
let data2 = data.sources;
if(Array.isArray(data2)){
const len0 = data2.length;
for(let i0=0; i0<len0; i0++){
let data3 = data2[i0];
if(typeof data3 === "string"){
if(!pattern9.test(data3)){
const err7 = {instancePath:instancePath+"/sources/" + i0,schemaPath:"#/$defs/path/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/sources/" + i0,schemaPath:"#/$defs/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
}
else {
const err9 = {instancePath:instancePath+"/sources",schemaPath:"#/properties/sources/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
if(data.handWritten !== undefined){
let data4 = data.handWritten;
if(data4 && typeof data4 == "object" && !Array.isArray(data4)){
if(data4.because === undefined){
const err10 = {instancePath:instancePath+"/handWritten",schemaPath:"#/properties/handWritten/required",keyword:"required",params:{missingProperty: "because"},message:"must have required property '"+"because"+"'"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
for(const key1 in data4){
if(!((key1 === "because") || (pattern4.test(key1)))){
const err11 = {instancePath:instancePath+"/handWritten",schemaPath:"#/properties/handWritten/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
if(data4.because !== undefined){
let data5 = data4.because;
if(typeof data5 === "string"){
if(func3(data5) < 1){
const err12 = {instancePath:instancePath+"/handWritten/because",schemaPath:"#/properties/handWritten/properties/because/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
else {
const err13 = {instancePath:instancePath+"/handWritten/because",schemaPath:"#/properties/handWritten/properties/because/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
}
else {
const err14 = {instancePath:instancePath+"/handWritten",schemaPath:"#/properties/handWritten/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
}
else {
const err15 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
validate27.errors = vErrors;
return errors === 0;
}
validate27.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema54 = {"type":"object","required":["member","output"],"properties":{"member":{"$ref":"#/$defs/name"},"output":{"$ref":"#/$defs/outputName"},"kind":{"$ref":"#/$defs/kindName"},"protocol":{"enum":["grpc","http/protobuf","http/json"]}},"patternProperties":{"^x-":true},"additionalProperties":false};

function validate29(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate29.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.member === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "member"},message:"must have required property '"+"member"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.output === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "output"},message:"must have required property '"+"output"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
for(const key0 in data){
if(!(((((key0 === "member") || (key0 === "output")) || (key0 === "kind")) || (key0 === "protocol")) || (pattern4.test(key0)))){
const err2 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.member !== undefined){
let data0 = data.member;
if(typeof data0 === "string"){
if(!pattern5.test(data0)){
const err3 = {instancePath:instancePath+"/member",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/member",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.output !== undefined){
let data1 = data.output;
if(typeof data1 === "string"){
if(func3(data1) > 255){
const err5 = {instancePath:instancePath+"/output",schemaPath:"#/$defs/outputName/maxLength",keyword:"maxLength",params:{limit: 255},message:"must NOT have more than 255 characters"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
if(func3(data1) < 1){
const err6 = {instancePath:instancePath+"/output",schemaPath:"#/$defs/outputName/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
if(!pattern29.test(data1)){
const err7 = {instancePath:instancePath+"/output",schemaPath:"#/$defs/outputName/pattern",keyword:"pattern",params:{pattern: "^[^\\u0000-\\u001f]+$"},message:"must match pattern \""+"^[^\\u0000-\\u001f]+$"+"\""};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/output",schemaPath:"#/$defs/outputName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
if(data.kind !== undefined){
let data2 = data.kind;
if(typeof data2 === "string"){
if(!pattern16.test(data2)){
const err9 = {instancePath:instancePath+"/kind",schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
else {
const err10 = {instancePath:instancePath+"/kind",schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
if(data.protocol !== undefined){
let data3 = data.protocol;
if(!(((data3 === "grpc") || (data3 === "http/protobuf")) || (data3 === "http/json"))){
const err11 = {instancePath:instancePath+"/protocol",schemaPath:"#/properties/protocol/enum",keyword:"enum",params:{allowedValues: schema54.properties.protocol.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
}
else {
const err12 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
validate29.errors = vErrors;
return errors === 0;
}
validate29.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema58 = {"type":"object","required":["kind"],"properties":{"kind":{"$ref":"#/$defs/path"},"name":{"$ref":"#/$defs/kindName"}},"patternProperties":{"^x-":true},"additionalProperties":false};

function validate31(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate31.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.kind === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
for(const key0 in data){
if(!(((key0 === "kind") || (key0 === "name")) || (pattern4.test(key0)))){
const err1 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.kind !== undefined){
let data0 = data.kind;
if(typeof data0 === "string"){
if(!pattern9.test(data0)){
const err2 = {instancePath:instancePath+"/kind",schemaPath:"#/$defs/path/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
else {
const err3 = {instancePath:instancePath+"/kind",schemaPath:"#/$defs/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.name !== undefined){
let data1 = data.name;
if(typeof data1 === "string"){
if(!pattern16.test(data1)){
const err4 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
else {
const err5 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
}
else {
const err6 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
validate31.errors = vErrors;
return errors === 0;
}
validate31.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema61 = {"type":"object","required":["name","title","renderer"],"if":{"type":"object","properties":{"renderer":{"type":"object","properties":{"tool":{"enum":["mermaid","excalidraw"]}},"required":["tool"]}},"required":["renderer"]},"then":{"type":"object","properties":{"source":{"$ref":"#/$defs/path"}},"required":["source"]},"else":{"type":"object","properties":{"render":{"$ref":"#/$defs/path"}},"required":["render"]},"properties":{"name":{"$ref":"#/$defs/name"},"title":{"type":"string","minLength":1},"source":{"oneOf":[{"$ref":"#/$defs/path"},{"type":"null"}]},"render":{"oneOf":[{"$ref":"#/$defs/path"},{"type":"null"}]},"renderer":{"$ref":"#/$defs/diagramRenderer"},"sourceHash":{"type":["string","null"],"pattern":"^[0-9a-f]{64}$"}},"patternProperties":{"^x-":true},"additionalProperties":false};
const pattern48 = new RegExp("^[0-9a-f]{64}$", "u");
const schema67 = {"type":"object","required":["tool","version"],"properties":{"tool":{"enum":["d2","mermaid","graphviz","excalidraw"]},"version":{"$ref":"#/$defs/version"},"args":{"type":"array","items":{"type":"string"}}},"patternProperties":{"^x-":true},"additionalProperties":false};

function validate34(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate34.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.tool === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "tool"},message:"must have required property '"+"tool"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.version === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "version"},message:"must have required property '"+"version"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
for(const key0 in data){
if(!((((key0 === "tool") || (key0 === "version")) || (key0 === "args")) || (pattern4.test(key0)))){
const err2 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.tool !== undefined){
let data0 = data.tool;
if(!((((data0 === "d2") || (data0 === "mermaid")) || (data0 === "graphviz")) || (data0 === "excalidraw"))){
const err3 = {instancePath:instancePath+"/tool",schemaPath:"#/properties/tool/enum",keyword:"enum",params:{allowedValues: schema67.properties.tool.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.version !== undefined){
let data1 = data.version;
if(typeof data1 === "string"){
if(!pattern6.test(data1)){
const err4 = {instancePath:instancePath+"/version",schemaPath:"#/$defs/version/pattern",keyword:"pattern",params:{pattern: "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"},message:"must match pattern \""+"^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"+"\""};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
else {
const err5 = {instancePath:instancePath+"/version",schemaPath:"#/$defs/version/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
if(data.args !== undefined){
let data2 = data.args;
if(Array.isArray(data2)){
const len0 = data2.length;
for(let i0=0; i0<len0; i0++){
if(typeof data2[i0] !== "string"){
const err6 = {instancePath:instancePath+"/args/" + i0,schemaPath:"#/properties/args/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
}
else {
const err7 = {instancePath:instancePath+"/args",schemaPath:"#/properties/args/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
}
else {
const err8 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
validate34.errors = vErrors;
return errors === 0;
}
validate34.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate33(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate33.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs1 = errors;
let valid0 = true;
const _errs2 = errors;
if(errors === _errs2){
if(data && typeof data == "object" && !Array.isArray(data)){
let missing0;
if((data.renderer === undefined) && (missing0 = "renderer")){
const err0 = {};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
else {
if(data.renderer !== undefined){
let data0 = data.renderer;
const _errs4 = errors;
if(errors === _errs4){
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
let missing1;
if((data0.tool === undefined) && (missing1 = "tool")){
const err1 = {};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
else {
if(data0.tool !== undefined){
let data1 = data0.tool;
if(!((data1 === "mermaid") || (data1 === "excalidraw"))){
const err2 = {};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
}
}
else {
const err3 = {};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
}
}
}
else {
const err4 = {};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
var _valid0 = _errs2 === errors;
errors = _errs1;
if(vErrors !== null){
if(_errs1){
vErrors.length = _errs1;
}
else {
vErrors = null;
}
}
let ifClause0;
if(_valid0){
const _errs7 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.source === undefined){
const err5 = {instancePath,schemaPath:"#/then/required",keyword:"required",params:{missingProperty: "source"},message:"must have required property '"+"source"+"'"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
if(data.source !== undefined){
let data2 = data.source;
if(typeof data2 === "string"){
if(!pattern9.test(data2)){
const err6 = {instancePath:instancePath+"/source",schemaPath:"#/$defs/path/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
else {
const err7 = {instancePath:instancePath+"/source",schemaPath:"#/$defs/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
}
else {
const err8 = {instancePath,schemaPath:"#/then/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
var _valid0 = _errs7 === errors;
valid0 = _valid0;
if(valid0){
var props0 = {};
props0.source = true;
props0.renderer = true;
}
ifClause0 = "then";
}
else {
const _errs12 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.render === undefined){
const err9 = {instancePath,schemaPath:"#/else/required",keyword:"required",params:{missingProperty: "render"},message:"must have required property '"+"render"+"'"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
if(data.render !== undefined){
let data3 = data.render;
if(typeof data3 === "string"){
if(!pattern9.test(data3)){
const err10 = {instancePath:instancePath+"/render",schemaPath:"#/$defs/path/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
else {
const err11 = {instancePath:instancePath+"/render",schemaPath:"#/$defs/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
}
else {
const err12 = {instancePath,schemaPath:"#/else/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
var _valid0 = _errs12 === errors;
valid0 = _valid0;
if(valid0){
if(props0 !== true){
props0 = props0 || {};
props0.render = true;
}
}
ifClause0 = "else";
}
if(!valid0){
const err13 = {instancePath,schemaPath:"#/if",keyword:"if",params:{failingKeyword: ifClause0},message:"must match \""+ifClause0+"\" schema"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.name === undefined){
const err14 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
if(data.title === undefined){
const err15 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "title"},message:"must have required property '"+"title"+"'"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
if(data.renderer === undefined){
const err16 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "renderer"},message:"must have required property '"+"renderer"+"'"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
for(const key0 in data){
if(!(((((((key0 === "name") || (key0 === "title")) || (key0 === "source")) || (key0 === "render")) || (key0 === "renderer")) || (key0 === "sourceHash")) || (pattern4.test(key0)))){
const err17 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
if(data.name !== undefined){
let data4 = data.name;
if(typeof data4 === "string"){
if(!pattern5.test(data4)){
const err18 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
else {
const err19 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
if(data.title !== undefined){
let data5 = data.title;
if(typeof data5 === "string"){
if(func3(data5) < 1){
const err20 = {instancePath:instancePath+"/title",schemaPath:"#/properties/title/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
else {
const err21 = {instancePath:instancePath+"/title",schemaPath:"#/properties/title/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
if(data.source !== undefined){
let data6 = data.source;
const _errs24 = errors;
let valid9 = false;
let passing0 = null;
const _errs25 = errors;
if(typeof data6 === "string"){
if(!pattern9.test(data6)){
const err22 = {instancePath:instancePath+"/source",schemaPath:"#/$defs/path/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
else {
const err23 = {instancePath:instancePath+"/source",schemaPath:"#/$defs/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
var _valid1 = _errs25 === errors;
if(_valid1){
valid9 = true;
passing0 = 0;
}
const _errs28 = errors;
if(data6 !== null){
const err24 = {instancePath:instancePath+"/source",schemaPath:"#/properties/source/oneOf/1/type",keyword:"type",params:{type: "null"},message:"must be null"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
var _valid1 = _errs28 === errors;
if(_valid1 && valid9){
valid9 = false;
passing0 = [passing0, 1];
}
else {
if(_valid1){
valid9 = true;
passing0 = 1;
}
}
if(!valid9){
const err25 = {instancePath:instancePath+"/source",schemaPath:"#/properties/source/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
else {
errors = _errs24;
if(vErrors !== null){
if(_errs24){
vErrors.length = _errs24;
}
else {
vErrors = null;
}
}
}
}
if(data.render !== undefined){
let data7 = data.render;
const _errs31 = errors;
let valid11 = false;
let passing1 = null;
const _errs32 = errors;
if(typeof data7 === "string"){
if(!pattern9.test(data7)){
const err26 = {instancePath:instancePath+"/render",schemaPath:"#/$defs/path/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
else {
const err27 = {instancePath:instancePath+"/render",schemaPath:"#/$defs/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
var _valid2 = _errs32 === errors;
if(_valid2){
valid11 = true;
passing1 = 0;
}
const _errs35 = errors;
if(data7 !== null){
const err28 = {instancePath:instancePath+"/render",schemaPath:"#/properties/render/oneOf/1/type",keyword:"type",params:{type: "null"},message:"must be null"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
var _valid2 = _errs35 === errors;
if(_valid2 && valid11){
valid11 = false;
passing1 = [passing1, 1];
}
else {
if(_valid2){
valid11 = true;
passing1 = 1;
}
}
if(!valid11){
const err29 = {instancePath:instancePath+"/render",schemaPath:"#/properties/render/oneOf",keyword:"oneOf",params:{passingSchemas: passing1},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
else {
errors = _errs31;
if(vErrors !== null){
if(_errs31){
vErrors.length = _errs31;
}
else {
vErrors = null;
}
}
}
}
if(data.renderer !== undefined){
if(!(validate34(data.renderer, {instancePath:instancePath+"/renderer",parentData:data,parentDataProperty:"renderer",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate34.errors : vErrors.concat(validate34.errors);
errors = vErrors.length;
}
}
if(data.sourceHash !== undefined){
let data9 = data.sourceHash;
if((typeof data9 !== "string") && (data9 !== null)){
const err30 = {instancePath:instancePath+"/sourceHash",schemaPath:"#/properties/sourceHash/type",keyword:"type",params:{type: schema61.properties.sourceHash.type},message:"must be string,null"};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
if(typeof data9 === "string"){
if(!pattern48.test(data9)){
const err31 = {instancePath:instancePath+"/sourceHash",schemaPath:"#/properties/sourceHash/pattern",keyword:"pattern",params:{pattern: "^[0-9a-f]{64}$"},message:"must match pattern \""+"^[0-9a-f]{64}$"+"\""};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
}
}
}
else {
const err32 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
}
validate33.errors = vErrors;
return errors === 0;
}
validate33.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema69 = {"type":"object","properties":{"intent":{"type":"string","minLength":1},"services":{"type":"array","items":{"$ref":"#/$defs/boxService"}},"factory":{"$ref":"#/$defs/boxFactory"},"listing":{"$ref":"#/$defs/boxListing"},"publisher":{"type":"string","minLength":1,"pattern":"\\S"},"replicate":{"$ref":"#/$defs/boxReplicate"},"ship":{"$ref":"#/$defs/boxShip"},"capabilities":{"type":"array","items":{"$ref":"#/$defs/capability"}},"host":{"$ref":"#/$defs/name"},"slot":{"type":"integer","minimum":0},"ports":{"type":"object","propertyNames":{"$ref":"#/$defs/kindName"},"additionalProperties":{"type":"integer","minimum":0,"maximum":65534}},"state":{"type":"object","propertyNames":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_-]{0,63}$"},"additionalProperties":{"type":"string","minLength":1}},"cookies":{"type":"array","uniqueItems":true,"items":{"type":"string","pattern":"^[A-Za-z][A-Za-z0-9_-]{0,63}$"}}},"dependentRequired":{"host":["slot"],"slot":["host"],"ports":["host"],"state":["host"],"cookies":["host"]},"patternProperties":{"^x-":true},"additionalProperties":false};
const schema83 = {"type":"object","properties":{"remote":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},"refs":{"type":"array","minItems":1,"uniqueItems":true,"items":{"enum":["work","kept","wip","ledger"]}},"on":{"type":"array","uniqueItems":true,"items":{"enum":["save","release"]}},"every":{"type":"string","pattern":"^[1-9][0-9]*(s|m|h)$"}},"patternProperties":{"^x-":true},"additionalProperties":false};
const schema84 = {"type":"object","required":["op"],"properties":{"op":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},"gate":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},"env":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},"bookkeeping":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^(?!/)(?!.*(^|/)\\.\\.(/|$))[^\\n]+$"}}},"patternProperties":{"^x-":true},"additionalProperties":false};
const pattern73 = new RegExp("\\S", "u");
const pattern75 = new RegExp("^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$", "u");
const pattern76 = new RegExp("^[1-9][0-9]*(s|m|h)$", "u");
const pattern81 = new RegExp("^(?!/)(?!.*(^|/)\\.\\.(/|$))[^\\n]+$", "u");
const pattern87 = new RegExp("^[A-Za-z_][A-Za-z0-9_-]{0,63}$", "u");
const pattern88 = new RegExp("^[A-Za-z][A-Za-z0-9_-]{0,63}$", "u");
const schema70 = {"type":"object","required":["name","cmd"],"properties":{"name":{"$ref":"#/$defs/kindName"},"cmd":{"type":"string","minLength":1},"needs":{"type":"array","uniqueItems":true,"items":{"$ref":"#/$defs/kindName"}},"httpPort":{"$ref":"#/$defs/port"},"duration":{"type":"string","pattern":"^[0-9]+(\\.[0-9]+)?(ms|s|m)$"},"health":{"type":"string","pattern":"^https?://"},"optional":{"type":"boolean"}},"patternProperties":{"^x-":true},"additionalProperties":false};
const schema73 = {"type":"integer","minimum":1,"maximum":65535};
const pattern53 = new RegExp("^[0-9]+(\\.[0-9]+)?(ms|s|m)$", "u");

function validate38(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate38.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.name === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.cmd === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "cmd"},message:"must have required property '"+"cmd"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
for(const key0 in data){
if(!((((((((key0 === "name") || (key0 === "cmd")) || (key0 === "needs")) || (key0 === "httpPort")) || (key0 === "duration")) || (key0 === "health")) || (key0 === "optional")) || (pattern4.test(key0)))){
const err2 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.name !== undefined){
let data0 = data.name;
if(typeof data0 === "string"){
if(!pattern16.test(data0)){
const err3 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.cmd !== undefined){
let data1 = data.cmd;
if(typeof data1 === "string"){
if(func3(data1) < 1){
const err5 = {instancePath:instancePath+"/cmd",schemaPath:"#/properties/cmd/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/cmd",schemaPath:"#/properties/cmd/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.needs !== undefined){
let data2 = data.needs;
if(Array.isArray(data2)){
const len0 = data2.length;
for(let i0=0; i0<len0; i0++){
let data3 = data2[i0];
if(typeof data3 === "string"){
if(!pattern16.test(data3)){
const err7 = {instancePath:instancePath+"/needs/" + i0,schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/needs/" + i0,schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
let i1 = data2.length;
let j0;
if(i1 > 1){
outer0:
for(;i1--;){
for(j0 = i1; j0--;){
if(func0(data2[i1], data2[j0])){
const err9 = {instancePath:instancePath+"/needs",schemaPath:"#/properties/needs/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err10 = {instancePath:instancePath+"/needs",schemaPath:"#/properties/needs/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
if(data.httpPort !== undefined){
let data4 = data.httpPort;
if(!(((typeof data4 == "number") && (!(data4 % 1) && !isNaN(data4))) && (isFinite(data4)))){
const err11 = {instancePath:instancePath+"/httpPort",schemaPath:"#/$defs/port/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
if((typeof data4 == "number") && (isFinite(data4))){
if(data4 > 65535 || isNaN(data4)){
const err12 = {instancePath:instancePath+"/httpPort",schemaPath:"#/$defs/port/maximum",keyword:"maximum",params:{comparison: "<=", limit: 65535},message:"must be <= 65535"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
if(data4 < 1 || isNaN(data4)){
const err13 = {instancePath:instancePath+"/httpPort",schemaPath:"#/$defs/port/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
}
if(data.duration !== undefined){
let data5 = data.duration;
if(typeof data5 === "string"){
if(!pattern53.test(data5)){
const err14 = {instancePath:instancePath+"/duration",schemaPath:"#/properties/duration/pattern",keyword:"pattern",params:{pattern: "^[0-9]+(\\.[0-9]+)?(ms|s|m)$"},message:"must match pattern \""+"^[0-9]+(\\.[0-9]+)?(ms|s|m)$"+"\""};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
else {
const err15 = {instancePath:instancePath+"/duration",schemaPath:"#/properties/duration/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
}
if(data.health !== undefined){
let data6 = data.health;
if(typeof data6 === "string"){
if(!pattern54.test(data6)){
const err16 = {instancePath:instancePath+"/health",schemaPath:"#/properties/health/pattern",keyword:"pattern",params:{pattern: "^https?://"},message:"must match pattern \""+"^https?://"+"\""};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
}
else {
const err17 = {instancePath:instancePath+"/health",schemaPath:"#/properties/health/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
if(data.optional !== undefined){
if(typeof data.optional !== "boolean"){
const err18 = {instancePath:instancePath+"/optional",schemaPath:"#/properties/optional/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
}
else {
const err19 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
validate38.errors = vErrors;
return errors === 0;
}
validate38.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema74 = {"type":"object","required":["builds"],"properties":{"builds":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/name"}},"check":{"oneOf":[{"type":"string","minLength":1},{"type":"object","required":["run"],"properties":{"run":{"type":"string","minLength":1},"kind":{"enum":["test","build","lint","plan","conformance"]}},"patternProperties":{"^x-":true},"additionalProperties":false}]},"checks":{"$ref":"#/$defs/path"},"builders":{"$ref":"#/$defs/name"},"tiers":{"type":"array","minItems":1,"items":{"type":"object","required":["tier","agent"],"properties":{"tier":{"$ref":"#/$defs/kindName"},"agent":{"type":"string","minLength":1,"pattern":"^[^\\u0000-\\u001f]+$"},"kinds":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/kindName"}},"session":{"$ref":"#/$defs/name"}},"patternProperties":{"^x-":true},"additionalProperties":false}},"publish":{"type":"object","required":["repo"],"properties":{"forge":{"enum":["github"]},"repo":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$"},"base":{"type":"string","minLength":1},"branchPrefix":{"type":"string","minLength":1,"pattern":"^[A-Za-z0-9._/-]+$"},"head":{"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$"}},"patternProperties":{"^x-":true},"additionalProperties":false}},"patternProperties":{"^x-":true},"additionalProperties":false};
const pattern66 = new RegExp("^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$", "u");
const pattern67 = new RegExp("^[A-Za-z0-9._/-]+$", "u");

function validate40(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate40.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.builds === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "builds"},message:"must have required property '"+"builds"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
for(const key0 in data){
if(!(((((((key0 === "builds") || (key0 === "check")) || (key0 === "checks")) || (key0 === "builders")) || (key0 === "tiers")) || (key0 === "publish")) || (pattern4.test(key0)))){
const err1 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.builds !== undefined){
let data0 = data.builds;
if(Array.isArray(data0)){
if(data0.length < 1){
const err2 = {instancePath:instancePath+"/builds",schemaPath:"#/properties/builds/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
const len0 = data0.length;
for(let i0=0; i0<len0; i0++){
let data1 = data0[i0];
if(typeof data1 === "string"){
if(!pattern5.test(data1)){
const err3 = {instancePath:instancePath+"/builds/" + i0,schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/builds/" + i0,schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
let i1 = data0.length;
let j0;
if(i1 > 1){
outer0:
for(;i1--;){
for(j0 = i1; j0--;){
if(func0(data0[i1], data0[j0])){
const err5 = {instancePath:instancePath+"/builds",schemaPath:"#/properties/builds/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err6 = {instancePath:instancePath+"/builds",schemaPath:"#/properties/builds/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.check !== undefined){
let data2 = data.check;
const _errs8 = errors;
let valid5 = false;
let passing0 = null;
const _errs9 = errors;
if(typeof data2 === "string"){
if(func3(data2) < 1){
const err7 = {instancePath:instancePath+"/check",schemaPath:"#/properties/check/oneOf/0/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/check",schemaPath:"#/properties/check/oneOf/0/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
var _valid0 = _errs9 === errors;
if(_valid0){
valid5 = true;
passing0 = 0;
}
const _errs11 = errors;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if(data2.run === undefined){
const err9 = {instancePath:instancePath+"/check",schemaPath:"#/properties/check/oneOf/1/required",keyword:"required",params:{missingProperty: "run"},message:"must have required property '"+"run"+"'"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
for(const key1 in data2){
if(!(((key1 === "run") || (key1 === "kind")) || (pattern4.test(key1)))){
const err10 = {instancePath:instancePath+"/check",schemaPath:"#/properties/check/oneOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
if(data2.run !== undefined){
let data3 = data2.run;
if(typeof data3 === "string"){
if(func3(data3) < 1){
const err11 = {instancePath:instancePath+"/check/run",schemaPath:"#/properties/check/oneOf/1/properties/run/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
else {
const err12 = {instancePath:instancePath+"/check/run",schemaPath:"#/properties/check/oneOf/1/properties/run/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
if(data2.kind !== undefined){
let data4 = data2.kind;
if(!(((((data4 === "test") || (data4 === "build")) || (data4 === "lint")) || (data4 === "plan")) || (data4 === "conformance"))){
const err13 = {instancePath:instancePath+"/check/kind",schemaPath:"#/properties/check/oneOf/1/properties/kind/enum",keyword:"enum",params:{allowedValues: schema74.properties.check.oneOf[1].properties.kind.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
}
else {
const err14 = {instancePath:instancePath+"/check",schemaPath:"#/properties/check/oneOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
var _valid0 = _errs11 === errors;
if(_valid0 && valid5){
valid5 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid5 = true;
passing0 = 1;
}
}
if(!valid5){
const err15 = {instancePath:instancePath+"/check",schemaPath:"#/properties/check/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
else {
errors = _errs8;
if(vErrors !== null){
if(_errs8){
vErrors.length = _errs8;
}
else {
vErrors = null;
}
}
}
}
if(data.checks !== undefined){
let data5 = data.checks;
if(typeof data5 === "string"){
if(!pattern9.test(data5)){
const err16 = {instancePath:instancePath+"/checks",schemaPath:"#/$defs/path/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
}
else {
const err17 = {instancePath:instancePath+"/checks",schemaPath:"#/$defs/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
if(data.builders !== undefined){
let data6 = data.builders;
if(typeof data6 === "string"){
if(!pattern5.test(data6)){
const err18 = {instancePath:instancePath+"/builders",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
else {
const err19 = {instancePath:instancePath+"/builders",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
if(data.tiers !== undefined){
let data7 = data.tiers;
if(Array.isArray(data7)){
if(data7.length < 1){
const err20 = {instancePath:instancePath+"/tiers",schemaPath:"#/properties/tiers/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
const len1 = data7.length;
for(let i2=0; i2<len1; i2++){
let data8 = data7[i2];
if(data8 && typeof data8 == "object" && !Array.isArray(data8)){
if(data8.tier === undefined){
const err21 = {instancePath:instancePath+"/tiers/" + i2,schemaPath:"#/properties/tiers/items/required",keyword:"required",params:{missingProperty: "tier"},message:"must have required property '"+"tier"+"'"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
if(data8.agent === undefined){
const err22 = {instancePath:instancePath+"/tiers/" + i2,schemaPath:"#/properties/tiers/items/required",keyword:"required",params:{missingProperty: "agent"},message:"must have required property '"+"agent"+"'"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
for(const key2 in data8){
if(!(((((key2 === "tier") || (key2 === "agent")) || (key2 === "kinds")) || (key2 === "session")) || (pattern4.test(key2)))){
const err23 = {instancePath:instancePath+"/tiers/" + i2,schemaPath:"#/properties/tiers/items/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key2},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
if(data8.tier !== undefined){
let data9 = data8.tier;
if(typeof data9 === "string"){
if(!pattern16.test(data9)){
const err24 = {instancePath:instancePath+"/tiers/" + i2+"/tier",schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
}
else {
const err25 = {instancePath:instancePath+"/tiers/" + i2+"/tier",schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
if(data8.agent !== undefined){
let data10 = data8.agent;
if(typeof data10 === "string"){
if(func3(data10) < 1){
const err26 = {instancePath:instancePath+"/tiers/" + i2+"/agent",schemaPath:"#/properties/tiers/items/properties/agent/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
if(!pattern29.test(data10)){
const err27 = {instancePath:instancePath+"/tiers/" + i2+"/agent",schemaPath:"#/properties/tiers/items/properties/agent/pattern",keyword:"pattern",params:{pattern: "^[^\\u0000-\\u001f]+$"},message:"must match pattern \""+"^[^\\u0000-\\u001f]+$"+"\""};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
}
else {
const err28 = {instancePath:instancePath+"/tiers/" + i2+"/agent",schemaPath:"#/properties/tiers/items/properties/agent/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
}
if(data8.kinds !== undefined){
let data11 = data8.kinds;
if(Array.isArray(data11)){
if(data11.length < 1){
const err29 = {instancePath:instancePath+"/tiers/" + i2+"/kinds",schemaPath:"#/properties/tiers/items/properties/kinds/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
const len2 = data11.length;
for(let i3=0; i3<len2; i3++){
let data12 = data11[i3];
if(typeof data12 === "string"){
if(!pattern16.test(data12)){
const err30 = {instancePath:instancePath+"/tiers/" + i2+"/kinds/" + i3,schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
}
else {
const err31 = {instancePath:instancePath+"/tiers/" + i2+"/kinds/" + i3,schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
}
let i4 = data11.length;
let j1;
if(i4 > 1){
outer1:
for(;i4--;){
for(j1 = i4; j1--;){
if(func0(data11[i4], data11[j1])){
const err32 = {instancePath:instancePath+"/tiers/" + i2+"/kinds",schemaPath:"#/properties/tiers/items/properties/kinds/uniqueItems",keyword:"uniqueItems",params:{i: i4, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i4+" are identical)"};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
break outer1;
}
}
}
}
}
else {
const err33 = {instancePath:instancePath+"/tiers/" + i2+"/kinds",schemaPath:"#/properties/tiers/items/properties/kinds/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
}
if(data8.session !== undefined){
let data13 = data8.session;
if(typeof data13 === "string"){
if(!pattern5.test(data13)){
const err34 = {instancePath:instancePath+"/tiers/" + i2+"/session",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
}
else {
const err35 = {instancePath:instancePath+"/tiers/" + i2+"/session",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
}
}
else {
const err36 = {instancePath:instancePath+"/tiers/" + i2,schemaPath:"#/properties/tiers/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
}
}
else {
const err37 = {instancePath:instancePath+"/tiers",schemaPath:"#/properties/tiers/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
}
if(data.publish !== undefined){
let data14 = data.publish;
if(data14 && typeof data14 == "object" && !Array.isArray(data14)){
if(data14.repo === undefined){
const err38 = {instancePath:instancePath+"/publish",schemaPath:"#/properties/publish/required",keyword:"required",params:{missingProperty: "repo"},message:"must have required property '"+"repo"+"'"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
for(const key3 in data14){
if(!((((((key3 === "forge") || (key3 === "repo")) || (key3 === "base")) || (key3 === "branchPrefix")) || (key3 === "head")) || (pattern4.test(key3)))){
const err39 = {instancePath:instancePath+"/publish",schemaPath:"#/properties/publish/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key3},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
}
if(data14.forge !== undefined){
if(!(data14.forge === "github")){
const err40 = {instancePath:instancePath+"/publish/forge",schemaPath:"#/properties/publish/properties/forge/enum",keyword:"enum",params:{allowedValues: schema74.properties.publish.properties.forge.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
}
if(data14.repo !== undefined){
let data16 = data14.repo;
if(typeof data16 === "string"){
if(!pattern66.test(data16)){
const err41 = {instancePath:instancePath+"/publish/repo",schemaPath:"#/properties/publish/properties/repo/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$"+"\""};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
}
}
else {
const err42 = {instancePath:instancePath+"/publish/repo",schemaPath:"#/properties/publish/properties/repo/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
}
}
if(data14.base !== undefined){
let data17 = data14.base;
if(typeof data17 === "string"){
if(func3(data17) < 1){
const err43 = {instancePath:instancePath+"/publish/base",schemaPath:"#/properties/publish/properties/base/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
}
else {
const err44 = {instancePath:instancePath+"/publish/base",schemaPath:"#/properties/publish/properties/base/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
}
if(data14.branchPrefix !== undefined){
let data18 = data14.branchPrefix;
if(typeof data18 === "string"){
if(func3(data18) < 1){
const err45 = {instancePath:instancePath+"/publish/branchPrefix",schemaPath:"#/properties/publish/properties/branchPrefix/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err45];
}
else {
vErrors.push(err45);
}
errors++;
}
if(!pattern67.test(data18)){
const err46 = {instancePath:instancePath+"/publish/branchPrefix",schemaPath:"#/properties/publish/properties/branchPrefix/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9._/-]+$"},message:"must match pattern \""+"^[A-Za-z0-9._/-]+$"+"\""};
if(vErrors === null){
vErrors = [err46];
}
else {
vErrors.push(err46);
}
errors++;
}
}
else {
const err47 = {instancePath:instancePath+"/publish/branchPrefix",schemaPath:"#/properties/publish/properties/branchPrefix/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err47];
}
else {
vErrors.push(err47);
}
errors++;
}
}
if(data14.head !== undefined){
let data19 = data14.head;
if(typeof data19 === "string"){
if(!pattern66.test(data19)){
const err48 = {instancePath:instancePath+"/publish/head",schemaPath:"#/properties/publish/properties/head/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}$"+"\""};
if(vErrors === null){
vErrors = [err48];
}
else {
vErrors.push(err48);
}
errors++;
}
}
else {
const err49 = {instancePath:instancePath+"/publish/head",schemaPath:"#/properties/publish/properties/head/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err49];
}
else {
vErrors.push(err49);
}
errors++;
}
}
}
else {
const err50 = {instancePath:instancePath+"/publish",schemaPath:"#/properties/publish/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err50];
}
else {
vErrors.push(err50);
}
errors++;
}
}
}
else {
const err51 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err51];
}
else {
vErrors.push(err51);
}
errors++;
}
validate40.errors = vErrors;
return errors === 0;
}
validate40.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema81 = {"type":"object","properties":{"published":{"type":"boolean"},"title":{"type":"string","maxLength":60,"pattern":"^[^\\u0000-\\u001f\\u007f-\\u009f]*$"},"line":{"type":"string","maxLength":140,"pattern":"^[^\\u0000-\\u001f\\u007f-\\u009f]*$"},"cover":{"$ref":"#/$defs/path"}},"patternProperties":{"^x-":true},"additionalProperties":false};
const pattern70 = new RegExp("^[^\\u0000-\\u001f\\u007f-\\u009f]*$", "u");

function validate42(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate42.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 in data){
if(!(((((key0 === "published") || (key0 === "title")) || (key0 === "line")) || (key0 === "cover")) || (pattern4.test(key0)))){
const err0 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.published !== undefined){
if(typeof data.published !== "boolean"){
const err1 = {instancePath:instancePath+"/published",schemaPath:"#/properties/published/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.title !== undefined){
let data1 = data.title;
if(typeof data1 === "string"){
if(func3(data1) > 60){
const err2 = {instancePath:instancePath+"/title",schemaPath:"#/properties/title/maxLength",keyword:"maxLength",params:{limit: 60},message:"must NOT have more than 60 characters"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
if(!pattern70.test(data1)){
const err3 = {instancePath:instancePath+"/title",schemaPath:"#/properties/title/pattern",keyword:"pattern",params:{pattern: "^[^\\u0000-\\u001f\\u007f-\\u009f]*$"},message:"must match pattern \""+"^[^\\u0000-\\u001f\\u007f-\\u009f]*$"+"\""};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/title",schemaPath:"#/properties/title/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.line !== undefined){
let data2 = data.line;
if(typeof data2 === "string"){
if(func3(data2) > 140){
const err5 = {instancePath:instancePath+"/line",schemaPath:"#/properties/line/maxLength",keyword:"maxLength",params:{limit: 140},message:"must NOT have more than 140 characters"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
if(!pattern70.test(data2)){
const err6 = {instancePath:instancePath+"/line",schemaPath:"#/properties/line/pattern",keyword:"pattern",params:{pattern: "^[^\\u0000-\\u001f\\u007f-\\u009f]*$"},message:"must match pattern \""+"^[^\\u0000-\\u001f\\u007f-\\u009f]*$"+"\""};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
else {
const err7 = {instancePath:instancePath+"/line",schemaPath:"#/properties/line/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
if(data.cover !== undefined){
let data3 = data.cover;
if(typeof data3 === "string"){
if(!pattern9.test(data3)){
const err8 = {instancePath:instancePath+"/cover",schemaPath:"#/$defs/path/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
else {
const err9 = {instancePath:instancePath+"/cover",schemaPath:"#/$defs/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
}
else {
const err10 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
validate42.errors = vErrors;
return errors === 0;
}
validate42.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema85 = {"type":"object","required":["name"],"properties":{"name":{"$ref":"#/$defs/kindName"},"broker":{"type":"string","minLength":1},"scope":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^[^\\u0000-\\u001f]+$"}}},"patternProperties":{"^x-":true},"additionalProperties":false};

function validate44(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate44.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.name === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
for(const key0 in data){
if(!((((key0 === "name") || (key0 === "broker")) || (key0 === "scope")) || (pattern4.test(key0)))){
const err1 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.name !== undefined){
let data0 = data.name;
if(typeof data0 === "string"){
if(!pattern16.test(data0)){
const err2 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
else {
const err3 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.broker !== undefined){
let data1 = data.broker;
if(typeof data1 === "string"){
if(func3(data1) < 1){
const err4 = {instancePath:instancePath+"/broker",schemaPath:"#/properties/broker/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
else {
const err5 = {instancePath:instancePath+"/broker",schemaPath:"#/properties/broker/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
if(data.scope !== undefined){
let data2 = data.scope;
if(Array.isArray(data2)){
const len0 = data2.length;
for(let i0=0; i0<len0; i0++){
let data3 = data2[i0];
if(typeof data3 === "string"){
if(func3(data3) < 1){
const err6 = {instancePath:instancePath+"/scope/" + i0,schemaPath:"#/properties/scope/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
if(!pattern29.test(data3)){
const err7 = {instancePath:instancePath+"/scope/" + i0,schemaPath:"#/properties/scope/items/pattern",keyword:"pattern",params:{pattern: "^[^\\u0000-\\u001f]+$"},message:"must match pattern \""+"^[^\\u0000-\\u001f]+$"+"\""};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/scope/" + i0,schemaPath:"#/properties/scope/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
let i1 = data2.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data2[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err9 = {instancePath:instancePath+"/scope",schemaPath:"#/properties/scope/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err10 = {instancePath:instancePath+"/scope",schemaPath:"#/properties/scope/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
}
else {
const err11 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
validate44.errors = vErrors;
return errors === 0;
}
validate44.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate37(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate37.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 in data){
if(!((func1.call(schema69.properties, key0)) || (pattern4.test(key0)))){
const err0 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.intent !== undefined){
let data0 = data.intent;
if(typeof data0 === "string"){
if(func3(data0) < 1){
const err1 = {instancePath:instancePath+"/intent",schemaPath:"#/properties/intent/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/intent",schemaPath:"#/properties/intent/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.services !== undefined){
let data1 = data.services;
if(Array.isArray(data1)){
const len0 = data1.length;
for(let i0=0; i0<len0; i0++){
if(!(validate38(data1[i0], {instancePath:instancePath+"/services/" + i0,parentData:data1,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate38.errors : vErrors.concat(validate38.errors);
errors = vErrors.length;
}
}
}
else {
const err3 = {instancePath:instancePath+"/services",schemaPath:"#/properties/services/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.factory !== undefined){
if(!(validate40(data.factory, {instancePath:instancePath+"/factory",parentData:data,parentDataProperty:"factory",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate40.errors : vErrors.concat(validate40.errors);
errors = vErrors.length;
}
}
if(data.listing !== undefined){
if(!(validate42(data.listing, {instancePath:instancePath+"/listing",parentData:data,parentDataProperty:"listing",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate42.errors : vErrors.concat(validate42.errors);
errors = vErrors.length;
}
}
if(data.publisher !== undefined){
let data5 = data.publisher;
if(typeof data5 === "string"){
if(func3(data5) < 1){
const err4 = {instancePath:instancePath+"/publisher",schemaPath:"#/properties/publisher/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if(!pattern73.test(data5)){
const err5 = {instancePath:instancePath+"/publisher",schemaPath:"#/properties/publisher/pattern",keyword:"pattern",params:{pattern: "\\S"},message:"must match pattern \""+"\\S"+"\""};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/publisher",schemaPath:"#/properties/publisher/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.replicate !== undefined){
let data6 = data.replicate;
if(data6 && typeof data6 == "object" && !Array.isArray(data6)){
for(const key1 in data6){
if(!(((((key1 === "remote") || (key1 === "refs")) || (key1 === "on")) || (key1 === "every")) || (pattern4.test(key1)))){
const err7 = {instancePath:instancePath+"/replicate",schemaPath:"#/$defs/boxReplicate/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
if(data6.remote !== undefined){
let data7 = data6.remote;
if(typeof data7 === "string"){
if(!pattern75.test(data7)){
const err8 = {instancePath:instancePath+"/replicate/remote",schemaPath:"#/$defs/boxReplicate/properties/remote/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"+"\""};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
else {
const err9 = {instancePath:instancePath+"/replicate/remote",schemaPath:"#/$defs/boxReplicate/properties/remote/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
if(data6.refs !== undefined){
let data8 = data6.refs;
if(Array.isArray(data8)){
if(data8.length < 1){
const err10 = {instancePath:instancePath+"/replicate/refs",schemaPath:"#/$defs/boxReplicate/properties/refs/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
const len1 = data8.length;
for(let i1=0; i1<len1; i1++){
let data9 = data8[i1];
if(!((((data9 === "work") || (data9 === "kept")) || (data9 === "wip")) || (data9 === "ledger"))){
const err11 = {instancePath:instancePath+"/replicate/refs/" + i1,schemaPath:"#/$defs/boxReplicate/properties/refs/items/enum",keyword:"enum",params:{allowedValues: schema83.properties.refs.items.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
let i2 = data8.length;
let j0;
if(i2 > 1){
outer0:
for(;i2--;){
for(j0 = i2; j0--;){
if(func0(data8[i2], data8[j0])){
const err12 = {instancePath:instancePath+"/replicate/refs",schemaPath:"#/$defs/boxReplicate/properties/refs/uniqueItems",keyword:"uniqueItems",params:{i: i2, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i2+" are identical)"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err13 = {instancePath:instancePath+"/replicate/refs",schemaPath:"#/$defs/boxReplicate/properties/refs/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
if(data6.on !== undefined){
let data10 = data6.on;
if(Array.isArray(data10)){
const len2 = data10.length;
for(let i3=0; i3<len2; i3++){
let data11 = data10[i3];
if(!((data11 === "save") || (data11 === "release"))){
const err14 = {instancePath:instancePath+"/replicate/on/" + i3,schemaPath:"#/$defs/boxReplicate/properties/on/items/enum",keyword:"enum",params:{allowedValues: schema83.properties.on.items.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
let i4 = data10.length;
let j1;
if(i4 > 1){
outer1:
for(;i4--;){
for(j1 = i4; j1--;){
if(func0(data10[i4], data10[j1])){
const err15 = {instancePath:instancePath+"/replicate/on",schemaPath:"#/$defs/boxReplicate/properties/on/uniqueItems",keyword:"uniqueItems",params:{i: i4, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i4+" are identical)"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
break outer1;
}
}
}
}
}
else {
const err16 = {instancePath:instancePath+"/replicate/on",schemaPath:"#/$defs/boxReplicate/properties/on/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
}
if(data6.every !== undefined){
let data12 = data6.every;
if(typeof data12 === "string"){
if(!pattern76.test(data12)){
const err17 = {instancePath:instancePath+"/replicate/every",schemaPath:"#/$defs/boxReplicate/properties/every/pattern",keyword:"pattern",params:{pattern: "^[1-9][0-9]*(s|m|h)$"},message:"must match pattern \""+"^[1-9][0-9]*(s|m|h)$"+"\""};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
else {
const err18 = {instancePath:instancePath+"/replicate/every",schemaPath:"#/$defs/boxReplicate/properties/every/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
}
else {
const err19 = {instancePath:instancePath+"/replicate",schemaPath:"#/$defs/boxReplicate/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
if(data.ship !== undefined){
let data13 = data.ship;
if(data13 && typeof data13 == "object" && !Array.isArray(data13)){
if(data13.op === undefined){
const err20 = {instancePath:instancePath+"/ship",schemaPath:"#/$defs/boxShip/required",keyword:"required",params:{missingProperty: "op"},message:"must have required property '"+"op"+"'"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
for(const key2 in data13){
if(!(((((key2 === "op") || (key2 === "gate")) || (key2 === "env")) || (key2 === "bookkeeping")) || (pattern4.test(key2)))){
const err21 = {instancePath:instancePath+"/ship",schemaPath:"#/$defs/boxShip/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key2},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
if(data13.op !== undefined){
let data14 = data13.op;
if(typeof data14 === "string"){
if(!pattern75.test(data14)){
const err22 = {instancePath:instancePath+"/ship/op",schemaPath:"#/$defs/boxShip/properties/op/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"+"\""};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
else {
const err23 = {instancePath:instancePath+"/ship/op",schemaPath:"#/$defs/boxShip/properties/op/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
if(data13.gate !== undefined){
let data15 = data13.gate;
if(typeof data15 === "string"){
if(!pattern75.test(data15)){
const err24 = {instancePath:instancePath+"/ship/gate",schemaPath:"#/$defs/boxShip/properties/gate/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"+"\""};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
}
else {
const err25 = {instancePath:instancePath+"/ship/gate",schemaPath:"#/$defs/boxShip/properties/gate/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
if(data13.env !== undefined){
let data16 = data13.env;
if(typeof data16 === "string"){
if(!pattern75.test(data16)){
const err26 = {instancePath:instancePath+"/ship/env",schemaPath:"#/$defs/boxShip/properties/env/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$"+"\""};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
else {
const err27 = {instancePath:instancePath+"/ship/env",schemaPath:"#/$defs/boxShip/properties/env/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
}
if(data13.bookkeeping !== undefined){
let data17 = data13.bookkeeping;
if(Array.isArray(data17)){
const len3 = data17.length;
for(let i5=0; i5<len3; i5++){
let data18 = data17[i5];
if(typeof data18 === "string"){
if(func3(data18) < 1){
const err28 = {instancePath:instancePath+"/ship/bookkeeping/" + i5,schemaPath:"#/$defs/boxShip/properties/bookkeeping/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
if(!pattern81.test(data18)){
const err29 = {instancePath:instancePath+"/ship/bookkeeping/" + i5,schemaPath:"#/$defs/boxShip/properties/bookkeeping/items/pattern",keyword:"pattern",params:{pattern: "^(?!/)(?!.*(^|/)\\.\\.(/|$))[^\\n]+$"},message:"must match pattern \""+"^(?!/)(?!.*(^|/)\\.\\.(/|$))[^\\n]+$"+"\""};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
}
else {
const err30 = {instancePath:instancePath+"/ship/bookkeeping/" + i5,schemaPath:"#/$defs/boxShip/properties/bookkeeping/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
}
let i6 = data17.length;
let j2;
if(i6 > 1){
const indices0 = {};
for(;i6--;){
let item0 = data17[i6];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j2 = indices0[item0];
const err31 = {instancePath:instancePath+"/ship/bookkeeping",schemaPath:"#/$defs/boxShip/properties/bookkeeping/uniqueItems",keyword:"uniqueItems",params:{i: i6, j: j2},message:"must NOT have duplicate items (items ## "+j2+" and "+i6+" are identical)"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
break;
}
indices0[item0] = i6;
}
}
}
else {
const err32 = {instancePath:instancePath+"/ship/bookkeeping",schemaPath:"#/$defs/boxShip/properties/bookkeeping/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
}
}
}
else {
const err33 = {instancePath:instancePath+"/ship",schemaPath:"#/$defs/boxShip/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
}
if(data.capabilities !== undefined){
let data19 = data.capabilities;
if(Array.isArray(data19)){
const len4 = data19.length;
for(let i7=0; i7<len4; i7++){
if(!(validate44(data19[i7], {instancePath:instancePath+"/capabilities/" + i7,parentData:data19,parentDataProperty:i7,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate44.errors : vErrors.concat(validate44.errors);
errors = vErrors.length;
}
}
}
else {
const err34 = {instancePath:instancePath+"/capabilities",schemaPath:"#/properties/capabilities/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
}
if(data.host !== undefined){
let data21 = data.host;
if(typeof data21 === "string"){
if(!pattern5.test(data21)){
const err35 = {instancePath:instancePath+"/host",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
}
else {
const err36 = {instancePath:instancePath+"/host",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
}
if(data.slot !== undefined){
let data22 = data.slot;
if(!(((typeof data22 == "number") && (!(data22 % 1) && !isNaN(data22))) && (isFinite(data22)))){
const err37 = {instancePath:instancePath+"/slot",schemaPath:"#/properties/slot/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
if((typeof data22 == "number") && (isFinite(data22))){
if(data22 < 0 || isNaN(data22)){
const err38 = {instancePath:instancePath+"/slot",schemaPath:"#/properties/slot/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
}
}
if(data.ports !== undefined){
let data23 = data.ports;
if(data23 && typeof data23 == "object" && !Array.isArray(data23)){
for(const key3 in data23){
const _errs49 = errors;
if(typeof key3 === "string"){
if(!pattern16.test(key3)){
const err39 = {instancePath:instancePath+"/ports",schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\"",propertyName:key3};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
}
else {
const err40 = {instancePath:instancePath+"/ports",schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key3};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
var valid19 = _errs49 === errors;
if(!valid19){
const err41 = {instancePath:instancePath+"/ports",schemaPath:"#/properties/ports/propertyNames",keyword:"propertyNames",params:{propertyName: key3},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
}
}
for(const key4 in data23){
let data24 = data23[key4];
if(!(((typeof data24 == "number") && (!(data24 % 1) && !isNaN(data24))) && (isFinite(data24)))){
const err42 = {instancePath:instancePath+"/ports/" + key4.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/ports/additionalProperties/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
}
if((typeof data24 == "number") && (isFinite(data24))){
if(data24 > 65534 || isNaN(data24)){
const err43 = {instancePath:instancePath+"/ports/" + key4.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/ports/additionalProperties/maximum",keyword:"maximum",params:{comparison: "<=", limit: 65534},message:"must be <= 65534"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
if(data24 < 0 || isNaN(data24)){
const err44 = {instancePath:instancePath+"/ports/" + key4.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/ports/additionalProperties/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
}
}
}
else {
const err45 = {instancePath:instancePath+"/ports",schemaPath:"#/properties/ports/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err45];
}
else {
vErrors.push(err45);
}
errors++;
}
}
if(data.state !== undefined){
let data25 = data.state;
if(data25 && typeof data25 == "object" && !Array.isArray(data25)){
for(const key5 in data25){
const _errs57 = errors;
if(typeof key5 === "string"){
if(!pattern87.test(key5)){
const err46 = {instancePath:instancePath+"/state",schemaPath:"#/properties/state/propertyNames/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z_][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z_][A-Za-z0-9_-]{0,63}$"+"\"",propertyName:key5};
if(vErrors === null){
vErrors = [err46];
}
else {
vErrors.push(err46);
}
errors++;
}
}
else {
const err47 = {instancePath:instancePath+"/state",schemaPath:"#/properties/state/propertyNames/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key5};
if(vErrors === null){
vErrors = [err47];
}
else {
vErrors.push(err47);
}
errors++;
}
var valid22 = _errs57 === errors;
if(!valid22){
const err48 = {instancePath:instancePath+"/state",schemaPath:"#/properties/state/propertyNames",keyword:"propertyNames",params:{propertyName: key5},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err48];
}
else {
vErrors.push(err48);
}
errors++;
}
}
for(const key6 in data25){
let data26 = data25[key6];
if(typeof data26 === "string"){
if(func3(data26) < 1){
const err49 = {instancePath:instancePath+"/state/" + key6.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/state/additionalProperties/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err49];
}
else {
vErrors.push(err49);
}
errors++;
}
}
else {
const err50 = {instancePath:instancePath+"/state/" + key6.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/state/additionalProperties/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err50];
}
else {
vErrors.push(err50);
}
errors++;
}
}
}
else {
const err51 = {instancePath:instancePath+"/state",schemaPath:"#/properties/state/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err51];
}
else {
vErrors.push(err51);
}
errors++;
}
}
if(data.cookies !== undefined){
let data27 = data.cookies;
if(Array.isArray(data27)){
const len5 = data27.length;
for(let i8=0; i8<len5; i8++){
let data28 = data27[i8];
if(typeof data28 === "string"){
if(!pattern88.test(data28)){
const err52 = {instancePath:instancePath+"/cookies/" + i8,schemaPath:"#/properties/cookies/items/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z][A-Za-z0-9_-]{0,63}$"+"\""};
if(vErrors === null){
vErrors = [err52];
}
else {
vErrors.push(err52);
}
errors++;
}
}
else {
const err53 = {instancePath:instancePath+"/cookies/" + i8,schemaPath:"#/properties/cookies/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err53];
}
else {
vErrors.push(err53);
}
errors++;
}
}
let i9 = data27.length;
let j3;
if(i9 > 1){
const indices1 = {};
for(;i9--;){
let item1 = data27[i9];
if(typeof item1 !== "string"){
continue;
}
if(typeof indices1[item1] == "number"){
j3 = indices1[item1];
const err54 = {instancePath:instancePath+"/cookies",schemaPath:"#/properties/cookies/uniqueItems",keyword:"uniqueItems",params:{i: i9, j: j3},message:"must NOT have duplicate items (items ## "+j3+" and "+i9+" are identical)"};
if(vErrors === null){
vErrors = [err54];
}
else {
vErrors.push(err54);
}
errors++;
break;
}
indices1[item1] = i9;
}
}
}
else {
const err55 = {instancePath:instancePath+"/cookies",schemaPath:"#/properties/cookies/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err55];
}
else {
vErrors.push(err55);
}
errors++;
}
}
if(data.host !== undefined){
if(data.slot === undefined){
const err56 = {instancePath,schemaPath:"#/dependentRequired",keyword:"dependentRequired",params:{property: "host",
    missingProperty: "slot",
    depsCount: 1,
    deps: "slot"},message:"must have property slot when property host is present"};
if(vErrors === null){
vErrors = [err56];
}
else {
vErrors.push(err56);
}
errors++;
}
}
if(data.slot !== undefined){
if(data.host === undefined){
const err57 = {instancePath,schemaPath:"#/dependentRequired",keyword:"dependentRequired",params:{property: "slot",
    missingProperty: "host",
    depsCount: 1,
    deps: "host"},message:"must have property host when property slot is present"};
if(vErrors === null){
vErrors = [err57];
}
else {
vErrors.push(err57);
}
errors++;
}
}
if(data.ports !== undefined){
if(data.host === undefined){
const err58 = {instancePath,schemaPath:"#/dependentRequired",keyword:"dependentRequired",params:{property: "ports",
    missingProperty: "host",
    depsCount: 1,
    deps: "host"},message:"must have property host when property ports is present"};
if(vErrors === null){
vErrors = [err58];
}
else {
vErrors.push(err58);
}
errors++;
}
}
if(data.state !== undefined){
if(data.host === undefined){
const err59 = {instancePath,schemaPath:"#/dependentRequired",keyword:"dependentRequired",params:{property: "state",
    missingProperty: "host",
    depsCount: 1,
    deps: "host"},message:"must have property host when property state is present"};
if(vErrors === null){
vErrors = [err59];
}
else {
vErrors.push(err59);
}
errors++;
}
}
if(data.cookies !== undefined){
if(data.host === undefined){
const err60 = {instancePath,schemaPath:"#/dependentRequired",keyword:"dependentRequired",params:{property: "cookies",
    missingProperty: "host",
    depsCount: 1,
    deps: "host"},message:"must have property host when property cookies is present"};
if(vErrors === null){
vErrors = [err60];
}
else {
vErrors.push(err60);
}
errors++;
}
}
}
else {
const err61 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err61];
}
else {
vErrors.push(err61);
}
errors++;
}
validate37.errors = vErrors;
return errors === 0;
}
validate37.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate24(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate24.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs2 = errors;
let valid1 = true;
const _errs3 = errors;
if(errors === _errs3){
if(data && typeof data == "object" && !Array.isArray(data)){
let missing0;
if((data.kind === undefined) && (missing0 = "kind")){
const err0 = {};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
else {
if(data.kind !== undefined){
if("other" !== data.kind){
const err1 = {};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
}
}
else {
const err2 = {};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
var _valid0 = _errs3 === errors;
errors = _errs2;
if(vErrors !== null){
if(_errs2){
vErrors.length = _errs2;
}
else {
vErrors = null;
}
}
if(_valid0){
const _errs6 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.because === undefined){
const err3 = {instancePath,schemaPath:"#/allOf/0/then/required",keyword:"required",params:{missingProperty: "because"},message:"must have required property '"+"because"+"'"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
if(data.because !== undefined){
if(typeof data.because !== "string"){
const err4 = {instancePath:instancePath+"/because",schemaPath:"#/allOf/0/then/properties/because/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
}
else {
const err5 = {instancePath,schemaPath:"#/allOf/0/then/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
var _valid0 = _errs6 === errors;
valid1 = _valid0;
if(valid1){
var props0 = {};
props0.because = true;
props0.kind = true;
}
}
if(!valid1){
const err6 = {instancePath,schemaPath:"#/allOf/0/if",keyword:"if",params:{failingKeyword: "then"},message:"must match \"then\" schema"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
const _errs11 = errors;
let valid4 = true;
const _errs12 = errors;
if(errors === _errs12){
if(data && typeof data == "object" && !Array.isArray(data)){
let missing1;
if((data.kind === undefined) && (missing1 = "kind")){
const err7 = {};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
else {
if(data.kind !== undefined){
if("repo" !== data.kind){
const err8 = {};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
}
}
else {
const err9 = {};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
var _valid1 = _errs12 === errors;
errors = _errs11;
if(vErrors !== null){
if(_errs11){
vErrors.length = _errs11;
}
else {
vErrors = null;
}
}
let ifClause0;
if(_valid1){
const _errs15 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.repo === undefined){
const err10 = {instancePath,schemaPath:"#/allOf/1/then/required",keyword:"required",params:{missingProperty: "repo"},message:"must have required property '"+"repo"+"'"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
if(data.dir !== undefined){
const err11 = {instancePath:instancePath+"/dir",schemaPath:"#/allOf/1/then/properties/dir/false schema",keyword:"false schema",params:{},message:"boolean schema is false"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
var _valid1 = _errs15 === errors;
valid4 = _valid1;
if(valid4){
var props1 = {};
props1.repo = true;
props1.dir = true;
props1.kind = true;
}
ifClause0 = "then";
}
else {
const _errs16 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.dir === undefined){
const err12 = {instancePath,schemaPath:"#/allOf/1/else/required",keyword:"required",params:{missingProperty: "dir"},message:"must have required property '"+"dir"+"'"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
if(data.repo !== undefined){
const err13 = {instancePath:instancePath+"/repo",schemaPath:"#/allOf/1/else/properties/repo/false schema",keyword:"false schema",params:{},message:"boolean schema is false"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
var _valid1 = _errs16 === errors;
valid4 = _valid1;
if(valid4){
if(props1 !== true){
props1 = props1 || {};
props1.dir = true;
props1.repo = true;
}
}
ifClause0 = "else";
}
if(!valid4){
const err14 = {instancePath,schemaPath:"#/allOf/1/if",keyword:"if",params:{failingKeyword: ifClause0},message:"must match \""+ifClause0+"\" schema"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
if(props0 !== true && props1 !== undefined){
if(props1 === true){
props0 = true;
}
else {
props0 = props0 || {};
Object.assign(props0, props1);
}
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.name === undefined){
const err15 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
if(data.kind === undefined){
const err16 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
for(const key0 in data){
if(!((func1.call(schema40.properties, key0)) || (pattern4.test(key0)))){
const err17 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
if(data.name !== undefined){
let data5 = data.name;
if(typeof data5 === "string"){
if(!pattern5.test(data5)){
const err18 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
else {
const err19 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
if(data.dir !== undefined){
let data6 = data.dir;
if(typeof data6 === "string"){
if(!pattern15.test(data6)){
const err20 = {instancePath:instancePath+"/dir",schemaPath:"#/$defs/dir/pattern",keyword:"pattern",params:{pattern: "^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$"},message:"must match pattern \""+"^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$"+"\""};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
else {
const err21 = {instancePath:instancePath+"/dir",schemaPath:"#/$defs/dir/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
if(data.kind !== undefined){
let data7 = data.kind;
if(typeof data7 === "string"){
if(!pattern16.test(data7)){
const err22 = {instancePath:instancePath+"/kind",schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
else {
const err23 = {instancePath:instancePath+"/kind",schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
if(data.kindPackage !== undefined){
let data8 = data.kindPackage;
if(typeof data8 === "string"){
if(func3(data8) < 1){
const err24 = {instancePath:instancePath+"/kindPackage",schemaPath:"#/properties/kindPackage/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
}
else {
const err25 = {instancePath:instancePath+"/kindPackage",schemaPath:"#/properties/kindPackage/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
if(data.repo !== undefined){
if(!(validate25(data.repo, {instancePath:instancePath+"/repo",parentData:data,parentDataProperty:"repo",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate25.errors : vErrors.concat(validate25.errors);
errors = vErrors.length;
}
}
if(data.roles !== undefined){
let data10 = data.roles;
if(Array.isArray(data10)){
const len0 = data10.length;
for(let i0=0; i0<len0; i0++){
let data11 = data10[i0];
const _errs33 = errors;
let valid14 = false;
let passing0 = null;
const _errs34 = errors;
if(typeof data11 === "string"){
if(!pattern16.test(data11)){
const err26 = {instancePath:instancePath+"/roles/" + i0,schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
else {
const err27 = {instancePath:instancePath+"/roles/" + i0,schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
var _valid2 = _errs34 === errors;
if(_valid2){
valid14 = true;
passing0 = 0;
}
const _errs37 = errors;
if(data11 && typeof data11 == "object" && !Array.isArray(data11)){
if(data11.name === undefined){
const err28 = {instancePath:instancePath+"/roles/" + i0,schemaPath:"#/properties/roles/items/oneOf/1/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
for(const key1 in data11){
if(!(((key1 === "name") || (key1 === "path")) || (pattern4.test(key1)))){
const err29 = {instancePath:instancePath+"/roles/" + i0,schemaPath:"#/properties/roles/items/oneOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
}
if(data11.name !== undefined){
let data12 = data11.name;
if(typeof data12 === "string"){
if(!pattern16.test(data12)){
const err30 = {instancePath:instancePath+"/roles/" + i0+"/name",schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
}
else {
const err31 = {instancePath:instancePath+"/roles/" + i0+"/name",schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
}
if(data11.path !== undefined){
let data13 = data11.path;
if(typeof data13 === "string"){
if(!pattern15.test(data13)){
const err32 = {instancePath:instancePath+"/roles/" + i0+"/path",schemaPath:"#/$defs/dir/pattern",keyword:"pattern",params:{pattern: "^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$"},message:"must match pattern \""+"^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$"+"\""};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
}
}
else {
const err33 = {instancePath:instancePath+"/roles/" + i0+"/path",schemaPath:"#/$defs/dir/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
}
}
else {
const err34 = {instancePath:instancePath+"/roles/" + i0,schemaPath:"#/properties/roles/items/oneOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
var _valid2 = _errs37 === errors;
if(_valid2 && valid14){
valid14 = false;
passing0 = [passing0, 1];
}
else {
if(_valid2){
valid14 = true;
passing0 = 1;
}
}
if(!valid14){
const err35 = {instancePath:instancePath+"/roles/" + i0,schemaPath:"#/properties/roles/items/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
else {
errors = _errs33;
if(vErrors !== null){
if(_errs33){
vErrors.length = _errs33;
}
else {
vErrors = null;
}
}
}
}
}
else {
const err36 = {instancePath:instancePath+"/roles",schemaPath:"#/properties/roles/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
}
if(data.generated !== undefined){
let data14 = data.generated;
if(Array.isArray(data14)){
const len1 = data14.length;
for(let i1=0; i1<len1; i1++){
if(!(validate27(data14[i1], {instancePath:instancePath+"/generated/" + i1,parentData:data14,parentDataProperty:i1,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate27.errors : vErrors.concat(validate27.errors);
errors = vErrors.length;
}
}
}
else {
const err37 = {instancePath:instancePath+"/generated",schemaPath:"#/properties/generated/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
}
if(data.outputs !== undefined){
let data16 = data.outputs;
if(Array.isArray(data16)){
const len2 = data16.length;
for(let i2=0; i2<len2; i2++){
let data17 = data16[i2];
if(typeof data17 === "string"){
if(func3(data17) > 255){
const err38 = {instancePath:instancePath+"/outputs/" + i2,schemaPath:"#/$defs/outputName/maxLength",keyword:"maxLength",params:{limit: 255},message:"must NOT have more than 255 characters"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
if(func3(data17) < 1){
const err39 = {instancePath:instancePath+"/outputs/" + i2,schemaPath:"#/$defs/outputName/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
if(!pattern29.test(data17)){
const err40 = {instancePath:instancePath+"/outputs/" + i2,schemaPath:"#/$defs/outputName/pattern",keyword:"pattern",params:{pattern: "^[^\\u0000-\\u001f]+$"},message:"must match pattern \""+"^[^\\u0000-\\u001f]+$"+"\""};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
}
else {
const err41 = {instancePath:instancePath+"/outputs/" + i2,schemaPath:"#/$defs/outputName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
}
}
let i3 = data16.length;
let j0;
if(i3 > 1){
outer0:
for(;i3--;){
for(j0 = i3; j0--;){
if(func0(data16[i3], data16[j0])){
const err42 = {instancePath:instancePath+"/outputs",schemaPath:"#/properties/outputs/uniqueItems",keyword:"uniqueItems",params:{i: i3, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i3+" are identical)"};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err43 = {instancePath:instancePath+"/outputs",schemaPath:"#/properties/outputs/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
}
if(data.fields !== undefined){
let data18 = data.fields;
if(data18 && typeof data18 == "object" && !Array.isArray(data18)){
for(const key2 in data18){
const _errs57 = errors;
if(typeof key2 === "string"){
if(!pattern30.test(key2)){
const err44 = {instancePath:instancePath+"/fields",schemaPath:"#/$defs/memberFields/propertyNames/pattern",keyword:"pattern",params:{pattern: "^[a-z][A-Za-z0-9]{0,39}$"},message:"must match pattern \""+"^[a-z][A-Za-z0-9]{0,39}$"+"\"",propertyName:key2};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
}
var valid26 = _errs57 === errors;
if(!valid26){
const err45 = {instancePath:instancePath+"/fields",schemaPath:"#/$defs/memberFields/propertyNames",keyword:"propertyNames",params:{propertyName: key2},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err45];
}
else {
vErrors.push(err45);
}
errors++;
}
}
for(const key3 in data18){
let data19 = data18[key3];
const _errs60 = errors;
let valid28 = false;
let passing1 = null;
const _errs61 = errors;
if(typeof data19 !== "string"){
const err46 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf/0/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err46];
}
else {
vErrors.push(err46);
}
errors++;
}
var _valid3 = _errs61 === errors;
if(_valid3){
valid28 = true;
passing1 = 0;
}
const _errs63 = errors;
if(!(((typeof data19 == "number") && (!(data19 % 1) && !isNaN(data19))) && (isFinite(data19)))){
const err47 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf/1/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err47];
}
else {
vErrors.push(err47);
}
errors++;
}
var _valid3 = _errs63 === errors;
if(_valid3 && valid28){
valid28 = false;
passing1 = [passing1, 1];
}
else {
if(_valid3){
valid28 = true;
passing1 = 1;
}
const _errs65 = errors;
if(typeof data19 !== "boolean"){
const err48 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf/2/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err48];
}
else {
vErrors.push(err48);
}
errors++;
}
var _valid3 = _errs65 === errors;
if(_valid3 && valid28){
valid28 = false;
passing1 = [passing1, 2];
}
else {
if(_valid3){
valid28 = true;
passing1 = 2;
}
const _errs67 = errors;
if(data19 && typeof data19 == "object" && !Array.isArray(data19)){
for(const key4 in data19){
const _errs69 = errors;
if(typeof key4 === "string"){
if(!pattern30.test(key4)){
const err49 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf/3/propertyNames/pattern",keyword:"pattern",params:{pattern: "^[a-z][A-Za-z0-9]{0,39}$"},message:"must match pattern \""+"^[a-z][A-Za-z0-9]{0,39}$"+"\"",propertyName:key4};
if(vErrors === null){
vErrors = [err49];
}
else {
vErrors.push(err49);
}
errors++;
}
}
var valid29 = _errs69 === errors;
if(!valid29){
const err50 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf/3/propertyNames",keyword:"propertyNames",params:{propertyName: key4},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err50];
}
else {
vErrors.push(err50);
}
errors++;
}
}
for(const key5 in data19){
let data20 = data19[key5];
const _errs72 = errors;
let valid31 = false;
let passing2 = null;
const _errs73 = errors;
if(typeof data20 !== "string"){
const err51 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + key5.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf/3/additionalProperties/oneOf/0/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err51];
}
else {
vErrors.push(err51);
}
errors++;
}
var _valid4 = _errs73 === errors;
if(_valid4){
valid31 = true;
passing2 = 0;
}
const _errs75 = errors;
if(!(((typeof data20 == "number") && (!(data20 % 1) && !isNaN(data20))) && (isFinite(data20)))){
const err52 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + key5.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf/3/additionalProperties/oneOf/1/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err52];
}
else {
vErrors.push(err52);
}
errors++;
}
var _valid4 = _errs75 === errors;
if(_valid4 && valid31){
valid31 = false;
passing2 = [passing2, 1];
}
else {
if(_valid4){
valid31 = true;
passing2 = 1;
}
const _errs77 = errors;
if(typeof data20 !== "boolean"){
const err53 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + key5.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf/3/additionalProperties/oneOf/2/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err53];
}
else {
vErrors.push(err53);
}
errors++;
}
var _valid4 = _errs77 === errors;
if(_valid4 && valid31){
valid31 = false;
passing2 = [passing2, 2];
}
else {
if(_valid4){
valid31 = true;
passing2 = 2;
}
}
}
if(!valid31){
const err54 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + key5.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf/3/additionalProperties/oneOf",keyword:"oneOf",params:{passingSchemas: passing2},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err54];
}
else {
vErrors.push(err54);
}
errors++;
}
else {
errors = _errs72;
if(vErrors !== null){
if(_errs72){
vErrors.length = _errs72;
}
else {
vErrors = null;
}
}
}
}
}
else {
const err55 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf/3/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err55];
}
else {
vErrors.push(err55);
}
errors++;
}
var _valid3 = _errs67 === errors;
if(_valid3 && valid28){
valid28 = false;
passing1 = [passing1, 3];
}
else {
if(_valid3){
valid28 = true;
passing1 = 3;
}
}
}
}
if(!valid28){
const err56 = {instancePath:instancePath+"/fields/" + key3.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/memberFields/additionalProperties/oneOf",keyword:"oneOf",params:{passingSchemas: passing1},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err56];
}
else {
vErrors.push(err56);
}
errors++;
}
else {
errors = _errs60;
if(vErrors !== null){
if(_errs60){
vErrors.length = _errs60;
}
else {
vErrors = null;
}
}
}
}
}
else {
const err57 = {instancePath:instancePath+"/fields",schemaPath:"#/$defs/memberFields/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err57];
}
else {
vErrors.push(err57);
}
errors++;
}
}
if(data.runsOn !== undefined){
let data21 = data.runsOn;
if(typeof data21 === "string"){
if(func3(data21) < 1){
const err58 = {instancePath:instancePath+"/runsOn",schemaPath:"#/properties/runsOn/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err58];
}
else {
vErrors.push(err58);
}
errors++;
}
if(!pattern32.test(data21)){
const err59 = {instancePath:instancePath+"/runsOn",schemaPath:"#/properties/runsOn/pattern",keyword:"pattern",params:{pattern: "^[^/\\s]+/\\S+$"},message:"must match pattern \""+"^[^/\\s]+/\\S+$"+"\""};
if(vErrors === null){
vErrors = [err59];
}
else {
vErrors.push(err59);
}
errors++;
}
}
else {
const err60 = {instancePath:instancePath+"/runsOn",schemaPath:"#/properties/runsOn/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err60];
}
else {
vErrors.push(err60);
}
errors++;
}
}
if(data.links !== undefined){
let data22 = data.links;
if(Array.isArray(data22)){
const len3 = data22.length;
for(let i4=0; i4<len3; i4++){
if(!(validate29(data22[i4], {instancePath:instancePath+"/links/" + i4,parentData:data22,parentDataProperty:i4,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate29.errors : vErrors.concat(validate29.errors);
errors = vErrors.length;
}
}
}
else {
const err61 = {instancePath:instancePath+"/links",schemaPath:"#/properties/links/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err61];
}
else {
vErrors.push(err61);
}
errors++;
}
}
if(data.records !== undefined){
let data24 = data.records;
if(Array.isArray(data24)){
const len4 = data24.length;
for(let i5=0; i5<len4; i5++){
if(!(validate31(data24[i5], {instancePath:instancePath+"/records/" + i5,parentData:data24,parentDataProperty:i5,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate31.errors : vErrors.concat(validate31.errors);
errors = vErrors.length;
}
}
}
else {
const err62 = {instancePath:instancePath+"/records",schemaPath:"#/properties/records/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err62];
}
else {
vErrors.push(err62);
}
errors++;
}
}
if(data.diagrams !== undefined){
let data26 = data.diagrams;
if(Array.isArray(data26)){
const len5 = data26.length;
for(let i6=0; i6<len5; i6++){
if(!(validate33(data26[i6], {instancePath:instancePath+"/diagrams/" + i6,parentData:data26,parentDataProperty:i6,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate33.errors : vErrors.concat(validate33.errors);
errors = vErrors.length;
}
}
}
else {
const err63 = {instancePath:instancePath+"/diagrams",schemaPath:"#/properties/diagrams/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err63];
}
else {
vErrors.push(err63);
}
errors++;
}
}
if(data.box !== undefined){
if(!(validate37(data.box, {instancePath:instancePath+"/box",parentData:data,parentDataProperty:"box",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate37.errors : vErrors.concat(validate37.errors);
errors = vErrors.length;
}
}
if(data.upstream !== undefined){
let data29 = data.upstream;
if(typeof data29 === "string"){
if(func3(data29) < 1){
const err64 = {instancePath:instancePath+"/upstream",schemaPath:"#/properties/upstream/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err64];
}
else {
vErrors.push(err64);
}
errors++;
}
}
else {
const err65 = {instancePath:instancePath+"/upstream",schemaPath:"#/properties/upstream/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err65];
}
else {
vErrors.push(err65);
}
errors++;
}
}
if(data.ci !== undefined){
let data30 = data.ci;
if(data30 && typeof data30 == "object" && !Array.isArray(data30)){
for(const key6 in data30){
if(!((((key6 === "workflow") || (key6 === "hooks")) || (key6 === "lockGrain")) || (pattern4.test(key6)))){
const err66 = {instancePath:instancePath+"/ci",schemaPath:"#/properties/ci/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key6},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err66];
}
else {
vErrors.push(err66);
}
errors++;
}
}
if(data30.workflow !== undefined){
let data31 = data30.workflow;
if(!(((data31 === "trunk-curated") || (data31 === "trunk-curated+apply-on-merge")) || (data31 === "apply-before-merge"))){
const err67 = {instancePath:instancePath+"/ci/workflow",schemaPath:"#/$defs/ciWorkflow/enum",keyword:"enum",params:{allowedValues: schema89.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err67];
}
else {
vErrors.push(err67);
}
errors++;
}
}
if(data30.hooks !== undefined){
let data32 = data30.hooks;
if(!(data32 && typeof data32 == "object" && !Array.isArray(data32))){
const err68 = {instancePath:instancePath+"/ci/hooks",schemaPath:"#/$defs/ciHooks/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err68];
}
else {
vErrors.push(err68);
}
errors++;
}
}
if(data30.lockGrain !== undefined){
let data33 = data30.lockGrain;
if(!(((data33 === "target") || (data33 === "resource")) || (data33 === "repo"))){
const err69 = {instancePath:instancePath+"/ci/lockGrain",schemaPath:"#/$defs/ciLockGrain/enum",keyword:"enum",params:{allowedValues: schema91.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err69];
}
else {
vErrors.push(err69);
}
errors++;
}
}
}
else {
const err70 = {instancePath:instancePath+"/ci",schemaPath:"#/properties/ci/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err70];
}
else {
vErrors.push(err70);
}
errors++;
}
}
if(data.travel !== undefined){
if(typeof data.travel !== "boolean"){
const err71 = {instancePath:instancePath+"/travel",schemaPath:"#/properties/travel/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err71];
}
else {
vErrors.push(err71);
}
errors++;
}
}
if(data.acceptWorkspaceGates !== undefined){
if(typeof data.acceptWorkspaceGates !== "boolean"){
const err72 = {instancePath:instancePath+"/acceptWorkspaceGates",schemaPath:"#/properties/acceptWorkspaceGates/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err72];
}
else {
vErrors.push(err72);
}
errors++;
}
}
if(data.security !== undefined){
let data36 = data.security;
if(Array.isArray(data36)){
const len6 = data36.length;
for(let i7=0; i7<len6; i7++){
let data37 = data36[i7];
if(!(((((data37 === "verified-releases") || (data37 === "supply-chain")) || (data37 === "who-ran-it")) || (data37 === "review-rules")) || (data37 === "isolated-runners"))){
const err73 = {instancePath:instancePath+"/security/" + i7,schemaPath:"#/properties/security/items/enum",keyword:"enum",params:{allowedValues: schema40.properties.security.items.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err73];
}
else {
vErrors.push(err73);
}
errors++;
}
}
let i8 = data36.length;
let j1;
if(i8 > 1){
outer1:
for(;i8--;){
for(j1 = i8; j1--;){
if(func0(data36[i8], data36[j1])){
const err74 = {instancePath:instancePath+"/security",schemaPath:"#/properties/security/uniqueItems",keyword:"uniqueItems",params:{i: i8, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i8+" are identical)"};
if(vErrors === null){
vErrors = [err74];
}
else {
vErrors.push(err74);
}
errors++;
break outer1;
}
}
}
}
}
else {
const err75 = {instancePath:instancePath+"/security",schemaPath:"#/properties/security/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err75];
}
else {
vErrors.push(err75);
}
errors++;
}
}
if(data.because !== undefined){
let data38 = data.because;
if(typeof data38 === "string"){
if(func3(data38) < 1){
const err76 = {instancePath:instancePath+"/because",schemaPath:"#/properties/because/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err76];
}
else {
vErrors.push(err76);
}
errors++;
}
}
else {
const err77 = {instancePath:instancePath+"/because",schemaPath:"#/properties/because/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err77];
}
else {
vErrors.push(err77);
}
errors++;
}
}
if(data.suppress !== undefined){
let data39 = data.suppress;
if(Array.isArray(data39)){
const len7 = data39.length;
for(let i9=0; i9<len7; i9++){
let data40 = data39[i9];
if(data40 && typeof data40 == "object" && !Array.isArray(data40)){
if(data40.check === undefined){
const err78 = {instancePath:instancePath+"/suppress/" + i9,schemaPath:"#/$defs/suppress/items/required",keyword:"required",params:{missingProperty: "check"},message:"must have required property '"+"check"+"'"};
if(vErrors === null){
vErrors = [err78];
}
else {
vErrors.push(err78);
}
errors++;
}
if(data40.because === undefined){
const err79 = {instancePath:instancePath+"/suppress/" + i9,schemaPath:"#/$defs/suppress/items/required",keyword:"required",params:{missingProperty: "because"},message:"must have required property '"+"because"+"'"};
if(vErrors === null){
vErrors = [err79];
}
else {
vErrors.push(err79);
}
errors++;
}
for(const key7 in data40){
if(!(((key7 === "check") || (key7 === "because")) || (pattern4.test(key7)))){
const err80 = {instancePath:instancePath+"/suppress/" + i9,schemaPath:"#/$defs/suppress/items/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key7},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err80];
}
else {
vErrors.push(err80);
}
errors++;
}
}
if(data40.check !== undefined){
let data41 = data40.check;
if(typeof data41 === "string"){
if(!pattern12.test(data41)){
const err81 = {instancePath:instancePath+"/suppress/" + i9+"/check",schemaPath:"#/$defs/suppress/items/properties/check/pattern",keyword:"pattern",params:{pattern: "^WSP[0-9]{3}$"},message:"must match pattern \""+"^WSP[0-9]{3}$"+"\""};
if(vErrors === null){
vErrors = [err81];
}
else {
vErrors.push(err81);
}
errors++;
}
}
else {
const err82 = {instancePath:instancePath+"/suppress/" + i9+"/check",schemaPath:"#/$defs/suppress/items/properties/check/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err82];
}
else {
vErrors.push(err82);
}
errors++;
}
}
if(data40.because !== undefined){
let data42 = data40.because;
if(typeof data42 === "string"){
if(func3(data42) < 1){
const err83 = {instancePath:instancePath+"/suppress/" + i9+"/because",schemaPath:"#/$defs/suppress/items/properties/because/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err83];
}
else {
vErrors.push(err83);
}
errors++;
}
}
else {
const err84 = {instancePath:instancePath+"/suppress/" + i9+"/because",schemaPath:"#/$defs/suppress/items/properties/because/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err84];
}
else {
vErrors.push(err84);
}
errors++;
}
}
}
else {
const err85 = {instancePath:instancePath+"/suppress/" + i9,schemaPath:"#/$defs/suppress/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err85];
}
else {
vErrors.push(err85);
}
errors++;
}
}
}
else {
const err86 = {instancePath:instancePath+"/suppress",schemaPath:"#/$defs/suppress/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err86];
}
else {
vErrors.push(err86);
}
errors++;
}
}
}
else {
const err87 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err87];
}
else {
vErrors.push(err87);
}
errors++;
}
validate24.errors = vErrors;
return errors === 0;
}
validate24.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate21(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate21.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs1 = errors;
let valid0 = true;
const _errs2 = errors;
if(errors === _errs2){
if(data && typeof data == "object" && !Array.isArray(data)){
let missing0;
if((data.kind === undefined) && (missing0 = "kind")){
const err0 = {};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
else {
if(data.kind !== undefined){
if("examples" !== data.kind){
const err1 = {};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
}
}
else {
const err2 = {};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
var _valid0 = _errs2 === errors;
errors = _errs1;
if(vErrors !== null){
if(_errs1){
vErrors.length = _errs1;
}
else {
vErrors = null;
}
}
let ifClause0;
if(_valid0){
const _errs5 = errors;
if(!(validate22(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate22.errors : vErrors.concat(validate22.errors);
errors = vErrors.length;
}
var _valid0 = _errs5 === errors;
valid0 = _valid0;
if(valid0){
var props0 = true;
}
ifClause0 = "then";
}
else {
const _errs6 = errors;
if(!(validate24(data, {instancePath,parentData,parentDataProperty,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate24.errors : vErrors.concat(validate24.errors);
errors = vErrors.length;
}
var _valid0 = _errs6 === errors;
valid0 = _valid0;
if(valid0){
if(props0 !== true){
props0 = true;
}
}
ifClause0 = "else";
}
if(!valid0){
const err3 = {instancePath,schemaPath:"#/if",keyword:"if",params:{failingKeyword: ifClause0},message:"must match \""+ifClause0+"\" schema"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.kind === undefined){
const err4 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if(props0 !== true){
props0 = props0 || {};
props0.kind = true;
}
if(data.kind !== undefined){
let data1 = data.kind;
if(typeof data1 === "string"){
if(!pattern16.test(data1)){
const err5 = {instancePath:instancePath+"/kind",schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/kind",schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
}
else {
const err7 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
validate21.errors = vErrors;
evaluated0.props = props0;
return errors === 0;
}
validate21.evaluated = {"dynamicProps":true,"dynamicItems":false};

const schema94 = {"oneOf":[{"type":"object","required":["package","version"],"properties":{"package":{"type":"string","pattern":"^(@[a-z0-9-~][a-z0-9-._~]*/)?[a-z0-9-~][a-z0-9-._~]*$"},"version":{"$ref":"#/$defs/version"},"integrity":{"type":"string","pattern":"^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$"}},"patternProperties":{"^x-":true},"additionalProperties":false},{"type":"object","required":["path"],"properties":{"path":{"$ref":"#/$defs/dir"},"integrity":{"type":"string","pattern":"^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$"}},"patternProperties":{"^x-":true},"additionalProperties":false}]};
const pattern94 = new RegExp("^(@[a-z0-9-~][a-z0-9-._~]*/)?[a-z0-9-~][a-z0-9-._~]*$", "u");
const pattern96 = new RegExp("^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$", "u");

function validate49(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate49.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs0 = errors;
let valid0 = false;
let passing0 = null;
const _errs1 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.package === undefined){
const err0 = {instancePath,schemaPath:"#/oneOf/0/required",keyword:"required",params:{missingProperty: "package"},message:"must have required property '"+"package"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.version === undefined){
const err1 = {instancePath,schemaPath:"#/oneOf/0/required",keyword:"required",params:{missingProperty: "version"},message:"must have required property '"+"version"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
for(const key0 in data){
if(!((((key0 === "package") || (key0 === "version")) || (key0 === "integrity")) || (pattern4.test(key0)))){
const err2 = {instancePath,schemaPath:"#/oneOf/0/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.package !== undefined){
let data0 = data.package;
if(typeof data0 === "string"){
if(!pattern94.test(data0)){
const err3 = {instancePath:instancePath+"/package",schemaPath:"#/oneOf/0/properties/package/pattern",keyword:"pattern",params:{pattern: "^(@[a-z0-9-~][a-z0-9-._~]*/)?[a-z0-9-~][a-z0-9-._~]*$"},message:"must match pattern \""+"^(@[a-z0-9-~][a-z0-9-._~]*/)?[a-z0-9-~][a-z0-9-._~]*$"+"\""};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/package",schemaPath:"#/oneOf/0/properties/package/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.version !== undefined){
let data1 = data.version;
if(typeof data1 === "string"){
if(!pattern6.test(data1)){
const err5 = {instancePath:instancePath+"/version",schemaPath:"#/$defs/version/pattern",keyword:"pattern",params:{pattern: "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"},message:"must match pattern \""+"^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"+"\""};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/version",schemaPath:"#/$defs/version/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.integrity !== undefined){
let data2 = data.integrity;
if(typeof data2 === "string"){
if(!pattern96.test(data2)){
const err7 = {instancePath:instancePath+"/integrity",schemaPath:"#/oneOf/0/properties/integrity/pattern",keyword:"pattern",params:{pattern: "^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$"},message:"must match pattern \""+"^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$"+"\""};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/integrity",schemaPath:"#/oneOf/0/properties/integrity/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
}
else {
const err9 = {instancePath,schemaPath:"#/oneOf/0/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
var _valid0 = _errs1 === errors;
if(_valid0){
valid0 = true;
passing0 = 0;
var props0 = true;
}
const _errs11 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.path === undefined){
const err10 = {instancePath,schemaPath:"#/oneOf/1/required",keyword:"required",params:{missingProperty: "path"},message:"must have required property '"+"path"+"'"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
for(const key1 in data){
if(!(((key1 === "path") || (key1 === "integrity")) || (pattern4.test(key1)))){
const err11 = {instancePath,schemaPath:"#/oneOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
if(data.path !== undefined){
let data3 = data.path;
if(typeof data3 === "string"){
if(!pattern15.test(data3)){
const err12 = {instancePath:instancePath+"/path",schemaPath:"#/$defs/dir/pattern",keyword:"pattern",params:{pattern: "^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$"},message:"must match pattern \""+"^(\\.|(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*)$"+"\""};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
else {
const err13 = {instancePath:instancePath+"/path",schemaPath:"#/$defs/dir/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
if(data.integrity !== undefined){
let data4 = data.integrity;
if(typeof data4 === "string"){
if(!pattern96.test(data4)){
const err14 = {instancePath:instancePath+"/integrity",schemaPath:"#/oneOf/1/properties/integrity/pattern",keyword:"pattern",params:{pattern: "^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$"},message:"must match pattern \""+"^sha(256|384|512)-[A-Za-z0-9+/]+={0,2}$"+"\""};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
else {
const err15 = {instancePath:instancePath+"/integrity",schemaPath:"#/oneOf/1/properties/integrity/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
}
}
else {
const err16 = {instancePath,schemaPath:"#/oneOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
var _valid0 = _errs11 === errors;
if(_valid0 && valid0){
valid0 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid0 = true;
passing0 = 1;
if(props0 !== true){
props0 = true;
}
}
}
if(!valid0){
const err17 = {instancePath,schemaPath:"#/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate49.errors = vErrors;
evaluated0.props = props0;
return errors === 0;
}
validate49.evaluated = {"dynamicProps":true,"dynamicItems":false};

const schema97 = {"type":"object","required":["name","ports"],"properties":{"name":{"$ref":"#/$defs/name"},"ports":{"type":"object","required":["from","to","perBox"],"properties":{"from":{"$ref":"#/$defs/port"},"to":{"$ref":"#/$defs/port"},"perBox":{"type":"integer","minimum":1,"maximum":65535}},"additionalProperties":false},"stateRoot":{"type":"string","minLength":1}},"patternProperties":{"^x-":true},"additionalProperties":false};

function validate52(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate52.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.name === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.ports === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "ports"},message:"must have required property '"+"ports"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
for(const key0 in data){
if(!((((key0 === "name") || (key0 === "ports")) || (key0 === "stateRoot")) || (pattern4.test(key0)))){
const err2 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.name !== undefined){
let data0 = data.name;
if(typeof data0 === "string"){
if(!pattern5.test(data0)){
const err3 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.ports !== undefined){
let data1 = data.ports;
if(data1 && typeof data1 == "object" && !Array.isArray(data1)){
if(data1.from === undefined){
const err5 = {instancePath:instancePath+"/ports",schemaPath:"#/properties/ports/required",keyword:"required",params:{missingProperty: "from"},message:"must have required property '"+"from"+"'"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
if(data1.to === undefined){
const err6 = {instancePath:instancePath+"/ports",schemaPath:"#/properties/ports/required",keyword:"required",params:{missingProperty: "to"},message:"must have required property '"+"to"+"'"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
if(data1.perBox === undefined){
const err7 = {instancePath:instancePath+"/ports",schemaPath:"#/properties/ports/required",keyword:"required",params:{missingProperty: "perBox"},message:"must have required property '"+"perBox"+"'"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
for(const key1 in data1){
if(!(((key1 === "from") || (key1 === "to")) || (key1 === "perBox"))){
const err8 = {instancePath:instancePath+"/ports",schemaPath:"#/properties/ports/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
if(data1.from !== undefined){
let data2 = data1.from;
if(!(((typeof data2 == "number") && (!(data2 % 1) && !isNaN(data2))) && (isFinite(data2)))){
const err9 = {instancePath:instancePath+"/ports/from",schemaPath:"#/$defs/port/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
if((typeof data2 == "number") && (isFinite(data2))){
if(data2 > 65535 || isNaN(data2)){
const err10 = {instancePath:instancePath+"/ports/from",schemaPath:"#/$defs/port/maximum",keyword:"maximum",params:{comparison: "<=", limit: 65535},message:"must be <= 65535"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
if(data2 < 1 || isNaN(data2)){
const err11 = {instancePath:instancePath+"/ports/from",schemaPath:"#/$defs/port/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
}
if(data1.to !== undefined){
let data3 = data1.to;
if(!(((typeof data3 == "number") && (!(data3 % 1) && !isNaN(data3))) && (isFinite(data3)))){
const err12 = {instancePath:instancePath+"/ports/to",schemaPath:"#/$defs/port/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
if((typeof data3 == "number") && (isFinite(data3))){
if(data3 > 65535 || isNaN(data3)){
const err13 = {instancePath:instancePath+"/ports/to",schemaPath:"#/$defs/port/maximum",keyword:"maximum",params:{comparison: "<=", limit: 65535},message:"must be <= 65535"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
if(data3 < 1 || isNaN(data3)){
const err14 = {instancePath:instancePath+"/ports/to",schemaPath:"#/$defs/port/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
}
if(data1.perBox !== undefined){
let data4 = data1.perBox;
if(!(((typeof data4 == "number") && (!(data4 % 1) && !isNaN(data4))) && (isFinite(data4)))){
const err15 = {instancePath:instancePath+"/ports/perBox",schemaPath:"#/properties/ports/properties/perBox/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
if((typeof data4 == "number") && (isFinite(data4))){
if(data4 > 65535 || isNaN(data4)){
const err16 = {instancePath:instancePath+"/ports/perBox",schemaPath:"#/properties/ports/properties/perBox/maximum",keyword:"maximum",params:{comparison: "<=", limit: 65535},message:"must be <= 65535"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
if(data4 < 1 || isNaN(data4)){
const err17 = {instancePath:instancePath+"/ports/perBox",schemaPath:"#/properties/ports/properties/perBox/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
}
}
else {
const err18 = {instancePath:instancePath+"/ports",schemaPath:"#/properties/ports/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
if(data.stateRoot !== undefined){
let data5 = data.stateRoot;
if(typeof data5 === "string"){
if(func3(data5) < 1){
const err19 = {instancePath:instancePath+"/stateRoot",schemaPath:"#/properties/stateRoot/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
else {
const err20 = {instancePath:instancePath+"/stateRoot",schemaPath:"#/properties/stateRoot/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
}
else {
const err21 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
validate52.errors = vErrors;
return errors === 0;
}
validate52.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema104 = {"type":"object","properties":{"members":{"oneOf":[{"const":"*"},{"type":"array","uniqueItems":true,"items":{"$ref":"#/$defs/name"}}]},"protected":{"type":"array","items":{"$ref":"#/$defs/protectedPath"}},"records":{"$ref":"#/$defs/recordScope"}},"patternProperties":{"^x-":true},"additionalProperties":false};
const schema106 = {"oneOf":[{"$ref":"#/$defs/fileGlob"},{"type":"object","required":["path"],"properties":{"path":{"$ref":"#/$defs/fileGlob"},"except":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}}},"patternProperties":{"^x-":true},"additionalProperties":false}]};

function validate56(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate56.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs0 = errors;
let valid0 = false;
let passing0 = null;
const _errs1 = errors;
if(typeof data === "string"){
if(!pattern9.test(data)){
const err0 = {instancePath,schemaPath:"#/$defs/fileGlob/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,schemaPath:"#/$defs/fileGlob/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
var _valid0 = _errs1 === errors;
if(_valid0){
valid0 = true;
passing0 = 0;
}
const _errs4 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.path === undefined){
const err2 = {instancePath,schemaPath:"#/oneOf/1/required",keyword:"required",params:{missingProperty: "path"},message:"must have required property '"+"path"+"'"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
for(const key0 in data){
if(!(((key0 === "path") || (key0 === "except")) || (pattern4.test(key0)))){
const err3 = {instancePath,schemaPath:"#/oneOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.path !== undefined){
let data0 = data.path;
if(typeof data0 === "string"){
if(!pattern9.test(data0)){
const err4 = {instancePath:instancePath+"/path",schemaPath:"#/$defs/fileGlob/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
else {
const err5 = {instancePath:instancePath+"/path",schemaPath:"#/$defs/fileGlob/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
if(data.except !== undefined){
let data1 = data.except;
if(Array.isArray(data1)){
if(data1.length < 1){
const err6 = {instancePath:instancePath+"/except",schemaPath:"#/oneOf/1/properties/except/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
const len0 = data1.length;
for(let i0=0; i0<len0; i0++){
let data2 = data1[i0];
if(typeof data2 === "string"){
if(func3(data2) < 1){
const err7 = {instancePath:instancePath+"/except/" + i0,schemaPath:"#/oneOf/1/properties/except/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/except/" + i0,schemaPath:"#/oneOf/1/properties/except/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
let i1 = data1.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data1[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err9 = {instancePath:instancePath+"/except",schemaPath:"#/oneOf/1/properties/except/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err10 = {instancePath:instancePath+"/except",schemaPath:"#/oneOf/1/properties/except/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
}
else {
const err11 = {instancePath,schemaPath:"#/oneOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
var _valid0 = _errs4 === errors;
if(_valid0 && valid0){
valid0 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid0 = true;
passing0 = 1;
var props0 = true;
}
}
if(!valid0){
const err12 = {instancePath,schemaPath:"#/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate56.errors = vErrors;
evaluated0.props = props0;
return errors === 0;
}
validate56.evaluated = {"dynamicProps":true,"dynamicItems":false};

const schema109 = {"type":"object","propertyNames":{"$ref":"#/$defs/kindName"},"additionalProperties":{"type":"array","uniqueItems":true,"items":{"enum":["new","amend","review","close"]}}};

function validate58(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate58.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 in data){
const _errs1 = errors;
if(typeof key0 === "string"){
if(!pattern16.test(key0)){
const err0 = {instancePath,schemaPath:"#/$defs/kindName/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\"",propertyName:key0};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
else {
const err1 = {instancePath,schemaPath:"#/$defs/kindName/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key0};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
var valid0 = _errs1 === errors;
if(!valid0){
const err2 = {instancePath,schemaPath:"#/propertyNames",keyword:"propertyNames",params:{propertyName: key0},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
for(const key1 in data){
let data0 = data[key1];
if(Array.isArray(data0)){
const len0 = data0.length;
for(let i0=0; i0<len0; i0++){
let data1 = data0[i0];
if(!((((data1 === "new") || (data1 === "amend")) || (data1 === "review")) || (data1 === "close"))){
const err3 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i0,schemaPath:"#/additionalProperties/items/enum",keyword:"enum",params:{allowedValues: schema109.additionalProperties.items.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
let i1 = data0.length;
let j0;
if(i1 > 1){
outer0:
for(;i1--;){
for(j0 = i1; j0--;){
if(func0(data0[i1], data0[j0])){
const err4 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/additionalProperties/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err5 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/additionalProperties/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
}
else {
const err6 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
validate58.errors = vErrors;
return errors === 0;
}
validate58.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate55(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate55.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 in data){
if(!((((key0 === "members") || (key0 === "protected")) || (key0 === "records")) || (pattern4.test(key0)))){
const err0 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.members !== undefined){
let data0 = data.members;
const _errs3 = errors;
let valid1 = false;
let passing0 = null;
const _errs4 = errors;
if("*" !== data0){
const err1 = {instancePath:instancePath+"/members",schemaPath:"#/properties/members/oneOf/0/const",keyword:"const",params:{allowedValue: "*"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
var _valid0 = _errs4 === errors;
if(_valid0){
valid1 = true;
passing0 = 0;
}
const _errs5 = errors;
if(Array.isArray(data0)){
const len0 = data0.length;
for(let i0=0; i0<len0; i0++){
let data1 = data0[i0];
if(typeof data1 === "string"){
if(!pattern5.test(data1)){
const err2 = {instancePath:instancePath+"/members/" + i0,schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
else {
const err3 = {instancePath:instancePath+"/members/" + i0,schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
let i1 = data0.length;
let j0;
if(i1 > 1){
outer0:
for(;i1--;){
for(j0 = i1; j0--;){
if(func0(data0[i1], data0[j0])){
const err4 = {instancePath:instancePath+"/members",schemaPath:"#/properties/members/oneOf/1/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err5 = {instancePath:instancePath+"/members",schemaPath:"#/properties/members/oneOf/1/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
var _valid0 = _errs5 === errors;
if(_valid0 && valid1){
valid1 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid1 = true;
passing0 = 1;
}
}
if(!valid1){
const err6 = {instancePath:instancePath+"/members",schemaPath:"#/properties/members/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
else {
errors = _errs3;
if(vErrors !== null){
if(_errs3){
vErrors.length = _errs3;
}
else {
vErrors = null;
}
}
}
}
if(data.protected !== undefined){
let data2 = data.protected;
if(Array.isArray(data2)){
const len1 = data2.length;
for(let i2=0; i2<len1; i2++){
if(!(validate56(data2[i2], {instancePath:instancePath+"/protected/" + i2,parentData:data2,parentDataProperty:i2,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate56.errors : vErrors.concat(validate56.errors);
errors = vErrors.length;
}
}
}
else {
const err7 = {instancePath:instancePath+"/protected",schemaPath:"#/properties/protected/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
if(data.records !== undefined){
if(!(validate58(data.records, {instancePath:instancePath+"/records",parentData:data,parentDataProperty:"records",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate58.errors : vErrors.concat(validate58.errors);
errors = vErrors.length;
}
}
}
else {
const err8 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
validate55.errors = vErrors;
return errors === 0;
}
validate55.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema111 = {"type":"object","properties":{"protected":{"type":"array","items":{"$ref":"#/$defs/protectedPath"}},"records":{"$ref":"#/$defs/recordScope"}},"patternProperties":{"^x-":true},"additionalProperties":false};

function validate62(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate62.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
for(const key0 in data){
if(!(((key0 === "protected") || (key0 === "records")) || (pattern4.test(key0)))){
const err0 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
if(data.protected !== undefined){
let data0 = data.protected;
if(Array.isArray(data0)){
const len0 = data0.length;
for(let i0=0; i0<len0; i0++){
if(!(validate56(data0[i0], {instancePath:instancePath+"/protected/" + i0,parentData:data0,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate56.errors : vErrors.concat(validate56.errors);
errors = vErrors.length;
}
}
}
else {
const err1 = {instancePath:instancePath+"/protected",schemaPath:"#/properties/protected/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.records !== undefined){
if(!(validate58(data.records, {instancePath:instancePath+"/records",parentData:data,parentDataProperty:"records",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate58.errors : vErrors.concat(validate58.errors);
errors = vErrors.length;
}
}
}
else {
const err2 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
validate62.errors = vErrors;
return errors === 0;
}
validate62.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema112 = {"type":"object","required":["name"],"oneOf":[{"properties":{"member":true},"required":["member"]},{"properties":{"members":true},"required":["members"]}],"properties":{"name":{"$ref":"#/$defs/name"},"member":{"$ref":"#/$defs/name"},"members":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/name"}},"principals":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1}}},"patternProperties":{"^x-":true},"additionalProperties":false};

function validate68(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate68.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs1 = errors;
let valid0 = false;
let passing0 = null;
const _errs2 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.member === undefined){
const err0 = {instancePath,schemaPath:"#/oneOf/0/required",keyword:"required",params:{missingProperty: "member"},message:"must have required property '"+"member"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
}
var _valid0 = _errs2 === errors;
if(_valid0){
valid0 = true;
passing0 = 0;
var props0 = {};
props0.member = true;
}
const _errs3 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.members === undefined){
const err1 = {instancePath,schemaPath:"#/oneOf/1/required",keyword:"required",params:{missingProperty: "members"},message:"must have required property '"+"members"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
var _valid0 = _errs3 === errors;
if(_valid0 && valid0){
valid0 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid0 = true;
passing0 = 1;
if(props0 !== true){
props0 = props0 || {};
props0.members = true;
}
}
}
if(!valid0){
const err2 = {instancePath,schemaPath:"#/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
else {
errors = _errs1;
if(vErrors !== null){
if(_errs1){
vErrors.length = _errs1;
}
else {
vErrors = null;
}
}
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.name === undefined){
const err3 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
for(const key0 in data){
if(!(((((key0 === "name") || (key0 === "member")) || (key0 === "members")) || (key0 === "principals")) || (pattern4.test(key0)))){
const err4 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.name !== undefined){
let data0 = data.name;
if(typeof data0 === "string"){
if(!pattern5.test(data0)){
const err5 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.member !== undefined){
let data1 = data.member;
if(typeof data1 === "string"){
if(!pattern5.test(data1)){
const err7 = {instancePath:instancePath+"/member",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/member",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
if(data.members !== undefined){
let data2 = data.members;
if(Array.isArray(data2)){
if(data2.length < 1){
const err9 = {instancePath:instancePath+"/members",schemaPath:"#/properties/members/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
const len0 = data2.length;
for(let i0=0; i0<len0; i0++){
let data3 = data2[i0];
if(typeof data3 === "string"){
if(!pattern5.test(data3)){
const err10 = {instancePath:instancePath+"/members/" + i0,schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
else {
const err11 = {instancePath:instancePath+"/members/" + i0,schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
let i1 = data2.length;
let j0;
if(i1 > 1){
outer0:
for(;i1--;){
for(j0 = i1; j0--;){
if(func0(data2[i1], data2[j0])){
const err12 = {instancePath:instancePath+"/members",schemaPath:"#/properties/members/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err13 = {instancePath:instancePath+"/members",schemaPath:"#/properties/members/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
if(data.principals !== undefined){
let data4 = data.principals;
if(Array.isArray(data4)){
const len1 = data4.length;
for(let i2=0; i2<len1; i2++){
let data5 = data4[i2];
if(typeof data5 === "string"){
if(func3(data5) < 1){
const err14 = {instancePath:instancePath+"/principals/" + i2,schemaPath:"#/properties/principals/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
else {
const err15 = {instancePath:instancePath+"/principals/" + i2,schemaPath:"#/properties/principals/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
}
let i3 = data4.length;
let j1;
if(i3 > 1){
const indices0 = {};
for(;i3--;){
let item0 = data4[i3];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j1 = indices0[item0];
const err16 = {instancePath:instancePath+"/principals",schemaPath:"#/properties/principals/uniqueItems",keyword:"uniqueItems",params:{i: i3, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i3+" are identical)"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
break;
}
indices0[item0] = i3;
}
}
}
else {
const err17 = {instancePath:instancePath+"/principals",schemaPath:"#/properties/principals/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
}
else {
const err18 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
validate68.errors = vErrors;
return errors === 0;
}
validate68.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema120 = {"type":"object","required":["branch","phases","require"],"properties":{"branch":{"oneOf":[{"type":"string","minLength":1,"pattern":"^[^\\s~^:?*\\[\\\\]+$"},{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1,"pattern":"^[^\\s~^:?*\\[\\\\]+$"}}]},"window":{"type":"string","pattern":"^[1-9][0-9]*(m|h|d)$"},"phases":{"type":"object","minProperties":1,"propertyNames":{"$ref":"#/$defs/ciPhaseName"},"additionalProperties":{"$ref":"#/$defs/ciPhase"}},"require":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/ciPhaseName"}},"preMerge":{"type":"array","uniqueItems":true,"items":{"$ref":"#/$defs/ciPhaseName"}},"signedSince":{"type":"string","pattern":"^[0-9a-f]{40}([0-9a-f]{24})?$"},"mergeQueue":{"oneOf":[{"type":"boolean"},{"type":"object","additionalProperties":false,"minProperties":1,"properties":{"only":{"type":"boolean"},"retries":{"type":"integer","minimum":0,"maximum":5}}}]},"notify":{"type":"object","properties":{"webhook":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_]*$"},"key":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_]*$"},"slack":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_]*$"},"teams":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_]*$"},"events":{"type":"array","uniqueItems":true,"items":{"enum":["ci.red","ci.culprit","ci.green","ci.quarantine-passed","ci.stale"]}},"staleAfter":{"type":"number","exclusiveMinimum":0}},"additionalProperties":false},"quarantine":{"type":"object","required":["phases"],"properties":{"maxDays":{"type":"integer","minimum":1},"phases":{"type":"object","minProperties":1,"propertyNames":{"$ref":"#/$defs/ciPhaseName"},"additionalProperties":{"type":"array","minItems":1,"items":{"type":"object","required":["test","issue","until","why"],"properties":{"test":{"type":"string","minLength":1},"file":{"type":"string","minLength":1},"issue":{"type":"string","pattern":"^(#?[0-9]+|https?://\\S+)$"},"until":{"type":"string","pattern":"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"},"why":{"type":"string","minLength":1}},"patternProperties":{"^x-":true},"additionalProperties":false}}}},"patternProperties":{"^x-":true},"additionalProperties":false},"lanes":{"type":"object","minProperties":1,"propertyNames":{"type":"string","pattern":"^[a-z0-9][a-z0-9-]*$"},"additionalProperties":{"type":"object","required":["require"],"properties":{"require":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/ciPhaseName"}}},"patternProperties":{"^x-":true},"additionalProperties":false}},"source":{"enum":["checks","runs"]}},"patternProperties":{"^x-":true},"additionalProperties":false};
const schema121 = {"type":"string","pattern":"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"};
const pattern119 = new RegExp("^[^\\s~^:?*\\[\\\\]+$", "u");
const pattern122 = new RegExp("^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$", "u");
const pattern126 = new RegExp("^[0-9a-f]{40}([0-9a-f]{24})?$", "u");
const pattern127 = new RegExp("^[A-Za-z_][A-Za-z0-9_]*$", "u");
const pattern134 = new RegExp("^(#?[0-9]+|https?://\\S+)$", "u");
const pattern135 = new RegExp("^[0-9]{4}-[0-9]{2}-[0-9]{2}$", "u");
const schema122 = {"oneOf":[{"$ref":"#/$defs/ciRunPatterns"},{"type":"object","required":["runs"],"properties":{"runs":{"$ref":"#/$defs/ciRunPatterns"},"skipped":{"enum":["pass","fail"]},"build":{"enum":["every","newest"]}},"patternProperties":{"^x-":true},"additionalProperties":false}]};
const schema123 = {"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}};

function validate71(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate71.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
const _errs0 = errors;
let valid0 = false;
let passing0 = null;
const _errs1 = errors;
if(Array.isArray(data)){
if(data.length < 1){
const err0 = {instancePath,schemaPath:"#/$defs/ciRunPatterns/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(typeof data0 === "string"){
if(func3(data0) < 1){
const err1 = {instancePath:instancePath+"/" + i0,schemaPath:"#/$defs/ciRunPatterns/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
else {
const err2 = {instancePath:instancePath+"/" + i0,schemaPath:"#/$defs/ciRunPatterns/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
let i1 = data.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err3 = {instancePath,schemaPath:"#/$defs/ciRunPatterns/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err4 = {instancePath,schemaPath:"#/$defs/ciRunPatterns/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
var _valid0 = _errs1 === errors;
if(_valid0){
valid0 = true;
passing0 = 0;
var items0 = true;
}
const _errs6 = errors;
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.runs === undefined){
const err5 = {instancePath,schemaPath:"#/oneOf/1/required",keyword:"required",params:{missingProperty: "runs"},message:"must have required property '"+"runs"+"'"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
for(const key0 in data){
if(!((((key0 === "runs") || (key0 === "skipped")) || (key0 === "build")) || (pattern4.test(key0)))){
const err6 = {instancePath,schemaPath:"#/oneOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.runs !== undefined){
let data1 = data.runs;
if(Array.isArray(data1)){
if(data1.length < 1){
const err7 = {instancePath:instancePath+"/runs",schemaPath:"#/$defs/ciRunPatterns/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
const len1 = data1.length;
for(let i2=0; i2<len1; i2++){
let data2 = data1[i2];
if(typeof data2 === "string"){
if(func3(data2) < 1){
const err8 = {instancePath:instancePath+"/runs/" + i2,schemaPath:"#/$defs/ciRunPatterns/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
else {
const err9 = {instancePath:instancePath+"/runs/" + i2,schemaPath:"#/$defs/ciRunPatterns/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
let i3 = data1.length;
let j1;
if(i3 > 1){
const indices1 = {};
for(;i3--;){
let item1 = data1[i3];
if(typeof item1 !== "string"){
continue;
}
if(typeof indices1[item1] == "number"){
j1 = indices1[item1];
const err10 = {instancePath:instancePath+"/runs",schemaPath:"#/$defs/ciRunPatterns/uniqueItems",keyword:"uniqueItems",params:{i: i3, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i3+" are identical)"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
break;
}
indices1[item1] = i3;
}
}
}
else {
const err11 = {instancePath:instancePath+"/runs",schemaPath:"#/$defs/ciRunPatterns/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
if(data.skipped !== undefined){
let data3 = data.skipped;
if(!((data3 === "pass") || (data3 === "fail"))){
const err12 = {instancePath:instancePath+"/skipped",schemaPath:"#/oneOf/1/properties/skipped/enum",keyword:"enum",params:{allowedValues: schema122.oneOf[1].properties.skipped.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
if(data.build !== undefined){
let data4 = data.build;
if(!((data4 === "every") || (data4 === "newest"))){
const err13 = {instancePath:instancePath+"/build",schemaPath:"#/oneOf/1/properties/build/enum",keyword:"enum",params:{allowedValues: schema122.oneOf[1].properties.build.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
}
else {
const err14 = {instancePath,schemaPath:"#/oneOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
var _valid0 = _errs6 === errors;
if(_valid0 && valid0){
valid0 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid0 = true;
passing0 = 1;
var props0 = true;
}
}
if(!valid0){
const err15 = {instancePath,schemaPath:"#/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
else {
errors = _errs0;
if(vErrors !== null){
if(_errs0){
vErrors.length = _errs0;
}
else {
vErrors = null;
}
}
}
validate71.errors = vErrors;
evaluated0.props = props0;
evaluated0.items = items0;
return errors === 0;
}
validate71.evaluated = {"dynamicProps":true,"dynamicItems":true};


function validate70(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate70.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.branch === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "branch"},message:"must have required property '"+"branch"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.phases === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "phases"},message:"must have required property '"+"phases"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data.require === undefined){
const err2 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "require"},message:"must have required property '"+"require"+"'"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
for(const key0 in data){
if(!((func1.call(schema120.properties, key0)) || (pattern4.test(key0)))){
const err3 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.branch !== undefined){
let data0 = data.branch;
const _errs3 = errors;
let valid1 = false;
let passing0 = null;
const _errs4 = errors;
if(typeof data0 === "string"){
if(func3(data0) < 1){
const err4 = {instancePath:instancePath+"/branch",schemaPath:"#/properties/branch/oneOf/0/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if(!pattern119.test(data0)){
const err5 = {instancePath:instancePath+"/branch",schemaPath:"#/properties/branch/oneOf/0/pattern",keyword:"pattern",params:{pattern: "^[^\\s~^:?*\\[\\\\]+$"},message:"must match pattern \""+"^[^\\s~^:?*\\[\\\\]+$"+"\""};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/branch",schemaPath:"#/properties/branch/oneOf/0/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
var _valid0 = _errs4 === errors;
if(_valid0){
valid1 = true;
passing0 = 0;
}
const _errs6 = errors;
if(Array.isArray(data0)){
if(data0.length < 1){
const err7 = {instancePath:instancePath+"/branch",schemaPath:"#/properties/branch/oneOf/1/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
const len0 = data0.length;
for(let i0=0; i0<len0; i0++){
let data1 = data0[i0];
if(typeof data1 === "string"){
if(func3(data1) < 1){
const err8 = {instancePath:instancePath+"/branch/" + i0,schemaPath:"#/properties/branch/oneOf/1/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
if(!pattern119.test(data1)){
const err9 = {instancePath:instancePath+"/branch/" + i0,schemaPath:"#/properties/branch/oneOf/1/items/pattern",keyword:"pattern",params:{pattern: "^[^\\s~^:?*\\[\\\\]+$"},message:"must match pattern \""+"^[^\\s~^:?*\\[\\\\]+$"+"\""};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
else {
const err10 = {instancePath:instancePath+"/branch/" + i0,schemaPath:"#/properties/branch/oneOf/1/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
let i1 = data0.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data0[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err11 = {instancePath:instancePath+"/branch",schemaPath:"#/properties/branch/oneOf/1/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err12 = {instancePath:instancePath+"/branch",schemaPath:"#/properties/branch/oneOf/1/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
var _valid0 = _errs6 === errors;
if(_valid0 && valid1){
valid1 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid1 = true;
passing0 = 1;
}
}
if(!valid1){
const err13 = {instancePath:instancePath+"/branch",schemaPath:"#/properties/branch/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
else {
errors = _errs3;
if(vErrors !== null){
if(_errs3){
vErrors.length = _errs3;
}
else {
vErrors = null;
}
}
}
}
if(data.window !== undefined){
let data2 = data.window;
if(typeof data2 === "string"){
if(!pattern121.test(data2)){
const err14 = {instancePath:instancePath+"/window",schemaPath:"#/properties/window/pattern",keyword:"pattern",params:{pattern: "^[1-9][0-9]*(m|h|d)$"},message:"must match pattern \""+"^[1-9][0-9]*(m|h|d)$"+"\""};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
else {
const err15 = {instancePath:instancePath+"/window",schemaPath:"#/properties/window/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
}
if(data.phases !== undefined){
let data3 = data.phases;
if(data3 && typeof data3 == "object" && !Array.isArray(data3)){
if(Object.keys(data3).length < 1){
const err16 = {instancePath:instancePath+"/phases",schemaPath:"#/properties/phases/minProperties",keyword:"minProperties",params:{limit: 1},message:"must NOT have fewer than 1 properties"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
for(const key1 in data3){
const _errs14 = errors;
if(typeof key1 === "string"){
if(!pattern122.test(key1)){
const err17 = {instancePath:instancePath+"/phases",schemaPath:"#/$defs/ciPhaseName/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"+"\"",propertyName:key1};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
else {
const err18 = {instancePath:instancePath+"/phases",schemaPath:"#/$defs/ciPhaseName/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key1};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
var valid5 = _errs14 === errors;
if(!valid5){
const err19 = {instancePath:instancePath+"/phases",schemaPath:"#/properties/phases/propertyNames",keyword:"propertyNames",params:{propertyName: key1},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
for(const key2 in data3){
if(!(validate71(data3[key2], {instancePath:instancePath+"/phases/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),parentData:data3,parentDataProperty:key2,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate71.errors : vErrors.concat(validate71.errors);
errors = vErrors.length;
}
}
}
else {
const err20 = {instancePath:instancePath+"/phases",schemaPath:"#/properties/phases/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
if(data.require !== undefined){
let data5 = data.require;
if(Array.isArray(data5)){
if(data5.length < 1){
const err21 = {instancePath:instancePath+"/require",schemaPath:"#/properties/require/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
const len1 = data5.length;
for(let i2=0; i2<len1; i2++){
let data6 = data5[i2];
if(typeof data6 === "string"){
if(!pattern122.test(data6)){
const err22 = {instancePath:instancePath+"/require/" + i2,schemaPath:"#/$defs/ciPhaseName/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"+"\""};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
else {
const err23 = {instancePath:instancePath+"/require/" + i2,schemaPath:"#/$defs/ciPhaseName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
let i3 = data5.length;
let j1;
if(i3 > 1){
outer0:
for(;i3--;){
for(j1 = i3; j1--;){
if(func0(data5[i3], data5[j1])){
const err24 = {instancePath:instancePath+"/require",schemaPath:"#/properties/require/uniqueItems",keyword:"uniqueItems",params:{i: i3, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i3+" are identical)"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err25 = {instancePath:instancePath+"/require",schemaPath:"#/properties/require/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
if(data.preMerge !== undefined){
let data7 = data.preMerge;
if(Array.isArray(data7)){
const len2 = data7.length;
for(let i4=0; i4<len2; i4++){
let data8 = data7[i4];
if(typeof data8 === "string"){
if(!pattern122.test(data8)){
const err26 = {instancePath:instancePath+"/preMerge/" + i4,schemaPath:"#/$defs/ciPhaseName/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"+"\""};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
else {
const err27 = {instancePath:instancePath+"/preMerge/" + i4,schemaPath:"#/$defs/ciPhaseName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
}
let i5 = data7.length;
let j2;
if(i5 > 1){
outer1:
for(;i5--;){
for(j2 = i5; j2--;){
if(func0(data7[i5], data7[j2])){
const err28 = {instancePath:instancePath+"/preMerge",schemaPath:"#/properties/preMerge/uniqueItems",keyword:"uniqueItems",params:{i: i5, j: j2},message:"must NOT have duplicate items (items ## "+j2+" and "+i5+" are identical)"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
break outer1;
}
}
}
}
}
else {
const err29 = {instancePath:instancePath+"/preMerge",schemaPath:"#/properties/preMerge/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
}
if(data.signedSince !== undefined){
let data9 = data.signedSince;
if(typeof data9 === "string"){
if(!pattern126.test(data9)){
const err30 = {instancePath:instancePath+"/signedSince",schemaPath:"#/properties/signedSince/pattern",keyword:"pattern",params:{pattern: "^[0-9a-f]{40}([0-9a-f]{24})?$"},message:"must match pattern \""+"^[0-9a-f]{40}([0-9a-f]{24})?$"+"\""};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
}
else {
const err31 = {instancePath:instancePath+"/signedSince",schemaPath:"#/properties/signedSince/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
}
if(data.mergeQueue !== undefined){
let data10 = data.mergeQueue;
const _errs32 = errors;
let valid16 = false;
let passing1 = null;
const _errs33 = errors;
if(typeof data10 !== "boolean"){
const err32 = {instancePath:instancePath+"/mergeQueue",schemaPath:"#/properties/mergeQueue/oneOf/0/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
}
var _valid1 = _errs33 === errors;
if(_valid1){
valid16 = true;
passing1 = 0;
}
const _errs35 = errors;
if(data10 && typeof data10 == "object" && !Array.isArray(data10)){
if(Object.keys(data10).length < 1){
const err33 = {instancePath:instancePath+"/mergeQueue",schemaPath:"#/properties/mergeQueue/oneOf/1/minProperties",keyword:"minProperties",params:{limit: 1},message:"must NOT have fewer than 1 properties"};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
for(const key3 in data10){
if(!((key3 === "only") || (key3 === "retries"))){
const err34 = {instancePath:instancePath+"/mergeQueue",schemaPath:"#/properties/mergeQueue/oneOf/1/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key3},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
}
if(data10.only !== undefined){
if(typeof data10.only !== "boolean"){
const err35 = {instancePath:instancePath+"/mergeQueue/only",schemaPath:"#/properties/mergeQueue/oneOf/1/properties/only/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
}
if(data10.retries !== undefined){
let data12 = data10.retries;
if(!(((typeof data12 == "number") && (!(data12 % 1) && !isNaN(data12))) && (isFinite(data12)))){
const err36 = {instancePath:instancePath+"/mergeQueue/retries",schemaPath:"#/properties/mergeQueue/oneOf/1/properties/retries/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
if((typeof data12 == "number") && (isFinite(data12))){
if(data12 > 5 || isNaN(data12)){
const err37 = {instancePath:instancePath+"/mergeQueue/retries",schemaPath:"#/properties/mergeQueue/oneOf/1/properties/retries/maximum",keyword:"maximum",params:{comparison: "<=", limit: 5},message:"must be <= 5"};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
if(data12 < 0 || isNaN(data12)){
const err38 = {instancePath:instancePath+"/mergeQueue/retries",schemaPath:"#/properties/mergeQueue/oneOf/1/properties/retries/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
}
}
}
else {
const err39 = {instancePath:instancePath+"/mergeQueue",schemaPath:"#/properties/mergeQueue/oneOf/1/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
var _valid1 = _errs35 === errors;
if(_valid1 && valid16){
valid16 = false;
passing1 = [passing1, 1];
}
else {
if(_valid1){
valid16 = true;
passing1 = 1;
}
}
if(!valid16){
const err40 = {instancePath:instancePath+"/mergeQueue",schemaPath:"#/properties/mergeQueue/oneOf",keyword:"oneOf",params:{passingSchemas: passing1},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
else {
errors = _errs32;
if(vErrors !== null){
if(_errs32){
vErrors.length = _errs32;
}
else {
vErrors = null;
}
}
}
}
if(data.notify !== undefined){
let data13 = data.notify;
if(data13 && typeof data13 == "object" && !Array.isArray(data13)){
for(const key4 in data13){
if(!((((((key4 === "webhook") || (key4 === "key")) || (key4 === "slack")) || (key4 === "teams")) || (key4 === "events")) || (key4 === "staleAfter"))){
const err41 = {instancePath:instancePath+"/notify",schemaPath:"#/properties/notify/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key4},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
}
}
if(data13.webhook !== undefined){
let data14 = data13.webhook;
if(typeof data14 === "string"){
if(!pattern127.test(data14)){
const err42 = {instancePath:instancePath+"/notify/webhook",schemaPath:"#/properties/notify/properties/webhook/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z_][A-Za-z0-9_]*$"},message:"must match pattern \""+"^[A-Za-z_][A-Za-z0-9_]*$"+"\""};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
}
}
else {
const err43 = {instancePath:instancePath+"/notify/webhook",schemaPath:"#/properties/notify/properties/webhook/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
}
if(data13.key !== undefined){
let data15 = data13.key;
if(typeof data15 === "string"){
if(!pattern127.test(data15)){
const err44 = {instancePath:instancePath+"/notify/key",schemaPath:"#/properties/notify/properties/key/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z_][A-Za-z0-9_]*$"},message:"must match pattern \""+"^[A-Za-z_][A-Za-z0-9_]*$"+"\""};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
}
else {
const err45 = {instancePath:instancePath+"/notify/key",schemaPath:"#/properties/notify/properties/key/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err45];
}
else {
vErrors.push(err45);
}
errors++;
}
}
if(data13.slack !== undefined){
let data16 = data13.slack;
if(typeof data16 === "string"){
if(!pattern127.test(data16)){
const err46 = {instancePath:instancePath+"/notify/slack",schemaPath:"#/properties/notify/properties/slack/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z_][A-Za-z0-9_]*$"},message:"must match pattern \""+"^[A-Za-z_][A-Za-z0-9_]*$"+"\""};
if(vErrors === null){
vErrors = [err46];
}
else {
vErrors.push(err46);
}
errors++;
}
}
else {
const err47 = {instancePath:instancePath+"/notify/slack",schemaPath:"#/properties/notify/properties/slack/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err47];
}
else {
vErrors.push(err47);
}
errors++;
}
}
if(data13.teams !== undefined){
let data17 = data13.teams;
if(typeof data17 === "string"){
if(!pattern127.test(data17)){
const err48 = {instancePath:instancePath+"/notify/teams",schemaPath:"#/properties/notify/properties/teams/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z_][A-Za-z0-9_]*$"},message:"must match pattern \""+"^[A-Za-z_][A-Za-z0-9_]*$"+"\""};
if(vErrors === null){
vErrors = [err48];
}
else {
vErrors.push(err48);
}
errors++;
}
}
else {
const err49 = {instancePath:instancePath+"/notify/teams",schemaPath:"#/properties/notify/properties/teams/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err49];
}
else {
vErrors.push(err49);
}
errors++;
}
}
if(data13.events !== undefined){
let data18 = data13.events;
if(Array.isArray(data18)){
const len3 = data18.length;
for(let i6=0; i6<len3; i6++){
let data19 = data18[i6];
if(!(((((data19 === "ci.red") || (data19 === "ci.culprit")) || (data19 === "ci.green")) || (data19 === "ci.quarantine-passed")) || (data19 === "ci.stale"))){
const err50 = {instancePath:instancePath+"/notify/events/" + i6,schemaPath:"#/properties/notify/properties/events/items/enum",keyword:"enum",params:{allowedValues: schema120.properties.notify.properties.events.items.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err50];
}
else {
vErrors.push(err50);
}
errors++;
}
}
let i7 = data18.length;
let j3;
if(i7 > 1){
outer2:
for(;i7--;){
for(j3 = i7; j3--;){
if(func0(data18[i7], data18[j3])){
const err51 = {instancePath:instancePath+"/notify/events",schemaPath:"#/properties/notify/properties/events/uniqueItems",keyword:"uniqueItems",params:{i: i7, j: j3},message:"must NOT have duplicate items (items ## "+j3+" and "+i7+" are identical)"};
if(vErrors === null){
vErrors = [err51];
}
else {
vErrors.push(err51);
}
errors++;
break outer2;
}
}
}
}
}
else {
const err52 = {instancePath:instancePath+"/notify/events",schemaPath:"#/properties/notify/properties/events/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err52];
}
else {
vErrors.push(err52);
}
errors++;
}
}
if(data13.staleAfter !== undefined){
let data20 = data13.staleAfter;
if((typeof data20 == "number") && (isFinite(data20))){
if(data20 <= 0 || isNaN(data20)){
const err53 = {instancePath:instancePath+"/notify/staleAfter",schemaPath:"#/properties/notify/properties/staleAfter/exclusiveMinimum",keyword:"exclusiveMinimum",params:{comparison: ">", limit: 0},message:"must be > 0"};
if(vErrors === null){
vErrors = [err53];
}
else {
vErrors.push(err53);
}
errors++;
}
}
else {
const err54 = {instancePath:instancePath+"/notify/staleAfter",schemaPath:"#/properties/notify/properties/staleAfter/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err54];
}
else {
vErrors.push(err54);
}
errors++;
}
}
}
else {
const err55 = {instancePath:instancePath+"/notify",schemaPath:"#/properties/notify/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err55];
}
else {
vErrors.push(err55);
}
errors++;
}
}
if(data.quarantine !== undefined){
let data21 = data.quarantine;
if(data21 && typeof data21 == "object" && !Array.isArray(data21)){
if(data21.phases === undefined){
const err56 = {instancePath:instancePath+"/quarantine",schemaPath:"#/properties/quarantine/required",keyword:"required",params:{missingProperty: "phases"},message:"must have required property '"+"phases"+"'"};
if(vErrors === null){
vErrors = [err56];
}
else {
vErrors.push(err56);
}
errors++;
}
for(const key5 in data21){
if(!(((key5 === "maxDays") || (key5 === "phases")) || (pattern4.test(key5)))){
const err57 = {instancePath:instancePath+"/quarantine",schemaPath:"#/properties/quarantine/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key5},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err57];
}
else {
vErrors.push(err57);
}
errors++;
}
}
if(data21.maxDays !== undefined){
let data22 = data21.maxDays;
if(!(((typeof data22 == "number") && (!(data22 % 1) && !isNaN(data22))) && (isFinite(data22)))){
const err58 = {instancePath:instancePath+"/quarantine/maxDays",schemaPath:"#/properties/quarantine/properties/maxDays/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err58];
}
else {
vErrors.push(err58);
}
errors++;
}
if((typeof data22 == "number") && (isFinite(data22))){
if(data22 < 1 || isNaN(data22)){
const err59 = {instancePath:instancePath+"/quarantine/maxDays",schemaPath:"#/properties/quarantine/properties/maxDays/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err59];
}
else {
vErrors.push(err59);
}
errors++;
}
}
}
if(data21.phases !== undefined){
let data23 = data21.phases;
if(data23 && typeof data23 == "object" && !Array.isArray(data23)){
if(Object.keys(data23).length < 1){
const err60 = {instancePath:instancePath+"/quarantine/phases",schemaPath:"#/properties/quarantine/properties/phases/minProperties",keyword:"minProperties",params:{limit: 1},message:"must NOT have fewer than 1 properties"};
if(vErrors === null){
vErrors = [err60];
}
else {
vErrors.push(err60);
}
errors++;
}
for(const key6 in data23){
const _errs65 = errors;
if(typeof key6 === "string"){
if(!pattern122.test(key6)){
const err61 = {instancePath:instancePath+"/quarantine/phases",schemaPath:"#/$defs/ciPhaseName/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"+"\"",propertyName:key6};
if(vErrors === null){
vErrors = [err61];
}
else {
vErrors.push(err61);
}
errors++;
}
}
else {
const err62 = {instancePath:instancePath+"/quarantine/phases",schemaPath:"#/$defs/ciPhaseName/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key6};
if(vErrors === null){
vErrors = [err62];
}
else {
vErrors.push(err62);
}
errors++;
}
var valid23 = _errs65 === errors;
if(!valid23){
const err63 = {instancePath:instancePath+"/quarantine/phases",schemaPath:"#/properties/quarantine/properties/phases/propertyNames",keyword:"propertyNames",params:{propertyName: key6},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err63];
}
else {
vErrors.push(err63);
}
errors++;
}
}
for(const key7 in data23){
let data24 = data23[key7];
if(Array.isArray(data24)){
if(data24.length < 1){
const err64 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err64];
}
else {
vErrors.push(err64);
}
errors++;
}
const len4 = data24.length;
for(let i8=0; i8<len4; i8++){
let data25 = data24[i8];
if(data25 && typeof data25 == "object" && !Array.isArray(data25)){
if(data25.test === undefined){
const err65 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8,schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/required",keyword:"required",params:{missingProperty: "test"},message:"must have required property '"+"test"+"'"};
if(vErrors === null){
vErrors = [err65];
}
else {
vErrors.push(err65);
}
errors++;
}
if(data25.issue === undefined){
const err66 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8,schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/required",keyword:"required",params:{missingProperty: "issue"},message:"must have required property '"+"issue"+"'"};
if(vErrors === null){
vErrors = [err66];
}
else {
vErrors.push(err66);
}
errors++;
}
if(data25.until === undefined){
const err67 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8,schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/required",keyword:"required",params:{missingProperty: "until"},message:"must have required property '"+"until"+"'"};
if(vErrors === null){
vErrors = [err67];
}
else {
vErrors.push(err67);
}
errors++;
}
if(data25.why === undefined){
const err68 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8,schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/required",keyword:"required",params:{missingProperty: "why"},message:"must have required property '"+"why"+"'"};
if(vErrors === null){
vErrors = [err68];
}
else {
vErrors.push(err68);
}
errors++;
}
for(const key8 in data25){
if(!((((((key8 === "test") || (key8 === "file")) || (key8 === "issue")) || (key8 === "until")) || (key8 === "why")) || (pattern4.test(key8)))){
const err69 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8,schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key8},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err69];
}
else {
vErrors.push(err69);
}
errors++;
}
}
if(data25.test !== undefined){
let data26 = data25.test;
if(typeof data26 === "string"){
if(func3(data26) < 1){
const err70 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8+"/test",schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/properties/test/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err70];
}
else {
vErrors.push(err70);
}
errors++;
}
}
else {
const err71 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8+"/test",schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/properties/test/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err71];
}
else {
vErrors.push(err71);
}
errors++;
}
}
if(data25.file !== undefined){
let data27 = data25.file;
if(typeof data27 === "string"){
if(func3(data27) < 1){
const err72 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8+"/file",schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/properties/file/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err72];
}
else {
vErrors.push(err72);
}
errors++;
}
}
else {
const err73 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8+"/file",schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/properties/file/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err73];
}
else {
vErrors.push(err73);
}
errors++;
}
}
if(data25.issue !== undefined){
let data28 = data25.issue;
if(typeof data28 === "string"){
if(!pattern134.test(data28)){
const err74 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8+"/issue",schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/properties/issue/pattern",keyword:"pattern",params:{pattern: "^(#?[0-9]+|https?://\\S+)$"},message:"must match pattern \""+"^(#?[0-9]+|https?://\\S+)$"+"\""};
if(vErrors === null){
vErrors = [err74];
}
else {
vErrors.push(err74);
}
errors++;
}
}
else {
const err75 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8+"/issue",schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/properties/issue/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err75];
}
else {
vErrors.push(err75);
}
errors++;
}
}
if(data25.until !== undefined){
let data29 = data25.until;
if(typeof data29 === "string"){
if(!pattern135.test(data29)){
const err76 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8+"/until",schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/properties/until/pattern",keyword:"pattern",params:{pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$"},message:"must match pattern \""+"^[0-9]{4}-[0-9]{2}-[0-9]{2}$"+"\""};
if(vErrors === null){
vErrors = [err76];
}
else {
vErrors.push(err76);
}
errors++;
}
}
else {
const err77 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8+"/until",schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/properties/until/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err77];
}
else {
vErrors.push(err77);
}
errors++;
}
}
if(data25.why !== undefined){
let data30 = data25.why;
if(typeof data30 === "string"){
if(func3(data30) < 1){
const err78 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8+"/why",schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/properties/why/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err78];
}
else {
vErrors.push(err78);
}
errors++;
}
}
else {
const err79 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8+"/why",schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/properties/why/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err79];
}
else {
vErrors.push(err79);
}
errors++;
}
}
}
else {
const err80 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i8,schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err80];
}
else {
vErrors.push(err80);
}
errors++;
}
}
}
else {
const err81 = {instancePath:instancePath+"/quarantine/phases/" + key7.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/quarantine/properties/phases/additionalProperties/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err81];
}
else {
vErrors.push(err81);
}
errors++;
}
}
}
else {
const err82 = {instancePath:instancePath+"/quarantine/phases",schemaPath:"#/properties/quarantine/properties/phases/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err82];
}
else {
vErrors.push(err82);
}
errors++;
}
}
}
else {
const err83 = {instancePath:instancePath+"/quarantine",schemaPath:"#/properties/quarantine/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err83];
}
else {
vErrors.push(err83);
}
errors++;
}
}
if(data.lanes !== undefined){
let data31 = data.lanes;
if(data31 && typeof data31 == "object" && !Array.isArray(data31)){
if(Object.keys(data31).length < 1){
const err84 = {instancePath:instancePath+"/lanes",schemaPath:"#/properties/lanes/minProperties",keyword:"minProperties",params:{limit: 1},message:"must NOT have fewer than 1 properties"};
if(vErrors === null){
vErrors = [err84];
}
else {
vErrors.push(err84);
}
errors++;
}
for(const key9 in data31){
const _errs86 = errors;
if(typeof key9 === "string"){
if(!pattern136.test(key9)){
const err85 = {instancePath:instancePath+"/lanes",schemaPath:"#/properties/lanes/propertyNames/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]*$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]*$"+"\"",propertyName:key9};
if(vErrors === null){
vErrors = [err85];
}
else {
vErrors.push(err85);
}
errors++;
}
}
else {
const err86 = {instancePath:instancePath+"/lanes",schemaPath:"#/properties/lanes/propertyNames/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key9};
if(vErrors === null){
vErrors = [err86];
}
else {
vErrors.push(err86);
}
errors++;
}
var valid29 = _errs86 === errors;
if(!valid29){
const err87 = {instancePath:instancePath+"/lanes",schemaPath:"#/properties/lanes/propertyNames",keyword:"propertyNames",params:{propertyName: key9},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err87];
}
else {
vErrors.push(err87);
}
errors++;
}
}
for(const key10 in data31){
let data32 = data31[key10];
if(data32 && typeof data32 == "object" && !Array.isArray(data32)){
if(data32.require === undefined){
const err88 = {instancePath:instancePath+"/lanes/" + key10.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/lanes/additionalProperties/required",keyword:"required",params:{missingProperty: "require"},message:"must have required property '"+"require"+"'"};
if(vErrors === null){
vErrors = [err88];
}
else {
vErrors.push(err88);
}
errors++;
}
for(const key11 in data32){
if(!((key11 === "require") || (pattern4.test(key11)))){
const err89 = {instancePath:instancePath+"/lanes/" + key10.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/lanes/additionalProperties/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key11},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err89];
}
else {
vErrors.push(err89);
}
errors++;
}
}
if(data32.require !== undefined){
let data33 = data32.require;
if(Array.isArray(data33)){
if(data33.length < 1){
const err90 = {instancePath:instancePath+"/lanes/" + key10.replace(/~/g, "~0").replace(/\//g, "~1")+"/require",schemaPath:"#/properties/lanes/additionalProperties/properties/require/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err90];
}
else {
vErrors.push(err90);
}
errors++;
}
const len5 = data33.length;
for(let i9=0; i9<len5; i9++){
let data34 = data33[i9];
if(typeof data34 === "string"){
if(!pattern122.test(data34)){
const err91 = {instancePath:instancePath+"/lanes/" + key10.replace(/~/g, "~0").replace(/\//g, "~1")+"/require/" + i9,schemaPath:"#/$defs/ciPhaseName/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"+"\""};
if(vErrors === null){
vErrors = [err91];
}
else {
vErrors.push(err91);
}
errors++;
}
}
else {
const err92 = {instancePath:instancePath+"/lanes/" + key10.replace(/~/g, "~0").replace(/\//g, "~1")+"/require/" + i9,schemaPath:"#/$defs/ciPhaseName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err92];
}
else {
vErrors.push(err92);
}
errors++;
}
}
let i10 = data33.length;
let j4;
if(i10 > 1){
outer3:
for(;i10--;){
for(j4 = i10; j4--;){
if(func0(data33[i10], data33[j4])){
const err93 = {instancePath:instancePath+"/lanes/" + key10.replace(/~/g, "~0").replace(/\//g, "~1")+"/require",schemaPath:"#/properties/lanes/additionalProperties/properties/require/uniqueItems",keyword:"uniqueItems",params:{i: i10, j: j4},message:"must NOT have duplicate items (items ## "+j4+" and "+i10+" are identical)"};
if(vErrors === null){
vErrors = [err93];
}
else {
vErrors.push(err93);
}
errors++;
break outer3;
}
}
}
}
}
else {
const err94 = {instancePath:instancePath+"/lanes/" + key10.replace(/~/g, "~0").replace(/\//g, "~1")+"/require",schemaPath:"#/properties/lanes/additionalProperties/properties/require/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err94];
}
else {
vErrors.push(err94);
}
errors++;
}
}
}
else {
const err95 = {instancePath:instancePath+"/lanes/" + key10.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/lanes/additionalProperties/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err95];
}
else {
vErrors.push(err95);
}
errors++;
}
}
}
else {
const err96 = {instancePath:instancePath+"/lanes",schemaPath:"#/properties/lanes/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err96];
}
else {
vErrors.push(err96);
}
errors++;
}
}
if(data.source !== undefined){
let data35 = data.source;
if(!((data35 === "checks") || (data35 === "runs"))){
const err97 = {instancePath:instancePath+"/source",schemaPath:"#/properties/source/enum",keyword:"enum",params:{allowedValues: schema120.properties.source.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err97];
}
else {
vErrors.push(err97);
}
errors++;
}
}
}
else {
const err98 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err98];
}
else {
vErrors.push(err98);
}
errors++;
}
validate70.errors = vErrors;
return errors === 0;
}
validate70.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema137 = {"type":"array","minItems":1,"items":{"type":"object","additionalProperties":false,"patternProperties":{"^x-":true},"required":["plan","apply"],"properties":{"environments":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}},"members":{"$ref":"#/$defs/ciMemberGlobs"},"targets":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}},"name":{"type":"string","pattern":"^[a-z0-9_-]+$"},"plan":{"type":"string","minLength":1},"apply":{"type":"string","minLength":1}}}};
const pattern157 = new RegExp("^[a-z0-9_-]+$", "u");

function validate74(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate74.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(Array.isArray(data)){
if(data.length < 1){
const err0 = {instancePath,schemaPath:"#/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
const len0 = data.length;
for(let i0=0; i0<len0; i0++){
let data0 = data[i0];
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
if(data0.plan === undefined){
const err1 = {instancePath:instancePath+"/" + i0,schemaPath:"#/items/required",keyword:"required",params:{missingProperty: "plan"},message:"must have required property '"+"plan"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data0.apply === undefined){
const err2 = {instancePath:instancePath+"/" + i0,schemaPath:"#/items/required",keyword:"required",params:{missingProperty: "apply"},message:"must have required property '"+"apply"+"'"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
for(const key0 in data0){
if(!(((((((key0 === "environments") || (key0 === "members")) || (key0 === "targets")) || (key0 === "name")) || (key0 === "plan")) || (key0 === "apply")) || (pattern4.test(key0)))){
const err3 = {instancePath:instancePath+"/" + i0,schemaPath:"#/items/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data0.environments !== undefined){
let data1 = data0.environments;
if(Array.isArray(data1)){
if(data1.length < 1){
const err4 = {instancePath:instancePath+"/" + i0+"/environments",schemaPath:"#/items/properties/environments/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
const len1 = data1.length;
for(let i1=0; i1<len1; i1++){
let data2 = data1[i1];
if(typeof data2 === "string"){
if(func3(data2) < 1){
const err5 = {instancePath:instancePath+"/" + i0+"/environments/" + i1,schemaPath:"#/items/properties/environments/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/" + i0+"/environments/" + i1,schemaPath:"#/items/properties/environments/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
let i2 = data1.length;
let j0;
if(i2 > 1){
const indices0 = {};
for(;i2--;){
let item0 = data1[i2];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err7 = {instancePath:instancePath+"/" + i0+"/environments",schemaPath:"#/items/properties/environments/uniqueItems",keyword:"uniqueItems",params:{i: i2, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i2+" are identical)"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
break;
}
indices0[item0] = i2;
}
}
}
else {
const err8 = {instancePath:instancePath+"/" + i0+"/environments",schemaPath:"#/items/properties/environments/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
if(data0.members !== undefined){
let data3 = data0.members;
if(Array.isArray(data3)){
if(data3.length < 1){
const err9 = {instancePath:instancePath+"/" + i0+"/members",schemaPath:"#/$defs/ciMemberGlobs/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
const len2 = data3.length;
for(let i3=0; i3<len2; i3++){
let data4 = data3[i3];
if(typeof data4 === "string"){
if(func3(data4) < 1){
const err10 = {instancePath:instancePath+"/" + i0+"/members/" + i3,schemaPath:"#/$defs/ciMemberGlobs/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
if(!pattern145.test(data4)){
const err11 = {instancePath:instancePath+"/" + i0+"/members/" + i3,schemaPath:"#/$defs/ciMemberGlobs/items/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9*?\\[\\]{},!-]+$"},message:"must match pattern \""+"^[a-z0-9*?\\[\\]{},!-]+$"+"\""};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
else {
const err12 = {instancePath:instancePath+"/" + i0+"/members/" + i3,schemaPath:"#/$defs/ciMemberGlobs/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
let i4 = data3.length;
let j1;
if(i4 > 1){
const indices1 = {};
for(;i4--;){
let item1 = data3[i4];
if(typeof item1 !== "string"){
continue;
}
if(typeof indices1[item1] == "number"){
j1 = indices1[item1];
const err13 = {instancePath:instancePath+"/" + i0+"/members",schemaPath:"#/$defs/ciMemberGlobs/uniqueItems",keyword:"uniqueItems",params:{i: i4, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i4+" are identical)"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
break;
}
indices1[item1] = i4;
}
}
}
else {
const err14 = {instancePath:instancePath+"/" + i0+"/members",schemaPath:"#/$defs/ciMemberGlobs/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
if(data0.targets !== undefined){
let data5 = data0.targets;
if(Array.isArray(data5)){
if(data5.length < 1){
const err15 = {instancePath:instancePath+"/" + i0+"/targets",schemaPath:"#/items/properties/targets/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
const len3 = data5.length;
for(let i5=0; i5<len3; i5++){
let data6 = data5[i5];
if(typeof data6 === "string"){
if(func3(data6) < 1){
const err16 = {instancePath:instancePath+"/" + i0+"/targets/" + i5,schemaPath:"#/items/properties/targets/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
}
else {
const err17 = {instancePath:instancePath+"/" + i0+"/targets/" + i5,schemaPath:"#/items/properties/targets/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
let i6 = data5.length;
let j2;
if(i6 > 1){
const indices2 = {};
for(;i6--;){
let item2 = data5[i6];
if(typeof item2 !== "string"){
continue;
}
if(typeof indices2[item2] == "number"){
j2 = indices2[item2];
const err18 = {instancePath:instancePath+"/" + i0+"/targets",schemaPath:"#/items/properties/targets/uniqueItems",keyword:"uniqueItems",params:{i: i6, j: j2},message:"must NOT have duplicate items (items ## "+j2+" and "+i6+" are identical)"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
break;
}
indices2[item2] = i6;
}
}
}
else {
const err19 = {instancePath:instancePath+"/" + i0+"/targets",schemaPath:"#/items/properties/targets/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
if(data0.name !== undefined){
let data7 = data0.name;
if(typeof data7 === "string"){
if(!pattern157.test(data7)){
const err20 = {instancePath:instancePath+"/" + i0+"/name",schemaPath:"#/items/properties/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9_-]+$"},message:"must match pattern \""+"^[a-z0-9_-]+$"+"\""};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
else {
const err21 = {instancePath:instancePath+"/" + i0+"/name",schemaPath:"#/items/properties/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
if(data0.plan !== undefined){
let data8 = data0.plan;
if(typeof data8 === "string"){
if(func3(data8) < 1){
const err22 = {instancePath:instancePath+"/" + i0+"/plan",schemaPath:"#/items/properties/plan/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
else {
const err23 = {instancePath:instancePath+"/" + i0+"/plan",schemaPath:"#/items/properties/plan/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
if(data0.apply !== undefined){
let data9 = data0.apply;
if(typeof data9 === "string"){
if(func3(data9) < 1){
const err24 = {instancePath:instancePath+"/" + i0+"/apply",schemaPath:"#/items/properties/apply/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
}
else {
const err25 = {instancePath:instancePath+"/" + i0+"/apply",schemaPath:"#/items/properties/apply/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
}
else {
const err26 = {instancePath:instancePath+"/" + i0,schemaPath:"#/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
}
else {
const err27 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
validate74.errors = vErrors;
return errors === 0;
}
validate74.evaluated = {"items":true,"dynamicProps":false,"dynamicItems":false};


function validate20(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
/*# sourceURL="https://intentius.io/chant/schemas/workspace/declaration/v1/chant.workspace.schema.json" */;
let vErrors = null;
let errors = 0;
const evaluated0 = validate20.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.name === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.schema === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "schema"},message:"must have required property '"+"schema"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data.members === undefined){
const err2 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "members"},message:"must have required property '"+"members"+"'"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
for(const key0 in data){
if(!((func1.call(schema31.properties, key0)) || (pattern4.test(key0)))){
const err3 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.$schema !== undefined){
if(typeof data.$schema !== "string"){
const err4 = {instancePath:instancePath+"/$schema",schemaPath:"#/properties/%24schema/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.$comment !== undefined){
if(typeof data.$comment !== "string"){
const err5 = {instancePath:instancePath+"/$comment",schemaPath:"#/properties/%24comment/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
if(data.name !== undefined){
let data2 = data.name;
if(typeof data2 === "string"){
if(!pattern5.test(data2)){
const err6 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
else {
const err7 = {instancePath:instancePath+"/name",schemaPath:"#/$defs/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
if(data.schema !== undefined){
if(1 !== data.schema){
const err8 = {instancePath:instancePath+"/schema",schemaPath:"#/properties/schema/const",keyword:"const",params:{allowedValue: 1},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
if(data.minReader !== undefined){
let data4 = data.minReader;
if(typeof data4 === "string"){
if(!pattern6.test(data4)){
const err9 = {instancePath:instancePath+"/minReader",schemaPath:"#/$defs/version/pattern",keyword:"pattern",params:{pattern: "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"},message:"must match pattern \""+"^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$"+"\""};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
else {
const err10 = {instancePath:instancePath+"/minReader",schemaPath:"#/$defs/version/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
if(data.scope !== undefined){
let data5 = data.scope;
if(!((data5 === "repo") || (data5 === "org"))){
const err11 = {instancePath:instancePath+"/scope",schemaPath:"#/properties/scope/enum",keyword:"enum",params:{allowedValues: schema31.properties.scope.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
if(data.members !== undefined){
let data6 = data.members;
if(Array.isArray(data6)){
const len0 = data6.length;
for(let i0=0; i0<len0; i0++){
if(!(validate21(data6[i0], {instancePath:instancePath+"/members/" + i0,parentData:data6,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate21.errors : vErrors.concat(validate21.errors);
errors = vErrors.length;
}
}
}
else {
const err12 = {instancePath:instancePath+"/members",schemaPath:"#/properties/members/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
if(data.pins !== undefined){
let data8 = data.pins;
if(Array.isArray(data8)){
const len1 = data8.length;
for(let i1=0; i1<len1; i1++){
if(!(validate49(data8[i1], {instancePath:instancePath+"/pins/" + i1,parentData:data8,parentDataProperty:i1,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate49.errors : vErrors.concat(validate49.errors);
errors = vErrors.length;
}
}
}
else {
const err13 = {instancePath:instancePath+"/pins",schemaPath:"#/properties/pins/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
if(data.quorum !== undefined){
let data10 = data.quorum;
if(!(((typeof data10 == "number") && (!(data10 % 1) && !isNaN(data10))) && (isFinite(data10)))){
const err14 = {instancePath:instancePath+"/quorum",schemaPath:"#/properties/quorum/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
if((typeof data10 == "number") && (isFinite(data10))){
if(data10 < 0 || isNaN(data10)){
const err15 = {instancePath:instancePath+"/quorum",schemaPath:"#/properties/quorum/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
}
}
if(data.records !== undefined){
let data11 = data.records;
if(Array.isArray(data11)){
const len2 = data11.length;
for(let i2=0; i2<len2; i2++){
if(!(validate31(data11[i2], {instancePath:instancePath+"/records/" + i2,parentData:data11,parentDataProperty:i2,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate31.errors : vErrors.concat(validate31.errors);
errors = vErrors.length;
}
}
}
else {
const err16 = {instancePath:instancePath+"/records",schemaPath:"#/properties/records/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
}
if(data.hosts !== undefined){
let data13 = data.hosts;
if(Array.isArray(data13)){
const len3 = data13.length;
for(let i3=0; i3<len3; i3++){
if(!(validate52(data13[i3], {instancePath:instancePath+"/hosts/" + i3,parentData:data13,parentDataProperty:i3,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate52.errors : vErrors.concat(validate52.errors);
errors = vErrors.length;
}
}
}
else {
const err17 = {instancePath:instancePath+"/hosts",schemaPath:"#/properties/hosts/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
if(data.diagrams !== undefined){
let data15 = data.diagrams;
if(Array.isArray(data15)){
const len4 = data15.length;
for(let i4=0; i4<len4; i4++){
if(!(validate33(data15[i4], {instancePath:instancePath+"/diagrams/" + i4,parentData:data15,parentDataProperty:i4,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate33.errors : vErrors.concat(validate33.errors);
errors = vErrors.length;
}
}
}
else {
const err18 = {instancePath:instancePath+"/diagrams",schemaPath:"#/properties/diagrams/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
if(data.checks !== undefined){
let data17 = data.checks;
if(data17 && typeof data17 == "object" && !Array.isArray(data17)){
for(const key1 in data17){
const _errs33 = errors;
if(typeof key1 === "string"){
if(!pattern12.test(key1)){
const err19 = {instancePath:instancePath+"/checks",schemaPath:"#/properties/checks/propertyNames/pattern",keyword:"pattern",params:{pattern: "^WSP[0-9]{3}$"},message:"must match pattern \""+"^WSP[0-9]{3}$"+"\"",propertyName:key1};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
var valid13 = _errs33 === errors;
if(!valid13){
const err20 = {instancePath:instancePath+"/checks",schemaPath:"#/properties/checks/propertyNames",keyword:"propertyNames",params:{propertyName: key1},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
for(const key2 in data17){
let data18 = data17[key2];
if(!((((data18 === "error") || (data18 === "warning")) || (data18 === "info")) || (data18 === "off"))){
const err21 = {instancePath:instancePath+"/checks/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/severity/enum",keyword:"enum",params:{allowedValues: schema101.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
}
else {
const err22 = {instancePath:instancePath+"/checks",schemaPath:"#/properties/checks/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
if(data.changes !== undefined){
let data19 = data.changes;
if(data19 && typeof data19 == "object" && !Array.isArray(data19)){
for(const key3 in data19){
if(!((key3 === "severity") || (key3 === "ignore"))){
const err23 = {instancePath:instancePath+"/changes",schemaPath:"#/properties/changes/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key3},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
if(data19.severity !== undefined){
let data20 = data19.severity;
if(!(((data20 === "off") || (data20 === "warn")) || (data20 === "fail"))){
const err24 = {instancePath:instancePath+"/changes/severity",schemaPath:"#/properties/changes/properties/severity/enum",keyword:"enum",params:{allowedValues: schema31.properties.changes.properties.severity.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
}
if(data19.ignore !== undefined){
let data21 = data19.ignore;
if(Array.isArray(data21)){
const len5 = data21.length;
for(let i5=0; i5<len5; i5++){
let data22 = data21[i5];
if(typeof data22 === "string"){
if(!pattern9.test(data22)){
const err25 = {instancePath:instancePath+"/changes/ignore/" + i5,schemaPath:"#/$defs/fileGlob/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"},message:"must match pattern \""+"^(?!\\.\\.?(/|$))[^/\\\\]+(/(?!\\.\\.?(/|$))[^/\\\\]+)*$"+"\""};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
else {
const err26 = {instancePath:instancePath+"/changes/ignore/" + i5,schemaPath:"#/$defs/fileGlob/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
}
else {
const err27 = {instancePath:instancePath+"/changes/ignore",schemaPath:"#/properties/changes/properties/ignore/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
}
}
else {
const err28 = {instancePath:instancePath+"/changes",schemaPath:"#/properties/changes/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
}
if(data.writeScope !== undefined){
let data23 = data.writeScope;
if(data23 && typeof data23 == "object" && !Array.isArray(data23)){
for(const key4 in data23){
const _errs48 = errors;
if(typeof key4 === "string"){
if(!pattern104.test(key4)){
const err29 = {instancePath:instancePath+"/writeScope",schemaPath:"#/$defs/className/pattern",keyword:"pattern",params:{pattern: "^(?!x-)[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^(?!x-)[a-z][a-z0-9-]{0,39}$"+"\"",propertyName:key4};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
}
else {
const err30 = {instancePath:instancePath+"/writeScope",schemaPath:"#/$defs/className/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key4};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
var valid20 = _errs48 === errors;
if(!valid20){
const err31 = {instancePath:instancePath+"/writeScope",schemaPath:"#/properties/writeScope/propertyNames",keyword:"propertyNames",params:{propertyName: key4},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
}
for(const key5 in data23){
if(!((((key5 === "human") || (key5 === "agent")) || (key5 === "runner")) || (key5 === "service"))){
if(!(validate55(data23[key5], {instancePath:instancePath+"/writeScope/" + key5.replace(/~/g, "~0").replace(/\//g, "~1"),parentData:data23,parentDataProperty:key5,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate55.errors : vErrors.concat(validate55.errors);
errors = vErrors.length;
}
}
}
if(data23.human !== undefined){
if(!(validate55(data23.human, {instancePath:instancePath+"/writeScope/human",parentData:data23,parentDataProperty:"human",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate55.errors : vErrors.concat(validate55.errors);
errors = vErrors.length;
}
}
if(data23.agent !== undefined){
if(!(validate62(data23.agent, {instancePath:instancePath+"/writeScope/agent",parentData:data23,parentDataProperty:"agent",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate62.errors : vErrors.concat(validate62.errors);
errors = vErrors.length;
}
}
if(data23.runner !== undefined){
if(!(validate55(data23.runner, {instancePath:instancePath+"/writeScope/runner",parentData:data23,parentDataProperty:"runner",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate55.errors : vErrors.concat(validate55.errors);
errors = vErrors.length;
}
}
if(data23.service !== undefined){
if(!(validate55(data23.service, {instancePath:instancePath+"/writeScope/service",parentData:data23,parentDataProperty:"service",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate55.errors : vErrors.concat(validate55.errors);
errors = vErrors.length;
}
}
}
else {
const err32 = {instancePath:instancePath+"/writeScope",schemaPath:"#/properties/writeScope/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
}
}
if(data.agents !== undefined){
let data29 = data.agents;
if(Array.isArray(data29)){
const len6 = data29.length;
for(let i6=0; i6<len6; i6++){
if(!(validate68(data29[i6], {instancePath:instancePath+"/agents/" + i6,parentData:data29,parentDataProperty:i6,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate68.errors : vErrors.concat(validate68.errors);
errors = vErrors.length;
}
}
}
else {
const err33 = {instancePath:instancePath+"/agents",schemaPath:"#/properties/agents/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
}
if(data.identity !== undefined){
let data31 = data.identity;
if(data31 && typeof data31 == "object" && !Array.isArray(data31)){
for(const key6 in data31){
if(!((key6 === "attribution") || (key6 === "gates"))){
const err34 = {instancePath:instancePath+"/identity",schemaPath:"#/properties/identity/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key6},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
}
if(data31.attribution !== undefined){
let data32 = data31.attribution;
if(!((data32 === "any") || (data32 === "identified"))){
const err35 = {instancePath:instancePath+"/identity/attribution",schemaPath:"#/properties/identity/properties/attribution/enum",keyword:"enum",params:{allowedValues: schema31.properties.identity.properties.attribution.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
}
if(data31.gates !== undefined){
let data33 = data31.gates;
if(data33 && typeof data33 == "object" && !Array.isArray(data33)){
for(const key7 in data33){
const _errs66 = errors;
if(typeof key7 === "string"){
if(func3(key7) < 1){
const err36 = {instancePath:instancePath+"/identity/gates",schemaPath:"#/properties/identity/properties/gates/propertyNames/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters",propertyName:key7};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
}
else {
const err37 = {instancePath:instancePath+"/identity/gates",schemaPath:"#/properties/identity/properties/gates/propertyNames/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key7};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
var valid27 = _errs66 === errors;
if(!valid27){
const err38 = {instancePath:instancePath+"/identity/gates",schemaPath:"#/properties/identity/properties/gates/propertyNames",keyword:"propertyNames",params:{propertyName: key7},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
}
for(const key8 in data33){
let data34 = data33[key8];
if(data34 && typeof data34 == "object" && !Array.isArray(data34)){
for(const key9 in data34){
if(!((((((key9 === "class") || (key9 === "quorum")) || (key9 === "policy")) || (key9 === "mode")) || (key9 === "agentPassesAlone")) || (key9 === "context"))){
const err39 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/identity/properties/gates/additionalProperties/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key9},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
}
if(data34.class !== undefined){
let data35 = data34.class;
if(typeof data35 === "string"){
if(!pattern104.test(data35)){
const err40 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/class",schemaPath:"#/$defs/className/pattern",keyword:"pattern",params:{pattern: "^(?!x-)[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^(?!x-)[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
}
else {
const err41 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/class",schemaPath:"#/$defs/className/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
}
}
if(data34.quorum !== undefined){
let data36 = data34.quorum;
const _errs76 = errors;
let valid31 = false;
let passing0 = null;
const _errs77 = errors;
if(data36 && typeof data36 == "object" && !Array.isArray(data36)){
if(data36.count === undefined){
const err42 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum",schemaPath:"#/$defs/gateQuorumRule/required",keyword:"required",params:{missingProperty: "count"},message:"must have required property '"+"count"+"'"};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
}
for(const key10 in data36){
if(!((((key10 === "targets") || (key10 === "count")) || (key10 === "roles")) || (key10 === "notAuthor"))){
const err43 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum",schemaPath:"#/$defs/gateQuorumRule/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key10},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
}
if(data36.targets !== undefined){
let data37 = data36.targets;
if(Array.isArray(data37)){
if(data37.length < 1){
const err44 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/targets",schemaPath:"#/$defs/gateQuorumRule/properties/targets/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
const len7 = data37.length;
for(let i7=0; i7<len7; i7++){
let data38 = data37[i7];
if(typeof data38 === "string"){
if(func3(data38) < 1){
const err45 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/targets/" + i7,schemaPath:"#/$defs/gateQuorumRule/properties/targets/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err45];
}
else {
vErrors.push(err45);
}
errors++;
}
}
else {
const err46 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/targets/" + i7,schemaPath:"#/$defs/gateQuorumRule/properties/targets/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err46];
}
else {
vErrors.push(err46);
}
errors++;
}
}
}
else {
const err47 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/targets",schemaPath:"#/$defs/gateQuorumRule/properties/targets/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err47];
}
else {
vErrors.push(err47);
}
errors++;
}
}
if(data36.count !== undefined){
let data39 = data36.count;
if(!(((typeof data39 == "number") && (!(data39 % 1) && !isNaN(data39))) && (isFinite(data39)))){
const err48 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/count",schemaPath:"#/$defs/gateQuorumRule/properties/count/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err48];
}
else {
vErrors.push(err48);
}
errors++;
}
if((typeof data39 == "number") && (isFinite(data39))){
if(data39 < 1 || isNaN(data39)){
const err49 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/count",schemaPath:"#/$defs/gateQuorumRule/properties/count/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err49];
}
else {
vErrors.push(err49);
}
errors++;
}
}
}
if(data36.roles !== undefined){
let data40 = data36.roles;
if(Array.isArray(data40)){
if(data40.length < 1){
const err50 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/roles",schemaPath:"#/$defs/gateQuorumRule/properties/roles/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err50];
}
else {
vErrors.push(err50);
}
errors++;
}
const len8 = data40.length;
for(let i8=0; i8<len8; i8++){
let data41 = data40[i8];
if(typeof data41 === "string"){
if(func3(data41) < 1){
const err51 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/roles/" + i8,schemaPath:"#/$defs/gateQuorumRule/properties/roles/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err51];
}
else {
vErrors.push(err51);
}
errors++;
}
}
else {
const err52 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/roles/" + i8,schemaPath:"#/$defs/gateQuorumRule/properties/roles/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err52];
}
else {
vErrors.push(err52);
}
errors++;
}
}
}
else {
const err53 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/roles",schemaPath:"#/$defs/gateQuorumRule/properties/roles/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err53];
}
else {
vErrors.push(err53);
}
errors++;
}
}
if(data36.notAuthor !== undefined){
if(typeof data36.notAuthor !== "boolean"){
const err54 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/notAuthor",schemaPath:"#/$defs/gateQuorumRule/properties/notAuthor/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err54];
}
else {
vErrors.push(err54);
}
errors++;
}
}
}
else {
const err55 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum",schemaPath:"#/$defs/gateQuorumRule/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err55];
}
else {
vErrors.push(err55);
}
errors++;
}
var _valid0 = _errs77 === errors;
if(_valid0){
valid31 = true;
passing0 = 0;
}
const _errs93 = errors;
if(Array.isArray(data36)){
if(data36.length < 1){
const err56 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum",schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/quorum/oneOf/1/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err56];
}
else {
vErrors.push(err56);
}
errors++;
}
const len9 = data36.length;
for(let i9=0; i9<len9; i9++){
let data43 = data36[i9];
if(data43 && typeof data43 == "object" && !Array.isArray(data43)){
if(data43.count === undefined){
const err57 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9,schemaPath:"#/$defs/gateQuorumRule/required",keyword:"required",params:{missingProperty: "count"},message:"must have required property '"+"count"+"'"};
if(vErrors === null){
vErrors = [err57];
}
else {
vErrors.push(err57);
}
errors++;
}
for(const key11 in data43){
if(!((((key11 === "targets") || (key11 === "count")) || (key11 === "roles")) || (key11 === "notAuthor"))){
const err58 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9,schemaPath:"#/$defs/gateQuorumRule/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key11},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err58];
}
else {
vErrors.push(err58);
}
errors++;
}
}
if(data43.targets !== undefined){
let data44 = data43.targets;
if(Array.isArray(data44)){
if(data44.length < 1){
const err59 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/targets",schemaPath:"#/$defs/gateQuorumRule/properties/targets/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err59];
}
else {
vErrors.push(err59);
}
errors++;
}
const len10 = data44.length;
for(let i10=0; i10<len10; i10++){
let data45 = data44[i10];
if(typeof data45 === "string"){
if(func3(data45) < 1){
const err60 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/targets/" + i10,schemaPath:"#/$defs/gateQuorumRule/properties/targets/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err60];
}
else {
vErrors.push(err60);
}
errors++;
}
}
else {
const err61 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/targets/" + i10,schemaPath:"#/$defs/gateQuorumRule/properties/targets/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err61];
}
else {
vErrors.push(err61);
}
errors++;
}
}
}
else {
const err62 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/targets",schemaPath:"#/$defs/gateQuorumRule/properties/targets/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err62];
}
else {
vErrors.push(err62);
}
errors++;
}
}
if(data43.count !== undefined){
let data46 = data43.count;
if(!(((typeof data46 == "number") && (!(data46 % 1) && !isNaN(data46))) && (isFinite(data46)))){
const err63 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/count",schemaPath:"#/$defs/gateQuorumRule/properties/count/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err63];
}
else {
vErrors.push(err63);
}
errors++;
}
if((typeof data46 == "number") && (isFinite(data46))){
if(data46 < 1 || isNaN(data46)){
const err64 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/count",schemaPath:"#/$defs/gateQuorumRule/properties/count/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err64];
}
else {
vErrors.push(err64);
}
errors++;
}
}
}
if(data43.roles !== undefined){
let data47 = data43.roles;
if(Array.isArray(data47)){
if(data47.length < 1){
const err65 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/roles",schemaPath:"#/$defs/gateQuorumRule/properties/roles/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err65];
}
else {
vErrors.push(err65);
}
errors++;
}
const len11 = data47.length;
for(let i11=0; i11<len11; i11++){
let data48 = data47[i11];
if(typeof data48 === "string"){
if(func3(data48) < 1){
const err66 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/roles/" + i11,schemaPath:"#/$defs/gateQuorumRule/properties/roles/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err66];
}
else {
vErrors.push(err66);
}
errors++;
}
}
else {
const err67 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/roles/" + i11,schemaPath:"#/$defs/gateQuorumRule/properties/roles/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err67];
}
else {
vErrors.push(err67);
}
errors++;
}
}
}
else {
const err68 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/roles",schemaPath:"#/$defs/gateQuorumRule/properties/roles/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err68];
}
else {
vErrors.push(err68);
}
errors++;
}
}
if(data43.notAuthor !== undefined){
if(typeof data43.notAuthor !== "boolean"){
const err69 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9+"/notAuthor",schemaPath:"#/$defs/gateQuorumRule/properties/notAuthor/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err69];
}
else {
vErrors.push(err69);
}
errors++;
}
}
}
else {
const err70 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum/" + i9,schemaPath:"#/$defs/gateQuorumRule/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err70];
}
else {
vErrors.push(err70);
}
errors++;
}
}
}
else {
const err71 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum",schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/quorum/oneOf/1/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err71];
}
else {
vErrors.push(err71);
}
errors++;
}
var _valid0 = _errs93 === errors;
if(_valid0 && valid31){
valid31 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid31 = true;
passing0 = 1;
}
}
if(!valid31){
const err72 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/quorum",schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/quorum/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err72];
}
else {
vErrors.push(err72);
}
errors++;
}
else {
errors = _errs76;
if(vErrors !== null){
if(_errs76){
vErrors.length = _errs76;
}
else {
vErrors = null;
}
}
}
}
if(data34.policy !== undefined){
let data50 = data34.policy;
if(data50 && typeof data50 == "object" && !Array.isArray(data50)){
if(data50.kind === undefined){
const err73 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy",schemaPath:"#/$defs/gatePolicyRef/required",keyword:"required",params:{missingProperty: "kind"},message:"must have required property '"+"kind"+"'"};
if(vErrors === null){
vErrors = [err73];
}
else {
vErrors.push(err73);
}
errors++;
}
if(data50.lexicon === undefined){
const err74 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy",schemaPath:"#/$defs/gatePolicyRef/required",keyword:"required",params:{missingProperty: "lexicon"},message:"must have required property '"+"lexicon"+"'"};
if(vErrors === null){
vErrors = [err74];
}
else {
vErrors.push(err74);
}
errors++;
}
if(data50.name === undefined){
const err75 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy",schemaPath:"#/$defs/gatePolicyRef/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err75];
}
else {
vErrors.push(err75);
}
errors++;
}
if(data50.version === undefined){
const err76 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy",schemaPath:"#/$defs/gatePolicyRef/required",keyword:"required",params:{missingProperty: "version"},message:"must have required property '"+"version"+"'"};
if(vErrors === null){
vErrors = [err76];
}
else {
vErrors.push(err76);
}
errors++;
}
if(data50.text === undefined){
const err77 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy",schemaPath:"#/$defs/gatePolicyRef/required",keyword:"required",params:{missingProperty: "text"},message:"must have required property '"+"text"+"'"};
if(vErrors === null){
vErrors = [err77];
}
else {
vErrors.push(err77);
}
errors++;
}
for(const key12 in data50){
if(!(((((key12 === "kind") || (key12 === "lexicon")) || (key12 === "name")) || (key12 === "version")) || (key12 === "text"))){
const err78 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy",schemaPath:"#/$defs/gatePolicyRef/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key12},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err78];
}
else {
vErrors.push(err78);
}
errors++;
}
}
if(data50.kind !== undefined){
if("gate-policy" !== data50.kind){
const err79 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy/kind",schemaPath:"#/$defs/gatePolicyRef/properties/kind/const",keyword:"const",params:{allowedValue: "gate-policy"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err79];
}
else {
vErrors.push(err79);
}
errors++;
}
}
if(data50.lexicon !== undefined){
let data52 = data50.lexicon;
if(typeof data52 === "string"){
if(func3(data52) < 1){
const err80 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy/lexicon",schemaPath:"#/$defs/gatePolicyRef/properties/lexicon/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err80];
}
else {
vErrors.push(err80);
}
errors++;
}
}
else {
const err81 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy/lexicon",schemaPath:"#/$defs/gatePolicyRef/properties/lexicon/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err81];
}
else {
vErrors.push(err81);
}
errors++;
}
}
if(data50.name !== undefined){
let data53 = data50.name;
if(typeof data53 === "string"){
if(func3(data53) < 1){
const err82 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy/name",schemaPath:"#/$defs/gatePolicyRef/properties/name/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err82];
}
else {
vErrors.push(err82);
}
errors++;
}
}
else {
const err83 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy/name",schemaPath:"#/$defs/gatePolicyRef/properties/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err83];
}
else {
vErrors.push(err83);
}
errors++;
}
}
if(data50.version !== undefined){
let data54 = data50.version;
if(typeof data54 === "string"){
if(func3(data54) < 1){
const err84 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy/version",schemaPath:"#/$defs/gatePolicyRef/properties/version/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err84];
}
else {
vErrors.push(err84);
}
errors++;
}
}
else {
const err85 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy/version",schemaPath:"#/$defs/gatePolicyRef/properties/version/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err85];
}
else {
vErrors.push(err85);
}
errors++;
}
}
if(data50.text !== undefined){
let data55 = data50.text;
if(typeof data55 === "string"){
if(func3(data55) < 1){
const err86 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy/text",schemaPath:"#/$defs/gatePolicyRef/properties/text/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err86];
}
else {
vErrors.push(err86);
}
errors++;
}
}
else {
const err87 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy/text",schemaPath:"#/$defs/gatePolicyRef/properties/text/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err87];
}
else {
vErrors.push(err87);
}
errors++;
}
}
}
else {
const err88 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/policy",schemaPath:"#/$defs/gatePolicyRef/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err88];
}
else {
vErrors.push(err88);
}
errors++;
}
}
if(data34.mode !== undefined){
let data56 = data34.mode;
if(!((data56 === "log-only") || (data56 === "enforce"))){
const err89 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/mode",schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/mode/enum",keyword:"enum",params:{allowedValues: schema31.properties.identity.properties.gates.additionalProperties.properties.mode.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err89];
}
else {
vErrors.push(err89);
}
errors++;
}
}
if(data34.agentPassesAlone !== undefined){
if(typeof data34.agentPassesAlone !== "boolean"){
const err90 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/agentPassesAlone",schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/agentPassesAlone/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err90];
}
else {
vErrors.push(err90);
}
errors++;
}
}
if(data34.context !== undefined){
let data58 = data34.context;
if(data58 && typeof data58 == "object" && !Array.isArray(data58)){
for(const key13 in data58){
let data59 = data58[key13];
const _errs131 = errors;
let valid49 = false;
let passing1 = null;
const _errs132 = errors;
if(typeof data59 !== "string"){
const err91 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/context/" + key13.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/context/additionalProperties/oneOf/0/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err91];
}
else {
vErrors.push(err91);
}
errors++;
}
var _valid1 = _errs132 === errors;
if(_valid1){
valid49 = true;
passing1 = 0;
}
const _errs134 = errors;
if(!((typeof data59 == "number") && (isFinite(data59)))){
const err92 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/context/" + key13.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/context/additionalProperties/oneOf/1/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err92];
}
else {
vErrors.push(err92);
}
errors++;
}
var _valid1 = _errs134 === errors;
if(_valid1 && valid49){
valid49 = false;
passing1 = [passing1, 1];
}
else {
if(_valid1){
valid49 = true;
passing1 = 1;
}
const _errs136 = errors;
if(typeof data59 !== "boolean"){
const err93 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/context/" + key13.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/context/additionalProperties/oneOf/2/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err93];
}
else {
vErrors.push(err93);
}
errors++;
}
var _valid1 = _errs136 === errors;
if(_valid1 && valid49){
valid49 = false;
passing1 = [passing1, 2];
}
else {
if(_valid1){
valid49 = true;
passing1 = 2;
}
const _errs138 = errors;
if(Array.isArray(data59)){
const len12 = data59.length;
for(let i12=0; i12<len12; i12++){
if(typeof data59[i12] !== "string"){
const err94 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/context/" + key13.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i12,schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/context/additionalProperties/oneOf/3/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err94];
}
else {
vErrors.push(err94);
}
errors++;
}
}
}
else {
const err95 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/context/" + key13.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/context/additionalProperties/oneOf/3/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err95];
}
else {
vErrors.push(err95);
}
errors++;
}
var _valid1 = _errs138 === errors;
if(_valid1 && valid49){
valid49 = false;
passing1 = [passing1, 3];
}
else {
if(_valid1){
valid49 = true;
passing1 = 3;
}
}
}
}
if(!valid49){
const err96 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/context/" + key13.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/context/additionalProperties/oneOf",keyword:"oneOf",params:{passingSchemas: passing1},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err96];
}
else {
vErrors.push(err96);
}
errors++;
}
else {
errors = _errs131;
if(vErrors !== null){
if(_errs131){
vErrors.length = _errs131;
}
else {
vErrors = null;
}
}
}
}
}
else {
const err97 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1")+"/context",schemaPath:"#/properties/identity/properties/gates/additionalProperties/properties/context/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err97];
}
else {
vErrors.push(err97);
}
errors++;
}
}
}
else {
const err98 = {instancePath:instancePath+"/identity/gates/" + key8.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/identity/properties/gates/additionalProperties/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err98];
}
else {
vErrors.push(err98);
}
errors++;
}
}
}
else {
const err99 = {instancePath:instancePath+"/identity/gates",schemaPath:"#/properties/identity/properties/gates/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err99];
}
else {
vErrors.push(err99);
}
errors++;
}
}
}
else {
const err100 = {instancePath:instancePath+"/identity",schemaPath:"#/properties/identity/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err100];
}
else {
vErrors.push(err100);
}
errors++;
}
}
if(data.ci !== undefined){
let data61 = data.ci;
if(data61 && typeof data61 == "object" && !Array.isArray(data61)){
for(const key14 in data61){
if(!((func1.call(schema31.properties.ci.properties, key14)) || (pattern4.test(key14)))){
const err101 = {instancePath:instancePath+"/ci",schemaPath:"#/properties/ci/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key14},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err101];
}
else {
vErrors.push(err101);
}
errors++;
}
}
if(data61.forge !== undefined){
let data62 = data61.forge;
if(!(((data62 === "github") || (data62 === "gitlab")) || (data62 === "forgejo"))){
const err102 = {instancePath:instancePath+"/ci/forge",schemaPath:"#/properties/ci/properties/forge/enum",keyword:"enum",params:{allowedValues: schema31.properties.ci.properties.forge.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err102];
}
else {
vErrors.push(err102);
}
errors++;
}
}
if(data61.system !== undefined){
let data63 = data61.system;
if(!((((data63 === "github") || (data63 === "gitlab")) || (data63 === "forgejo")) || (data63 === "prow"))){
const err103 = {instancePath:instancePath+"/ci/system",schemaPath:"#/properties/ci/properties/system/enum",keyword:"enum",params:{allowedValues: schema31.properties.ci.properties.system.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err103];
}
else {
vErrors.push(err103);
}
errors++;
}
}
if(data61.green !== undefined){
if(!(validate70(data61.green, {instancePath:instancePath+"/ci/green",parentData:data61,parentDataProperty:"green",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate70.errors : vErrors.concat(validate70.errors);
errors = vErrors.length;
}
}
if(data61.workflow !== undefined){
let data65 = data61.workflow;
if(!(((data65 === "trunk-curated") || (data65 === "trunk-curated+apply-on-merge")) || (data65 === "apply-before-merge"))){
const err104 = {instancePath:instancePath+"/ci/workflow",schemaPath:"#/$defs/ciWorkflow/enum",keyword:"enum",params:{allowedValues: schema89.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err104];
}
else {
vErrors.push(err104);
}
errors++;
}
}
if(data61.hooks !== undefined){
let data66 = data61.hooks;
if(!(data66 && typeof data66 == "object" && !Array.isArray(data66))){
const err105 = {instancePath:instancePath+"/ci/hooks",schemaPath:"#/$defs/ciHooks/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err105];
}
else {
vErrors.push(err105);
}
errors++;
}
}
if(data61.lockGrain !== undefined){
let data67 = data61.lockGrain;
if(!(((data67 === "target") || (data67 === "resource")) || (data67 === "repo"))){
const err106 = {instancePath:instancePath+"/ci/lockGrain",schemaPath:"#/$defs/ciLockGrain/enum",keyword:"enum",params:{allowedValues: schema91.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err106];
}
else {
vErrors.push(err106);
}
errors++;
}
}
if(data61.locks !== undefined){
let data68 = data61.locks;
if(!((data68 === "apply") || (data68 === "plan"))){
const err107 = {instancePath:instancePath+"/ci/locks",schemaPath:"#/properties/ci/properties/locks/enum",keyword:"enum",params:{allowedValues: schema31.properties.ci.properties.locks.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err107];
}
else {
vErrors.push(err107);
}
errors++;
}
}
if(data61.policy !== undefined){
let data69 = data61.policy;
if(!(data69 && typeof data69 == "object" && !Array.isArray(data69))){
const err108 = {instancePath:instancePath+"/ci/policy",schemaPath:"#/$defs/ciPolicy/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err108];
}
else {
vErrors.push(err108);
}
errors++;
}
}
if(data61.cost !== undefined){
let data70 = data61.cost;
if(data70 && typeof data70 == "object" && !Array.isArray(data70)){
if(data70.command === undefined){
const err109 = {instancePath:instancePath+"/ci/cost",schemaPath:"#/$defs/ciCost/required",keyword:"required",params:{missingProperty: "command"},message:"must have required property '"+"command"+"'"};
if(vErrors === null){
vErrors = [err109];
}
else {
vErrors.push(err109);
}
errors++;
}
for(const key15 in data70){
if(!((((key15 === "command") || (key15 === "format")) || (key15 === "currency")) || (key15 === "approveAbove"))){
const err110 = {instancePath:instancePath+"/ci/cost",schemaPath:"#/$defs/ciCost/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key15},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err110];
}
else {
vErrors.push(err110);
}
errors++;
}
}
if(data70.command !== undefined){
let data71 = data70.command;
if(Array.isArray(data71)){
if(data71.length < 1){
const err111 = {instancePath:instancePath+"/ci/cost/command",schemaPath:"#/$defs/ciCost/properties/command/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err111];
}
else {
vErrors.push(err111);
}
errors++;
}
const len13 = data71.length;
for(let i13=0; i13<len13; i13++){
let data72 = data71[i13];
if(typeof data72 === "string"){
if(func3(data72) < 1){
const err112 = {instancePath:instancePath+"/ci/cost/command/" + i13,schemaPath:"#/$defs/ciCost/properties/command/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err112];
}
else {
vErrors.push(err112);
}
errors++;
}
}
else {
const err113 = {instancePath:instancePath+"/ci/cost/command/" + i13,schemaPath:"#/$defs/ciCost/properties/command/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err113];
}
else {
vErrors.push(err113);
}
errors++;
}
}
}
else {
const err114 = {instancePath:instancePath+"/ci/cost/command",schemaPath:"#/$defs/ciCost/properties/command/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err114];
}
else {
vErrors.push(err114);
}
errors++;
}
}
if(data70.format !== undefined){
let data73 = data70.format;
if(!((data73 === "infracost") || (data73 === "chant"))){
const err115 = {instancePath:instancePath+"/ci/cost/format",schemaPath:"#/$defs/ciCost/properties/format/enum",keyword:"enum",params:{allowedValues: schema133.properties.format.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err115];
}
else {
vErrors.push(err115);
}
errors++;
}
}
if(data70.currency !== undefined){
let data74 = data70.currency;
if(typeof data74 === "string"){
if(!pattern139.test(data74)){
const err116 = {instancePath:instancePath+"/ci/cost/currency",schemaPath:"#/$defs/ciCost/properties/currency/pattern",keyword:"pattern",params:{pattern: "^[A-Z]{3}$"},message:"must match pattern \""+"^[A-Z]{3}$"+"\""};
if(vErrors === null){
vErrors = [err116];
}
else {
vErrors.push(err116);
}
errors++;
}
}
else {
const err117 = {instancePath:instancePath+"/ci/cost/currency",schemaPath:"#/$defs/ciCost/properties/currency/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err117];
}
else {
vErrors.push(err117);
}
errors++;
}
}
if(data70.approveAbove !== undefined){
let data75 = data70.approveAbove;
if((typeof data75 == "number") && (isFinite(data75))){
if(data75 < 0 || isNaN(data75)){
const err118 = {instancePath:instancePath+"/ci/cost/approveAbove",schemaPath:"#/$defs/ciCost/properties/approveAbove/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err118];
}
else {
vErrors.push(err118);
}
errors++;
}
}
else {
const err119 = {instancePath:instancePath+"/ci/cost/approveAbove",schemaPath:"#/$defs/ciCost/properties/approveAbove/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err119];
}
else {
vErrors.push(err119);
}
errors++;
}
}
}
else {
const err120 = {instancePath:instancePath+"/ci/cost",schemaPath:"#/$defs/ciCost/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err120];
}
else {
vErrors.push(err120);
}
errors++;
}
}
if(data61.risk !== undefined){
let data76 = data61.risk;
if(data76 && typeof data76 == "object" && !Array.isArray(data76)){
for(const key16 in data76){
if(!((key16 === "approveAbove") || (key16 === "questions"))){
const err121 = {instancePath:instancePath+"/ci/risk",schemaPath:"#/$defs/ciRisk/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key16},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err121];
}
else {
vErrors.push(err121);
}
errors++;
}
}
if(data76.approveAbove !== undefined){
let data77 = data76.approveAbove;
if((typeof data77 == "number") && (isFinite(data77))){
if(data77 > 1 || isNaN(data77)){
const err122 = {instancePath:instancePath+"/ci/risk/approveAbove",schemaPath:"#/$defs/ciRisk/properties/approveAbove/maximum",keyword:"maximum",params:{comparison: "<=", limit: 1},message:"must be <= 1"};
if(vErrors === null){
vErrors = [err122];
}
else {
vErrors.push(err122);
}
errors++;
}
if(data77 < 0 || isNaN(data77)){
const err123 = {instancePath:instancePath+"/ci/risk/approveAbove",schemaPath:"#/$defs/ciRisk/properties/approveAbove/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err123];
}
else {
vErrors.push(err123);
}
errors++;
}
}
else {
const err124 = {instancePath:instancePath+"/ci/risk/approveAbove",schemaPath:"#/$defs/ciRisk/properties/approveAbove/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err124];
}
else {
vErrors.push(err124);
}
errors++;
}
}
if(data76.questions !== undefined){
let data78 = data76.questions;
if(Array.isArray(data78)){
const len14 = data78.length;
for(let i14=0; i14<len14; i14++){
let data79 = data78[i14];
if(data79 && typeof data79 == "object" && !Array.isArray(data79)){
if(data79.id === undefined){
const err125 = {instancePath:instancePath+"/ci/risk/questions/" + i14,schemaPath:"#/$defs/ciRisk/properties/questions/items/required",keyword:"required",params:{missingProperty: "id"},message:"must have required property '"+"id"+"'"};
if(vErrors === null){
vErrors = [err125];
}
else {
vErrors.push(err125);
}
errors++;
}
if(data79.text === undefined){
const err126 = {instancePath:instancePath+"/ci/risk/questions/" + i14,schemaPath:"#/$defs/ciRisk/properties/questions/items/required",keyword:"required",params:{missingProperty: "text"},message:"must have required property '"+"text"+"'"};
if(vErrors === null){
vErrors = [err126];
}
else {
vErrors.push(err126);
}
errors++;
}
if(data79.weight === undefined){
const err127 = {instancePath:instancePath+"/ci/risk/questions/" + i14,schemaPath:"#/$defs/ciRisk/properties/questions/items/required",keyword:"required",params:{missingProperty: "weight"},message:"must have required property '"+"weight"+"'"};
if(vErrors === null){
vErrors = [err127];
}
else {
vErrors.push(err127);
}
errors++;
}
for(const key17 in data79){
if(!((((key17 === "id") || (key17 === "text")) || (key17 === "weight")) || (key17 === "approveAbove"))){
const err128 = {instancePath:instancePath+"/ci/risk/questions/" + i14,schemaPath:"#/$defs/ciRisk/properties/questions/items/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key17},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err128];
}
else {
vErrors.push(err128);
}
errors++;
}
}
if(data79.id !== undefined){
let data80 = data79.id;
if(typeof data80 === "string"){
if(!pattern140.test(data80)){
const err129 = {instancePath:instancePath+"/ci/risk/questions/" + i14+"/id",schemaPath:"#/$defs/ciRisk/properties/questions/items/properties/id/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9_-]{0,63}$"+"\""};
if(vErrors === null){
vErrors = [err129];
}
else {
vErrors.push(err129);
}
errors++;
}
}
else {
const err130 = {instancePath:instancePath+"/ci/risk/questions/" + i14+"/id",schemaPath:"#/$defs/ciRisk/properties/questions/items/properties/id/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err130];
}
else {
vErrors.push(err130);
}
errors++;
}
}
if(data79.text !== undefined){
let data81 = data79.text;
if(typeof data81 === "string"){
if(func3(data81) < 1){
const err131 = {instancePath:instancePath+"/ci/risk/questions/" + i14+"/text",schemaPath:"#/$defs/ciRisk/properties/questions/items/properties/text/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err131];
}
else {
vErrors.push(err131);
}
errors++;
}
}
else {
const err132 = {instancePath:instancePath+"/ci/risk/questions/" + i14+"/text",schemaPath:"#/$defs/ciRisk/properties/questions/items/properties/text/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err132];
}
else {
vErrors.push(err132);
}
errors++;
}
}
if(data79.weight !== undefined){
let data82 = data79.weight;
if((typeof data82 == "number") && (isFinite(data82))){
if(data82 > 1 || isNaN(data82)){
const err133 = {instancePath:instancePath+"/ci/risk/questions/" + i14+"/weight",schemaPath:"#/$defs/ciRisk/properties/questions/items/properties/weight/maximum",keyword:"maximum",params:{comparison: "<=", limit: 1},message:"must be <= 1"};
if(vErrors === null){
vErrors = [err133];
}
else {
vErrors.push(err133);
}
errors++;
}
if(data82 < 0 || isNaN(data82)){
const err134 = {instancePath:instancePath+"/ci/risk/questions/" + i14+"/weight",schemaPath:"#/$defs/ciRisk/properties/questions/items/properties/weight/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err134];
}
else {
vErrors.push(err134);
}
errors++;
}
}
else {
const err135 = {instancePath:instancePath+"/ci/risk/questions/" + i14+"/weight",schemaPath:"#/$defs/ciRisk/properties/questions/items/properties/weight/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err135];
}
else {
vErrors.push(err135);
}
errors++;
}
}
if(data79.approveAbove !== undefined){
let data83 = data79.approveAbove;
if((typeof data83 == "number") && (isFinite(data83))){
if(data83 > 1 || isNaN(data83)){
const err136 = {instancePath:instancePath+"/ci/risk/questions/" + i14+"/approveAbove",schemaPath:"#/$defs/ciRisk/properties/questions/items/properties/approveAbove/maximum",keyword:"maximum",params:{comparison: "<=", limit: 1},message:"must be <= 1"};
if(vErrors === null){
vErrors = [err136];
}
else {
vErrors.push(err136);
}
errors++;
}
if(data83 < 0 || isNaN(data83)){
const err137 = {instancePath:instancePath+"/ci/risk/questions/" + i14+"/approveAbove",schemaPath:"#/$defs/ciRisk/properties/questions/items/properties/approveAbove/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err137];
}
else {
vErrors.push(err137);
}
errors++;
}
}
else {
const err138 = {instancePath:instancePath+"/ci/risk/questions/" + i14+"/approveAbove",schemaPath:"#/$defs/ciRisk/properties/questions/items/properties/approveAbove/type",keyword:"type",params:{type: "number"},message:"must be number"};
if(vErrors === null){
vErrors = [err138];
}
else {
vErrors.push(err138);
}
errors++;
}
}
}
else {
const err139 = {instancePath:instancePath+"/ci/risk/questions/" + i14,schemaPath:"#/$defs/ciRisk/properties/questions/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err139];
}
else {
vErrors.push(err139);
}
errors++;
}
}
}
else {
const err140 = {instancePath:instancePath+"/ci/risk/questions",schemaPath:"#/$defs/ciRisk/properties/questions/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err140];
}
else {
vErrors.push(err140);
}
errors++;
}
}
}
else {
const err141 = {instancePath:instancePath+"/ci/risk",schemaPath:"#/$defs/ciRisk/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err141];
}
else {
vErrors.push(err141);
}
errors++;
}
}
if(data61.reportUrl !== undefined){
let data84 = data61.reportUrl;
if(typeof data84 === "string"){
if(func3(data84) < 1){
const err142 = {instancePath:instancePath+"/ci/reportUrl",schemaPath:"#/properties/ci/properties/reportUrl/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err142];
}
else {
vErrors.push(err142);
}
errors++;
}
}
else {
const err143 = {instancePath:instancePath+"/ci/reportUrl",schemaPath:"#/properties/ci/properties/reportUrl/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err143];
}
else {
vErrors.push(err143);
}
errors++;
}
}
if(data61.branches !== undefined){
let data85 = data61.branches;
if(data85 && typeof data85 == "object" && !Array.isArray(data85)){
for(const key18 in data85){
if(!((pattern4.test(key18)) || (pattern142.test(key18)))){
const err144 = {instancePath:instancePath+"/ci/branches",schemaPath:"#/properties/ci/properties/branches/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key18},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err144];
}
else {
vErrors.push(err144);
}
errors++;
}
}
for(const key20 in data85){
if(pattern142.test(key20)){
let data86 = data85[key20];
if(Array.isArray(data86)){
if(data86.length < 1){
const err145 = {instancePath:instancePath+"/ci/branches/" + key20.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/ciMemberGlobs/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err145];
}
else {
vErrors.push(err145);
}
errors++;
}
const len15 = data86.length;
for(let i15=0; i15<len15; i15++){
let data87 = data86[i15];
if(typeof data87 === "string"){
if(func3(data87) < 1){
const err146 = {instancePath:instancePath+"/ci/branches/" + key20.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i15,schemaPath:"#/$defs/ciMemberGlobs/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err146];
}
else {
vErrors.push(err146);
}
errors++;
}
if(!pattern145.test(data87)){
const err147 = {instancePath:instancePath+"/ci/branches/" + key20.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i15,schemaPath:"#/$defs/ciMemberGlobs/items/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9*?\\[\\]{},!-]+$"},message:"must match pattern \""+"^[a-z0-9*?\\[\\]{},!-]+$"+"\""};
if(vErrors === null){
vErrors = [err147];
}
else {
vErrors.push(err147);
}
errors++;
}
}
else {
const err148 = {instancePath:instancePath+"/ci/branches/" + key20.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i15,schemaPath:"#/$defs/ciMemberGlobs/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err148];
}
else {
vErrors.push(err148);
}
errors++;
}
}
let i16 = data86.length;
let j0;
if(i16 > 1){
const indices0 = {};
for(;i16--;){
let item0 = data86[i16];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err149 = {instancePath:instancePath+"/ci/branches/" + key20.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/ciMemberGlobs/uniqueItems",keyword:"uniqueItems",params:{i: i16, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i16+" are identical)"};
if(vErrors === null){
vErrors = [err149];
}
else {
vErrors.push(err149);
}
errors++;
break;
}
indices0[item0] = i16;
}
}
}
else {
const err150 = {instancePath:instancePath+"/ci/branches/" + key20.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/ciMemberGlobs/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err150];
}
else {
vErrors.push(err150);
}
errors++;
}
}
}
}
else {
const err151 = {instancePath:instancePath+"/ci/branches",schemaPath:"#/properties/ci/properties/branches/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err151];
}
else {
vErrors.push(err151);
}
errors++;
}
}
if(data61.labels !== undefined){
let data88 = data61.labels;
if(data88 && typeof data88 == "object" && !Array.isArray(data88)){
for(const key21 in data88){
if(!((pattern4.test(key21)) || (pattern147.test(key21)))){
const err152 = {instancePath:instancePath+"/ci/labels",schemaPath:"#/properties/ci/properties/labels/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key21},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err152];
}
else {
vErrors.push(err152);
}
errors++;
}
}
for(const key23 in data88){
if(pattern147.test(key23)){
let data89 = data88[key23];
if(Array.isArray(data89)){
if(data89.length < 1){
const err153 = {instancePath:instancePath+"/ci/labels/" + key23.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/ciMemberGlobs/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err153];
}
else {
vErrors.push(err153);
}
errors++;
}
const len16 = data89.length;
for(let i17=0; i17<len16; i17++){
let data90 = data89[i17];
if(typeof data90 === "string"){
if(func3(data90) < 1){
const err154 = {instancePath:instancePath+"/ci/labels/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i17,schemaPath:"#/$defs/ciMemberGlobs/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err154];
}
else {
vErrors.push(err154);
}
errors++;
}
if(!pattern145.test(data90)){
const err155 = {instancePath:instancePath+"/ci/labels/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i17,schemaPath:"#/$defs/ciMemberGlobs/items/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9*?\\[\\]{},!-]+$"},message:"must match pattern \""+"^[a-z0-9*?\\[\\]{},!-]+$"+"\""};
if(vErrors === null){
vErrors = [err155];
}
else {
vErrors.push(err155);
}
errors++;
}
}
else {
const err156 = {instancePath:instancePath+"/ci/labels/" + key23.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i17,schemaPath:"#/$defs/ciMemberGlobs/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err156];
}
else {
vErrors.push(err156);
}
errors++;
}
}
let i18 = data89.length;
let j1;
if(i18 > 1){
const indices1 = {};
for(;i18--;){
let item1 = data89[i18];
if(typeof item1 !== "string"){
continue;
}
if(typeof indices1[item1] == "number"){
j1 = indices1[item1];
const err157 = {instancePath:instancePath+"/ci/labels/" + key23.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/ciMemberGlobs/uniqueItems",keyword:"uniqueItems",params:{i: i18, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i18+" are identical)"};
if(vErrors === null){
vErrors = [err157];
}
else {
vErrors.push(err157);
}
errors++;
break;
}
indices1[item1] = i18;
}
}
}
else {
const err158 = {instancePath:instancePath+"/ci/labels/" + key23.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/ciMemberGlobs/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err158];
}
else {
vErrors.push(err158);
}
errors++;
}
}
}
}
else {
const err159 = {instancePath:instancePath+"/ci/labels",schemaPath:"#/properties/ci/properties/labels/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err159];
}
else {
vErrors.push(err159);
}
errors++;
}
}
if(data61.identity !== undefined){
let data91 = data61.identity;
if(data91 && typeof data91 == "object" && !Array.isArray(data91)){
for(const key24 in data91){
if(!(((key24 === "applyTrust") || (key24 === "cloud")) || (pattern4.test(key24)))){
const err160 = {instancePath:instancePath+"/ci/identity",schemaPath:"#/properties/ci/properties/identity/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key24},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err160];
}
else {
vErrors.push(err160);
}
errors++;
}
}
if(data91.applyTrust !== undefined){
if("separate" !== data91.applyTrust){
const err161 = {instancePath:instancePath+"/ci/identity/applyTrust",schemaPath:"#/properties/ci/properties/identity/properties/applyTrust/const",keyword:"const",params:{allowedValue: "separate"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err161];
}
else {
vErrors.push(err161);
}
errors++;
}
}
if(data91.cloud !== undefined){
let data93 = data91.cloud;
if(data93 && typeof data93 == "object" && !Array.isArray(data93)){
for(const key25 in data93){
if(!(((((key25 === "aws") || (key25 === "gcp")) || (key25 === "azure")) || (key25 === "pulumi")) || (pattern4.test(key25)))){
const err162 = {instancePath:instancePath+"/ci/identity/cloud",schemaPath:"#/properties/ci/properties/identity/properties/cloud/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key25},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err162];
}
else {
vErrors.push(err162);
}
errors++;
}
}
if(data93.aws !== undefined){
let data94 = data93.aws;
if(data94 && typeof data94 == "object" && !Array.isArray(data94)){
if(data94.rules === undefined){
const err163 = {instancePath:instancePath+"/ci/identity/cloud/aws",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/required",keyword:"required",params:{missingProperty: "rules"},message:"must have required property '"+"rules"+"'"};
if(vErrors === null){
vErrors = [err163];
}
else {
vErrors.push(err163);
}
errors++;
}
for(const key26 in data94){
if(!((((((key26 === "region") || (key26 === "audience")) || (key26 === "applyAudience")) || (key26 === "endpoint")) || (key26 === "rules")) || (pattern4.test(key26)))){
const err164 = {instancePath:instancePath+"/ci/identity/cloud/aws",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key26},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err164];
}
else {
vErrors.push(err164);
}
errors++;
}
}
if(data94.region !== undefined){
let data95 = data94.region;
if(typeof data95 === "string"){
if(func3(data95) < 1){
const err165 = {instancePath:instancePath+"/ci/identity/cloud/aws/region",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/properties/region/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err165];
}
else {
vErrors.push(err165);
}
errors++;
}
}
else {
const err166 = {instancePath:instancePath+"/ci/identity/cloud/aws/region",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/properties/region/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err166];
}
else {
vErrors.push(err166);
}
errors++;
}
}
if(data94.audience !== undefined){
let data96 = data94.audience;
if(typeof data96 === "string"){
if(func3(data96) < 1){
const err167 = {instancePath:instancePath+"/ci/identity/cloud/aws/audience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/properties/audience/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err167];
}
else {
vErrors.push(err167);
}
errors++;
}
}
else {
const err168 = {instancePath:instancePath+"/ci/identity/cloud/aws/audience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/properties/audience/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err168];
}
else {
vErrors.push(err168);
}
errors++;
}
}
if(data94.applyAudience !== undefined){
let data97 = data94.applyAudience;
if(typeof data97 === "string"){
if(func3(data97) < 1){
const err169 = {instancePath:instancePath+"/ci/identity/cloud/aws/applyAudience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/properties/applyAudience/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err169];
}
else {
vErrors.push(err169);
}
errors++;
}
}
else {
const err170 = {instancePath:instancePath+"/ci/identity/cloud/aws/applyAudience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/properties/applyAudience/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err170];
}
else {
vErrors.push(err170);
}
errors++;
}
}
if(data94.endpoint !== undefined){
let data98 = data94.endpoint;
if(typeof data98 === "string"){
if(!pattern54.test(data98)){
const err171 = {instancePath:instancePath+"/ci/identity/cloud/aws/endpoint",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/properties/endpoint/pattern",keyword:"pattern",params:{pattern: "^https?://"},message:"must match pattern \""+"^https?://"+"\""};
if(vErrors === null){
vErrors = [err171];
}
else {
vErrors.push(err171);
}
errors++;
}
}
else {
const err172 = {instancePath:instancePath+"/ci/identity/cloud/aws/endpoint",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/properties/endpoint/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err172];
}
else {
vErrors.push(err172);
}
errors++;
}
}
if(data94.rules !== undefined){
if(!(validate74(data94.rules, {instancePath:instancePath+"/ci/identity/cloud/aws/rules",parentData:data94,parentDataProperty:"rules",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate74.errors : vErrors.concat(validate74.errors);
errors = vErrors.length;
}
}
}
else {
const err173 = {instancePath:instancePath+"/ci/identity/cloud/aws",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/aws/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err173];
}
else {
vErrors.push(err173);
}
errors++;
}
}
if(data93.gcp !== undefined){
let data100 = data93.gcp;
if(data100 && typeof data100 == "object" && !Array.isArray(data100)){
if(data100.provider === undefined){
const err174 = {instancePath:instancePath+"/ci/identity/cloud/gcp",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/required",keyword:"required",params:{missingProperty: "provider"},message:"must have required property '"+"provider"+"'"};
if(vErrors === null){
vErrors = [err174];
}
else {
vErrors.push(err174);
}
errors++;
}
if(data100.rules === undefined){
const err175 = {instancePath:instancePath+"/ci/identity/cloud/gcp",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/required",keyword:"required",params:{missingProperty: "rules"},message:"must have required property '"+"rules"+"'"};
if(vErrors === null){
vErrors = [err175];
}
else {
vErrors.push(err175);
}
errors++;
}
for(const key27 in data100){
if(!(((((((key27 === "provider") || (key27 === "audience")) || (key27 === "applyAudience")) || (key27 === "stsEndpoint")) || (key27 === "iamEndpoint")) || (key27 === "rules")) || (pattern4.test(key27)))){
const err176 = {instancePath:instancePath+"/ci/identity/cloud/gcp",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key27},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err176];
}
else {
vErrors.push(err176);
}
errors++;
}
}
if(data100.provider !== undefined){
let data101 = data100.provider;
if(typeof data101 === "string"){
if(!pattern159.test(data101)){
const err177 = {instancePath:instancePath+"/ci/identity/cloud/gcp/provider",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/properties/provider/pattern",keyword:"pattern",params:{pattern: "^(//iam\\.googleapis\\.com/)?projects/[^/]+/locations/global/workloadIdentityPools/[^/]+/providers/[^/]+$"},message:"must match pattern \""+"^(//iam\\.googleapis\\.com/)?projects/[^/]+/locations/global/workloadIdentityPools/[^/]+/providers/[^/]+$"+"\""};
if(vErrors === null){
vErrors = [err177];
}
else {
vErrors.push(err177);
}
errors++;
}
}
else {
const err178 = {instancePath:instancePath+"/ci/identity/cloud/gcp/provider",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/properties/provider/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err178];
}
else {
vErrors.push(err178);
}
errors++;
}
}
if(data100.audience !== undefined){
let data102 = data100.audience;
if(typeof data102 === "string"){
if(func3(data102) < 1){
const err179 = {instancePath:instancePath+"/ci/identity/cloud/gcp/audience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/properties/audience/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err179];
}
else {
vErrors.push(err179);
}
errors++;
}
}
else {
const err180 = {instancePath:instancePath+"/ci/identity/cloud/gcp/audience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/properties/audience/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err180];
}
else {
vErrors.push(err180);
}
errors++;
}
}
if(data100.applyAudience !== undefined){
let data103 = data100.applyAudience;
if(typeof data103 === "string"){
if(func3(data103) < 1){
const err181 = {instancePath:instancePath+"/ci/identity/cloud/gcp/applyAudience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/properties/applyAudience/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err181];
}
else {
vErrors.push(err181);
}
errors++;
}
}
else {
const err182 = {instancePath:instancePath+"/ci/identity/cloud/gcp/applyAudience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/properties/applyAudience/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err182];
}
else {
vErrors.push(err182);
}
errors++;
}
}
if(data100.stsEndpoint !== undefined){
let data104 = data100.stsEndpoint;
if(typeof data104 === "string"){
if(!pattern54.test(data104)){
const err183 = {instancePath:instancePath+"/ci/identity/cloud/gcp/stsEndpoint",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/properties/stsEndpoint/pattern",keyword:"pattern",params:{pattern: "^https?://"},message:"must match pattern \""+"^https?://"+"\""};
if(vErrors === null){
vErrors = [err183];
}
else {
vErrors.push(err183);
}
errors++;
}
}
else {
const err184 = {instancePath:instancePath+"/ci/identity/cloud/gcp/stsEndpoint",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/properties/stsEndpoint/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err184];
}
else {
vErrors.push(err184);
}
errors++;
}
}
if(data100.iamEndpoint !== undefined){
let data105 = data100.iamEndpoint;
if(typeof data105 === "string"){
if(!pattern54.test(data105)){
const err185 = {instancePath:instancePath+"/ci/identity/cloud/gcp/iamEndpoint",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/properties/iamEndpoint/pattern",keyword:"pattern",params:{pattern: "^https?://"},message:"must match pattern \""+"^https?://"+"\""};
if(vErrors === null){
vErrors = [err185];
}
else {
vErrors.push(err185);
}
errors++;
}
}
else {
const err186 = {instancePath:instancePath+"/ci/identity/cloud/gcp/iamEndpoint",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/properties/iamEndpoint/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err186];
}
else {
vErrors.push(err186);
}
errors++;
}
}
if(data100.rules !== undefined){
if(!(validate74(data100.rules, {instancePath:instancePath+"/ci/identity/cloud/gcp/rules",parentData:data100,parentDataProperty:"rules",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate74.errors : vErrors.concat(validate74.errors);
errors = vErrors.length;
}
}
}
else {
const err187 = {instancePath:instancePath+"/ci/identity/cloud/gcp",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/gcp/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err187];
}
else {
vErrors.push(err187);
}
errors++;
}
}
if(data93.azure !== undefined){
let data107 = data93.azure;
if(data107 && typeof data107 == "object" && !Array.isArray(data107)){
if(data107.tenantId === undefined){
const err188 = {instancePath:instancePath+"/ci/identity/cloud/azure",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/required",keyword:"required",params:{missingProperty: "tenantId"},message:"must have required property '"+"tenantId"+"'"};
if(vErrors === null){
vErrors = [err188];
}
else {
vErrors.push(err188);
}
errors++;
}
if(data107.rules === undefined){
const err189 = {instancePath:instancePath+"/ci/identity/cloud/azure",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/required",keyword:"required",params:{missingProperty: "rules"},message:"must have required property '"+"rules"+"'"};
if(vErrors === null){
vErrors = [err189];
}
else {
vErrors.push(err189);
}
errors++;
}
for(const key28 in data107){
if(!((((((((key28 === "tenantId") || (key28 === "subscriptionId")) || (key28 === "audience")) || (key28 === "applyAudience")) || (key28 === "authority")) || (key28 === "database")) || (key28 === "rules")) || (pattern4.test(key28)))){
const err190 = {instancePath:instancePath+"/ci/identity/cloud/azure",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key28},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err190];
}
else {
vErrors.push(err190);
}
errors++;
}
}
if(data107.tenantId !== undefined){
let data108 = data107.tenantId;
if(typeof data108 === "string"){
if(func3(data108) < 1){
const err191 = {instancePath:instancePath+"/ci/identity/cloud/azure/tenantId",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/tenantId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err191];
}
else {
vErrors.push(err191);
}
errors++;
}
}
else {
const err192 = {instancePath:instancePath+"/ci/identity/cloud/azure/tenantId",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/tenantId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err192];
}
else {
vErrors.push(err192);
}
errors++;
}
}
if(data107.subscriptionId !== undefined){
let data109 = data107.subscriptionId;
if(typeof data109 === "string"){
if(func3(data109) < 1){
const err193 = {instancePath:instancePath+"/ci/identity/cloud/azure/subscriptionId",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/subscriptionId/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err193];
}
else {
vErrors.push(err193);
}
errors++;
}
}
else {
const err194 = {instancePath:instancePath+"/ci/identity/cloud/azure/subscriptionId",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/subscriptionId/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err194];
}
else {
vErrors.push(err194);
}
errors++;
}
}
if(data107.audience !== undefined){
let data110 = data107.audience;
if(typeof data110 === "string"){
if(func3(data110) < 1){
const err195 = {instancePath:instancePath+"/ci/identity/cloud/azure/audience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/audience/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err195];
}
else {
vErrors.push(err195);
}
errors++;
}
}
else {
const err196 = {instancePath:instancePath+"/ci/identity/cloud/azure/audience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/audience/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err196];
}
else {
vErrors.push(err196);
}
errors++;
}
}
if(data107.applyAudience !== undefined){
let data111 = data107.applyAudience;
if(typeof data111 === "string"){
if(func3(data111) < 1){
const err197 = {instancePath:instancePath+"/ci/identity/cloud/azure/applyAudience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/applyAudience/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err197];
}
else {
vErrors.push(err197);
}
errors++;
}
}
else {
const err198 = {instancePath:instancePath+"/ci/identity/cloud/azure/applyAudience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/applyAudience/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err198];
}
else {
vErrors.push(err198);
}
errors++;
}
}
if(data107.authority !== undefined){
let data112 = data107.authority;
if(typeof data112 === "string"){
if(!pattern54.test(data112)){
const err199 = {instancePath:instancePath+"/ci/identity/cloud/azure/authority",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/authority/pattern",keyword:"pattern",params:{pattern: "^https?://"},message:"must match pattern \""+"^https?://"+"\""};
if(vErrors === null){
vErrors = [err199];
}
else {
vErrors.push(err199);
}
errors++;
}
}
else {
const err200 = {instancePath:instancePath+"/ci/identity/cloud/azure/authority",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/authority/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err200];
}
else {
vErrors.push(err200);
}
errors++;
}
}
if(data107.database !== undefined){
if(typeof data107.database !== "boolean"){
const err201 = {instancePath:instancePath+"/ci/identity/cloud/azure/database",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/properties/database/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err201];
}
else {
vErrors.push(err201);
}
errors++;
}
}
if(data107.rules !== undefined){
if(!(validate74(data107.rules, {instancePath:instancePath+"/ci/identity/cloud/azure/rules",parentData:data107,parentDataProperty:"rules",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate74.errors : vErrors.concat(validate74.errors);
errors = vErrors.length;
}
}
}
else {
const err202 = {instancePath:instancePath+"/ci/identity/cloud/azure",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/azure/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err202];
}
else {
vErrors.push(err202);
}
errors++;
}
}
if(data93.pulumi !== undefined){
let data115 = data93.pulumi;
if(data115 && typeof data115 == "object" && !Array.isArray(data115)){
if(data115.organization === undefined){
const err203 = {instancePath:instancePath+"/ci/identity/cloud/pulumi",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/pulumi/required",keyword:"required",params:{missingProperty: "organization"},message:"must have required property '"+"organization"+"'"};
if(vErrors === null){
vErrors = [err203];
}
else {
vErrors.push(err203);
}
errors++;
}
if(data115.rules === undefined){
const err204 = {instancePath:instancePath+"/ci/identity/cloud/pulumi",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/pulumi/required",keyword:"required",params:{missingProperty: "rules"},message:"must have required property '"+"rules"+"'"};
if(vErrors === null){
vErrors = [err204];
}
else {
vErrors.push(err204);
}
errors++;
}
for(const key29 in data115){
if(!(((((key29 === "organization") || (key29 === "audience")) || (key29 === "apiUrl")) || (key29 === "rules")) || (pattern4.test(key29)))){
const err205 = {instancePath:instancePath+"/ci/identity/cloud/pulumi",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/pulumi/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key29},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err205];
}
else {
vErrors.push(err205);
}
errors++;
}
}
if(data115.organization !== undefined){
let data116 = data115.organization;
if(typeof data116 === "string"){
if(func3(data116) < 1){
const err206 = {instancePath:instancePath+"/ci/identity/cloud/pulumi/organization",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/pulumi/properties/organization/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err206];
}
else {
vErrors.push(err206);
}
errors++;
}
}
else {
const err207 = {instancePath:instancePath+"/ci/identity/cloud/pulumi/organization",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/pulumi/properties/organization/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err207];
}
else {
vErrors.push(err207);
}
errors++;
}
}
if(data115.audience !== undefined){
let data117 = data115.audience;
if(typeof data117 === "string"){
if(func3(data117) < 1){
const err208 = {instancePath:instancePath+"/ci/identity/cloud/pulumi/audience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/pulumi/properties/audience/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err208];
}
else {
vErrors.push(err208);
}
errors++;
}
}
else {
const err209 = {instancePath:instancePath+"/ci/identity/cloud/pulumi/audience",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/pulumi/properties/audience/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err209];
}
else {
vErrors.push(err209);
}
errors++;
}
}
if(data115.apiUrl !== undefined){
let data118 = data115.apiUrl;
if(typeof data118 === "string"){
if(!pattern54.test(data118)){
const err210 = {instancePath:instancePath+"/ci/identity/cloud/pulumi/apiUrl",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/pulumi/properties/apiUrl/pattern",keyword:"pattern",params:{pattern: "^https?://"},message:"must match pattern \""+"^https?://"+"\""};
if(vErrors === null){
vErrors = [err210];
}
else {
vErrors.push(err210);
}
errors++;
}
}
else {
const err211 = {instancePath:instancePath+"/ci/identity/cloud/pulumi/apiUrl",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/pulumi/properties/apiUrl/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err211];
}
else {
vErrors.push(err211);
}
errors++;
}
}
if(data115.rules !== undefined){
if(!(validate74(data115.rules, {instancePath:instancePath+"/ci/identity/cloud/pulumi/rules",parentData:data115,parentDataProperty:"rules",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate74.errors : vErrors.concat(validate74.errors);
errors = vErrors.length;
}
}
}
else {
const err212 = {instancePath:instancePath+"/ci/identity/cloud/pulumi",schemaPath:"#/properties/ci/properties/identity/properties/cloud/properties/pulumi/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err212];
}
else {
vErrors.push(err212);
}
errors++;
}
}
}
else {
const err213 = {instancePath:instancePath+"/ci/identity/cloud",schemaPath:"#/properties/ci/properties/identity/properties/cloud/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err213];
}
else {
vErrors.push(err213);
}
errors++;
}
}
}
else {
const err214 = {instancePath:instancePath+"/ci/identity",schemaPath:"#/properties/ci/properties/identity/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err214];
}
else {
vErrors.push(err214);
}
errors++;
}
}
if(data61.environmentSets !== undefined){
let data120 = data61.environmentSets;
if(data120 && typeof data120 == "object" && !Array.isArray(data120)){
if(data120.environments === undefined){
const err215 = {instancePath:instancePath+"/ci/environmentSets",schemaPath:"#/properties/ci/properties/environmentSets/required",keyword:"required",params:{missingProperty: "environments"},message:"must have required property '"+"environments"+"'"};
if(vErrors === null){
vErrors = [err215];
}
else {
vErrors.push(err215);
}
errors++;
}
for(const key30 in data120){
if(!(((key30 === "environments") || (key30 === "configSets")) || (pattern4.test(key30)))){
const err216 = {instancePath:instancePath+"/ci/environmentSets",schemaPath:"#/properties/ci/properties/environmentSets/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key30},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err216];
}
else {
vErrors.push(err216);
}
errors++;
}
}
if(data120.environments !== undefined){
let data121 = data120.environments;
if(!(data121 && typeof data121 == "object" && !Array.isArray(data121))){
const err217 = {instancePath:instancePath+"/ci/environmentSets/environments",schemaPath:"#/properties/ci/properties/environmentSets/properties/environments/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err217];
}
else {
vErrors.push(err217);
}
errors++;
}
}
if(data120.configSets !== undefined){
let data122 = data120.configSets;
if(!(data122 && typeof data122 == "object" && !Array.isArray(data122))){
const err218 = {instancePath:instancePath+"/ci/environmentSets/configSets",schemaPath:"#/properties/ci/properties/environmentSets/properties/configSets/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err218];
}
else {
vErrors.push(err218);
}
errors++;
}
}
}
else {
const err219 = {instancePath:instancePath+"/ci/environmentSets",schemaPath:"#/properties/ci/properties/environmentSets/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err219];
}
else {
vErrors.push(err219);
}
errors++;
}
}
if(data61.prEnvironment !== undefined){
let data123 = data61.prEnvironment;
if(data123 && typeof data123 == "object" && !Array.isArray(data123)){
if(data123.template === undefined){
const err220 = {instancePath:instancePath+"/ci/prEnvironment",schemaPath:"#/properties/ci/properties/prEnvironment/required",keyword:"required",params:{missingProperty: "template"},message:"must have required property '"+"template"+"'"};
if(vErrors === null){
vErrors = [err220];
}
else {
vErrors.push(err220);
}
errors++;
}
for(const key31 in data123){
if(!(((((key31 === "template") || (key31 === "ttl")) || (key31 === "identity")) || (key31 === "teardown")) || (pattern4.test(key31)))){
const err221 = {instancePath:instancePath+"/ci/prEnvironment",schemaPath:"#/properties/ci/properties/prEnvironment/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key31},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err221];
}
else {
vErrors.push(err221);
}
errors++;
}
}
if(data123.template !== undefined){
let data124 = data123.template;
if(typeof data124 === "string"){
if(!pattern168.test(data124)){
const err222 = {instancePath:instancePath+"/ci/prEnvironment/template",schemaPath:"#/properties/ci/properties/prEnvironment/properties/template/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]*(/[a-z0-9][a-z0-9-]*)?$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]*(/[a-z0-9][a-z0-9-]*)?$"+"\""};
if(vErrors === null){
vErrors = [err222];
}
else {
vErrors.push(err222);
}
errors++;
}
}
else {
const err223 = {instancePath:instancePath+"/ci/prEnvironment/template",schemaPath:"#/properties/ci/properties/prEnvironment/properties/template/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err223];
}
else {
vErrors.push(err223);
}
errors++;
}
}
if(data123.ttl !== undefined){
let data125 = data123.ttl;
if(typeof data125 === "string"){
if(!pattern121.test(data125)){
const err224 = {instancePath:instancePath+"/ci/prEnvironment/ttl",schemaPath:"#/properties/ci/properties/prEnvironment/properties/ttl/pattern",keyword:"pattern",params:{pattern: "^[1-9][0-9]*(m|h|d)$"},message:"must match pattern \""+"^[1-9][0-9]*(m|h|d)$"+"\""};
if(vErrors === null){
vErrors = [err224];
}
else {
vErrors.push(err224);
}
errors++;
}
}
else {
const err225 = {instancePath:instancePath+"/ci/prEnvironment/ttl",schemaPath:"#/properties/ci/properties/prEnvironment/properties/ttl/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err225];
}
else {
vErrors.push(err225);
}
errors++;
}
}
if(data123.identity !== undefined){
let data126 = data123.identity;
if(!((data126 === "plan-then-apply") || (data126 === "apply"))){
const err226 = {instancePath:instancePath+"/ci/prEnvironment/identity",schemaPath:"#/properties/ci/properties/prEnvironment/properties/identity/enum",keyword:"enum",params:{allowedValues: schema31.properties.ci.properties.prEnvironment.properties.identity.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err226];
}
else {
vErrors.push(err226);
}
errors++;
}
}
if(data123.teardown !== undefined){
let data127 = data123.teardown;
if(data127 && typeof data127 == "object" && !Array.isArray(data127)){
if(data127.command === undefined){
const err227 = {instancePath:instancePath+"/ci/prEnvironment/teardown",schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/required",keyword:"required",params:{missingProperty: "command"},message:"must have required property '"+"command"+"'"};
if(vErrors === null){
vErrors = [err227];
}
else {
vErrors.push(err227);
}
errors++;
}
for(const key32 in data127){
if(!((((key32 === "name") || (key32 === "command")) || (key32 === "lexicons")) || (pattern4.test(key32)))){
const err228 = {instancePath:instancePath+"/ci/prEnvironment/teardown",schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key32},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err228];
}
else {
vErrors.push(err228);
}
errors++;
}
}
if(data127.name !== undefined){
let data128 = data127.name;
if(typeof data128 === "string"){
if(!pattern136.test(data128)){
const err229 = {instancePath:instancePath+"/ci/prEnvironment/teardown/name",schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/properties/name/pattern",keyword:"pattern",params:{pattern: "^[a-z0-9][a-z0-9-]*$"},message:"must match pattern \""+"^[a-z0-9][a-z0-9-]*$"+"\""};
if(vErrors === null){
vErrors = [err229];
}
else {
vErrors.push(err229);
}
errors++;
}
}
else {
const err230 = {instancePath:instancePath+"/ci/prEnvironment/teardown/name",schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/properties/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err230];
}
else {
vErrors.push(err230);
}
errors++;
}
}
if(data127.command !== undefined){
let data129 = data127.command;
if(Array.isArray(data129)){
if(data129.length < 1){
const err231 = {instancePath:instancePath+"/ci/prEnvironment/teardown/command",schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/properties/command/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err231];
}
else {
vErrors.push(err231);
}
errors++;
}
const len17 = data129.length;
for(let i19=0; i19<len17; i19++){
let data130 = data129[i19];
if(typeof data130 === "string"){
if(func3(data130) < 1){
const err232 = {instancePath:instancePath+"/ci/prEnvironment/teardown/command/" + i19,schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/properties/command/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err232];
}
else {
vErrors.push(err232);
}
errors++;
}
}
else {
const err233 = {instancePath:instancePath+"/ci/prEnvironment/teardown/command/" + i19,schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/properties/command/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err233];
}
else {
vErrors.push(err233);
}
errors++;
}
}
}
else {
const err234 = {instancePath:instancePath+"/ci/prEnvironment/teardown/command",schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/properties/command/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err234];
}
else {
vErrors.push(err234);
}
errors++;
}
}
if(data127.lexicons !== undefined){
let data131 = data127.lexicons;
if(Array.isArray(data131)){
const len18 = data131.length;
for(let i20=0; i20<len18; i20++){
let data132 = data131[i20];
if(typeof data132 === "string"){
if(func3(data132) < 1){
const err235 = {instancePath:instancePath+"/ci/prEnvironment/teardown/lexicons/" + i20,schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/properties/lexicons/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err235];
}
else {
vErrors.push(err235);
}
errors++;
}
}
else {
const err236 = {instancePath:instancePath+"/ci/prEnvironment/teardown/lexicons/" + i20,schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/properties/lexicons/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err236];
}
else {
vErrors.push(err236);
}
errors++;
}
}
}
else {
const err237 = {instancePath:instancePath+"/ci/prEnvironment/teardown/lexicons",schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/properties/lexicons/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err237];
}
else {
vErrors.push(err237);
}
errors++;
}
}
}
else {
const err238 = {instancePath:instancePath+"/ci/prEnvironment/teardown",schemaPath:"#/properties/ci/properties/prEnvironment/properties/teardown/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err238];
}
else {
vErrors.push(err238);
}
errors++;
}
}
}
else {
const err239 = {instancePath:instancePath+"/ci/prEnvironment",schemaPath:"#/properties/ci/properties/prEnvironment/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err239];
}
else {
vErrors.push(err239);
}
errors++;
}
}
}
else {
const err240 = {instancePath:instancePath+"/ci",schemaPath:"#/properties/ci/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err240];
}
else {
vErrors.push(err240);
}
errors++;
}
}
if(data.retention !== undefined){
let data133 = data.retention;
if(data133 && typeof data133 == "object" && !Array.isArray(data133)){
for(const key33 in data133){
if(!((((key33 === "changeSets") || (key33 === "releases")) || (key33 === "runEvents")) || (pattern4.test(key33)))){
const err241 = {instancePath:instancePath+"/retention",schemaPath:"#/properties/retention/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key33},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err241];
}
else {
vErrors.push(err241);
}
errors++;
}
}
if(data133.changeSets !== undefined){
let data134 = data133.changeSets;
if(data134 && typeof data134 == "object" && !Array.isArray(data134)){
for(const key34 in data134){
if(!(key34 === "days")){
const err242 = {instancePath:instancePath+"/retention/changeSets",schemaPath:"#/properties/retention/properties/changeSets/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key34},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err242];
}
else {
vErrors.push(err242);
}
errors++;
}
}
if(data134.days !== undefined){
let data135 = data134.days;
if(!(((typeof data135 == "number") && (!(data135 % 1) && !isNaN(data135))) && (isFinite(data135)))){
const err243 = {instancePath:instancePath+"/retention/changeSets/days",schemaPath:"#/$defs/retentionDays/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err243];
}
else {
vErrors.push(err243);
}
errors++;
}
if((typeof data135 == "number") && (isFinite(data135))){
if(data135 > 36500 || isNaN(data135)){
const err244 = {instancePath:instancePath+"/retention/changeSets/days",schemaPath:"#/$defs/retentionDays/maximum",keyword:"maximum",params:{comparison: "<=", limit: 36500},message:"must be <= 36500"};
if(vErrors === null){
vErrors = [err244];
}
else {
vErrors.push(err244);
}
errors++;
}
if(data135 < 0 || isNaN(data135)){
const err245 = {instancePath:instancePath+"/retention/changeSets/days",schemaPath:"#/$defs/retentionDays/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err245];
}
else {
vErrors.push(err245);
}
errors++;
}
}
}
}
else {
const err246 = {instancePath:instancePath+"/retention/changeSets",schemaPath:"#/properties/retention/properties/changeSets/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err246];
}
else {
vErrors.push(err246);
}
errors++;
}
}
if(data133.releases !== undefined){
let data136 = data133.releases;
if(data136 && typeof data136 == "object" && !Array.isArray(data136)){
for(const key35 in data136){
if(!((key35 === "days") || (key35 === "keep"))){
const err247 = {instancePath:instancePath+"/retention/releases",schemaPath:"#/properties/retention/properties/releases/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key35},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err247];
}
else {
vErrors.push(err247);
}
errors++;
}
}
if(data136.days !== undefined){
let data137 = data136.days;
if(!(((typeof data137 == "number") && (!(data137 % 1) && !isNaN(data137))) && (isFinite(data137)))){
const err248 = {instancePath:instancePath+"/retention/releases/days",schemaPath:"#/$defs/retentionDays/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err248];
}
else {
vErrors.push(err248);
}
errors++;
}
if((typeof data137 == "number") && (isFinite(data137))){
if(data137 > 36500 || isNaN(data137)){
const err249 = {instancePath:instancePath+"/retention/releases/days",schemaPath:"#/$defs/retentionDays/maximum",keyword:"maximum",params:{comparison: "<=", limit: 36500},message:"must be <= 36500"};
if(vErrors === null){
vErrors = [err249];
}
else {
vErrors.push(err249);
}
errors++;
}
if(data137 < 0 || isNaN(data137)){
const err250 = {instancePath:instancePath+"/retention/releases/days",schemaPath:"#/$defs/retentionDays/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err250];
}
else {
vErrors.push(err250);
}
errors++;
}
}
}
if(data136.keep !== undefined){
let data138 = data136.keep;
if(!(((typeof data138 == "number") && (!(data138 % 1) && !isNaN(data138))) && (isFinite(data138)))){
const err251 = {instancePath:instancePath+"/retention/releases/keep",schemaPath:"#/$defs/retentionKeep/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err251];
}
else {
vErrors.push(err251);
}
errors++;
}
if((typeof data138 == "number") && (isFinite(data138))){
if(data138 > 100000 || isNaN(data138)){
const err252 = {instancePath:instancePath+"/retention/releases/keep",schemaPath:"#/$defs/retentionKeep/maximum",keyword:"maximum",params:{comparison: "<=", limit: 100000},message:"must be <= 100000"};
if(vErrors === null){
vErrors = [err252];
}
else {
vErrors.push(err252);
}
errors++;
}
if(data138 < 0 || isNaN(data138)){
const err253 = {instancePath:instancePath+"/retention/releases/keep",schemaPath:"#/$defs/retentionKeep/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err253];
}
else {
vErrors.push(err253);
}
errors++;
}
}
}
}
else {
const err254 = {instancePath:instancePath+"/retention/releases",schemaPath:"#/properties/retention/properties/releases/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err254];
}
else {
vErrors.push(err254);
}
errors++;
}
}
if(data133.runEvents !== undefined){
let data139 = data133.runEvents;
if(data139 && typeof data139 == "object" && !Array.isArray(data139)){
for(const key36 in data139){
if(!((key36 === "days") || (key36 === "keep"))){
const err255 = {instancePath:instancePath+"/retention/runEvents",schemaPath:"#/properties/retention/properties/runEvents/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key36},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err255];
}
else {
vErrors.push(err255);
}
errors++;
}
}
if(data139.days !== undefined){
let data140 = data139.days;
if(!(((typeof data140 == "number") && (!(data140 % 1) && !isNaN(data140))) && (isFinite(data140)))){
const err256 = {instancePath:instancePath+"/retention/runEvents/days",schemaPath:"#/$defs/retentionDays/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err256];
}
else {
vErrors.push(err256);
}
errors++;
}
if((typeof data140 == "number") && (isFinite(data140))){
if(data140 > 36500 || isNaN(data140)){
const err257 = {instancePath:instancePath+"/retention/runEvents/days",schemaPath:"#/$defs/retentionDays/maximum",keyword:"maximum",params:{comparison: "<=", limit: 36500},message:"must be <= 36500"};
if(vErrors === null){
vErrors = [err257];
}
else {
vErrors.push(err257);
}
errors++;
}
if(data140 < 0 || isNaN(data140)){
const err258 = {instancePath:instancePath+"/retention/runEvents/days",schemaPath:"#/$defs/retentionDays/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err258];
}
else {
vErrors.push(err258);
}
errors++;
}
}
}
if(data139.keep !== undefined){
let data141 = data139.keep;
if(!(((typeof data141 == "number") && (!(data141 % 1) && !isNaN(data141))) && (isFinite(data141)))){
const err259 = {instancePath:instancePath+"/retention/runEvents/keep",schemaPath:"#/$defs/retentionKeep/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err259];
}
else {
vErrors.push(err259);
}
errors++;
}
if((typeof data141 == "number") && (isFinite(data141))){
if(data141 > 100000 || isNaN(data141)){
const err260 = {instancePath:instancePath+"/retention/runEvents/keep",schemaPath:"#/$defs/retentionKeep/maximum",keyword:"maximum",params:{comparison: "<=", limit: 100000},message:"must be <= 100000"};
if(vErrors === null){
vErrors = [err260];
}
else {
vErrors.push(err260);
}
errors++;
}
if(data141 < 0 || isNaN(data141)){
const err261 = {instancePath:instancePath+"/retention/runEvents/keep",schemaPath:"#/$defs/retentionKeep/minimum",keyword:"minimum",params:{comparison: ">=", limit: 0},message:"must be >= 0"};
if(vErrors === null){
vErrors = [err261];
}
else {
vErrors.push(err261);
}
errors++;
}
}
}
}
else {
const err262 = {instancePath:instancePath+"/retention/runEvents",schemaPath:"#/properties/retention/properties/runEvents/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err262];
}
else {
vErrors.push(err262);
}
errors++;
}
}
}
else {
const err263 = {instancePath:instancePath+"/retention",schemaPath:"#/properties/retention/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err263];
}
else {
vErrors.push(err263);
}
errors++;
}
}
if(data.metrics !== undefined){
let data142 = data.metrics;
if(data142 && typeof data142 == "object" && !Array.isArray(data142)){
for(const key37 in data142){
if(!((key37 === "failureWindowDays") || (pattern4.test(key37)))){
const err264 = {instancePath:instancePath+"/metrics",schemaPath:"#/properties/metrics/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key37},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err264];
}
else {
vErrors.push(err264);
}
errors++;
}
}
if(data142.failureWindowDays !== undefined){
let data143 = data142.failureWindowDays;
if(!(((typeof data143 == "number") && (!(data143 % 1) && !isNaN(data143))) && (isFinite(data143)))){
const err265 = {instancePath:instancePath+"/metrics/failureWindowDays",schemaPath:"#/properties/metrics/properties/failureWindowDays/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err265];
}
else {
vErrors.push(err265);
}
errors++;
}
if((typeof data143 == "number") && (isFinite(data143))){
if(data143 > 365 || isNaN(data143)){
const err266 = {instancePath:instancePath+"/metrics/failureWindowDays",schemaPath:"#/properties/metrics/properties/failureWindowDays/maximum",keyword:"maximum",params:{comparison: "<=", limit: 365},message:"must be <= 365"};
if(vErrors === null){
vErrors = [err266];
}
else {
vErrors.push(err266);
}
errors++;
}
if(data143 < 1 || isNaN(data143)){
const err267 = {instancePath:instancePath+"/metrics/failureWindowDays",schemaPath:"#/properties/metrics/properties/failureWindowDays/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err267];
}
else {
vErrors.push(err267);
}
errors++;
}
}
}
}
else {
const err268 = {instancePath:instancePath+"/metrics",schemaPath:"#/properties/metrics/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err268];
}
else {
vErrors.push(err268);
}
errors++;
}
}
if(data.security !== undefined){
let data144 = data.security;
if(Array.isArray(data144)){
const len19 = data144.length;
for(let i21=0; i21<len19; i21++){
let data145 = data144[i21];
if(!(((((((data145 === "verified-releases") || (data145 === "supply-chain")) || (data145 === "who-ran-it")) || (data145 === "review-rules")) || (data145 === "isolated-runners")) || (data145 === "fedramp-moderate")) || (data145 === "cccs-medium"))){
const err269 = {instancePath:instancePath+"/security/" + i21,schemaPath:"#/properties/security/items/enum",keyword:"enum",params:{allowedValues: schema31.properties.security.items.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err269];
}
else {
vErrors.push(err269);
}
errors++;
}
}
let i22 = data144.length;
let j2;
if(i22 > 1){
outer0:
for(;i22--;){
for(j2 = i22; j2--;){
if(func0(data144[i22], data144[j2])){
const err270 = {instancePath:instancePath+"/security",schemaPath:"#/properties/security/uniqueItems",keyword:"uniqueItems",params:{i: i22, j: j2},message:"must NOT have duplicate items (items ## "+j2+" and "+i22+" are identical)"};
if(vErrors === null){
vErrors = [err270];
}
else {
vErrors.push(err270);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err271 = {instancePath:instancePath+"/security",schemaPath:"#/properties/security/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err271];
}
else {
vErrors.push(err271);
}
errors++;
}
}
}
else {
const err272 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err272];
}
else {
vErrors.push(err272);
}
errors++;
}
validate20.errors = vErrors;
return errors === 0;
}
validate20.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

export const validateKindData = validate79;
const schema144 = {"$schema":"https://json-schema.org/draft/2020-12/schema","$id":"https://intentius.io/chant/schemas/workspace/kinds/v1/workspace-kinds.schema.json","title":"workspace-kinds.json","type":"object","required":["schema","kinds"],"properties":{"$schema":{"type":"string"},"$comment":{"type":"string"},"schema":{"const":1},"kinds":{"type":"array","minItems":1,"items":{"$ref":"#/$defs/kind"}}},"patternProperties":{"^x-":true},"additionalProperties":false,"$defs":{"kind":{"type":"object","required":["name","description","precedence","probe"],"properties":{"name":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,39}$"},"description":{"type":"string","minLength":1},"precedence":{"type":"integer","minimum":1,"maximum":999},"probe":{"$ref":"#/$defs/probe"},"outputs":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\u0000-\\u001f]+$"}},"graph":{"$ref":"#/$defs/graph"},"drift":{"$ref":"#/$defs/drift"},"fields":{"$ref":"#/$defs/fields"},"reader":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,39}$"},"memberFile":{"$ref":"#/$defs/memberFile"}},"patternProperties":{"^x-":true},"additionalProperties":false},"probe":{"type":"object","minProperties":1,"properties":{"anyFile":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/fileName"}},"anyBlock":{"type":"object","required":["in","blocks"],"properties":{"in":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/fileName"}},"blocks":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_-]{0,63}$"}}},"additionalProperties":false},"anyJsonKey":{"type":"object","required":["in","pointers"],"properties":{"in":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/fileName"}},"pointers":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","pattern":"^(/[^/]+)+$"}}},"additionalProperties":false},"anyLine":{"type":"object","required":["in","starts"],"properties":{"in":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/fileName"}},"starts":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}}},"additionalProperties":false},"anyDocument":{"type":"object","required":["in","match"],"properties":{"in":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/fileName"}},"match":{"type":"array","minItems":1,"items":{"type":"object","minProperties":1,"propertyNames":{"pattern":"^(/[^/]+)+$"},"additionalProperties":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}}}}},"additionalProperties":false}},"additionalProperties":false},"fileName":{"type":"string","pattern":"^(?!\\.\\.?$)[^/\\\\]+$"},"graph":{"type":"object","properties":{"lexicon":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,39}$"},"reader":{"type":"string","pattern":"^(?!/)(?!.*\\.\\.)(?!.*\\\\)[^\\u0000-\\u001f]+$"},"config":{"type":"object"}},"if":{"properties":{"reader":true},"required":["reader"]},"then":{"not":{"properties":{"lexicon":true},"required":["lexicon"]}},"else":{"properties":{"lexicon":true,"config":true},"required":["lexicon","config"]},"patternProperties":{"^x-":true},"additionalProperties":false},"drift":{"type":"object","required":["reader"],"properties":{"reader":{"type":"string","pattern":"^(?!/)(?!.*\\.\\.)(?!.*\\\\)[^\\u0000-\\u001f]+$"},"config":{"type":"object"}},"patternProperties":{"^x-":true},"additionalProperties":false},"fields":{"type":"object","minProperties":1,"propertyNames":{"$ref":"#/$defs/fieldName"},"additionalProperties":{"oneOf":[{"$ref":"#/$defs/scalarField"},{"$ref":"#/$defs/objectField"}]}},"fieldName":{"type":"string","pattern":"^[a-z][A-Za-z0-9]{0,39}$"},"scalarField":{"type":"object","required":["type","description"],"properties":{"type":{"enum":["string","integer","boolean"]},"description":{"type":"string","minLength":1},"default":{"oneOf":[{"type":"string"},{"type":"integer"},{"type":"boolean"}]},"pattern":{"type":"string","minLength":1}},"additionalProperties":false},"objectField":{"type":"object","required":["type","description","properties"],"properties":{"type":{"const":"object"},"description":{"type":"string","minLength":1},"properties":{"type":"object","minProperties":1,"propertyNames":{"$ref":"#/$defs/fieldName"},"additionalProperties":{"$ref":"#/$defs/scalarField"}}},"additionalProperties":false},"memberFile":{"type":"object","required":["path","schema"],"properties":{"path":{"type":"string","pattern":"^(?!/)(?!.*(^|/)\\.\\.?(/|$))[^\\\\]+$"},"schema":{"type":"string","pattern":"^(?!/)(?!.*(^|/)\\.\\.?(/|$))[^\\\\]+\\.json$"}},"patternProperties":{"^x-":true},"additionalProperties":false}}};
const schema145 = {"type":"object","required":["name","description","precedence","probe"],"properties":{"name":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,39}$"},"description":{"type":"string","minLength":1},"precedence":{"type":"integer","minimum":1,"maximum":999},"probe":{"$ref":"#/$defs/probe"},"outputs":{"type":"array","uniqueItems":true,"items":{"type":"string","minLength":1,"maxLength":255,"pattern":"^[^\\u0000-\\u001f]+$"}},"graph":{"$ref":"#/$defs/graph"},"drift":{"$ref":"#/$defs/drift"},"fields":{"$ref":"#/$defs/fields"},"reader":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,39}$"},"memberFile":{"$ref":"#/$defs/memberFile"}},"patternProperties":{"^x-":true},"additionalProperties":false};
const schema152 = {"type":"object","properties":{"lexicon":{"type":"string","pattern":"^[a-z][a-z0-9-]{0,39}$"},"reader":{"type":"string","pattern":"^(?!/)(?!.*\\.\\.)(?!.*\\\\)[^\\u0000-\\u001f]+$"},"config":{"type":"object"}},"if":{"properties":{"reader":true},"required":["reader"]},"then":{"not":{"properties":{"lexicon":true},"required":["lexicon"]}},"else":{"properties":{"lexicon":true,"config":true},"required":["lexicon","config"]},"patternProperties":{"^x-":true},"additionalProperties":false};
const schema153 = {"type":"object","required":["reader"],"properties":{"reader":{"type":"string","pattern":"^(?!/)(?!.*\\.\\.)(?!.*\\\\)[^\\u0000-\\u001f]+$"},"config":{"type":"object"}},"patternProperties":{"^x-":true},"additionalProperties":false};
const schema160 = {"type":"object","required":["path","schema"],"properties":{"path":{"type":"string","pattern":"^(?!/)(?!.*(^|/)\\.\\.?(/|$))[^\\\\]+$"},"schema":{"type":"string","pattern":"^(?!/)(?!.*(^|/)\\.\\.?(/|$))[^\\\\]+\\.json$"}},"patternProperties":{"^x-":true},"additionalProperties":false};
const pattern188 = new RegExp("^(?!/)(?!.*\\.\\.)(?!.*\\\\)[^\\u0000-\\u001f]+$", "u");
const pattern195 = new RegExp("^(?!/)(?!.*(^|/)\\.\\.?(/|$))[^\\\\]+$", "u");
const pattern196 = new RegExp("^(?!/)(?!.*(^|/)\\.\\.?(/|$))[^\\\\]+\\.json$", "u");
const schema146 = {"type":"object","minProperties":1,"properties":{"anyFile":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/fileName"}},"anyBlock":{"type":"object","required":["in","blocks"],"properties":{"in":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/fileName"}},"blocks":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","pattern":"^[A-Za-z_][A-Za-z0-9_-]{0,63}$"}}},"additionalProperties":false},"anyJsonKey":{"type":"object","required":["in","pointers"],"properties":{"in":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/fileName"}},"pointers":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","pattern":"^(/[^/]+)+$"}}},"additionalProperties":false},"anyLine":{"type":"object","required":["in","starts"],"properties":{"in":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/fileName"}},"starts":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}}},"additionalProperties":false},"anyDocument":{"type":"object","required":["in","match"],"properties":{"in":{"type":"array","minItems":1,"uniqueItems":true,"items":{"$ref":"#/$defs/fileName"}},"match":{"type":"array","minItems":1,"items":{"type":"object","minProperties":1,"propertyNames":{"pattern":"^(/[^/]+)+$"},"additionalProperties":{"type":"array","minItems":1,"uniqueItems":true,"items":{"type":"string","minLength":1}}}}},"additionalProperties":false}},"additionalProperties":false};
const schema147 = {"type":"string","pattern":"^(?!\\.\\.?$)[^/\\\\]+$"};
const pattern177 = new RegExp("^(?!\\.\\.?$)[^/\\\\]+$", "u");
const pattern181 = new RegExp("^(/[^/]+)+$", "u");

function validate81(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate81.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(Object.keys(data).length < 1){
const err0 = {instancePath,schemaPath:"#/minProperties",keyword:"minProperties",params:{limit: 1},message:"must NOT have fewer than 1 properties"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
for(const key0 in data){
if(!(((((key0 === "anyFile") || (key0 === "anyBlock")) || (key0 === "anyJsonKey")) || (key0 === "anyLine")) || (key0 === "anyDocument"))){
const err1 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
if(data.anyFile !== undefined){
let data0 = data.anyFile;
if(Array.isArray(data0)){
if(data0.length < 1){
const err2 = {instancePath:instancePath+"/anyFile",schemaPath:"#/properties/anyFile/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
const len0 = data0.length;
for(let i0=0; i0<len0; i0++){
let data1 = data0[i0];
if(typeof data1 === "string"){
if(!pattern177.test(data1)){
const err3 = {instancePath:instancePath+"/anyFile/" + i0,schemaPath:"#/$defs/fileName/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?$)[^/\\\\]+$"},message:"must match pattern \""+"^(?!\\.\\.?$)[^/\\\\]+$"+"\""};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
else {
const err4 = {instancePath:instancePath+"/anyFile/" + i0,schemaPath:"#/$defs/fileName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
let i1 = data0.length;
let j0;
if(i1 > 1){
outer0:
for(;i1--;){
for(j0 = i1; j0--;){
if(func0(data0[i1], data0[j0])){
const err5 = {instancePath:instancePath+"/anyFile",schemaPath:"#/properties/anyFile/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
break outer0;
}
}
}
}
}
else {
const err6 = {instancePath:instancePath+"/anyFile",schemaPath:"#/properties/anyFile/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.anyBlock !== undefined){
let data2 = data.anyBlock;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if(data2.in === undefined){
const err7 = {instancePath:instancePath+"/anyBlock",schemaPath:"#/properties/anyBlock/required",keyword:"required",params:{missingProperty: "in"},message:"must have required property '"+"in"+"'"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
if(data2.blocks === undefined){
const err8 = {instancePath:instancePath+"/anyBlock",schemaPath:"#/properties/anyBlock/required",keyword:"required",params:{missingProperty: "blocks"},message:"must have required property '"+"blocks"+"'"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
for(const key1 in data2){
if(!((key1 === "in") || (key1 === "blocks"))){
const err9 = {instancePath:instancePath+"/anyBlock",schemaPath:"#/properties/anyBlock/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
if(data2.in !== undefined){
let data3 = data2.in;
if(Array.isArray(data3)){
if(data3.length < 1){
const err10 = {instancePath:instancePath+"/anyBlock/in",schemaPath:"#/properties/anyBlock/properties/in/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
const len1 = data3.length;
for(let i2=0; i2<len1; i2++){
let data4 = data3[i2];
if(typeof data4 === "string"){
if(!pattern177.test(data4)){
const err11 = {instancePath:instancePath+"/anyBlock/in/" + i2,schemaPath:"#/$defs/fileName/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?$)[^/\\\\]+$"},message:"must match pattern \""+"^(?!\\.\\.?$)[^/\\\\]+$"+"\""};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
else {
const err12 = {instancePath:instancePath+"/anyBlock/in/" + i2,schemaPath:"#/$defs/fileName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
}
let i3 = data3.length;
let j1;
if(i3 > 1){
outer1:
for(;i3--;){
for(j1 = i3; j1--;){
if(func0(data3[i3], data3[j1])){
const err13 = {instancePath:instancePath+"/anyBlock/in",schemaPath:"#/properties/anyBlock/properties/in/uniqueItems",keyword:"uniqueItems",params:{i: i3, j: j1},message:"must NOT have duplicate items (items ## "+j1+" and "+i3+" are identical)"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
break outer1;
}
}
}
}
}
else {
const err14 = {instancePath:instancePath+"/anyBlock/in",schemaPath:"#/properties/anyBlock/properties/in/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
if(data2.blocks !== undefined){
let data5 = data2.blocks;
if(Array.isArray(data5)){
if(data5.length < 1){
const err15 = {instancePath:instancePath+"/anyBlock/blocks",schemaPath:"#/properties/anyBlock/properties/blocks/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
const len2 = data5.length;
for(let i4=0; i4<len2; i4++){
let data6 = data5[i4];
if(typeof data6 === "string"){
if(!pattern87.test(data6)){
const err16 = {instancePath:instancePath+"/anyBlock/blocks/" + i4,schemaPath:"#/properties/anyBlock/properties/blocks/items/pattern",keyword:"pattern",params:{pattern: "^[A-Za-z_][A-Za-z0-9_-]{0,63}$"},message:"must match pattern \""+"^[A-Za-z_][A-Za-z0-9_-]{0,63}$"+"\""};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
}
else {
const err17 = {instancePath:instancePath+"/anyBlock/blocks/" + i4,schemaPath:"#/properties/anyBlock/properties/blocks/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
let i5 = data5.length;
let j2;
if(i5 > 1){
const indices0 = {};
for(;i5--;){
let item0 = data5[i5];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j2 = indices0[item0];
const err18 = {instancePath:instancePath+"/anyBlock/blocks",schemaPath:"#/properties/anyBlock/properties/blocks/uniqueItems",keyword:"uniqueItems",params:{i: i5, j: j2},message:"must NOT have duplicate items (items ## "+j2+" and "+i5+" are identical)"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
break;
}
indices0[item0] = i5;
}
}
}
else {
const err19 = {instancePath:instancePath+"/anyBlock/blocks",schemaPath:"#/properties/anyBlock/properties/blocks/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
}
else {
const err20 = {instancePath:instancePath+"/anyBlock",schemaPath:"#/properties/anyBlock/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
}
if(data.anyJsonKey !== undefined){
let data7 = data.anyJsonKey;
if(data7 && typeof data7 == "object" && !Array.isArray(data7)){
if(data7.in === undefined){
const err21 = {instancePath:instancePath+"/anyJsonKey",schemaPath:"#/properties/anyJsonKey/required",keyword:"required",params:{missingProperty: "in"},message:"must have required property '"+"in"+"'"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
if(data7.pointers === undefined){
const err22 = {instancePath:instancePath+"/anyJsonKey",schemaPath:"#/properties/anyJsonKey/required",keyword:"required",params:{missingProperty: "pointers"},message:"must have required property '"+"pointers"+"'"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
for(const key2 in data7){
if(!((key2 === "in") || (key2 === "pointers"))){
const err23 = {instancePath:instancePath+"/anyJsonKey",schemaPath:"#/properties/anyJsonKey/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key2},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
if(data7.in !== undefined){
let data8 = data7.in;
if(Array.isArray(data8)){
if(data8.length < 1){
const err24 = {instancePath:instancePath+"/anyJsonKey/in",schemaPath:"#/properties/anyJsonKey/properties/in/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
const len3 = data8.length;
for(let i6=0; i6<len3; i6++){
let data9 = data8[i6];
if(typeof data9 === "string"){
if(!pattern177.test(data9)){
const err25 = {instancePath:instancePath+"/anyJsonKey/in/" + i6,schemaPath:"#/$defs/fileName/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?$)[^/\\\\]+$"},message:"must match pattern \""+"^(?!\\.\\.?$)[^/\\\\]+$"+"\""};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
else {
const err26 = {instancePath:instancePath+"/anyJsonKey/in/" + i6,schemaPath:"#/$defs/fileName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
let i7 = data8.length;
let j3;
if(i7 > 1){
outer2:
for(;i7--;){
for(j3 = i7; j3--;){
if(func0(data8[i7], data8[j3])){
const err27 = {instancePath:instancePath+"/anyJsonKey/in",schemaPath:"#/properties/anyJsonKey/properties/in/uniqueItems",keyword:"uniqueItems",params:{i: i7, j: j3},message:"must NOT have duplicate items (items ## "+j3+" and "+i7+" are identical)"};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
break outer2;
}
}
}
}
}
else {
const err28 = {instancePath:instancePath+"/anyJsonKey/in",schemaPath:"#/properties/anyJsonKey/properties/in/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
}
if(data7.pointers !== undefined){
let data10 = data7.pointers;
if(Array.isArray(data10)){
if(data10.length < 1){
const err29 = {instancePath:instancePath+"/anyJsonKey/pointers",schemaPath:"#/properties/anyJsonKey/properties/pointers/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
const len4 = data10.length;
for(let i8=0; i8<len4; i8++){
let data11 = data10[i8];
if(typeof data11 === "string"){
if(!pattern181.test(data11)){
const err30 = {instancePath:instancePath+"/anyJsonKey/pointers/" + i8,schemaPath:"#/properties/anyJsonKey/properties/pointers/items/pattern",keyword:"pattern",params:{pattern: "^(/[^/]+)+$"},message:"must match pattern \""+"^(/[^/]+)+$"+"\""};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
}
else {
const err31 = {instancePath:instancePath+"/anyJsonKey/pointers/" + i8,schemaPath:"#/properties/anyJsonKey/properties/pointers/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
}
let i9 = data10.length;
let j4;
if(i9 > 1){
const indices1 = {};
for(;i9--;){
let item1 = data10[i9];
if(typeof item1 !== "string"){
continue;
}
if(typeof indices1[item1] == "number"){
j4 = indices1[item1];
const err32 = {instancePath:instancePath+"/anyJsonKey/pointers",schemaPath:"#/properties/anyJsonKey/properties/pointers/uniqueItems",keyword:"uniqueItems",params:{i: i9, j: j4},message:"must NOT have duplicate items (items ## "+j4+" and "+i9+" are identical)"};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
break;
}
indices1[item1] = i9;
}
}
}
else {
const err33 = {instancePath:instancePath+"/anyJsonKey/pointers",schemaPath:"#/properties/anyJsonKey/properties/pointers/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
}
}
else {
const err34 = {instancePath:instancePath+"/anyJsonKey",schemaPath:"#/properties/anyJsonKey/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
}
if(data.anyLine !== undefined){
let data12 = data.anyLine;
if(data12 && typeof data12 == "object" && !Array.isArray(data12)){
if(data12.in === undefined){
const err35 = {instancePath:instancePath+"/anyLine",schemaPath:"#/properties/anyLine/required",keyword:"required",params:{missingProperty: "in"},message:"must have required property '"+"in"+"'"};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
if(data12.starts === undefined){
const err36 = {instancePath:instancePath+"/anyLine",schemaPath:"#/properties/anyLine/required",keyword:"required",params:{missingProperty: "starts"},message:"must have required property '"+"starts"+"'"};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
for(const key3 in data12){
if(!((key3 === "in") || (key3 === "starts"))){
const err37 = {instancePath:instancePath+"/anyLine",schemaPath:"#/properties/anyLine/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key3},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
}
if(data12.in !== undefined){
let data13 = data12.in;
if(Array.isArray(data13)){
if(data13.length < 1){
const err38 = {instancePath:instancePath+"/anyLine/in",schemaPath:"#/properties/anyLine/properties/in/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
const len5 = data13.length;
for(let i10=0; i10<len5; i10++){
let data14 = data13[i10];
if(typeof data14 === "string"){
if(!pattern177.test(data14)){
const err39 = {instancePath:instancePath+"/anyLine/in/" + i10,schemaPath:"#/$defs/fileName/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?$)[^/\\\\]+$"},message:"must match pattern \""+"^(?!\\.\\.?$)[^/\\\\]+$"+"\""};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
}
else {
const err40 = {instancePath:instancePath+"/anyLine/in/" + i10,schemaPath:"#/$defs/fileName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
}
let i11 = data13.length;
let j5;
if(i11 > 1){
outer3:
for(;i11--;){
for(j5 = i11; j5--;){
if(func0(data13[i11], data13[j5])){
const err41 = {instancePath:instancePath+"/anyLine/in",schemaPath:"#/properties/anyLine/properties/in/uniqueItems",keyword:"uniqueItems",params:{i: i11, j: j5},message:"must NOT have duplicate items (items ## "+j5+" and "+i11+" are identical)"};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
break outer3;
}
}
}
}
}
else {
const err42 = {instancePath:instancePath+"/anyLine/in",schemaPath:"#/properties/anyLine/properties/in/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
}
}
if(data12.starts !== undefined){
let data15 = data12.starts;
if(Array.isArray(data15)){
if(data15.length < 1){
const err43 = {instancePath:instancePath+"/anyLine/starts",schemaPath:"#/properties/anyLine/properties/starts/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
const len6 = data15.length;
for(let i12=0; i12<len6; i12++){
let data16 = data15[i12];
if(typeof data16 === "string"){
if(func3(data16) < 1){
const err44 = {instancePath:instancePath+"/anyLine/starts/" + i12,schemaPath:"#/properties/anyLine/properties/starts/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
}
else {
const err45 = {instancePath:instancePath+"/anyLine/starts/" + i12,schemaPath:"#/properties/anyLine/properties/starts/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err45];
}
else {
vErrors.push(err45);
}
errors++;
}
}
let i13 = data15.length;
let j6;
if(i13 > 1){
const indices2 = {};
for(;i13--;){
let item2 = data15[i13];
if(typeof item2 !== "string"){
continue;
}
if(typeof indices2[item2] == "number"){
j6 = indices2[item2];
const err46 = {instancePath:instancePath+"/anyLine/starts",schemaPath:"#/properties/anyLine/properties/starts/uniqueItems",keyword:"uniqueItems",params:{i: i13, j: j6},message:"must NOT have duplicate items (items ## "+j6+" and "+i13+" are identical)"};
if(vErrors === null){
vErrors = [err46];
}
else {
vErrors.push(err46);
}
errors++;
break;
}
indices2[item2] = i13;
}
}
}
else {
const err47 = {instancePath:instancePath+"/anyLine/starts",schemaPath:"#/properties/anyLine/properties/starts/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err47];
}
else {
vErrors.push(err47);
}
errors++;
}
}
}
else {
const err48 = {instancePath:instancePath+"/anyLine",schemaPath:"#/properties/anyLine/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err48];
}
else {
vErrors.push(err48);
}
errors++;
}
}
if(data.anyDocument !== undefined){
let data17 = data.anyDocument;
if(data17 && typeof data17 == "object" && !Array.isArray(data17)){
if(data17.in === undefined){
const err49 = {instancePath:instancePath+"/anyDocument",schemaPath:"#/properties/anyDocument/required",keyword:"required",params:{missingProperty: "in"},message:"must have required property '"+"in"+"'"};
if(vErrors === null){
vErrors = [err49];
}
else {
vErrors.push(err49);
}
errors++;
}
if(data17.match === undefined){
const err50 = {instancePath:instancePath+"/anyDocument",schemaPath:"#/properties/anyDocument/required",keyword:"required",params:{missingProperty: "match"},message:"must have required property '"+"match"+"'"};
if(vErrors === null){
vErrors = [err50];
}
else {
vErrors.push(err50);
}
errors++;
}
for(const key4 in data17){
if(!((key4 === "in") || (key4 === "match"))){
const err51 = {instancePath:instancePath+"/anyDocument",schemaPath:"#/properties/anyDocument/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key4},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err51];
}
else {
vErrors.push(err51);
}
errors++;
}
}
if(data17.in !== undefined){
let data18 = data17.in;
if(Array.isArray(data18)){
if(data18.length < 1){
const err52 = {instancePath:instancePath+"/anyDocument/in",schemaPath:"#/properties/anyDocument/properties/in/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err52];
}
else {
vErrors.push(err52);
}
errors++;
}
const len7 = data18.length;
for(let i14=0; i14<len7; i14++){
let data19 = data18[i14];
if(typeof data19 === "string"){
if(!pattern177.test(data19)){
const err53 = {instancePath:instancePath+"/anyDocument/in/" + i14,schemaPath:"#/$defs/fileName/pattern",keyword:"pattern",params:{pattern: "^(?!\\.\\.?$)[^/\\\\]+$"},message:"must match pattern \""+"^(?!\\.\\.?$)[^/\\\\]+$"+"\""};
if(vErrors === null){
vErrors = [err53];
}
else {
vErrors.push(err53);
}
errors++;
}
}
else {
const err54 = {instancePath:instancePath+"/anyDocument/in/" + i14,schemaPath:"#/$defs/fileName/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err54];
}
else {
vErrors.push(err54);
}
errors++;
}
}
let i15 = data18.length;
let j7;
if(i15 > 1){
outer4:
for(;i15--;){
for(j7 = i15; j7--;){
if(func0(data18[i15], data18[j7])){
const err55 = {instancePath:instancePath+"/anyDocument/in",schemaPath:"#/properties/anyDocument/properties/in/uniqueItems",keyword:"uniqueItems",params:{i: i15, j: j7},message:"must NOT have duplicate items (items ## "+j7+" and "+i15+" are identical)"};
if(vErrors === null){
vErrors = [err55];
}
else {
vErrors.push(err55);
}
errors++;
break outer4;
}
}
}
}
}
else {
const err56 = {instancePath:instancePath+"/anyDocument/in",schemaPath:"#/properties/anyDocument/properties/in/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err56];
}
else {
vErrors.push(err56);
}
errors++;
}
}
if(data17.match !== undefined){
let data20 = data17.match;
if(Array.isArray(data20)){
if(data20.length < 1){
const err57 = {instancePath:instancePath+"/anyDocument/match",schemaPath:"#/properties/anyDocument/properties/match/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err57];
}
else {
vErrors.push(err57);
}
errors++;
}
const len8 = data20.length;
for(let i16=0; i16<len8; i16++){
let data21 = data20[i16];
if(data21 && typeof data21 == "object" && !Array.isArray(data21)){
if(Object.keys(data21).length < 1){
const err58 = {instancePath:instancePath+"/anyDocument/match/" + i16,schemaPath:"#/properties/anyDocument/properties/match/items/minProperties",keyword:"minProperties",params:{limit: 1},message:"must NOT have fewer than 1 properties"};
if(vErrors === null){
vErrors = [err58];
}
else {
vErrors.push(err58);
}
errors++;
}
for(const key5 in data21){
const _errs55 = errors;
if(typeof key5 === "string"){
if(!pattern181.test(key5)){
const err59 = {instancePath:instancePath+"/anyDocument/match/" + i16,schemaPath:"#/properties/anyDocument/properties/match/items/propertyNames/pattern",keyword:"pattern",params:{pattern: "^(/[^/]+)+$"},message:"must match pattern \""+"^(/[^/]+)+$"+"\"",propertyName:key5};
if(vErrors === null){
vErrors = [err59];
}
else {
vErrors.push(err59);
}
errors++;
}
}
var valid36 = _errs55 === errors;
if(!valid36){
const err60 = {instancePath:instancePath+"/anyDocument/match/" + i16,schemaPath:"#/properties/anyDocument/properties/match/items/propertyNames",keyword:"propertyNames",params:{propertyName: key5},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err60];
}
else {
vErrors.push(err60);
}
errors++;
}
}
for(const key6 in data21){
let data22 = data21[key6];
if(Array.isArray(data22)){
if(data22.length < 1){
const err61 = {instancePath:instancePath+"/anyDocument/match/" + i16+"/" + key6.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/anyDocument/properties/match/items/additionalProperties/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err61];
}
else {
vErrors.push(err61);
}
errors++;
}
const len9 = data22.length;
for(let i17=0; i17<len9; i17++){
let data23 = data22[i17];
if(typeof data23 === "string"){
if(func3(data23) < 1){
const err62 = {instancePath:instancePath+"/anyDocument/match/" + i16+"/" + key6.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i17,schemaPath:"#/properties/anyDocument/properties/match/items/additionalProperties/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err62];
}
else {
vErrors.push(err62);
}
errors++;
}
}
else {
const err63 = {instancePath:instancePath+"/anyDocument/match/" + i16+"/" + key6.replace(/~/g, "~0").replace(/\//g, "~1")+"/" + i17,schemaPath:"#/properties/anyDocument/properties/match/items/additionalProperties/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err63];
}
else {
vErrors.push(err63);
}
errors++;
}
}
let i18 = data22.length;
let j8;
if(i18 > 1){
const indices3 = {};
for(;i18--;){
let item3 = data22[i18];
if(typeof item3 !== "string"){
continue;
}
if(typeof indices3[item3] == "number"){
j8 = indices3[item3];
const err64 = {instancePath:instancePath+"/anyDocument/match/" + i16+"/" + key6.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/anyDocument/properties/match/items/additionalProperties/uniqueItems",keyword:"uniqueItems",params:{i: i18, j: j8},message:"must NOT have duplicate items (items ## "+j8+" and "+i18+" are identical)"};
if(vErrors === null){
vErrors = [err64];
}
else {
vErrors.push(err64);
}
errors++;
break;
}
indices3[item3] = i18;
}
}
}
else {
const err65 = {instancePath:instancePath+"/anyDocument/match/" + i16+"/" + key6.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/properties/anyDocument/properties/match/items/additionalProperties/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err65];
}
else {
vErrors.push(err65);
}
errors++;
}
}
}
else {
const err66 = {instancePath:instancePath+"/anyDocument/match/" + i16,schemaPath:"#/properties/anyDocument/properties/match/items/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err66];
}
else {
vErrors.push(err66);
}
errors++;
}
}
}
else {
const err67 = {instancePath:instancePath+"/anyDocument/match",schemaPath:"#/properties/anyDocument/properties/match/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err67];
}
else {
vErrors.push(err67);
}
errors++;
}
}
}
else {
const err68 = {instancePath:instancePath+"/anyDocument",schemaPath:"#/properties/anyDocument/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err68];
}
else {
vErrors.push(err68);
}
errors++;
}
}
}
else {
const err69 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err69];
}
else {
vErrors.push(err69);
}
errors++;
}
validate81.errors = vErrors;
return errors === 0;
}
validate81.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};

const schema154 = {"type":"object","minProperties":1,"propertyNames":{"$ref":"#/$defs/fieldName"},"additionalProperties":{"oneOf":[{"$ref":"#/$defs/scalarField"},{"$ref":"#/$defs/objectField"}]}};
const schema155 = {"type":"string","pattern":"^[a-z][A-Za-z0-9]{0,39}$"};
const schema156 = {"type":"object","required":["type","description"],"properties":{"type":{"enum":["string","integer","boolean"]},"description":{"type":"string","minLength":1},"default":{"oneOf":[{"type":"string"},{"type":"integer"},{"type":"boolean"}]},"pattern":{"type":"string","minLength":1}},"additionalProperties":false};
const schema157 = {"type":"object","required":["type","description","properties"],"properties":{"type":{"const":"object"},"description":{"type":"string","minLength":1},"properties":{"type":"object","minProperties":1,"propertyNames":{"$ref":"#/$defs/fieldName"},"additionalProperties":{"$ref":"#/$defs/scalarField"}}},"additionalProperties":false};

function validate84(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate84.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.type === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "type"},message:"must have required property '"+"type"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.description === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "description"},message:"must have required property '"+"description"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data.properties === undefined){
const err2 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "properties"},message:"must have required property '"+"properties"+"'"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
for(const key0 in data){
if(!(((key0 === "type") || (key0 === "description")) || (key0 === "properties"))){
const err3 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.type !== undefined){
if("object" !== data.type){
const err4 = {instancePath:instancePath+"/type",schemaPath:"#/properties/type/const",keyword:"const",params:{allowedValue: "object"},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.description !== undefined){
let data1 = data.description;
if(typeof data1 === "string"){
if(func3(data1) < 1){
const err5 = {instancePath:instancePath+"/description",schemaPath:"#/properties/description/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/description",schemaPath:"#/properties/description/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.properties !== undefined){
let data2 = data.properties;
if(data2 && typeof data2 == "object" && !Array.isArray(data2)){
if(Object.keys(data2).length < 1){
const err7 = {instancePath:instancePath+"/properties",schemaPath:"#/properties/properties/minProperties",keyword:"minProperties",params:{limit: 1},message:"must NOT have fewer than 1 properties"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
for(const key1 in data2){
const _errs7 = errors;
if(typeof key1 === "string"){
if(!pattern30.test(key1)){
const err8 = {instancePath:instancePath+"/properties",schemaPath:"#/$defs/fieldName/pattern",keyword:"pattern",params:{pattern: "^[a-z][A-Za-z0-9]{0,39}$"},message:"must match pattern \""+"^[a-z][A-Za-z0-9]{0,39}$"+"\"",propertyName:key1};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
else {
const err9 = {instancePath:instancePath+"/properties",schemaPath:"#/$defs/fieldName/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key1};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
var valid1 = _errs7 === errors;
if(!valid1){
const err10 = {instancePath:instancePath+"/properties",schemaPath:"#/properties/properties/propertyNames",keyword:"propertyNames",params:{propertyName: key1},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
}
for(const key2 in data2){
let data3 = data2[key2];
if(data3 && typeof data3 == "object" && !Array.isArray(data3)){
if(data3.type === undefined){
const err11 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/scalarField/required",keyword:"required",params:{missingProperty: "type"},message:"must have required property '"+"type"+"'"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
if(data3.description === undefined){
const err12 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/scalarField/required",keyword:"required",params:{missingProperty: "description"},message:"must have required property '"+"description"+"'"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
for(const key3 in data3){
if(!((((key3 === "type") || (key3 === "description")) || (key3 === "default")) || (key3 === "pattern"))){
const err13 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/scalarField/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key3},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
}
if(data3.type !== undefined){
let data4 = data3.type;
if(!(((data4 === "string") || (data4 === "integer")) || (data4 === "boolean"))){
const err14 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/type",schemaPath:"#/$defs/scalarField/properties/type/enum",keyword:"enum",params:{allowedValues: schema156.properties.type.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
if(data3.description !== undefined){
let data5 = data3.description;
if(typeof data5 === "string"){
if(func3(data5) < 1){
const err15 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/description",schemaPath:"#/$defs/scalarField/properties/description/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
}
else {
const err16 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/description",schemaPath:"#/$defs/scalarField/properties/description/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
}
if(data3.default !== undefined){
let data6 = data3.default;
const _errs19 = errors;
let valid6 = false;
let passing0 = null;
const _errs20 = errors;
if(typeof data6 !== "string"){
const err17 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/default",schemaPath:"#/$defs/scalarField/properties/default/oneOf/0/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
var _valid0 = _errs20 === errors;
if(_valid0){
valid6 = true;
passing0 = 0;
}
const _errs22 = errors;
if(!(((typeof data6 == "number") && (!(data6 % 1) && !isNaN(data6))) && (isFinite(data6)))){
const err18 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/default",schemaPath:"#/$defs/scalarField/properties/default/oneOf/1/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
var _valid0 = _errs22 === errors;
if(_valid0 && valid6){
valid6 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid6 = true;
passing0 = 1;
}
const _errs24 = errors;
if(typeof data6 !== "boolean"){
const err19 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/default",schemaPath:"#/$defs/scalarField/properties/default/oneOf/2/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
var _valid0 = _errs24 === errors;
if(_valid0 && valid6){
valid6 = false;
passing0 = [passing0, 2];
}
else {
if(_valid0){
valid6 = true;
passing0 = 2;
}
}
}
if(!valid6){
const err20 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/default",schemaPath:"#/$defs/scalarField/properties/default/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
else {
errors = _errs19;
if(vErrors !== null){
if(_errs19){
vErrors.length = _errs19;
}
else {
vErrors = null;
}
}
}
}
if(data3.pattern !== undefined){
let data7 = data3.pattern;
if(typeof data7 === "string"){
if(func3(data7) < 1){
const err21 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/pattern",schemaPath:"#/$defs/scalarField/properties/pattern/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
}
else {
const err22 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1")+"/pattern",schemaPath:"#/$defs/scalarField/properties/pattern/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
}
else {
const err23 = {instancePath:instancePath+"/properties/" + key2.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/scalarField/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
}
}
else {
const err24 = {instancePath:instancePath+"/properties",schemaPath:"#/properties/properties/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
}
}
else {
const err25 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
validate84.errors = vErrors;
return errors === 0;
}
validate84.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate83(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate83.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(Object.keys(data).length < 1){
const err0 = {instancePath,schemaPath:"#/minProperties",keyword:"minProperties",params:{limit: 1},message:"must NOT have fewer than 1 properties"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
for(const key0 in data){
const _errs1 = errors;
if(typeof key0 === "string"){
if(!pattern30.test(key0)){
const err1 = {instancePath,schemaPath:"#/$defs/fieldName/pattern",keyword:"pattern",params:{pattern: "^[a-z][A-Za-z0-9]{0,39}$"},message:"must match pattern \""+"^[a-z][A-Za-z0-9]{0,39}$"+"\"",propertyName:key0};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
}
else {
const err2 = {instancePath,schemaPath:"#/$defs/fieldName/type",keyword:"type",params:{type: "string"},message:"must be string",propertyName:key0};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
var valid0 = _errs1 === errors;
if(!valid0){
const err3 = {instancePath,schemaPath:"#/propertyNames",keyword:"propertyNames",params:{propertyName: key0},message:"property name must be valid"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
for(const key1 in data){
let data0 = data[key1];
const _errs6 = errors;
let valid3 = false;
let passing0 = null;
const _errs7 = errors;
if(data0 && typeof data0 == "object" && !Array.isArray(data0)){
if(data0.type === undefined){
const err4 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/scalarField/required",keyword:"required",params:{missingProperty: "type"},message:"must have required property '"+"type"+"'"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
if(data0.description === undefined){
const err5 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/scalarField/required",keyword:"required",params:{missingProperty: "description"},message:"must have required property '"+"description"+"'"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
for(const key2 in data0){
if(!((((key2 === "type") || (key2 === "description")) || (key2 === "default")) || (key2 === "pattern"))){
const err6 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/scalarField/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key2},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data0.type !== undefined){
let data1 = data0.type;
if(!(((data1 === "string") || (data1 === "integer")) || (data1 === "boolean"))){
const err7 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1")+"/type",schemaPath:"#/$defs/scalarField/properties/type/enum",keyword:"enum",params:{allowedValues: schema156.properties.type.enum},message:"must be equal to one of the allowed values"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
if(data0.description !== undefined){
let data2 = data0.description;
if(typeof data2 === "string"){
if(func3(data2) < 1){
const err8 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1")+"/description",schemaPath:"#/$defs/scalarField/properties/description/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
else {
const err9 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1")+"/description",schemaPath:"#/$defs/scalarField/properties/description/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
}
if(data0.default !== undefined){
let data3 = data0.default;
const _errs15 = errors;
let valid6 = false;
let passing1 = null;
const _errs16 = errors;
if(typeof data3 !== "string"){
const err10 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1")+"/default",schemaPath:"#/$defs/scalarField/properties/default/oneOf/0/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
var _valid1 = _errs16 === errors;
if(_valid1){
valid6 = true;
passing1 = 0;
}
const _errs18 = errors;
if(!(((typeof data3 == "number") && (!(data3 % 1) && !isNaN(data3))) && (isFinite(data3)))){
const err11 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1")+"/default",schemaPath:"#/$defs/scalarField/properties/default/oneOf/1/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
var _valid1 = _errs18 === errors;
if(_valid1 && valid6){
valid6 = false;
passing1 = [passing1, 1];
}
else {
if(_valid1){
valid6 = true;
passing1 = 1;
}
const _errs20 = errors;
if(typeof data3 !== "boolean"){
const err12 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1")+"/default",schemaPath:"#/$defs/scalarField/properties/default/oneOf/2/type",keyword:"type",params:{type: "boolean"},message:"must be boolean"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
var _valid1 = _errs20 === errors;
if(_valid1 && valid6){
valid6 = false;
passing1 = [passing1, 2];
}
else {
if(_valid1){
valid6 = true;
passing1 = 2;
}
}
}
if(!valid6){
const err13 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1")+"/default",schemaPath:"#/$defs/scalarField/properties/default/oneOf",keyword:"oneOf",params:{passingSchemas: passing1},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
else {
errors = _errs15;
if(vErrors !== null){
if(_errs15){
vErrors.length = _errs15;
}
else {
vErrors = null;
}
}
}
}
if(data0.pattern !== undefined){
let data4 = data0.pattern;
if(typeof data4 === "string"){
if(func3(data4) < 1){
const err14 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1")+"/pattern",schemaPath:"#/$defs/scalarField/properties/pattern/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
else {
const err15 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1")+"/pattern",schemaPath:"#/$defs/scalarField/properties/pattern/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
}
}
else {
const err16 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/$defs/scalarField/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
}
var _valid0 = _errs7 === errors;
if(_valid0){
valid3 = true;
passing0 = 0;
var props0 = true;
}
const _errs24 = errors;
if(!(validate84(data0, {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"),parentData:data,parentDataProperty:key1,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate84.errors : vErrors.concat(validate84.errors);
errors = vErrors.length;
}
var _valid0 = _errs24 === errors;
if(_valid0 && valid3){
valid3 = false;
passing0 = [passing0, 1];
}
else {
if(_valid0){
valid3 = true;
passing0 = 1;
if(props0 !== true){
props0 = true;
}
}
}
if(!valid3){
const err17 = {instancePath:instancePath+"/" + key1.replace(/~/g, "~0").replace(/\//g, "~1"),schemaPath:"#/additionalProperties/oneOf",keyword:"oneOf",params:{passingSchemas: passing0},message:"must match exactly one schema in oneOf"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
else {
errors = _errs6;
if(vErrors !== null){
if(_errs6){
vErrors.length = _errs6;
}
else {
vErrors = null;
}
}
}
}
}
else {
const err18 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
validate83.errors = vErrors;
return errors === 0;
}
validate83.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate80(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
let vErrors = null;
let errors = 0;
const evaluated0 = validate80.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.name === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "name"},message:"must have required property '"+"name"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.description === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "description"},message:"must have required property '"+"description"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
if(data.precedence === undefined){
const err2 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "precedence"},message:"must have required property '"+"precedence"+"'"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
if(data.probe === undefined){
const err3 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "probe"},message:"must have required property '"+"probe"+"'"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
for(const key0 in data){
if(!((func1.call(schema145.properties, key0)) || (pattern4.test(key0)))){
const err4 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.name !== undefined){
let data0 = data.name;
if(typeof data0 === "string"){
if(!pattern16.test(data0)){
const err5 = {instancePath:instancePath+"/name",schemaPath:"#/properties/name/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
else {
const err6 = {instancePath:instancePath+"/name",schemaPath:"#/properties/name/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
}
if(data.description !== undefined){
let data1 = data.description;
if(typeof data1 === "string"){
if(func3(data1) < 1){
const err7 = {instancePath:instancePath+"/description",schemaPath:"#/properties/description/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
else {
const err8 = {instancePath:instancePath+"/description",schemaPath:"#/properties/description/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
}
if(data.precedence !== undefined){
let data2 = data.precedence;
if(!(((typeof data2 == "number") && (!(data2 % 1) && !isNaN(data2))) && (isFinite(data2)))){
const err9 = {instancePath:instancePath+"/precedence",schemaPath:"#/properties/precedence/type",keyword:"type",params:{type: "integer"},message:"must be integer"};
if(vErrors === null){
vErrors = [err9];
}
else {
vErrors.push(err9);
}
errors++;
}
if((typeof data2 == "number") && (isFinite(data2))){
if(data2 > 999 || isNaN(data2)){
const err10 = {instancePath:instancePath+"/precedence",schemaPath:"#/properties/precedence/maximum",keyword:"maximum",params:{comparison: "<=", limit: 999},message:"must be <= 999"};
if(vErrors === null){
vErrors = [err10];
}
else {
vErrors.push(err10);
}
errors++;
}
if(data2 < 1 || isNaN(data2)){
const err11 = {instancePath:instancePath+"/precedence",schemaPath:"#/properties/precedence/minimum",keyword:"minimum",params:{comparison: ">=", limit: 1},message:"must be >= 1"};
if(vErrors === null){
vErrors = [err11];
}
else {
vErrors.push(err11);
}
errors++;
}
}
}
if(data.probe !== undefined){
if(!(validate81(data.probe, {instancePath:instancePath+"/probe",parentData:data,parentDataProperty:"probe",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate81.errors : vErrors.concat(validate81.errors);
errors = vErrors.length;
}
}
if(data.outputs !== undefined){
let data4 = data.outputs;
if(Array.isArray(data4)){
const len0 = data4.length;
for(let i0=0; i0<len0; i0++){
let data5 = data4[i0];
if(typeof data5 === "string"){
if(func3(data5) > 255){
const err12 = {instancePath:instancePath+"/outputs/" + i0,schemaPath:"#/properties/outputs/items/maxLength",keyword:"maxLength",params:{limit: 255},message:"must NOT have more than 255 characters"};
if(vErrors === null){
vErrors = [err12];
}
else {
vErrors.push(err12);
}
errors++;
}
if(func3(data5) < 1){
const err13 = {instancePath:instancePath+"/outputs/" + i0,schemaPath:"#/properties/outputs/items/minLength",keyword:"minLength",params:{limit: 1},message:"must NOT have fewer than 1 characters"};
if(vErrors === null){
vErrors = [err13];
}
else {
vErrors.push(err13);
}
errors++;
}
if(!pattern29.test(data5)){
const err14 = {instancePath:instancePath+"/outputs/" + i0,schemaPath:"#/properties/outputs/items/pattern",keyword:"pattern",params:{pattern: "^[^\\u0000-\\u001f]+$"},message:"must match pattern \""+"^[^\\u0000-\\u001f]+$"+"\""};
if(vErrors === null){
vErrors = [err14];
}
else {
vErrors.push(err14);
}
errors++;
}
}
else {
const err15 = {instancePath:instancePath+"/outputs/" + i0,schemaPath:"#/properties/outputs/items/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err15];
}
else {
vErrors.push(err15);
}
errors++;
}
}
let i1 = data4.length;
let j0;
if(i1 > 1){
const indices0 = {};
for(;i1--;){
let item0 = data4[i1];
if(typeof item0 !== "string"){
continue;
}
if(typeof indices0[item0] == "number"){
j0 = indices0[item0];
const err16 = {instancePath:instancePath+"/outputs",schemaPath:"#/properties/outputs/uniqueItems",keyword:"uniqueItems",params:{i: i1, j: j0},message:"must NOT have duplicate items (items ## "+j0+" and "+i1+" are identical)"};
if(vErrors === null){
vErrors = [err16];
}
else {
vErrors.push(err16);
}
errors++;
break;
}
indices0[item0] = i1;
}
}
}
else {
const err17 = {instancePath:instancePath+"/outputs",schemaPath:"#/properties/outputs/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err17];
}
else {
vErrors.push(err17);
}
errors++;
}
}
if(data.graph !== undefined){
let data6 = data.graph;
const _errs16 = errors;
let valid5 = true;
const _errs17 = errors;
if(data6 && typeof data6 == "object" && !Array.isArray(data6)){
let missing0;
if((data6.reader === undefined) && (missing0 = "reader")){
const err18 = {};
if(vErrors === null){
vErrors = [err18];
}
else {
vErrors.push(err18);
}
errors++;
}
}
var _valid0 = _errs17 === errors;
errors = _errs16;
if(vErrors !== null){
if(_errs16){
vErrors.length = _errs16;
}
else {
vErrors = null;
}
}
let ifClause0;
if(_valid0){
const _errs18 = errors;
const _errs19 = errors;
const _errs20 = errors;
if(data6 && typeof data6 == "object" && !Array.isArray(data6)){
let missing1;
if((data6.lexicon === undefined) && (missing1 = "lexicon")){
const err19 = {};
if(vErrors === null){
vErrors = [err19];
}
else {
vErrors.push(err19);
}
errors++;
}
}
var valid6 = _errs20 === errors;
if(valid6){
const err20 = {instancePath:instancePath+"/graph",schemaPath:"#/$defs/graph/then/not",keyword:"not",params:{},message:"must NOT be valid"};
if(vErrors === null){
vErrors = [err20];
}
else {
vErrors.push(err20);
}
errors++;
}
else {
errors = _errs19;
if(vErrors !== null){
if(_errs19){
vErrors.length = _errs19;
}
else {
vErrors = null;
}
}
}
var _valid0 = _errs18 === errors;
valid5 = _valid0;
ifClause0 = "then";
}
else {
const _errs21 = errors;
if(data6 && typeof data6 == "object" && !Array.isArray(data6)){
if(data6.lexicon === undefined){
const err21 = {instancePath:instancePath+"/graph",schemaPath:"#/$defs/graph/else/required",keyword:"required",params:{missingProperty: "lexicon"},message:"must have required property '"+"lexicon"+"'"};
if(vErrors === null){
vErrors = [err21];
}
else {
vErrors.push(err21);
}
errors++;
}
if(data6.config === undefined){
const err22 = {instancePath:instancePath+"/graph",schemaPath:"#/$defs/graph/else/required",keyword:"required",params:{missingProperty: "config"},message:"must have required property '"+"config"+"'"};
if(vErrors === null){
vErrors = [err22];
}
else {
vErrors.push(err22);
}
errors++;
}
}
var _valid0 = _errs21 === errors;
valid5 = _valid0;
if(valid5){
var props0 = {};
props0.lexicon = true;
props0.config = true;
props0.reader = true;
}
ifClause0 = "else";
}
if(!valid5){
const err23 = {instancePath:instancePath+"/graph",schemaPath:"#/$defs/graph/if",keyword:"if",params:{failingKeyword: ifClause0},message:"must match \""+ifClause0+"\" schema"};
if(vErrors === null){
vErrors = [err23];
}
else {
vErrors.push(err23);
}
errors++;
}
if(data6 && typeof data6 == "object" && !Array.isArray(data6)){
for(const key1 in data6){
if(!((((key1 === "lexicon") || (key1 === "reader")) || (key1 === "config")) || (pattern4.test(key1)))){
const err24 = {instancePath:instancePath+"/graph",schemaPath:"#/$defs/graph/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key1},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err24];
}
else {
vErrors.push(err24);
}
errors++;
}
}
if(data6.lexicon !== undefined){
let data7 = data6.lexicon;
if(typeof data7 === "string"){
if(!pattern16.test(data7)){
const err25 = {instancePath:instancePath+"/graph/lexicon",schemaPath:"#/$defs/graph/properties/lexicon/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err25];
}
else {
vErrors.push(err25);
}
errors++;
}
}
else {
const err26 = {instancePath:instancePath+"/graph/lexicon",schemaPath:"#/$defs/graph/properties/lexicon/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err26];
}
else {
vErrors.push(err26);
}
errors++;
}
}
if(data6.reader !== undefined){
let data8 = data6.reader;
if(typeof data8 === "string"){
if(!pattern188.test(data8)){
const err27 = {instancePath:instancePath+"/graph/reader",schemaPath:"#/$defs/graph/properties/reader/pattern",keyword:"pattern",params:{pattern: "^(?!/)(?!.*\\.\\.)(?!.*\\\\)[^\\u0000-\\u001f]+$"},message:"must match pattern \""+"^(?!/)(?!.*\\.\\.)(?!.*\\\\)[^\\u0000-\\u001f]+$"+"\""};
if(vErrors === null){
vErrors = [err27];
}
else {
vErrors.push(err27);
}
errors++;
}
}
else {
const err28 = {instancePath:instancePath+"/graph/reader",schemaPath:"#/$defs/graph/properties/reader/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err28];
}
else {
vErrors.push(err28);
}
errors++;
}
}
if(data6.config !== undefined){
let data9 = data6.config;
if(!(data9 && typeof data9 == "object" && !Array.isArray(data9))){
const err29 = {instancePath:instancePath+"/graph/config",schemaPath:"#/$defs/graph/properties/config/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err29];
}
else {
vErrors.push(err29);
}
errors++;
}
}
}
else {
const err30 = {instancePath:instancePath+"/graph",schemaPath:"#/$defs/graph/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err30];
}
else {
vErrors.push(err30);
}
errors++;
}
}
if(data.drift !== undefined){
let data10 = data.drift;
if(data10 && typeof data10 == "object" && !Array.isArray(data10)){
if(data10.reader === undefined){
const err31 = {instancePath:instancePath+"/drift",schemaPath:"#/$defs/drift/required",keyword:"required",params:{missingProperty: "reader"},message:"must have required property '"+"reader"+"'"};
if(vErrors === null){
vErrors = [err31];
}
else {
vErrors.push(err31);
}
errors++;
}
for(const key2 in data10){
if(!(((key2 === "reader") || (key2 === "config")) || (pattern4.test(key2)))){
const err32 = {instancePath:instancePath+"/drift",schemaPath:"#/$defs/drift/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key2},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err32];
}
else {
vErrors.push(err32);
}
errors++;
}
}
if(data10.reader !== undefined){
let data11 = data10.reader;
if(typeof data11 === "string"){
if(!pattern188.test(data11)){
const err33 = {instancePath:instancePath+"/drift/reader",schemaPath:"#/$defs/drift/properties/reader/pattern",keyword:"pattern",params:{pattern: "^(?!/)(?!.*\\.\\.)(?!.*\\\\)[^\\u0000-\\u001f]+$"},message:"must match pattern \""+"^(?!/)(?!.*\\.\\.)(?!.*\\\\)[^\\u0000-\\u001f]+$"+"\""};
if(vErrors === null){
vErrors = [err33];
}
else {
vErrors.push(err33);
}
errors++;
}
}
else {
const err34 = {instancePath:instancePath+"/drift/reader",schemaPath:"#/$defs/drift/properties/reader/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err34];
}
else {
vErrors.push(err34);
}
errors++;
}
}
if(data10.config !== undefined){
let data12 = data10.config;
if(!(data12 && typeof data12 == "object" && !Array.isArray(data12))){
const err35 = {instancePath:instancePath+"/drift/config",schemaPath:"#/$defs/drift/properties/config/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err35];
}
else {
vErrors.push(err35);
}
errors++;
}
}
}
else {
const err36 = {instancePath:instancePath+"/drift",schemaPath:"#/$defs/drift/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err36];
}
else {
vErrors.push(err36);
}
errors++;
}
}
if(data.fields !== undefined){
if(!(validate83(data.fields, {instancePath:instancePath+"/fields",parentData:data,parentDataProperty:"fields",rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate83.errors : vErrors.concat(validate83.errors);
errors = vErrors.length;
}
}
if(data.reader !== undefined){
let data14 = data.reader;
if(typeof data14 === "string"){
if(!pattern16.test(data14)){
const err37 = {instancePath:instancePath+"/reader",schemaPath:"#/properties/reader/pattern",keyword:"pattern",params:{pattern: "^[a-z][a-z0-9-]{0,39}$"},message:"must match pattern \""+"^[a-z][a-z0-9-]{0,39}$"+"\""};
if(vErrors === null){
vErrors = [err37];
}
else {
vErrors.push(err37);
}
errors++;
}
}
else {
const err38 = {instancePath:instancePath+"/reader",schemaPath:"#/properties/reader/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err38];
}
else {
vErrors.push(err38);
}
errors++;
}
}
if(data.memberFile !== undefined){
let data15 = data.memberFile;
if(data15 && typeof data15 == "object" && !Array.isArray(data15)){
if(data15.path === undefined){
const err39 = {instancePath:instancePath+"/memberFile",schemaPath:"#/$defs/memberFile/required",keyword:"required",params:{missingProperty: "path"},message:"must have required property '"+"path"+"'"};
if(vErrors === null){
vErrors = [err39];
}
else {
vErrors.push(err39);
}
errors++;
}
if(data15.schema === undefined){
const err40 = {instancePath:instancePath+"/memberFile",schemaPath:"#/$defs/memberFile/required",keyword:"required",params:{missingProperty: "schema"},message:"must have required property '"+"schema"+"'"};
if(vErrors === null){
vErrors = [err40];
}
else {
vErrors.push(err40);
}
errors++;
}
for(const key3 in data15){
if(!(((key3 === "path") || (key3 === "schema")) || (pattern4.test(key3)))){
const err41 = {instancePath:instancePath+"/memberFile",schemaPath:"#/$defs/memberFile/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key3},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err41];
}
else {
vErrors.push(err41);
}
errors++;
}
}
if(data15.path !== undefined){
let data16 = data15.path;
if(typeof data16 === "string"){
if(!pattern195.test(data16)){
const err42 = {instancePath:instancePath+"/memberFile/path",schemaPath:"#/$defs/memberFile/properties/path/pattern",keyword:"pattern",params:{pattern: "^(?!/)(?!.*(^|/)\\.\\.?(/|$))[^\\\\]+$"},message:"must match pattern \""+"^(?!/)(?!.*(^|/)\\.\\.?(/|$))[^\\\\]+$"+"\""};
if(vErrors === null){
vErrors = [err42];
}
else {
vErrors.push(err42);
}
errors++;
}
}
else {
const err43 = {instancePath:instancePath+"/memberFile/path",schemaPath:"#/$defs/memberFile/properties/path/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err43];
}
else {
vErrors.push(err43);
}
errors++;
}
}
if(data15.schema !== undefined){
let data17 = data15.schema;
if(typeof data17 === "string"){
if(!pattern196.test(data17)){
const err44 = {instancePath:instancePath+"/memberFile/schema",schemaPath:"#/$defs/memberFile/properties/schema/pattern",keyword:"pattern",params:{pattern: "^(?!/)(?!.*(^|/)\\.\\.?(/|$))[^\\\\]+\\.json$"},message:"must match pattern \""+"^(?!/)(?!.*(^|/)\\.\\.?(/|$))[^\\\\]+\\.json$"+"\""};
if(vErrors === null){
vErrors = [err44];
}
else {
vErrors.push(err44);
}
errors++;
}
}
else {
const err45 = {instancePath:instancePath+"/memberFile/schema",schemaPath:"#/$defs/memberFile/properties/schema/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err45];
}
else {
vErrors.push(err45);
}
errors++;
}
}
}
else {
const err46 = {instancePath:instancePath+"/memberFile",schemaPath:"#/$defs/memberFile/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err46];
}
else {
vErrors.push(err46);
}
errors++;
}
}
}
else {
const err47 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err47];
}
else {
vErrors.push(err47);
}
errors++;
}
validate80.errors = vErrors;
return errors === 0;
}
validate80.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};


function validate79(data, {instancePath="", parentData, parentDataProperty, rootData=data, dynamicAnchors={}}={}){
/*# sourceURL="https://intentius.io/chant/schemas/workspace/kinds/v1/workspace-kinds.schema.json" */;
let vErrors = null;
let errors = 0;
const evaluated0 = validate79.evaluated;
if(evaluated0.dynamicProps){
evaluated0.props = undefined;
}
if(evaluated0.dynamicItems){
evaluated0.items = undefined;
}
if(data && typeof data == "object" && !Array.isArray(data)){
if(data.schema === undefined){
const err0 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "schema"},message:"must have required property '"+"schema"+"'"};
if(vErrors === null){
vErrors = [err0];
}
else {
vErrors.push(err0);
}
errors++;
}
if(data.kinds === undefined){
const err1 = {instancePath,schemaPath:"#/required",keyword:"required",params:{missingProperty: "kinds"},message:"must have required property '"+"kinds"+"'"};
if(vErrors === null){
vErrors = [err1];
}
else {
vErrors.push(err1);
}
errors++;
}
for(const key0 in data){
if(!(((((key0 === "$schema") || (key0 === "$comment")) || (key0 === "schema")) || (key0 === "kinds")) || (pattern4.test(key0)))){
const err2 = {instancePath,schemaPath:"#/additionalProperties",keyword:"additionalProperties",params:{additionalProperty: key0},message:"must NOT have additional properties"};
if(vErrors === null){
vErrors = [err2];
}
else {
vErrors.push(err2);
}
errors++;
}
}
if(data.$schema !== undefined){
if(typeof data.$schema !== "string"){
const err3 = {instancePath:instancePath+"/$schema",schemaPath:"#/properties/%24schema/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err3];
}
else {
vErrors.push(err3);
}
errors++;
}
}
if(data.$comment !== undefined){
if(typeof data.$comment !== "string"){
const err4 = {instancePath:instancePath+"/$comment",schemaPath:"#/properties/%24comment/type",keyword:"type",params:{type: "string"},message:"must be string"};
if(vErrors === null){
vErrors = [err4];
}
else {
vErrors.push(err4);
}
errors++;
}
}
if(data.schema !== undefined){
if(1 !== data.schema){
const err5 = {instancePath:instancePath+"/schema",schemaPath:"#/properties/schema/const",keyword:"const",params:{allowedValue: 1},message:"must be equal to constant"};
if(vErrors === null){
vErrors = [err5];
}
else {
vErrors.push(err5);
}
errors++;
}
}
if(data.kinds !== undefined){
let data3 = data.kinds;
if(Array.isArray(data3)){
if(data3.length < 1){
const err6 = {instancePath:instancePath+"/kinds",schemaPath:"#/properties/kinds/minItems",keyword:"minItems",params:{limit: 1},message:"must NOT have fewer than 1 items"};
if(vErrors === null){
vErrors = [err6];
}
else {
vErrors.push(err6);
}
errors++;
}
const len0 = data3.length;
for(let i0=0; i0<len0; i0++){
if(!(validate80(data3[i0], {instancePath:instancePath+"/kinds/" + i0,parentData:data3,parentDataProperty:i0,rootData,dynamicAnchors}))){
vErrors = vErrors === null ? validate80.errors : vErrors.concat(validate80.errors);
errors = vErrors.length;
}
}
}
else {
const err7 = {instancePath:instancePath+"/kinds",schemaPath:"#/properties/kinds/type",keyword:"type",params:{type: "array"},message:"must be array"};
if(vErrors === null){
vErrors = [err7];
}
else {
vErrors.push(err7);
}
errors++;
}
}
}
else {
const err8 = {instancePath,schemaPath:"#/type",keyword:"type",params:{type: "object"},message:"must be object"};
if(vErrors === null){
vErrors = [err8];
}
else {
vErrors.push(err8);
}
errors++;
}
validate79.errors = vErrors;
return errors === 0;
}
validate79.evaluated = {"props":true,"dynamicProps":false,"dynamicItems":false};
