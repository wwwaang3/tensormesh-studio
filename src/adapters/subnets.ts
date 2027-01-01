/**
 * src/adapters/subnets.ts
 * Six typed Bittensor subnet adapters backed by live Finney registry metadata
 * verified via `scripts/verify-finney.mjs`.
 *
 * Inference payloads are explicitly flagged `simulatedInference: true` in
 * `deterministic-sim` and `live-readonly` modes so $0.00 real funds are spent.
 * When `mode === "byok"` and a valid API key is supplied, each adapter documents
 * and invokes the corresponding OpenAI-compatible or REST gateway contract.
 */
import type {
  AdapterRequest,
  AdapterResponse,
  ExecutionMode,
  FinneySnapshot,
  StageKind,
  SubnetAdapter,
  SubnetNetuid,
} from "../types.ts";
import {
  deterministicInt,
  getTelemetryByNetuid,
  isPlainObject,
  sanitizeControlChars,
  validateHttpsUrl,
} from "./base.ts";

const MAX_BYOK_BYTES = 1_048_576;
const VALID_EXECUTION_MODES: readonly ExecutionMode[] = [
  "live-readonly",
  "byok",
  "deterministic-sim",
];

interface SubnetDef {
  netuid: SubnetNetuid;
  name: string;
  role: string;
  stageKind: StageKind;
  fallbackNetuids: readonly SubnetNetuid[];
  baseLatencyMs: number;
  unitCostUsd: number;
  byokEnvVar: string;
  byokEndpoint: string;
  docsUrl: string;
  buildPayload: (req: AdapterRequest, isFallback: boolean) => {
    summary: string;
    tokensUsed: number;
    confidence: number;
    data: Record<string, unknown>;
  };
}

function makeTopicSlug(query: string): string {
  return sanitizeControlChars(String(query ?? ""), 64) || "bittensor-workflow";
}

const SUBNET_DEFS: readonly SubnetDef[] = [
  {
    netuid: 22,
    name: "Desearch",
    role: "Web Search & Discovery",
    stageKind: "search",
    fallbackNetuids: [13, 64],
    baseLatencyMs: 310,
    unitCostUsd: 0.0024,
    byokEnvVar: "DESEARCH_API_KEY",
    byokEndpoint: "https://api.desearch.ai/web/links",
    docsUrl: "https://github.com/datura-ai/desearch",
    buildPayload(req, isFallback) {
      const topic = makeTopicSlug(req.query);
      return {
        summary: isFallback
          ? `Fallback web corroboration via SN22 Desearch for "${topic}" (4 primary docs indexed).`
          : `SN22 Desearch retrieved 4 authoritative sources & incident advisories for "${topic}".`,
        tokensUsed: 420,
        confidence: 0.91,
        data: {
          adapter: "SN22-Desearch",
          query: topic,
          citations: [
            { title: "Protocol Documentation & Architecture Spec", credibility: 0.96 },
            { title: "Recent Governance & Upgrade Proposal", credibility: 0.92 },
            { title: "Public Audit Disclosure Archive", credibility: 0.94 },
            { title: "Independent Post-Mortem / Incident Note", credibility: 0.88 },
          ],
          primaryRoleServed: req.stageKind,
        },
      };
    },
  },
  {
    netuid: 13,
    name: "Data Universe",
    role: "Social Corpus & Retrieval Index",
    stageKind: "data",
    fallbackNetuids: [22, 4],
    baseLatencyMs: 280,
    unitCostUsd: 0.0018,
    byokEnvVar: "DATA_UNIVERSE_API_KEY",
    byokEndpoint: "https://api.macrocosmos.ai/sn13/query",
    docsUrl: "https://github.com/macrocosm-os/data-universe",
    buildPayload(req, isFallback) {
      const topic = makeTopicSlug(req.query);
      const sentimentBps = deterministicInt(`${req.workflowId}:${topic}:sent`, 5100, 8200);
      return {
        summary: isFallback
          ? `Fallback corpus index via SN13 Data Universe supplied 186 social/dev records (${(sentimentBps / 100).toFixed(1)}% neutral-pos).`
          : `SN13 Data Universe indexed 186 live-shaped social & repo artifacts (sentiment ${(sentimentBps / 100).toFixed(1)}%).`,
        tokensUsed: 510,
        confidence: 0.88,
        data: {
          adapter: "SN13-DataUniverse",
          recordsMatched: 186,
          sources: ["x.com", "github.com", "reddit.com"],
          sentimentScore: Number((sentimentBps / 10000).toFixed(4)),
          anomalySpikeDetected: sentimentBps < 5700,
          primaryRoleServed: req.stageKind,
        },
      };
    },
  },
  {
    netuid: 60,
    name: "Bitsec.ai",
    role: "Security Audit & Exploit Scan",
    stageKind: "security",
    fallbackNetuids: [62, 4],
    baseLatencyMs: 490,
    unitCostUsd: 0.0046,
    byokEnvVar: "BITSEC_API_KEY",
    byokEndpoint: "https://api.bitsec.ai/v1/scan",
    docsUrl: "https://taostats.io/subnets/60",
    buildPayload(req, isFallback) {
      const topic = makeTopicSlug(req.query);
      const sev = deterministicInt(`${topic}:sev`, 0, 1);
      return {
        summary: isFallback
          ? `Fallback security check via SN60 Bitsec.ai flagged ${sev === 0 ? "0 critical / 1 medium" : "0 critical / 2 low"} findings.`
          : `SN60 Bitsec.ai completed exploit-pattern scan: ${sev === 0 ? "1 medium guard gap, 0 critical" : "2 low hardening items, 0 critical"}.`,
        tokensUsed: 680,
        confidence: 0.93,
        data: {
          adapter: "SN60-Bitsec",
          criticalCount: 0,
          highCount: 0,
          mediumCount: sev === 0 ? 1 : 0,
          lowCount: sev === 0 ? 1 : 2,
          findings:
            sev === 0
              ? ["Missing slippage bound check on fallback swap route", "Unbounded loop hint in batch cleanup"]
              : ["Explicit event emission recommended on role rotation", "Pin compiler pragma strictly"],
          primaryRoleServed: req.stageKind,
        },
      };
    },
  },
  {
    netuid: 62,
    name: "Ridges",
    role: "Code & Patch Engineering Agent",
    stageKind: "code",
    fallbackNetuids: [60, 64],
    baseLatencyMs: 620,
    unitCostUsd: 0.0052,
    byokEnvVar: "RIDGES_API_KEY",
    byokEndpoint: "https://api.ridges.ai/v1/agent/run",
    docsUrl: "https://github.com/ridgesai/ridges",
    buildPayload(req, isFallback) {
      const topic = makeTopicSlug(req.query);
      return {
        summary: isFallback
          ? `Fallback static/code analysis via SN62 Ridges produced remediation diff & unit test plan for "${topic}".`
          : `SN62 Ridges synthesized minimal remediation patch (2 hunks, +18/-6 LOC) and regression test outline.`,
        tokensUsed: 940,
        confidence: 0.9,
        data: {
          adapter: "SN62-Ridges",
          filesTouched: 2,
          diffStat: "+18 / -6",
          checksProposed: ["reentrancy-guard", "min-output-assert", "fuzz-invariant"],
          patchDigest: deterministicInt(`${topic}:patch`, 100000, 999999).toString(16),
          primaryRoleServed: req.stageKind,
        },
      };
    },
  },
  {
    netuid: 64,
    name: "Chutes",
    role: "Serverless LLM Inference & Synthesis",
    stageKind: "inference",
    fallbackNetuids: [4, 62],
    baseLatencyMs: 410,
    unitCostUsd: 0.0031,
    byokEnvVar: "CHUTES_API_KEY",
    byokEndpoint: "https://llm.chutes.ai/v1/chat/completions",
    docsUrl: "https://github.com/chutesai/chutes",
    buildPayload(req, isFallback) {
      const topic = makeTopicSlug(req.query);
      return {
        summary: isFallback
          ? `Failover inference served by SN64 Chutes (serverless LLM pool) to preserve workflow SLA for "${topic}".`
          : `SN64 Chutes synthesized structured briefing combining ${Object.keys(req.upstreamOutputs).length} upstream subnet payloads.`,
        tokensUsed: 1280,
        confidence: 0.94,
        data: {
          adapter: "SN64-Chutes",
          modelFamily: "open-weights-serverless (simulated)",
          upstreamNodesMerged: Object.keys(req.upstreamOutputs),
          structuredSections: ["Executive Summary", "Risk Matrix", "Recommended Actions", "Evidence Digest"],
          primaryRoleServed: req.stageKind,
        },
      };
    },
  },
  {
    netuid: 4,
    name: "Targon",
    role: "Confidential TVM Compute & Verifier",
    stageKind: "verify",
    fallbackNetuids: [64, 60],
    baseLatencyMs: 450,
    unitCostUsd: 0.0039,
    byokEnvVar: "TARGON_API_KEY",
    byokEndpoint: "https://api.targon.com/v1/chat/completions",
    docsUrl: "https://github.com/manifold-inc/targon",
    buildPayload(req, isFallback) {
      const upstreamCount = Object.keys(req.upstreamOutputs).length;
      return {
        summary: isFallback
          ? `Failover compute & cross-verification executed by SN4 Targon (TVM confidential pool) with ${upstreamCount} upstream proofs checked.`
          : `SN4 Targon cross-verified ${upstreamCount} upstream subnet outputs and emitted schema-valid attestation brief.`,
        tokensUsed: 860,
        confidence: 0.95,
        data: {
          adapter: "SN4-Targon",
          verificationMode: "schema+citation-consistency (simulated TVM)",
          upstreamChecked: upstreamCount,
          contradictionsFound: 0,
          verdict: "PASS_WITH_DISCLOSED_SIMULATION",
          primaryRoleServed: req.stageKind,
        },
      };
    },
  },
];

function redactSecret(message: string, secret: string): string {
  if (!secret) return message;
  return message.split(secret).join("[REDACTED]");
}

async function readBoundedText(res: Response, maxBytes: number): Promise<string> {
  const lenHeader = res.headers.get("content-length");
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`Response body exceeds ${maxBytes} byte limit`);
    }
  }
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`Response body exceeds ${maxBytes} byte limit`);
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Response body exceeds ${maxBytes} byte limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

async function invokeByok(
  def: SubnetDef,
  req: AdapterRequest,
  rawApiKey: string
): Promise<AdapterResponse> {
  // Only called when user explicitly selects mode="byok" AND supplies their own key.
  // Never called during default tests, CI, or the browser demo ($0.00 policy).
  const apiKey = rawApiKey.trim();
  if (!apiKey || /[\r\n\0]/.test(apiKey)) {
    throw new Error(`Invalid BYOK API key format for SN${def.netuid} ${def.name}`);
  }
  const endpoint = validateHttpsUrl(def.byokEndpoint);
  const timeoutMs =
    Number.isFinite(req.timeoutMs) && req.timeoutMs > 0
      ? Math.min(60_000, Math.max(100, Math.round(req.timeoutMs)))
      : 10_000;
  const t0 = performance.now();
  try {
    const res = await fetch(endpoint.href, {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query: sanitizeControlChars(String(req.query ?? ""), 4096),
        workflowId: req.workflowId,
        nodeId: req.nodeId,
        upstream: req.upstreamOutputs,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`BYOK ${def.name} (SN${def.netuid}) returned HTTP ${res.status}`);
    }
    const text = await readBoundedText(res, MAX_BYOK_BYTES);
    const raw: unknown = JSON.parse(text);
    if (!isPlainObject(raw)) {
      throw new Error(`BYOK ${def.name} (SN${def.netuid}) returned non-object JSON payload`);
    }
    let tokensUsed = 800;
    if (raw.tokensUsed !== undefined) {
      if (typeof raw.tokensUsed !== "number" || !Number.isFinite(raw.tokensUsed) || raw.tokensUsed < 0) {
        throw new Error(`BYOK ${def.name} (SN${def.netuid}) returned invalid tokensUsed`);
      }
      tokensUsed = raw.tokensUsed;
    }
    const latencyMs = Math.max(1, Math.round(performance.now() - t0));
    return {
      netuid: def.netuid,
      subnetName: def.name,
      mode: "byok",
      simulatedInference: false,
      latencyMs,
      estimatedCostUsd: def.unitCostUsd,
      tokensUsed,
      confidence: 0.9,
      summary: `Live BYOK response from SN${def.netuid} ${def.name}.`,
      data: raw,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(redactSecret(msg, apiKey));
  }
}

export function createSubnetAdapters(snapshot?: FinneySnapshot): SubnetAdapter[] {
  return SUBNET_DEFS.map((def) => {
    const adapter: SubnetAdapter = {
      netuid: def.netuid,
      name: def.name,
      role: def.role,
      stageKind: def.stageKind,
      fallbackNetuids: def.fallbackNetuids,
      baseLatencyMs: def.baseLatencyMs,
      unitCostUsd: def.unitCostUsd,
      byokEnvVar: def.byokEnvVar,
      docsUrl: def.docsUrl,
      async execute(req: AdapterRequest): Promise<AdapterResponse> {
        const mode: ExecutionMode = req.mode;
        if (!VALID_EXECUTION_MODES.includes(mode)) {
          throw new Error(`Unsupported execution mode "${String(mode)}"`);
        }
        if (mode === "byok") {
          const key = (req.apiKey ?? process.env[def.byokEnvVar] ?? "").trim();
          if (!key) {
            throw new Error(`BYOK mode requested for SN${def.netuid} ${def.name} but ${def.byokEnvVar} is unset`);
          }
          return invokeByok(def, req, key);
        }

        const telemetry = snapshot ? getTelemetryByNetuid(snapshot, def.netuid) : undefined;
        const isFallback = req.stageKind !== def.stageKind;
        const jitter = deterministicInt(
          `${req.workflowId}:${req.nodeId}:${def.netuid}:${req.query}`,
          -35,
          65
        );
        const latencyMs = Math.max(95, def.baseLatencyMs + jitter + (isFallback ? 45 : 0));
        const built = def.buildPayload(req, isFallback);
        const liveTelemetryMeta = telemetry
          ? {
              finneyBlock: snapshot?.substrateBlockNumber,
              taoIn: telemetry.taoIn,
              spotPriceTao: telemetry.spotPriceTao,
              emissionPerBlockTao: telemetry.taoInEmissionPerBlock,
              tempo: telemetry.tempo,
              verifiedLive: telemetry.verifiedLive,
            }
          : { verifiedLive: false };

        return {
          netuid: def.netuid,
          subnetName: telemetry?.name ?? def.name,
          mode,
          simulatedInference: true,
          latencyMs,
          estimatedCostUsd: def.unitCostUsd,
          tokensUsed: built.tokensUsed,
          confidence: isFallback ? Number((built.confidence - 0.03).toFixed(2)) : built.confidence,
          summary: built.summary,
          data: {
            ...built.data,
            finneyTelemetry: liveTelemetryMeta,
            honestDisclosure:
              mode === "live-readonly"
                ? "On-chain subnet metadata & liquidity are live-verified on Finney; inference payload is simulated locally ($0.00 spend)."
                : "Deterministic local simulation for reproducible testing & demo ($0.00 spend).",
          },
        };
      },
    };
    return adapter;
  });
}

export const ALL_TARGET_NETUIDS: readonly SubnetNetuid[] = [4, 13, 22, 60, 62, 64];
