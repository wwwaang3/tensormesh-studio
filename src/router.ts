/**
 * src/router.ts
 * TensorMesh multi-subnet router featuring:
 *  - Per-subnet circuit breaker (closed -> open -> half-open -> closed)
 *  - Latency EMA tracking & liquidity-weighted candidate ranking
 *  - Automatic fallback DAG edges across the 6 integrated subnets
 *  - Strict per-hop & total budget ceiling enforcement
 *  - Fault-injection hooks for Chaos Lab & deterministic testing
 */
import type {
  AdapterRequest,
  AdapterResponse,
  DagNodeSpec,
  ExecutionMode,
  FaultKind,
  FinneySnapshot,
  HopAttempt,
  NodeHealth,
  SubnetAdapter,
  SubnetNetuid,
} from "./types.ts";

export interface RouterOptions {
  failureThreshold?: number;
  cooldownMs?: number;
  emaAlpha?: number;
  nowFn?: () => number;
  snapshot?: FinneySnapshot;
  faults?: Partial<Record<SubnetNetuid, FaultKind>>;
}

export interface RouteExecutionResult {
  response: AdapterResponse;
  attempts: HopAttempt[];
  usedFallback: boolean;
}

export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

export class AllSubnetsFailedError extends Error {
  public readonly attempts: HopAttempt[];
  constructor(nodeId: string, attempts: HopAttempt[]) {
    super(`All candidate subnets failed for DAG node "${nodeId}"`);
    this.name = "AllSubnetsFailedError";
    this.attempts = attempts;
  }
}

export class TensorMeshRouter {
  private readonly adapters = new Map<SubnetNetuid, SubnetAdapter>();
  private readonly health = new Map<SubnetNetuid, NodeHealth>();
  private readonly liquidityWeight = new Map<SubnetNetuid, number>();
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly emaAlpha: number;
  private readonly nowFn: () => number;
  private readonly faults = new Map<SubnetNetuid, FaultKind>();

  constructor(adapters: readonly SubnetAdapter[], options: RouterOptions = {}) {
    this.failureThreshold = options.failureThreshold ?? 2;
    this.cooldownMs = options.cooldownMs ?? 15_000;
    this.emaAlpha = options.emaAlpha ?? 0.35;
    this.nowFn = options.nowFn ?? (() => Date.now());

    const maxTao = Math.max(
      1,
      ...(options.snapshot?.integratedSubnets.map((s) => s.taoIn) ?? [1])
    );

    for (const adapter of adapters) {
      this.adapters.set(adapter.netuid, adapter);
      this.health.set(adapter.netuid, {
        netuid: adapter.netuid,
        state: "closed",
        consecutiveFailures: 0,
        totalCalls: 0,
        totalFailures: 0,
        emaLatencyMs: adapter.baseLatencyMs,
        openedAtMs: null,
        lastError: null,
        lastSuccessAtMs: null,
      });
      const tele = options.snapshot?.integratedSubnets.find((s) => s.netuid === adapter.netuid);
      this.liquidityWeight.set(adapter.netuid, tele ? tele.taoIn / maxTao : 0.25);
    }

    if (options.faults) {
      for (const [k, v] of Object.entries(options.faults)) {
        if (v) this.faults.set(Number(k) as SubnetNetuid, v);
      }
    }
  }

  injectFault(netuid: SubnetNetuid, kind: FaultKind): void {
    this.faults.set(netuid, kind);
  }

  clearFault(netuid: SubnetNetuid): void {
    this.faults.delete(netuid);
  }

  clearAllFaults(): void {
    this.faults.clear();
  }

  getHealthSnapshot(): NodeHealth[] {
    return [...this.health.values()].map((h) => ({ ...h }));
  }

  getHealth(netuid: SubnetNetuid): NodeHealth {
    const h = this.health.get(netuid);
    if (!h) throw new Error(`Unknown subnet netuid ${netuid}`);
    return { ...h };
  }

  resetHealth(): void {
    for (const [netuid, adapter] of this.adapters.entries()) {
      this.health.set(netuid, {
        netuid,
        state: "closed",
        consecutiveFailures: 0,
        totalCalls: 0,
        totalFailures: 0,
        emaLatencyMs: adapter.baseLatencyMs,
        openedAtMs: null,
        lastError: null,
        lastSuccessAtMs: null,
      });
    }
  }

  private refreshCircuit(h: NodeHealth, now: number): void {
    if (h.state === "open" && h.openedAtMs !== null && now - h.openedAtMs >= this.cooldownMs) {
      h.state = "half-open";
    }
  }

  /** Lower score is better; healthy stage-specialized primary always outranks generic fallbacks until its breaker opens. */
  scoreCandidate(netuid: SubnetNetuid, isPrimary: boolean): number {
    const adapter = this.adapters.get(netuid);
    const h = this.health.get(netuid);
    if (!adapter || !h) return Number.POSITIVE_INFINITY;
    const now = this.nowFn();
    this.refreshCircuit(h, now);
    if (h.state === "open") return 1_000_000 + h.emaLatencyMs;

    const liq = this.liquidityWeight.get(netuid) ?? 0.25;
    const errorRate = h.totalCalls > 0 ? h.totalFailures / h.totalCalls : 0;
    const halfOpenPenalty = h.state === "half-open" ? (isPrimary ? -2200 : 260) : 0;
    // Stage-specialized primary affinity keeps the right subnet selected while closed
    // (until consecutiveFailures trips the circuit breaker open), and probes it first on half-open.
    const affinityBonus = isPrimary && h.state === "closed" ? -2000 : 0;
    const liquidityBonus = -80 * liq;

    return Math.round(
      h.emaLatencyMs + errorRate * 900 + halfOpenPenalty + affinityBonus + liquidityBonus
    );
  }

  private recordSuccess(netuid: SubnetNetuid, latencyMs: number): void {
    const h = this.health.get(netuid)!;
    h.totalCalls += 1;
    h.consecutiveFailures = 0;
    h.state = "closed";
    h.openedAtMs = null;
    h.lastError = null;
    h.lastSuccessAtMs = this.nowFn();
    h.emaLatencyMs = Math.round(
      this.emaAlpha * latencyMs + (1 - this.emaAlpha) * h.emaLatencyMs
    );
  }

  private recordFailure(netuid: SubnetNetuid, errMessage: string, latencyMs: number): void {
    const h = this.health.get(netuid)!;
    h.totalCalls += 1;
    h.totalFailures += 1;
    h.consecutiveFailures += 1;
    h.lastError = errMessage;
    h.emaLatencyMs = Math.round(
      this.emaAlpha * Math.max(latencyMs, 900) + (1 - this.emaAlpha) * h.emaLatencyMs
    );
    if (h.state === "half-open" || h.consecutiveFailures >= this.failureThreshold) {
      h.state = "open";
      h.openedAtMs = this.nowFn();
    }
  }

  async executeHop(params: {
    workflowId: string;
    node: DagNodeSpec;
    query: string;
    upstreamOutputs: Record<string, unknown>;
    mode: ExecutionMode;
    spentUsdSoFar: number;
    workflowBudgetUsd: number;
  }): Promise<RouteExecutionResult> {
    const { workflowId, node, query, upstreamOutputs, mode, spentUsdSoFar, workflowBudgetUsd } = params;

    const rawCandidates: SubnetNetuid[] = [
      node.primaryNetuid,
      ...node.fallbackNetuids.filter((id) => id !== node.primaryNetuid),
    ];
    // Include adapter-level fallbacks so recovery stays resilient even if a DAG edge omits one
    const primaryAdapter = this.adapters.get(node.primaryNetuid);
    if (primaryAdapter) {
      for (const fb of primaryAdapter.fallbackNetuids) {
        if (!rawCandidates.includes(fb)) rawCandidates.push(fb);
      }
    }

    const ranked = rawCandidates
      .filter((id) => this.adapters.has(id))
      .map((netuid) => ({
        netuid,
        isPrimary: netuid === node.primaryNetuid,
        score: this.scoreCandidate(netuid, netuid === node.primaryNetuid),
      }))
      .sort((a, b) => a.score - b.score);

    const attempts: HopAttempt[] = [];
    const remainingBudget = workflowBudgetUsd - spentUsdSoFar;

    for (const candidate of ranked) {
      const adapter = this.adapters.get(candidate.netuid)!;
      const h = this.health.get(candidate.netuid)!;
      this.refreshCircuit(h, this.nowFn());

      if (h.state === "open") {
        attempts.push({
          netuid: candidate.netuid,
          subnetName: adapter.name,
          ok: false,
          latencyMs: 0,
          error: "Circuit breaker open (fast-fail skip)",
          isFallback: !candidate.isPrimary,
          score: candidate.score,
        });
        continue;
      }

      if (adapter.unitCostUsd > node.maxCostUsd || adapter.unitCostUsd > remainingBudget + 1e-9) {
        throw new BudgetExceededError(
          `Budget guard blocked SN${adapter.netuid} ${adapter.name}: cost $${adapter.unitCostUsd.toFixed(4)} exceeds node cap $${node.maxCostUsd.toFixed(4)} or remaining workflow budget $${Math.max(0, remainingBudget).toFixed(4)}`
        );
      }

      const injected = this.faults.get(candidate.netuid);
      if (injected) {
        const failLatency = injected === "timeout" ? node.maxLatencyMs : 140;
        const message =
          injected === "timeout"
            ? `Injected timeout after ${failLatency}ms`
            : injected === "http-503"
            ? "Injected HTTP 503 Service Unavailable"
            : injected === "rate-limit"
            ? "Injected HTTP 429 rate-limit response"
            : "Injected malformed payload schema error";
        this.recordFailure(candidate.netuid, message, failLatency);
        attempts.push({
          netuid: candidate.netuid,
          subnetName: adapter.name,
          ok: false,
          latencyMs: failLatency,
          error: message,
          faultInjected: injected,
          isFallback: !candidate.isPrimary,
          score: candidate.score,
        });
        continue;
      }

      const req: AdapterRequest = {
        workflowId,
        nodeId: node.id,
        stageKind: node.stageKind,
        query,
        upstreamOutputs,
        timeoutMs: node.maxLatencyMs,
        mode,
      };

      try {
        const response = await adapter.execute(req);
        this.recordSuccess(candidate.netuid, response.latencyMs);
        attempts.push({
          netuid: candidate.netuid,
          subnetName: adapter.name,
          ok: true,
          latencyMs: response.latencyMs,
          isFallback: !candidate.isPrimary,
          score: candidate.score,
        });
        return {
          response,
          attempts,
          usedFallback: !candidate.isPrimary || attempts.length > 1,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.recordFailure(candidate.netuid, msg, node.maxLatencyMs);
        attempts.push({
          netuid: candidate.netuid,
          subnetName: adapter.name,
          ok: false,
          latencyMs: node.maxLatencyMs,
          error: msg,
          isFallback: !candidate.isPrimary,
          score: candidate.score,
        });
      }
    }

    throw new AllSubnetsFailedError(node.id, attempts);
  }
}
