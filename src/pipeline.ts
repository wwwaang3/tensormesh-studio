/**
 * src/pipeline.ts
 * DAG topological scheduler + 3 end-to-end Bittensor multi-subnet workflows
 * orchestrating 5–6 real Bittensor subnets per run (Track 3 "+10 bonus" criterion).
 */
import crypto from "node:crypto";
import {
  isDangerousKey,
  isPlainObject,
  sanitizeControlChars,
  sha256Hex,
} from "./adapters/base.ts";
import { TensorMeshRouter } from "./router.ts";
import type { BudgetLedger } from "./router.ts";
import type {
  DagNodeSpec,
  ExecutionMode,
  FinneySnapshot,
  HopTrace,
  SubnetNetuid,
  TraceReceipt,
  WorkflowSpec,
} from "./types.ts";

const MAX_DAG_NODES = 64;
const MAX_DAG_DEPTH = 32;
const MAX_QUERY_LENGTH = 4096;
const VALID_MODES: readonly ExecutionMode[] = ["live-readonly", "byok", "deterministic-sim"];

export const WORKFLOWS: readonly WorkflowSpec[] = [
  {
    id: "defi-diligence",
    title: "DeFi Due-Diligence Brief",
    subtitle: "6-subnet parallel research, exploit scan, repo audit, synthesis & TVM cross-verification",
    defaultQuery: "Evaluate lending vault upgrade security, governance risk, and liquidity health",
    budgetCapUsd: 0.04,
    slaLatencyMs: 2800,
    nodes: [
      {
        id: "web-search",
        label: "Web & Docs Search",
        primaryNetuid: 22,
        fallbackNetuids: [13, 64],
        stageKind: "search",
        dependsOn: [],
        maxLatencyMs: 1200,
        maxCostUsd: 0.01,
        promptTemplate: "Fetch primary protocol docs, governance votes, and audit disclosures.",
      },
      {
        id: "social-corpus",
        label: "Social Corpus Index",
        primaryNetuid: 13,
        fallbackNetuids: [22, 4],
        stageKind: "data",
        dependsOn: [],
        maxLatencyMs: 1200,
        maxCostUsd: 0.01,
        promptTemplate: "Aggregate developer & social sentiment burst signals across X, GitHub, Reddit.",
      },
      {
        id: "exploit-scan",
        label: "Security Exploit Scan",
        primaryNetuid: 60,
        fallbackNetuids: [62, 4],
        stageKind: "security",
        dependsOn: ["web-search"],
        maxLatencyMs: 1500,
        maxCostUsd: 0.012,
        promptTemplate: "Screen smart-contract surface and fallback paths against known exploit vectors.",
      },
      {
        id: "repo-review",
        label: "Code Quality Review",
        primaryNetuid: 62,
        fallbackNetuids: [60, 64],
        stageKind: "code",
        dependsOn: ["web-search", "social-corpus"],
        maxLatencyMs: 1600,
        maxCostUsd: 0.012,
        promptTemplate: "Review repository commit velocity, test depth, and remediation patch quality.",
      },
      {
        id: "llm-synthesis",
        label: "Structured Synthesis",
        primaryNetuid: 64,
        fallbackNetuids: [4, 62],
        stageKind: "inference",
        dependsOn: ["exploit-scan", "repo-review", "social-corpus"],
        maxLatencyMs: 1500,
        maxCostUsd: 0.01,
        promptTemplate: "Merge all upstream evidence into a structured institutional risk brief.",
      },
      {
        id: "tvm-verify",
        label: "Confidential Cross-Verify",
        primaryNetuid: 4,
        fallbackNetuids: [64, 60],
        stageKind: "verify",
        dependsOn: ["llm-synthesis", "exploit-scan"],
        maxLatencyMs: 1400,
        maxCostUsd: 0.01,
        promptTemplate: "Verify citations, schema integrity, and flag any unsupported claims.",
      },
    ],
  },
  {
    id: "contract-patch",
    title: "Smart-Contract Patch & Review",
    subtitle: "5-subnet advisory lookup, exploit audit, patch generation, summary & TEE verification",
    defaultQuery: "Harden ERC-4626 vault redeem path against rounding-inflation edge cases",
    budgetCapUsd: 0.035,
    slaLatencyMs: 2600,
    nodes: [
      {
        id: "advisory-lookup",
        label: "Advisory & CVE Lookup",
        primaryNetuid: 22,
        fallbackNetuids: [13, 64],
        stageKind: "search",
        dependsOn: [],
        maxLatencyMs: 1200,
        maxCostUsd: 0.01,
        promptTemplate: "Pull reference ERC-4626 inflation-attack mitigations and post-mortems.",
      },
      {
        id: "static-audit",
        label: "Exploit Pattern Audit",
        primaryNetuid: 60,
        fallbackNetuids: [62, 4],
        stageKind: "security",
        dependsOn: ["advisory-lookup"],
        maxLatencyMs: 1500,
        maxCostUsd: 0.012,
        promptTemplate: "Locate rounding, virtual-shares, or access-control vulnerabilities.",
      },
      {
        id: "patch-agent",
        label: "Minimal Patch Agent",
        primaryNetuid: 62,
        fallbackNetuids: [60, 64],
        stageKind: "code",
        dependsOn: ["static-audit"],
        maxLatencyMs: 1600,
        maxCostUsd: 0.012,
        promptTemplate: "Produce surgical remediation patch and regression test outline.",
      },
      {
        id: "audit-memo",
        label: "Developer Audit Memo",
        primaryNetuid: 64,
        fallbackNetuids: [4, 62],
        stageKind: "inference",
        dependsOn: ["patch-agent", "advisory-lookup"],
        maxLatencyMs: 1500,
        maxCostUsd: 0.01,
        promptTemplate: "Write concise changelog, risk delta, and rollout checklist.",
      },
      {
        id: "diff-attest",
        label: "Diff Consistency Verify",
        primaryNetuid: 4,
        fallbackNetuids: [64, 60],
        stageKind: "verify",
        dependsOn: ["patch-agent", "audit-memo"],
        maxLatencyMs: 1400,
        maxCostUsd: 0.01,
        promptTemplate: "Check patch invariants against audit findings in confidential compute.",
      },
    ],
  },
  {
    id: "incident-memo",
    title: "Incident Triage & Root-Cause Memo",
    subtitle: "6-subnet burst telemetry, corroboration, triage, repro harness, TVM verify & executive memo",
    defaultQuery: "Triage abnormal bridge relay latency spike reported across developer channels",
    budgetCapUsd: 0.04,
    slaLatencyMs: 2800,
    nodes: [
      {
        id: "burst-ingest",
        label: "Live Burst Telemetry",
        primaryNetuid: 13,
        fallbackNetuids: [22, 4],
        stageKind: "data",
        dependsOn: [],
        maxLatencyMs: 1200,
        maxCostUsd: 0.01,
        promptTemplate: "Cluster anomalous social & GitHub issue reports over the last 30 minutes.",
      },
      {
        id: "corroborate",
        label: "Primary Source Check",
        primaryNetuid: 22,
        fallbackNetuids: [13, 64],
        stageKind: "search",
        dependsOn: [],
        maxLatencyMs: 1200,
        maxCostUsd: 0.01,
        promptTemplate: "Cross-check status pages, validator notices, and public RPC bulletins.",
      },
      {
        id: "threat-triage",
        label: "Exploitability Triage",
        primaryNetuid: 60,
        fallbackNetuids: [62, 4],
        stageKind: "security",
        dependsOn: ["burst-ingest", "corroborate"],
        maxLatencyMs: 1500,
        maxCostUsd: 0.012,
        promptTemplate: "Classify whether anomaly reflects outage, misconfig, or active exploit.",
      },
      {
        id: "repro-sketch",
        label: "Repro Harness Sketch",
        primaryNetuid: 62,
        fallbackNetuids: [60, 64],
        stageKind: "code",
        dependsOn: ["threat-triage"],
        maxLatencyMs: 1600,
        maxCostUsd: 0.012,
        promptTemplate: "Generate deterministic reproduction command and rollback guard snippet.",
      },
      {
        id: "verify-facts",
        label: "Fact-Check Attestation",
        primaryNetuid: 4,
        fallbackNetuids: [64, 60],
        stageKind: "verify",
        dependsOn: ["threat-triage", "repro-sketch"],
        maxLatencyMs: 1400,
        maxCostUsd: 0.01,
        promptTemplate: "Ensure timeline, metrics, and mitigation claims reconcile consistently.",
      },
      {
        id: "exec-memo",
        label: "Executive Status Memo",
        primaryNetuid: 64,
        fallbackNetuids: [4, 62],
        stageKind: "inference",
        dependsOn: ["verify-facts", "burst-ingest", "corroborate"],
        maxLatencyMs: 1500,
        maxCostUsd: 0.01,
        promptTemplate: "Publish structured post-mortem memo with SLA impact and next actions.",
      },
    ],
  },
];

export function getWorkflow(id: WorkflowSpec["id"]): WorkflowSpec {
  if (typeof id !== "string") throw new Error(`Unknown workflow id: ${String(id)}`);
  const wf = WORKFLOWS.find((w) => w.id === id);
  if (!wf) throw new Error(`Unknown workflow id: ${id}`);
  return wf;
}

/**
 * Computes topological execution waves (parallel batches) and strictly rejects
 * empty graphs, duplicate/unsafe node IDs, oversized graphs, self-deps,
 * missing dependencies, excessive depth, and cycles.
 */
export function buildTopologicalWaves(workflow: WorkflowSpec): string[][] {
  if (!workflow || !Array.isArray(workflow.nodes) || workflow.nodes.length === 0) {
    throw new Error(`Workflow DAG "${workflow?.id ?? "unknown"}" must contain at least one node`);
  }
  if (workflow.nodes.length > MAX_DAG_NODES) {
    throw new Error(
      `Workflow DAG "${workflow.id}" exceeds maximum node limit (${workflow.nodes.length} > ${MAX_DAG_NODES})`
    );
  }

  const nodeMap = new Map<string, DagNodeSpec>();
  for (const n of workflow.nodes) {
    if (typeof n.id !== "string" || n.id.trim().length === 0) {
      throw new Error(`Workflow DAG "${workflow.id}" contains an empty node id`);
    }
    if (isDangerousKey(n.id)) {
      throw new Error(`Workflow DAG "${workflow.id}" uses forbidden node id "${n.id}"`);
    }
    if (nodeMap.has(n.id)) {
      throw new Error(`Duplicate node id "${n.id}" in workflow DAG "${workflow.id}"`);
    }
    if (!Array.isArray(n.dependsOn)) {
      throw new Error(`DAG node "${n.id}" dependsOn must be an array`);
    }
    if (!Number.isFinite(n.maxCostUsd) || n.maxCostUsd < 0) {
      throw new Error(`DAG node "${n.id}" maxCostUsd must be finite and >= 0`);
    }
    if (!Number.isFinite(n.maxLatencyMs) || n.maxLatencyMs <= 0) {
      throw new Error(`DAG node "${n.id}" maxLatencyMs must be finite and > 0`);
    }
    nodeMap.set(n.id, n);
  }

  for (const n of workflow.nodes) {
    for (const dep of n.dependsOn) {
      if (typeof dep !== "string" || isDangerousKey(dep)) {
        throw new Error(`DAG node "${n.id}" references invalid dependency "${String(dep)}"`);
      }
      if (dep === n.id) {
        throw new Error(`Cycle detected in workflow DAG "${workflow.id}": self-dependency on "${n.id}"`);
      }
      if (!nodeMap.has(dep)) {
        throw new Error(`DAG node "${n.id}" references missing dependency "${dep}"`);
      }
    }
  }

  const remaining = new Set(workflow.nodes.map((n) => n.id));
  const done = new Set<string>();
  const waves: string[][] = [];

  while (remaining.size > 0) {
    const ready = [...remaining].filter((id) =>
      nodeMap.get(id)!.dependsOn.every((d) => done.has(d))
    );
    if (ready.length === 0) {
      throw new Error(`Cycle detected in workflow DAG "${workflow.id}"`);
    }
    waves.push(ready);
    if (waves.length > MAX_DAG_DEPTH) {
      throw new Error(
        `Workflow DAG "${workflow.id}" exceeds maximum topological depth (${MAX_DAG_DEPTH})`
      );
    }
    for (const id of ready) {
      remaining.delete(id);
      done.add(id);
    }
  }
  return waves;
}

export function computeReceiptHash(receipt: Omit<TraceReceipt, "receiptSha256">): string {
  return sha256Hex(receipt);
}

export function verifyReceiptIntegrity(receipt: TraceReceipt): boolean {
  if (!isPlainObject(receipt)) return false;
  const rawHash = receipt.receiptSha256;
  if (typeof rawHash !== "string" || !/^[0-9a-f]{64}$/.test(rawHash)) return false;
  try {
    const { receiptSha256: _ignored, ...rest } = receipt;
    const computed = computeReceiptHash(rest as Omit<TraceReceipt, "receiptSha256">);
    return crypto.timingSafeEqual(Buffer.from(computed, "hex"), Buffer.from(rawHash, "hex"));
  } catch {
    return false;
  }
}

export async function runWorkflow(params: {
  workflow: WorkflowSpec;
  router: TensorMeshRouter;
  snapshot: FinneySnapshot;
  query?: string;
  mode?: ExecutionMode;
}): Promise<TraceReceipt> {
  const { workflow, router, snapshot } = params;
  if (!Number.isFinite(workflow.budgetCapUsd) || workflow.budgetCapUsd < 0) {
    throw new RangeError(`Workflow budgetCapUsd must be finite and >= 0`);
  }
  if (!Number.isFinite(workflow.slaLatencyMs) || workflow.slaLatencyMs < 0) {
    throw new RangeError(`Workflow slaLatencyMs must be finite and >= 0`);
  }
  if (params.query !== undefined && typeof params.query !== "string") {
    throw new TypeError("Workflow query must be a string");
  }
  const rawTrimmed = (params.query ?? "").trim();
  if (rawTrimmed.length > MAX_QUERY_LENGTH) {
    throw new RangeError(`Workflow query exceeds maximum length (${MAX_QUERY_LENGTH})`);
  }
  const query = sanitizeControlChars(rawTrimmed, MAX_QUERY_LENGTH) || workflow.defaultQuery;
  const mode: ExecutionMode = params.mode ?? "live-readonly";
  if (!VALID_MODES.includes(mode)) {
    throw new RangeError(`Unsupported execution mode "${String(mode)}"`);
  }
  const startedAt = new Date().toISOString();

  const waves = buildTopologicalWaves(workflow);
  const nodeMap = new Map(workflow.nodes.map((n) => [n.id, n]));
  const outputs = new Map<string, Record<string, unknown>>();
  const hopsById = new Map<string, HopTrace>();
  const orderedHops: HopTrace[] = [];

  let spentUsd = 0;
  let criticalPathLatencyMs = 0;

  for (const wave of waves) {
    const budgetLedger: BudgetLedger = { committedUsd: spentUsd };
    const waveResults = await Promise.all(
      wave.map(async (nodeId) => {
        const node = nodeMap.get(nodeId)!;
        const upstreamOutputs: Record<string, unknown> = {};
        for (const dep of node.dependsOn) {
          Object.defineProperty(upstreamOutputs, dep, {
            value: outputs.get(dep) ?? {},
            enumerable: true,
            configurable: true,
            writable: true,
          });
        }
        const routed = await router.executeHop({
          workflowId: workflow.id,
          node,
          query,
          upstreamOutputs,
          mode,
          spentUsdSoFar: spentUsd,
          workflowBudgetUsd: workflow.budgetCapUsd,
          budgetLedger,
        });
        return { node, routed };
      })
    );

    let waveMaxLatency = 0;
    for (const { node, routed } of waveResults) {
      const r = routed.response;
      spentUsd = Number((spentUsd + r.estimatedCostUsd).toFixed(6));
      waveMaxLatency = Math.max(waveMaxLatency, r.latencyMs);
      outputs.set(node.id, r.data);

      const hop: HopTrace = {
        nodeId: node.id,
        label: node.label,
        stageKind: node.stageKind,
        dependsOn: node.dependsOn,
        primaryNetuid: node.primaryNetuid,
        executedNetuid: r.netuid,
        executedSubnetName: r.subnetName,
        usedFallback: routed.usedFallback,
        mode: r.mode,
        simulatedInference: r.simulatedInference,
        latencyMs: r.latencyMs,
        estimatedCostUsd: r.estimatedCostUsd,
        tokensUsed: r.tokensUsed,
        confidence: r.confidence,
        summary: r.summary,
        attempts: routed.attempts,
        outputHash: sha256Hex(r.data),
      };
      hopsById.set(node.id, hop);
      orderedHops.push(hop);
    }
    criticalPathLatencyMs += waveMaxLatency;
  }

  const totalLatencyMs = orderedHops.reduce((acc, h) => acc + h.latencyMs, 0);
  const uniqueSubnetsUsed = [
    ...new Set(orderedHops.map((h) => h.executedNetuid)),
  ].sort((a, b) => a - b) as SubnetNetuid[];
  const fallbackCount = orderedHops.filter((h) => h.usedFallback).length;
  const withinBudget = spentUsd <= workflow.budgetCapUsd + 1e-9;
  const withinSla = criticalPathLatencyMs <= workflow.slaLatencyMs;
  const finishedAt = new Date().toISOString();

  const traceSeed = `${workflow.id}:${query}:${snapshot.substrateBlockNumber}:${orderedHops.map((h) => h.outputHash).join(",")}`;
  const traceId = "tm-" + crypto.createHash("sha256").update(traceSeed).digest("hex").slice(0, 12);

  const finalNode = workflow.nodes[workflow.nodes.length - 1]!;
  const outputsByNode: Record<string, unknown> = {};
  for (const [key, val] of outputs.entries()) {
    Object.defineProperty(outputsByNode, key, {
      value: val,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  const unsignedReceipt: Omit<TraceReceipt, "receiptSha256"> = {
    traceId,
    schema: "tensormesh.trace/v1",
    workflowId: workflow.id,
    workflowTitle: workflow.title,
    query,
    mode,
    startedAt,
    finishedAt,
    finneyBlockNumber: snapshot.substrateBlockNumber,
    finneyPayloadSha256: snapshot.payloadSha256,
    uniqueSubnetsUsed,
    uniqueSubnetCount: uniqueSubnetsUsed.length,
    qualifiesFivePlusBonus: uniqueSubnetsUsed.length >= 5,
    fallbackCount,
    totalLatencyMs,
    criticalPathLatencyMs,
    totalCostUsd: spentUsd,
    budgetCapUsd: workflow.budgetCapUsd,
    withinBudget,
    withinSla,
    status: fallbackCount > 0 ? "degraded-succeeded" : "succeeded",
    hops: orderedHops,
    finalReport: {
      terminalNode: finalNode.id,
      terminalSummary: hopsById.get(finalNode.id)?.summary ?? "",
      subnetRoute: orderedHops.map((h) => `SN${h.executedNetuid}(${h.executedSubnetName})`),
      outputsByNode,
    },
  };

  return {
    ...unsignedReceipt,
    receiptSha256: computeReceiptHash(unsignedReceipt),
  };
}
