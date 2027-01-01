/**
 * src/router.ts
 * TensorMesh multi-subnet router featuring:
 *  - Per-subnet circuit breaker (closed -> open -> half-open -> closed)
 *  - Latency EMA tracking & liquidity-weighted candidate ranking
 *  - Automatic fallback DAG edges across the 6 integrated subnets
 *  - Strict per-hop & total budget ceiling enforcement
 *  - Fault-injection hooks for Chaos Lab & deterministic testing
 */
import { isPlainObject } from "./adapters/base.ts";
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

export const VALID_FAULT_KINDS: readonly FaultKind[] = [
  "timeout",
  "http-503",
  "rate-limit",
  "malformed",
];

const MAX_LATENCY_MS = 120_000;
const MAX_TIMEOUT_MS = 60_000;

export interface BudgetLedger {
  committedUsd: number;
}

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

function clampLatencyMs(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.min(MAX_LATENCY_MS, ms);
}

function isValidFaultKind(value: unknown): value is FaultKind {
  return typeof value === "string" && (VALID_FAULT_KINDS as readonly string[]).includes(value);
}

function validateAdapterResponse(raw: unknown, expectedNetuid: SubnetNetuid): AdapterResponse {
  if (!isPlainObject(raw)) {
    throw new Error(`Malformed response from SN${expectedNetuid}: expected object`);
  }
  if (typeof raw.netuid !== "number" || !Number.isSafeInteger(raw.netuid) || raw.netuid <= 0) {
    throw new Error(`Malformed response from SN${expectedNetuid}: invalid netuid`);
  }
  if (typeof raw.subnetName !== "string" || raw.subnetName.trim().length === 0) {
    throw new Error(`Malformed response from SN${expectedNetuid}: invalid subnetName`);
  }
  if (typeof raw.latencyMs !== "number" || !Number.isFinite(raw.latencyMs) || raw.latencyMs < 0) {
    throw new Error(`Malformed response from SN${expectedNetuid}: invalid latencyMs`);
  }
  if (
    typeof raw.estimatedCostUsd !== "number" ||
    !Number.isFinite(raw.estimatedCostUsd) ||
    raw.estimatedCostUsd < 0
  ) {
    throw new Error(`Malformed response from SN${expectedNetuid}: invalid estimatedCostUsd`);
  }
  if (typeof raw.tokensUsed !== "number" || !Number.isFinite(raw.tokensUsed) || raw.tokensUsed < 0) {
    throw new Error(`Malformed response from SN${expectedNetuid}: invalid tokensUsed`);
  }
  if (
    typeof raw.confidence !== "number" ||
    !Number.isFinite(raw.confidence) ||
    raw.confidence < 0 ||
    raw.confidence > 1
  ) {
    throw new Error(`Malformed response from SN${expectedNetuid}: invalid confidence`);
  }
  if (typeof raw.summary !== "string") {
    throw new Error(`Malformed response from SN${expectedNetuid}: invalid summary`);
  }
  if (!isPlainObject(raw.data)) {
    throw new Error(`Malformed response from SN${expectedNetuid}: data must be a plain object`);
  }
  return raw as unknown as AdapterResponse;
}

async function executeWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`Adapter timeout on ${label} after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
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
    const failureThreshold = options.failureThreshold ?? 2;
    const cooldownMs = options.cooldownMs ?? 15_000;
    const emaAlpha = options.emaAlpha ?? 0.35;

    if (!Number.isSafeInteger(failureThreshold) || failureThreshold < 1) {
      throw new RangeError(`failureThreshold must be a positive integer (got ${failureThreshold})`);
    }
    if (typeof cooldownMs !== "number" || !Number.isFinite(cooldownMs) || cooldownMs < 0) {
      throw new RangeError(`cooldownMs must be finite and >= 0 (got ${cooldownMs})`);
    }
    if (typeof emaAlpha !== "number" || !Number.isFinite(emaAlpha) || emaAlpha <= 0 || emaAlpha > 1) {
      throw new RangeError(`emaAlpha must be in (0, 1] (got ${emaAlpha})`);
    }

    this.failureThreshold = failureThreshold;
    this.cooldownMs = cooldownMs;
    this.emaAlpha = emaAlpha;
    this.nowFn = options.nowFn ?? (() => Date.now());

    const safeTaoValues = (options.snapshot?.integratedSubnets ?? []).map((s) =>
      Number.isFinite(s.taoIn) && s.taoIn > 0 ? s.taoIn : 0
    );
    const maxTao = Math.max(1, ...safeTaoValues);

    for (const adapter of adapters) {
      if (!Number.isSafeInteger(adapter.netuid) || adapter.netuid <= 0) {
        throw new RangeError(`Adapter netuid must be a positive integer (got ${adapter.netuid})`);
      }
      if (!Number.isFinite(adapter.unitCostUsd) || adapter.unitCostUsd < 0) {
        throw new RangeError(`SN${adapter.netuid} unitCostUsd must be finite and >= 0`);
      }
      if (!Number.isFinite(adapter.baseLatencyMs) || adapter.baseLatencyMs < 0) {
        throw new RangeError(`SN${adapter.netuid} baseLatencyMs must be finite and >= 0`);
      }
      this.adapters.set(adapter.netuid, adapter);
      this.health.set(adapter.netuid, {
        netuid: adapter.netuid,
        state: "closed",
        consecutiveFailures: 0,
        totalCalls: 0,
        totalFailures: 0,
        emaLatencyMs: clampLatencyMs(adapter.baseLatencyMs),
        openedAtMs: null,
        lastError: null,
        lastSuccessAtMs: null,
      });
      const tele = options.snapshot?.integratedSubnets.find((s) => s.netuid === adapter.netuid);
      const safeTao = tele && Number.isFinite(tele.taoIn) && tele.taoIn > 0 ? tele.taoIn : 0;
      this.liquidityWeight.set(adapter.netuid, tele ? Math.min(1, safeTao / maxTao) : 0.25);
    }

    if (options.faults && isPlainObject(options.faults)) {
      for (const [k, v] of Object.entries(options.faults)) {
        if (v === undefined) continue;
        if (!/^[1-9]\d*$/.test(k)) {
          throw new RangeError(`Invalid fault netuid key "${k}"`);
        }
        if (!isValidFaultKind(v)) {
          throw new RangeError(`Invalid fault kind "${String(v)}" for SN${k}`);
        }
        this.faults.set(Number(k) as SubnetNetuid, v);
      }
    }
  }

  injectFault(netuid: SubnetNetuid, kind: FaultKind): void {
    if (!Number.isSafeInteger(netuid) || netuid <= 0) {
      throw new RangeError(`Invalid fault netuid ${String(netuid)}`);
    }
    if (!isValidFaultKind(kind)) {
      throw new RangeError(`Invalid fault kind "${String(kind)}"`);
    }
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

    const safeEma = clampLatencyMs(h.emaLatencyMs);
    const liqRaw = this.liquidityWeight.get(netuid) ?? 0.25;
    const liq = Number.isFinite(liqRaw) ? Math.min(1, Math.max(0, liqRaw)) : 0.25;
    const errorRate = h.totalCalls > 0 ? Math.min(1, h.totalFailures / h.totalCalls) : 0;
    const halfOpenPenalty = h.state === "half-open" ? (isPrimary ? -2200 : 260) : 0;
    // Stage-specialized primary affinity keeps the right subnet selected while closed
    // (until consecutiveFailures trips the circuit breaker open), and probes it first on half-open.
    const affinityBonus = isPrimary && h.state === "closed" ? -2000 : 0;
    const liquidityBonus = -80 * liq;

    return Math.round(
      safeEma + errorRate * 900 + halfOpenPenalty + affinityBonus + liquidityBonus
    );
  }

  private recordSuccess(netuid: SubnetNetuid, latencyMs: number): void {
    const h = this.health.get(netuid)!;
    const safeLatency = clampLatencyMs(latencyMs);
    h.totalCalls += 1;
    h.consecutiveFailures = 0;
    h.state = "closed";
    h.openedAtMs = null;
    h.lastError = null;
    h.lastSuccessAtMs = this.nowFn();
    h.emaLatencyMs = Math.round(
      this.emaAlpha * safeLatency + (1 - this.emaAlpha) * clampLatencyMs(h.emaLatencyMs)
    );
  }

  private recordFailure(netuid: SubnetNetuid, errMessage: string, latencyMs: number): void {
    const h = this.health.get(netuid)!;
    const safeLatency = clampLatencyMs(latencyMs);
    h.totalCalls += 1;
    h.totalFailures += 1;
    h.consecutiveFailures += 1;
    h.lastError = errMessage;
    h.emaLatencyMs = Math.round(
      this.emaAlpha * Math.max(safeLatency, 900) + (1 - this.emaAlpha) * clampLatencyMs(h.emaLatencyMs)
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
    budgetLedger?: BudgetLedger;
  }): Promise<RouteExecutionResult> {
    const {
      workflowId,
      node,
      query,
      upstreamOutputs,
      mode,
      spentUsdSoFar,
      workflowBudgetUsd,
      budgetLedger,
    } = params;

    if (!Number.isFinite(workflowBudgetUsd) || workflowBudgetUsd < 0) {
      throw new BudgetExceededError(`Invalid workflow budget ceiling: ${String(workflowBudgetUsd)}`);
    }
    if (!Number.isFinite(spentUsdSoFar) || spentUsdSoFar < 0) {
      throw new BudgetExceededError(`Invalid spentUsdSoFar value: ${String(spentUsdSoFar)}`);
    }
    if (!Number.isFinite(node.maxCostUsd) || node.maxCostUsd < 0) {
      throw new BudgetExceededError(
        `Invalid node maxCostUsd for "${node.id}": ${String(node.maxCostUsd)}`
      );
    }
    if (budgetLedger && (!Number.isFinite(budgetLedger.committedUsd) || budgetLedger.committedUsd < 0)) {
      throw new BudgetExceededError(
        `Invalid budgetLedger.committedUsd: ${String(budgetLedger.committedUsd)}`
      );
    }
    const timeoutMs =
      Number.isFinite(node.maxLatencyMs) && node.maxLatencyMs > 0
        ? Math.min(MAX_TIMEOUT_MS, Math.max(1, Math.round(node.maxLatencyMs)))
        : 5_000;

    const candidateSet = new Set<SubnetNetuid>();
    candidateSet.add(node.primaryNetuid);
    for (const id of node.fallbackNetuids) {
      candidateSet.add(id);
    }
    // Include adapter-level fallbacks so recovery stays resilient even if a DAG edge omits one
    const primaryAdapter = this.adapters.get(node.primaryNetuid);
    if (primaryAdapter) {
      for (const fb of primaryAdapter.fallbackNetuids) {
        candidateSet.add(fb);
      }
    }

    const ranked = [...candidateSet]
      .filter((id) => this.adapters.has(id))
      .map((netuid) => ({
        netuid,
        isPrimary: netuid === node.primaryNetuid,
        score: this.scoreCandidate(netuid, netuid === node.primaryNetuid),
      }))
      .sort((a, b) => a.score - b.score);

    const attempts: HopAttempt[] = [];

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

      const currentSpent = budgetLedger ? budgetLedger.committedUsd : spentUsdSoFar;
      const remainingBudget = workflowBudgetUsd - currentSpent;

      if (
        !Number.isFinite(adapter.unitCostUsd) ||
        adapter.unitCostUsd < 0 ||
        adapter.unitCostUsd > node.maxCostUsd + 1e-9 ||
        adapter.unitCostUsd > remainingBudget + 1e-9
      ) {
        throw new BudgetExceededError(
          `Budget guard blocked SN${adapter.netuid} ${adapter.name}: cost $${adapter.unitCostUsd.toFixed(4)} exceeds node cap $${node.maxCostUsd.toFixed(4)} or remaining workflow budget $${Math.max(0, remainingBudget).toFixed(4)}`
        );
      }

      const injected = this.faults.get(candidate.netuid);
      if (injected) {
        const failLatency = injected === "timeout" ? timeoutMs : 140;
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

      // Synchronously reserve candidate cost before awaiting so concurrent wave hops cannot overspend
      const reservedCost = adapter.unitCostUsd;
      if (budgetLedger) {
        budgetLedger.committedUsd = Number((budgetLedger.committedUsd + reservedCost).toFixed(9));
      }

      const req: AdapterRequest = {
        workflowId,
        nodeId: node.id,
        stageKind: node.stageKind,
        query,
        upstreamOutputs,
        timeoutMs,
        mode,
      };

      try {
        const rawResponse = await executeWithTimeout(
          adapter.execute(req),
          timeoutMs,
          `SN${adapter.netuid} ${adapter.name}`
        );
        const response = validateAdapterResponse(rawResponse, adapter.netuid);
        if (response.estimatedCostUsd > node.maxCostUsd + 1e-9) {
          if (budgetLedger) {
            budgetLedger.committedUsd = Math.max(
              0,
              Number((budgetLedger.committedUsd - reservedCost).toFixed(9))
            );
          }
          throw new BudgetExceededError(
            `SN${adapter.netuid} returned cost $${response.estimatedCostUsd.toFixed(4)} exceeding node cap $${node.maxCostUsd.toFixed(4)}`
          );
        }
        const projectedTotal = budgetLedger
          ? budgetLedger.committedUsd - reservedCost + response.estimatedCostUsd
          : spentUsdSoFar + response.estimatedCostUsd;
        if (projectedTotal > workflowBudgetUsd + 1e-9) {
          if (budgetLedger) {
            budgetLedger.committedUsd = Math.max(
              0,
              Number((budgetLedger.committedUsd - reservedCost).toFixed(9))
            );
          }
          throw new BudgetExceededError(
            `SN${adapter.netuid} returned cost $${response.estimatedCostUsd.toFixed(4)} exceeding workflow budget $${workflowBudgetUsd.toFixed(4)}`
          );
        }
        if (budgetLedger) {
          budgetLedger.committedUsd = Number(projectedTotal.toFixed(9));
        }

        const safeLatency = clampLatencyMs(response.latencyMs);
        this.recordSuccess(candidate.netuid, safeLatency);
        attempts.push({
          netuid: candidate.netuid,
          subnetName: adapter.name,
          ok: true,
          latencyMs: safeLatency,
          isFallback: !candidate.isPrimary,
          score: candidate.score,
        });
        return {
          response: { ...response, latencyMs: safeLatency },
          attempts,
          usedFallback: !candidate.isPrimary || attempts.length > 1,
        };
      } catch (err) {
        if (err instanceof BudgetExceededError) {
          throw err;
        }
        if (budgetLedger) {
          budgetLedger.committedUsd = Math.max(
            0,
            Number((budgetLedger.committedUsd - reservedCost).toFixed(9))
          );
        }
        const msg = err instanceof Error ? err.message : String(err);
        this.recordFailure(candidate.netuid, msg, timeoutMs);
        attempts.push({
          netuid: candidate.netuid,
          subnetName: adapter.name,
          ok: false,
          latencyMs: timeoutMs,
          error: msg,
          isFallback: !candidate.isPrimary,
          score: candidate.score,
        });
      }
    }

    throw new AllSubnetsFailedError(node.id, attempts);
  }
}
