/**
 * src/types.ts
 * Strict TypeScript domain contracts for TensorMesh Studio.
 */

export type SubnetNetuid = 4 | 13 | 22 | 60 | 62 | 64;

export type StageKind =
  | "search"
  | "data"
  | "security"
  | "code"
  | "inference"
  | "verify";

export type ExecutionMode = "live-readonly" | "byok" | "deterministic-sim";

export type CircuitState = "closed" | "open" | "half-open";

export type FaultKind = "timeout" | "http-503" | "rate-limit" | "malformed";

export interface FinneySubnetTelemetry {
  netuid: SubnetNetuid;
  name: string;
  rawName: string;
  symbol: string;
  ownerHotkeyHex: string;
  ownerColdkeyHex: string;
  tempo: number;
  lastStep: number;
  blocksSinceLastStep: number;
  taoIn: number;
  alphaIn: number;
  alphaOut: number;
  spotPriceTao: number;
  movingPriceTao: number;
  taoInEmissionPerBlock: number;
  alphaInEmissionPerBlock: number;
  alphaOutEmissionPerBlock: number;
  pendingAlphaEmission: number;
  subnetVolumeTao: number;
  networkRegisteredAt: number;
  github: string;
  url: string;
  description: string;
  role: string;
  stageKind: StageKind;
  verifiedLive: boolean;
}

export interface FinneySnapshot {
  schema: string;
  verifiedAt: string;
  rpcEndpoint: string;
  evmEndpoint: string;
  chain: string;
  nodeVersion: string;
  evmChainId: number;
  evmBlockNumber: number;
  substrateBlockNumber: number;
  parentHash: string;
  stateRoot: string;
  probeLatencyMs: number;
  runtimeCall: string;
  payloadBytes: number;
  payloadSha256: string;
  exactScaleMatch: boolean;
  totalActiveSubnets: number;
  totalTaoInAllPools: number;
  integratedNetuids: SubnetNetuid[];
  integratedSubnets: FinneySubnetTelemetry[];
}

export interface AdapterRequest {
  workflowId: string;
  nodeId: string;
  stageKind: StageKind;
  query: string;
  upstreamOutputs: Record<string, unknown>;
  timeoutMs: number;
  mode: ExecutionMode;
  apiKey?: string;
}

export interface AdapterResponse {
  netuid: SubnetNetuid;
  subnetName: string;
  mode: ExecutionMode;
  simulatedInference: boolean;
  latencyMs: number;
  estimatedCostUsd: number;
  tokensUsed: number;
  confidence: number;
  summary: string;
  data: Record<string, unknown>;
}

export interface SubnetAdapter {
  readonly netuid: SubnetNetuid;
  readonly name: string;
  readonly role: string;
  readonly stageKind: StageKind;
  readonly fallbackNetuids: readonly SubnetNetuid[];
  readonly baseLatencyMs: number;
  readonly unitCostUsd: number;
  readonly byokEnvVar: string;
  readonly docsUrl: string;
  execute(req: AdapterRequest): Promise<AdapterResponse>;
}

export interface DagNodeSpec {
  id: string;
  label: string;
  primaryNetuid: SubnetNetuid;
  fallbackNetuids: readonly SubnetNetuid[];
  stageKind: StageKind;
  dependsOn: readonly string[];
  maxLatencyMs: number;
  maxCostUsd: number;
  promptTemplate: string;
}

export interface WorkflowSpec {
  id: "defi-diligence" | "contract-patch" | "incident-memo";
  title: string;
  subtitle: string;
  defaultQuery: string;
  budgetCapUsd: number;
  slaLatencyMs: number;
  nodes: readonly DagNodeSpec[];
}

export interface NodeHealth {
  netuid: SubnetNetuid;
  state: CircuitState;
  consecutiveFailures: number;
  totalCalls: number;
  totalFailures: number;
  emaLatencyMs: number;
  openedAtMs: number | null;
  lastError: string | null;
  lastSuccessAtMs: number | null;
}

export interface HopAttempt {
  netuid: SubnetNetuid;
  subnetName: string;
  ok: boolean;
  latencyMs: number;
  error?: string;
  faultInjected?: FaultKind;
  isFallback: boolean;
  score: number;
}

export interface HopTrace {
  nodeId: string;
  label: string;
  stageKind: StageKind;
  dependsOn: readonly string[];
  primaryNetuid: SubnetNetuid;
  executedNetuid: SubnetNetuid;
  executedSubnetName: string;
  usedFallback: boolean;
  mode: ExecutionMode;
  simulatedInference: boolean;
  latencyMs: number;
  estimatedCostUsd: number;
  tokensUsed: number;
  confidence: number;
  summary: string;
  attempts: HopAttempt[];
  outputHash: string;
}

export interface TraceReceipt {
  traceId: string;
  schema: "tensormesh.trace/v1";
  workflowId: WorkflowSpec["id"];
  workflowTitle: string;
  query: string;
  mode: ExecutionMode;
  startedAt: string;
  finishedAt: string;
  finneyBlockNumber: number;
  finneyPayloadSha256: string;
  uniqueSubnetsUsed: SubnetNetuid[];
  uniqueSubnetCount: number;
  qualifiesFivePlusBonus: boolean;
  fallbackCount: number;
  totalLatencyMs: number;
  criticalPathLatencyMs: number;
  totalCostUsd: number;
  budgetCapUsd: number;
  withinBudget: boolean;
  withinSla: boolean;
  status: "succeeded" | "degraded-succeeded" | "failed";
  hops: HopTrace[];
  receiptSha256: string;
  finalReport: Record<string, unknown>;
}
