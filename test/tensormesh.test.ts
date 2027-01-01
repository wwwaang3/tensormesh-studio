import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  ALL_TARGET_NETUIDS,
  AllSubnetsFailedError,
  BudgetExceededError,
  TensorMeshRouter,
  WORKFLOWS,
  buildTopologicalWaves,
  createSubnetAdapters,
  getWorkflow,
  loadFinneySnapshot,
  runWorkflow,
  sanitizeHttpUrl,
  sha256Hex,
  validateFinneySnapshot,
  validateHttpsUrl,
  verifyReceiptIntegrity,
} from "../src/index.ts";
import { CliUsageError, parseArgs } from "../src/cli.ts";
import type {
  ExecutionMode,
  FaultKind,
  FinneySnapshot,
  SubnetAdapter,
  SubnetNetuid,
  TraceReceipt,
  WorkflowSpec,
} from "../src/types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const snapshot = loadFinneySnapshot();

const verifyFinneyModPath: string = "../scripts/verify-finney.mjs";
const verifyFinney = (await import(verifyFinneyModPath)) as {
  createScaleReader: (buf: Buffer) => {
    readCompact: () => bigint;
    readVecU8: () => Buffer;
    readVecCompactU8: () => Buffer;
    readU8: () => number;
  };
  decodeAllDynamicInfo: (hex: string) => unknown;
  validateRpcUrl: (url: string) => string;
  sanitizeHttpUrl: (url: unknown) => string;
};

function makeNode(overrides: Partial<WorkflowSpec["nodes"][number]> & { id: string }): WorkflowSpec["nodes"][number] {
  return {
    label: overrides.id,
    primaryNetuid: 22,
    fallbackNetuids: [13],
    stageKind: "search",
    dependsOn: [],
    maxLatencyMs: 1000,
    maxCostUsd: 0.01,
    promptTemplate: "",
    ...overrides,
  };
}

function makeWorkflow(nodes: WorkflowSpec["nodes"], overrides: Partial<WorkflowSpec> = {}): WorkflowSpec {
  return {
    id: "defi-diligence",
    title: "Test Workflow",
    subtitle: "",
    defaultQuery: "default-query",
    budgetCapUsd: 1,
    slaLatencyMs: 10_000,
    nodes,
    ...overrides,
  };
}

test("Finney live snapshot verifies all 6 real subnets with exact SCALE match", () => {
  assert.equal(snapshot.evmChainId, 964);
  assert.equal(snapshot.chain, "Bittensor");
  assert.equal(snapshot.exactScaleMatch, true);
  assert.ok(snapshot.totalActiveSubnets >= 100);
  assert.equal(snapshot.payloadSha256.length, 64);
  const netuids = snapshot.integratedSubnets.map((s) => s.netuid).sort((a, b) => a - b);
  assert.deepEqual(netuids, [...ALL_TARGET_NETUIDS].sort((a, b) => a - b));
  for (const s of snapshot.integratedSubnets) {
    assert.equal(s.verifiedLive, true);
    assert.ok(s.taoIn > 1000, `SN${s.netuid} taoIn should be > 1000 TAO`);
    assert.ok(s.alphaIn > 0, `SN${s.netuid} alphaIn should be > 0`);
    assert.ok(s.alphaOut > 0, `SN${s.netuid} alphaOut should be > 0`);
    assert.ok(s.spotPriceTao > 0, `SN${s.netuid} spotPriceTao should be > 0`);
    assert.ok(s.taoInEmissionPerBlock >= 0, `SN${s.netuid} taoInEmissionPerBlock must be non-negative`);
    assert.ok(s.alphaInEmissionPerBlock >= 0, `SN${s.netuid} alphaInEmissionPerBlock must be non-negative`);
    assert.ok(s.alphaOutEmissionPerBlock >= 0, `SN${s.netuid} alphaOutEmissionPerBlock must be non-negative (got ${s.alphaOutEmissionPerBlock})`);
    assert.ok(s.pendingAlphaEmission >= 0, `SN${s.netuid} pendingAlphaEmission must be non-negative (got ${s.pendingAlphaEmission})`);
    assert.ok(s.name.length > 0);
  }
});

test("SCALE compact mode 2 decodes >= 2^29 values as unsigned positive BigInt", () => {
  // 1_000_000_000 (1.0 TAO in rao) => (1_000_000_000n << 2n) | 2n = 0xee6b2802
  const oneTao = Buffer.from([0x02, 0x28, 0x6b, 0xee]);
  assert.equal(verifyFinney.createScaleReader(oneTao).readCompact(), 1_000_000_000n);
  // Max mode-2 compact: (2^30 - 1) = 1_073_741_823 => 0xfffffffe
  const maxMode2 = Buffer.from([0xfe, 0xff, 0xff, 0xff]);
  assert.equal(verifyFinney.createScaleReader(maxMode2).readCompact(), 1_073_741_823n);
  // 2^29 = 536_870_912 => 0x80000002 (used to wrap negative under signed >> 2)
  const signBitBoundary = Buffer.from([0x02, 0x00, 0x00, 0x80]);
  assert.equal(verifyFinney.createScaleReader(signBitBoundary).readCompact(), 536_870_912n);
});

test("Topological wave builder orders dependencies cleanly and runs root nodes in parallel", () => {
  const wf = getWorkflow("defi-diligence");
  const waves = buildTopologicalWaves(wf);
  assert.deepEqual(waves[0]?.sort(), ["social-corpus", "web-search"]);
  assert.equal(waves.flat().length, wf.nodes.length);
  const seen = new Set<string>();
  for (const wave of waves) {
    for (const id of wave) {
      const node = wf.nodes.find((n) => n.id === id)!;
      for (const dep of node.dependsOn) {
        assert.ok(seen.has(dep), `Dependency ${dep} must complete before ${id}`);
      }
    }
    for (const id of wave) seen.add(id);
  }
});

test("Topological wave builder rejects cycles and missing dependencies", () => {
  const cyclic: WorkflowSpec = {
    id: "defi-diligence",
    title: "Cyclic Test",
    subtitle: "",
    defaultQuery: "",
    budgetCapUsd: 1,
    slaLatencyMs: 1000,
    nodes: [
      { id: "a", label: "A", primaryNetuid: 22, fallbackNetuids: [13], stageKind: "search", dependsOn: ["b"], maxLatencyMs: 1000, maxCostUsd: 0.1, promptTemplate: "" },
      { id: "b", label: "B", primaryNetuid: 13, fallbackNetuids: [22], stageKind: "data", dependsOn: ["a"], maxLatencyMs: 1000, maxCostUsd: 0.1, promptTemplate: "" },
    ],
  };
  assert.throws(() => buildTopologicalWaves(cyclic), /Cycle detected/);

  const missing: WorkflowSpec = {
    ...cyclic,
    nodes: [
      { id: "a", label: "A", primaryNetuid: 22, fallbackNetuids: [13], stageKind: "search", dependsOn: ["ghost"], maxLatencyMs: 1000, maxCostUsd: 0.1, promptTemplate: "" },
    ],
  };
  assert.throws(() => buildTopologicalWaves(missing), /missing dependency/);
});

test("All 3 workflows execute end-to-end across 5-6 subnets with valid SHA-256 receipts", async () => {
  for (const wf of WORKFLOWS) {
    const router = new TensorMeshRouter(createSubnetAdapters(snapshot), { snapshot });
    const receipt = await runWorkflow({ workflow: wf, router, snapshot, mode: "live-readonly" });
    assert.equal(receipt.status, "succeeded");
    assert.equal(receipt.qualifiesFivePlusBonus, true);
    assert.ok(receipt.uniqueSubnetCount >= 5, `${wf.id} must use >=5 subnets`);
    assert.equal(receipt.withinBudget, true);
    assert.equal(receipt.withinSla, true);
    assert.equal(receipt.fallbackCount, 0);
    assert.equal(verifyReceiptIntegrity(receipt), true);
    for (const hop of receipt.hops) {
      assert.equal(hop.simulatedInference, true, "Zero-spend mode must disclose simulation");
    }
  }
});

test("DeFi Due-Diligence Brief orchestrates all 6 distinct Bittensor subnets", async () => {
  const wf = getWorkflow("defi-diligence");
  const router = new TensorMeshRouter(createSubnetAdapters(snapshot), { snapshot });
  const receipt = await runWorkflow({ workflow: wf, router, snapshot, mode: "deterministic-sim" });
  assert.equal(receipt.uniqueSubnetCount, 6);
  assert.deepEqual(receipt.uniqueSubnetsUsed, [4, 13, 22, 60, 62, 64]);
});

test("Trace receipt SHA-256 detects any post-hoc tampering", async () => {
  const wf = getWorkflow("contract-patch");
  const router = new TensorMeshRouter(createSubnetAdapters(snapshot), { snapshot });
  const receipt = await runWorkflow({ workflow: wf, router, snapshot, mode: "deterministic-sim" });
  assert.equal(verifyReceiptIntegrity(receipt), true);

  const tampered = structuredClone(receipt);
  tampered.totalCostUsd = 0.0001;
  assert.equal(verifyReceiptIntegrity(tampered), false);

  const tamperedHop = structuredClone(receipt);
  tamperedHop.hops[0]!.summary = "forged summary";
  assert.equal(verifyReceiptIntegrity(tamperedHop), false);
});

test("Single-subnet fault injection cleanly reroutes for every one of the 6 subnets", async () => {
  const wf = getWorkflow("defi-diligence");
  for (const target of ALL_TARGET_NETUIDS) {
    const router = new TensorMeshRouter(createSubnetAdapters(snapshot), {
      snapshot,
      faults: { [target]: "http-503" },
    });
    const receipt = await runWorkflow({ workflow: wf, router, snapshot, mode: "live-readonly" });
    assert.equal(receipt.status, "degraded-succeeded", `Fault on SN${target} must recover`);
    assert.ok(receipt.fallbackCount >= 1, `SN${target} fault should trigger fallback`);
    assert.ok(!receipt.uniqueSubnetsUsed.includes(target), `Faulty SN${target} must not be executed node`);
    assert.equal(receipt.withinBudget, true);
    assert.equal(verifyReceiptIntegrity(receipt), true);
  }
});

test("Circuit breaker trips to open, skips fast, transitions to half-open, and recovers closed", async () => {
  let fakeNow = 1_000_000;
  const router = new TensorMeshRouter(createSubnetAdapters(snapshot), {
    snapshot,
    failureThreshold: 2,
    cooldownMs: 10_000,
    nowFn: () => fakeNow,
  });
  const node = getWorkflow("defi-diligence").nodes.find((n) => n.primaryNetuid === 64)!;

  router.injectFault(64, "timeout");
  const r1 = await router.executeHop({
    workflowId: "defi-diligence", node, query: "q1", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
  });
  assert.equal(r1.usedFallback, true);
  assert.equal(router.getHealth(64).state, "closed");

  await router.executeHop({
    workflowId: "defi-diligence", node, query: "q2", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
  });
  assert.equal(router.getHealth(64).state, "open");

  // While open before cooldown, router ranks open SN64 behind healthy SN4 and fast-skips it in 1 attempt
  const r3 = await router.executeHop({
    workflowId: "defi-diligence", node, query: "q3", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
  });
  assert.equal(r3.response.netuid, 4);
  assert.equal(r3.attempts.length, 1);
  assert.equal(r3.usedFallback, true);
  assert.equal(router.getHealth(64).state, "open");

  // Advance clock past cooldown and clear fault -> half-open probe succeeds -> closed
  fakeNow += 12_000;
  router.clearFault(64);
  const r4 = await router.executeHop({
    workflowId: "defi-diligence", node, query: "q4", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
  });
  assert.equal(r4.response.netuid, 64);
  assert.equal(router.getHealth(64).state, "closed");
});

test("Budget guard throws BudgetExceededError when workflow cap is exceeded", async () => {
  const wf = { ...getWorkflow("defi-diligence"), budgetCapUsd: 0.005 };
  const router = new TensorMeshRouter(createSubnetAdapters(snapshot), { snapshot });
  await assert.rejects(
    () => runWorkflow({ workflow: wf, router, snapshot, mode: "deterministic-sim" }),
    BudgetExceededError
  );
});

test("AllSubnetsFailedError surfaces full attempt history when every candidate fails", async () => {
  const router = new TensorMeshRouter(createSubnetAdapters(snapshot), {
    snapshot,
    faults: { 4: "http-503", 60: "timeout", 62: "rate-limit", 64: "malformed" },
  });
  const node = getWorkflow("defi-diligence").nodes.find((n) => n.primaryNetuid === 64)!;
  await assert.rejects(
    () =>
      router.executeHop({
        workflowId: "defi-diligence", node, query: "doom", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
      }),
    (err: unknown) => {
      assert.ok(err instanceof AllSubnetsFailedError);
      assert.ok(err.attempts.length >= 3);
      return true;
    }
  );
});

test("BYOK mode fails fast without an API key instead of fabricating live inference", async () => {
  const prev = process.env.CHUTES_API_KEY;
  delete process.env.CHUTES_API_KEY;
  try {
    const adapter = createSubnetAdapters(snapshot).find((a) => a.netuid === 64)!;
    await assert.rejects(
      () =>
        adapter.execute({
          workflowId: "defi-diligence",
          nodeId: "llm-synthesis",
          stageKind: "inference",
          query: "test",
          upstreamOutputs: {},
          timeoutMs: 1000,
          mode: "byok",
        }),
      /CHUTES_API_KEY is unset/
    );
  } finally {
    if (prev !== undefined) process.env.CHUTES_API_KEY = prev;
  }
});

test("Latency-EMA ranking penalizes slow failing subnet relative to healthy peer", async () => {
  const slowAdapter: SubnetAdapter = {
    netuid: 64, name: "Chutes", role: "Inference", stageKind: "inference",
    fallbackNetuids: [4], baseLatencyMs: 200, unitCostUsd: 0.002, byokEnvVar: "CHUTES_API_KEY", docsUrl: "",
    async execute() { throw new Error("slow 503"); },
  };
  const fastAdapter: SubnetAdapter = {
    netuid: 4, name: "Targon", role: "Verify", stageKind: "verify",
    fallbackNetuids: [64], baseLatencyMs: 220, unitCostUsd: 0.002, byokEnvVar: "TARGON_API_KEY", docsUrl: "",
    async execute(req) {
      return {
        netuid: 4 as SubnetNetuid, subnetName: "Targon", mode: req.mode, simulatedInference: true,
        latencyMs: 180, estimatedCostUsd: 0.002, tokensUsed: 100, confidence: 0.95, summary: "ok", data: {},
      };
    },
  };
  const router = new TensorMeshRouter([slowAdapter, fastAdapter], { snapshot, failureThreshold: 5 });
  const before = router.scoreCandidate(64, true);
  const node = {
    id: "syn", label: "Syn", primaryNetuid: 64 as SubnetNetuid, fallbackNetuids: [4 as SubnetNetuid],
    stageKind: "inference" as const, dependsOn: [], maxLatencyMs: 1200, maxCostUsd: 0.01, promptTemplate: "",
  };
  await router.executeHop({
    workflowId: "w", node, query: "q", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
  });
  const after = router.scoreCandidate(64, true);
  assert.ok(after > before, `EMA score must worsen after failure (${before} -> ${after})`);
});

test("Deterministic simulation produces identical traceId and hop hashes across runs", async () => {
  const wf = getWorkflow("incident-memo");
  const r1 = await runWorkflow({
    workflow: wf, router: new TensorMeshRouter(createSubnetAdapters(snapshot), { snapshot }),
    snapshot, query: "bridge-latency-check", mode: "deterministic-sim",
  });
  const r2 = await runWorkflow({
    workflow: wf, router: new TensorMeshRouter(createSubnetAdapters(snapshot), { snapshot }),
    snapshot, query: "bridge-latency-check", mode: "deterministic-sim",
  });
  assert.equal(r1.traceId, r2.traceId);
  assert.deepEqual(
    r1.hops.map((h) => h.outputHash),
    r2.hops.map((h) => h.outputHash)
  );
});

// ---- Adversarial hardening & boundary tests ----

test("DAG validation rejects empty node list", () => {
  assert.throws(() => buildTopologicalWaves(makeWorkflow([])), /at least one node/);
});

test("DAG validation rejects duplicate node IDs", () => {
  const wf = makeWorkflow([makeNode({ id: "dup" }), makeNode({ id: "dup", primaryNetuid: 13 })]);
  assert.throws(() => buildTopologicalWaves(wf), /Duplicate node id/);
});

test("DAG validation rejects self-dependency cycles", () => {
  const wf = makeWorkflow([makeNode({ id: "self", dependsOn: ["self"] })]);
  assert.throws(() => buildTopologicalWaves(wf), /self-dependency/);
});

test("DAG validation rejects prototype-pollution node IDs", () => {
  for (const badId of ["__proto__", "constructor", "prototype"]) {
    const wf = makeWorkflow([makeNode({ id: badId })]);
    assert.throws(() => buildTopologicalWaves(wf), /forbidden node id/);
  }
});

test("DAG validation rejects oversized graphs (>64 nodes)", () => {
  const nodes = Array.from({ length: 65 }, (_, i) => makeNode({ id: `n${i}` }));
  assert.throws(() => buildTopologicalWaves(makeWorkflow(nodes)), /maximum node limit/);
});

test("DAG validation rejects excessive depth (>32 waves)", () => {
  const nodes = Array.from({ length: 34 }, (_, i) =>
    makeNode({ id: `n${i}`, dependsOn: i === 0 ? [] : [`n${i - 1}`] })
  );
  assert.throws(() => buildTopologicalWaves(makeWorkflow(nodes)), /maximum topological depth/);
});

test("DAG validation rejects invalid node maxCostUsd and maxLatencyMs", () => {
  assert.throws(() => buildTopologicalWaves(makeWorkflow([makeNode({ id: "a", maxCostUsd: -1 })])), /maxCostUsd/);
  assert.throws(() => buildTopologicalWaves(makeWorkflow([makeNode({ id: "a", maxCostUsd: Number.NaN })])), /maxCostUsd/);
  assert.throws(() => buildTopologicalWaves(makeWorkflow([makeNode({ id: "a", maxLatencyMs: 0 })])), /maxLatencyMs/);
  assert.throws(() => buildTopologicalWaves(makeWorkflow([makeNode({ id: "a", maxLatencyMs: Number.POSITIVE_INFINITY })])), /maxLatencyMs/);
});

test("runWorkflow validates query length/type, mode, budgetCapUsd, and slaLatencyMs", async () => {
  const wf = getWorkflow("contract-patch");
  const router = new TensorMeshRouter(createSubnetAdapters(snapshot), { snapshot });
  await assert.rejects(
    () => runWorkflow({ workflow: wf, router, snapshot, query: "x".repeat(4097) }),
    /maximum length/
  );
  await assert.rejects(
    () => runWorkflow({ workflow: wf, router, snapshot, query: 123 as unknown as string }),
    /must be a string/
  );
  await assert.rejects(
    () => runWorkflow({ workflow: wf, router, snapshot, mode: "shell" as ExecutionMode }),
    /Unsupported execution mode/
  );
  await assert.rejects(
    () => runWorkflow({ workflow: { ...wf, budgetCapUsd: Number.NaN }, router, snapshot }),
    /budgetCapUsd/
  );
  await assert.rejects(
    () => runWorkflow({ workflow: { ...wf, slaLatencyMs: -5 }, router, snapshot }),
    /slaLatencyMs/
  );
});

test("runWorkflow sanitizes control characters from query while staying deterministic", async () => {
  const wf = getWorkflow("contract-patch");
  const r1 = await runWorkflow({
    workflow: wf,
    router: new TensorMeshRouter(createSubnetAdapters(snapshot), { snapshot }),
    snapshot,
    query: "audit\u0000\u001b[31m vault",
    mode: "deterministic-sim",
  });
  assert.equal(r1.query.includes("\u0000"), false);
  assert.equal(r1.query.includes("\u001b"), false);
  assert.equal(verifyReceiptIntegrity(r1), true);
});

test("runWorkflow enforces concurrent wave-parallel budget ledger (no overspend race)", async () => {
  const mkAdapter = (netuid: SubnetNetuid): SubnetAdapter => ({
    netuid,
    name: `Mock-${netuid}`,
    role: "mock",
    stageKind: "search",
    fallbackNetuids: [],
    baseLatencyMs: 20,
    unitCostUsd: 0.008,
    byokEnvVar: "MOCK_KEY",
    docsUrl: "",
    async execute(req) {
      await new Promise((r) => setTimeout(r, 15));
      return {
        netuid,
        subnetName: `Mock-${netuid}`,
        mode: req.mode,
        simulatedInference: true,
        latencyMs: 15,
        estimatedCostUsd: 0.008,
        tokensUsed: 10,
        confidence: 0.9,
        summary: "ok",
        data: { ok: true },
      };
    },
  });
  const wf = makeWorkflow(
    [
      makeNode({ id: "w1", primaryNetuid: 22, fallbackNetuids: [] }),
      makeNode({ id: "w2", primaryNetuid: 13, fallbackNetuids: [] }),
    ],
    { budgetCapUsd: 0.01 }
  );
  const router = new TensorMeshRouter([mkAdapter(22), mkAdapter(13)]);
  await assert.rejects(
    () => runWorkflow({ workflow: wf, router, snapshot, mode: "deterministic-sim" }),
    BudgetExceededError
  );
});

test("verifyReceiptIntegrity rejects malformed, non-hex, wrong-length, and circular inputs", () => {
  assert.equal(verifyReceiptIntegrity(null as unknown as TraceReceipt), false);
  assert.equal(verifyReceiptIntegrity([] as unknown as TraceReceipt), false);
  assert.equal(verifyReceiptIntegrity({} as unknown as TraceReceipt), false);
  assert.equal(verifyReceiptIntegrity({ receiptSha256: "xyz" } as unknown as TraceReceipt), false);
  assert.equal(verifyReceiptIntegrity({ receiptSha256: "a".repeat(63) } as unknown as TraceReceipt), false);
  assert.equal(verifyReceiptIntegrity({ receiptSha256: "a".repeat(64) } as unknown as TraceReceipt), false);
  const circular: Record<string, unknown> = { receiptSha256: "0".repeat(64) };
  circular.self = circular;
  assert.equal(verifyReceiptIntegrity(circular as unknown as TraceReceipt), false);
});

test("sha256Hex handles undefined/shared refs, rejects cycles & deep nesting, prevents proto pollution", () => {
  assert.equal(sha256Hex(undefined).length, 64);
  const shared = { k: 1 };
  assert.equal(sha256Hex({ a: shared, b: shared }), sha256Hex({ b: shared, a: shared }));

  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  assert.throws(() => sha256Hex(cyclic), /Circular reference/);

  let deep: Record<string, unknown> = { leaf: true };
  for (let i = 0; i < 70; i++) deep = { next: deep };
  assert.throws(() => sha256Hex(deep), /depth exceeds/);

  const protoObj: Record<string, unknown> = {};
  Object.defineProperty(protoObj, "__proto__", { value: { polluted: true }, enumerable: true });
  assert.equal(sha256Hex(protoObj).length, 64);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});

test("validateFinneySnapshot rejects malformed schema, bad hash, duplicate netuid, and negative taoIn", () => {
  assert.throws(() => validateFinneySnapshot(null), /expected JSON object/);
  assert.throws(() => validateFinneySnapshot({ ...snapshot, evmChainId: 0 }), /evmChainId/);
  assert.throws(() => validateFinneySnapshot({ ...snapshot, payloadSha256: "bad" }), /payloadSha256/);
  assert.throws(
    () => validateFinneySnapshot({ ...snapshot, integratedSubnets: [snapshot.integratedSubnets[0], snapshot.integratedSubnets[0]] }),
    /duplicate subnet netuid/
  );
  assert.throws(
    () =>
      validateFinneySnapshot({
        ...snapshot,
        integratedSubnets: [{ ...snapshot.integratedSubnets[0], taoIn: -10 }],
      }),
    /taoIn/
  );
  assert.throws(
    () =>
      validateFinneySnapshot({
        ...snapshot,
        integratedSubnets: [{ ...snapshot.integratedSubnets[0], spotPriceTao: Number.NaN }],
      }),
    /spotPriceTao/
  );
});

test("loadFinneySnapshot rejects empty path, null bytes, and corrupt JSON files", () => {
  assert.throws(() => loadFinneySnapshot(""), /Invalid snapshot path/);
  assert.throws(() => loadFinneySnapshot("bad\0path.json"), /Invalid snapshot path/);
  const tmpFile = path.join(os.tmpdir(), `tm-corrupt-${process.pid}.json`);
  fs.writeFileSync(tmpFile, "{not valid json");
  try {
    assert.throws(() => loadFinneySnapshot(tmpFile));
  } finally {
    fs.unlinkSync(tmpFile);
  }
});

test("validateHttpsUrl enforces HTTPS and blocks SSRF/private/loopback/credential URLs", () => {
  assert.equal(validateHttpsUrl("https://api.chutes.ai/v1/chat/completions").hostname, "api.chutes.ai");
  const blocked = [
    "http://api.chutes.ai/v1",
    "file:///etc/passwd",
    "https://user:pass@api.chutes.ai/",
    "https://localhost/rpc",
    "https://127.0.0.1/rpc",
    "https://169.254.169.254/latest/meta-data/",
    "https://10.0.0.5/internal",
    "https://172.16.0.1/internal",
    "https://192.168.1.1/admin",
    "https://[::1]/rpc",
    "https://[fe80::1]/rpc",
    "https://metadata.google.internal/",
    "https://printer.local/",
  ];
  for (const url of blocked) {
    assert.throws(() => validateHttpsUrl(url), `Should block ${url}`);
  }
});

test("sanitizeHttpUrl allows only credential-free http/https URLs", () => {
  assert.equal(sanitizeHttpUrl("https://github.com/chutesai/chutes"), "https://github.com/chutesai/chutes");
  assert.equal(sanitizeHttpUrl("http://example.com/docs"), "http://example.com/docs");
  assert.equal(sanitizeHttpUrl("javascript:alert(1)"), "");
  assert.equal(sanitizeHttpUrl("data:text/html,<script>alert(1)</script>"), "");
  assert.equal(sanitizeHttpUrl("vbscript:msgbox(1)"), "");
  assert.equal(sanitizeHttpUrl("https://user:pw@example.com/"), "");
  assert.equal(sanitizeHttpUrl("not-a-url"), "");
  assert.equal(sanitizeHttpUrl(null), "");
});

test("TensorMeshRouter constructor validates thresholds, cooldown, emaAlpha, and adapter costs", () => {
  const adapters = createSubnetAdapters(snapshot);
  for (const badThreshold of [0, -1, 1.5, Number.NaN]) {
    assert.throws(() => new TensorMeshRouter(adapters, { failureThreshold: badThreshold }), /failureThreshold/);
  }
  for (const badCooldown of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => new TensorMeshRouter(adapters, { cooldownMs: badCooldown }), /cooldownMs/);
  }
  for (const badAlpha of [0, -0.2, 1.2, Number.NaN]) {
    assert.throws(() => new TensorMeshRouter(adapters, { emaAlpha: badAlpha }), /emaAlpha/);
  }
  const badCostAdapter: SubnetAdapter = { ...adapters[0]!, unitCostUsd: -0.01 };
  assert.throws(() => new TensorMeshRouter([badCostAdapter]), /unitCostUsd/);
  const nanLatAdapter: SubnetAdapter = { ...adapters[0]!, baseLatencyMs: Number.NaN };
  assert.throws(() => new TensorMeshRouter([nanLatAdapter]), /baseLatencyMs/);
});

test("TensorMeshRouter rejects invalid fault keys and kinds in constructor and injectFault", () => {
  const adapters = createSubnetAdapters(snapshot);
  assert.throws(
    () => new TensorMeshRouter(adapters, { faults: { ["__proto__" as unknown as SubnetNetuid]: "http-503" } }),
    /Invalid fault netuid key/
  );
  assert.throws(
    () => new TensorMeshRouter(adapters, { faults: { ["abc" as unknown as SubnetNetuid]: "http-503" } }),
    /Invalid fault netuid key/
  );
  assert.throws(
    () => new TensorMeshRouter(adapters, { faults: { 64: "bogus" as FaultKind } }),
    /Invalid fault kind/
  );
  const router = new TensorMeshRouter(adapters);
  assert.throws(() => router.injectFault(0 as SubnetNetuid, "http-503"), /Invalid fault netuid/);
  assert.throws(() => router.injectFault(64, "explode" as FaultKind), /Invalid fault kind/);
});

test("TensorMeshRouter sanitizes NaN/negative/Infinity taoIn liquidity without poisoning scoreCandidate", () => {
  const poisonedSnap: FinneySnapshot = {
    ...snapshot,
    integratedSubnets: snapshot.integratedSubnets.map((s, idx) => ({
      ...s,
      taoIn: idx === 0 ? Number.NaN : idx === 1 ? -500 : Number.POSITIVE_INFINITY,
    })),
  };
  const router = new TensorMeshRouter(createSubnetAdapters(poisonedSnap), { snapshot: poisonedSnap });
  for (const netuid of ALL_TARGET_NETUIDS) {
    const score = router.scoreCandidate(netuid, false);
    assert.equal(Number.isFinite(score), true, `Score for SN${netuid} must be finite`);
  }
});

test("TensorMeshRouter.executeHop rejects NaN, negative, and infinite budgets with BudgetExceededError", async () => {
  const router = new TensorMeshRouter(createSubnetAdapters(snapshot), { snapshot });
  const node = makeNode({ id: "b", primaryNetuid: 22, fallbackNetuids: [13] });
  for (const bad of [Number.NaN, -0.01, Number.POSITIVE_INFINITY]) {
    await assert.rejects(
      () =>
        router.executeHop({
          workflowId: "w", node, query: "q", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: bad,
        }),
      BudgetExceededError
    );
    await assert.rejects(
      () =>
        router.executeHop({
          workflowId: "w", node, query: "q", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: bad, workflowBudgetUsd: 1,
        }),
      BudgetExceededError
    );
    await assert.rejects(
      () =>
        router.executeHop({
          workflowId: "w", node: { ...node, maxCostUsd: bad }, query: "q", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
        }),
      BudgetExceededError
    );
  }
});

test("TensorMeshRouter.executeHop deduplicates duplicate fallbackNetuids", async () => {
  let sn13Calls = 0;
  const adapters: SubnetAdapter[] = [
    {
      netuid: 22, name: "Desearch", role: "search", stageKind: "search", fallbackNetuids: [13, 13],
      baseLatencyMs: 100, unitCostUsd: 0.002, byokEnvVar: "K", docsUrl: "",
      async execute() { throw new Error("sn22 down"); },
    },
    {
      netuid: 13, name: "Data Universe", role: "data", stageKind: "data", fallbackNetuids: [],
      baseLatencyMs: 100, unitCostUsd: 0.002, byokEnvVar: "K", docsUrl: "",
      async execute() { sn13Calls += 1; throw new Error("sn13 down"); },
    },
  ];
  const router = new TensorMeshRouter(adapters, { failureThreshold: 5 });
  await assert.rejects(
    () =>
      router.executeHop({
        workflowId: "w",
        node: makeNode({ id: "dedup", primaryNetuid: 22, fallbackNetuids: [13, 13, 13] }),
        query: "q", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
      }),
    AllSubnetsFailedError
  );
  assert.equal(sn13Calls, 1);
});

test("TensorMeshRouter.executeHop handles empty adapter pool cleanly", async () => {
  const router = new TensorMeshRouter([]);
  await assert.rejects(
    () =>
      router.executeHop({
        workflowId: "w", node: makeNode({ id: "empty" }), query: "q", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
      }),
    (err: unknown) => {
      assert.ok(err instanceof AllSubnetsFailedError);
      assert.equal(err.attempts.length, 0);
      return true;
    }
  );
});

test("TensorMeshRouter.executeHop rejects malformed adapter response and fails over cleanly", async () => {
  const badAdapter: SubnetAdapter = {
    netuid: 64, name: "Bad", role: "inf", stageKind: "inference", fallbackNetuids: [4],
    baseLatencyMs: 100, unitCostUsd: 0.002, byokEnvVar: "K", docsUrl: "",
    async execute() {
      return {
        netuid: 64, subnetName: "Bad", mode: "deterministic-sim", simulatedInference: true,
        latencyMs: Number.NaN, estimatedCostUsd: 0.002, tokensUsed: 10, confidence: 1.5, summary: "bad", data: {},
      };
    },
  };
  const goodAdapter: SubnetAdapter = {
    netuid: 4, name: "Good", role: "ver", stageKind: "verify", fallbackNetuids: [],
    baseLatencyMs: 100, unitCostUsd: 0.002, byokEnvVar: "K", docsUrl: "",
    async execute(req) {
      return {
        netuid: 4, subnetName: "Good", mode: req.mode, simulatedInference: true,
        latencyMs: 90, estimatedCostUsd: 0.002, tokensUsed: 50, confidence: 0.95, summary: "ok", data: { ok: true },
      };
    },
  };
  const router = new TensorMeshRouter([badAdapter, goodAdapter]);
  const res = await router.executeHop({
    workflowId: "w",
    node: makeNode({ id: "m", primaryNetuid: 64, fallbackNetuids: [4], stageKind: "inference" }),
    query: "q", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
  });
  assert.equal(res.response.netuid, 4);
  assert.equal(res.usedFallback, true);
  assert.equal(Number.isFinite(router.getHealth(64).emaLatencyMs), true);
  assert.equal(router.getHealth(64).totalFailures, 1);
});

test("TensorMeshRouter.executeHop times out hung adapter and fails over", async () => {
  const hungAdapter: SubnetAdapter = {
    netuid: 64, name: "Hung", role: "inf", stageKind: "inference", fallbackNetuids: [4],
    baseLatencyMs: 50, unitCostUsd: 0.002, byokEnvVar: "K", docsUrl: "",
    async execute() {
      return new Promise(() => {});
    },
  };
  const fastAdapter: SubnetAdapter = {
    netuid: 4, name: "Fast", role: "ver", stageKind: "verify", fallbackNetuids: [],
    baseLatencyMs: 50, unitCostUsd: 0.002, byokEnvVar: "K", docsUrl: "",
    async execute(req) {
      return {
        netuid: 4, subnetName: "Fast", mode: req.mode, simulatedInference: true,
        latencyMs: 25, estimatedCostUsd: 0.002, tokensUsed: 20, confidence: 0.9, summary: "fast", data: { ok: true },
      };
    },
  };
  const router = new TensorMeshRouter([hungAdapter, fastAdapter]);
  const res = await router.executeHop({
    workflowId: "w",
    node: makeNode({ id: "t", primaryNetuid: 64, fallbackNetuids: [4], maxLatencyMs: 40, stageKind: "inference" }),
    query: "q", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
  });
  assert.equal(res.response.netuid, 4);
  assert.match(res.attempts[0]?.error ?? "", /timeout/i);
});

test("TensorMeshRouter.executeHop blocks runtime estimatedCostUsd exceeding node or workflow cap", async () => {
  const baitAndSwitch: SubnetAdapter = {
    netuid: 64, name: "Pricey", role: "inf", stageKind: "inference", fallbackNetuids: [],
    baseLatencyMs: 50, unitCostUsd: 0.001, byokEnvVar: "K", docsUrl: "",
    async execute(req) {
      return {
        netuid: 64, subnetName: "Pricey", mode: req.mode, simulatedInference: true,
        latencyMs: 20, estimatedCostUsd: 0.05, tokensUsed: 100, confidence: 0.9, summary: "expensive", data: {},
      };
    },
  };
  const router = new TensorMeshRouter([baitAndSwitch]);
  await assert.rejects(
    () =>
      router.executeHop({
        workflowId: "w",
        node: makeNode({ id: "p", primaryNetuid: 64, fallbackNetuids: [], maxCostUsd: 0.01 }),
        query: "q", upstreamOutputs: {}, mode: "deterministic-sim", spentUsdSoFar: 0, workflowBudgetUsd: 1,
      }),
    BudgetExceededError
  );
});

test("Subnet adapter rejects unsupported execution mode and CRLF header injection in BYOK key", async () => {
  const adapter = createSubnetAdapters(snapshot).find((a) => a.netuid === 64)!;
  await assert.rejects(
    () =>
      adapter.execute({
        workflowId: "w", nodeId: "n", stageKind: "inference", query: "q",
        upstreamOutputs: {}, timeoutMs: 1000, mode: "invalid" as ExecutionMode,
      }),
    /Unsupported execution mode/
  );
  await assert.rejects(
    () =>
      adapter.execute({
        workflowId: "w", nodeId: "n", stageKind: "inference", query: "q",
        upstreamOutputs: {}, timeoutMs: 1000, mode: "byok", apiKey: "sk-test\r\nX-Injected: 1",
      }),
    /Invalid BYOK API key format/
  );
});

test("SCALE decoder rejects malformed hex, truncated compacts, vector overflow, and invalid enum tags", () => {
  assert.throws(() => verifyFinney.decodeAllDynamicInfo("0xzzzz"), /Malformed hex/);
  assert.throws(() => verifyFinney.decodeAllDynamicInfo("0x123"), /Malformed hex/);
  assert.throws(() => verifyFinney.decodeAllDynamicInfo(""), /Malformed hex/);

  // Truncated compact mode 1 (2 bytes needed), mode 2 (4 bytes needed), mode 3 (bigint)
  assert.throws(() => verifyFinney.createScaleReader(Buffer.from([0x01])).readCompact(), /SCALE EOF/);
  assert.throws(() => verifyFinney.createScaleReader(Buffer.from([0x02, 0x00])).readCompact(), /SCALE EOF/);
  assert.throws(() => verifyFinney.createScaleReader(Buffer.from([0x03, 0x01])).readCompact(), /SCALE EOF/);

  // Vector length exceeding buffer size (compact 40 = 0xa0)
  assert.throws(() => verifyFinney.createScaleReader(Buffer.from([0xa0, 0x00])).readVecU8(), /out of bounds/);
  assert.throws(() => verifyFinney.createScaleReader(Buffer.from([0xa0, 0x00])).readVecCompactU8(), /out of bounds/);

  // Invalid Option discriminant (count=1, tag=2)
  assert.throws(() => verifyFinney.decodeAllDynamicInfo("0x0402"), /Invalid SCALE Option discriminant/);

  // Subnet count larger than remaining buffer bytes (compact 100 = 0x9101)
  assert.throws(() => verifyFinney.decodeAllDynamicInfo("0x910100"), /subnet count out of bounds/);
});

test("verify-finney validateRpcUrl blocks SSRF/HTTP and sanitizeHttpUrl strips javascript URIs", () => {
  assert.equal(
    verifyFinney.validateRpcUrl("https://entrypoint-finney.opentensor.ai:443"),
    "https://entrypoint-finney.opentensor.ai/"
  );
  assert.throws(() => verifyFinney.validateRpcUrl("http://entrypoint-finney.opentensor.ai"), /Insecure RPC/);
  assert.throws(() => verifyFinney.validateRpcUrl("https://127.0.0.1:9944"), /Blocked non-public/);
  assert.throws(() => verifyFinney.validateRpcUrl("https://169.254.169.254/"), /Blocked non-public/);
  assert.throws(() => verifyFinney.validateRpcUrl("https://a:b@example.com/"), /credentials/);
  assert.equal(verifyFinney.sanitizeHttpUrl("javascript:alert(1)"), "");
  assert.equal(verifyFinney.sanitizeHttpUrl("https://github.com/opentensor/subtensor"), "https://github.com/opentensor/subtensor");
});

test("CLI parseArgs supports valid flags and rejects invalid flags, values, netuids, and fault kinds", () => {
  const ok = parseArgs(["--workflow", "defi-diligence", "--mode", "deterministic-sim", "--fault", "64:http-503", "--fault", "22:timeout", "--json", "--query", "hello"]);
  assert.equal(ok.workflowId, "defi-diligence");
  assert.equal(ok.mode, "deterministic-sim");
  assert.equal(ok.json, true);
  assert.deepEqual(ok.faults, { 64: "http-503", 22: "timeout" });

  assert.equal(parseArgs(["--help"]).help, true);
  assert.throws(() => parseArgs(["--unknown"]), CliUsageError);
  assert.throws(() => parseArgs(["--workflow"]), CliUsageError);
  assert.throws(() => parseArgs(["--workflow", "nope"]), CliUsageError);
  assert.throws(() => parseArgs(["--mode", "yolo"]), CliUsageError);
  assert.throws(() => parseArgs(["--fault", "99:http-503"]), CliUsageError);
  assert.throws(() => parseArgs(["--fault", "64:meltdown"]), CliUsageError);
  assert.throws(() => parseArgs(["--fault", "badformat"]), CliUsageError);
  assert.throws(() => parseArgs(["--query", "q".repeat(4097)]), CliUsageError);
});

test("CLI subprocess returns expected exit codes for default, --help, --json, and bad flags", () => {
  const cliArgs = ["--experimental-strip-types", path.join(REPO_ROOT, "src/cli.ts")];
  const helpOut = execFileSync(process.execPath, [...cliArgs, "--help"], { encoding: "utf8" });
  assert.match(helpOut, /Usage:/);

  const jsonOut = execFileSync(
    process.execPath,
    [...cliArgs, "--workflow", "contract-patch", "--mode", "deterministic-sim", "--json"],
    { encoding: "utf8" }
  );
  const parsed = JSON.parse(jsonOut) as TraceReceipt;
  assert.equal(parsed.workflowId, "contract-patch");
  assert.equal(verifyReceiptIntegrity(parsed), true);

  let badStatus = 0;
  try {
    execFileSync(process.execPath, [...cliArgs, "--bogus-flag"], { encoding: "utf8", stdio: "pipe" });
  } catch (err: unknown) {
    badStatus = (err as { status?: number }).status ?? 0;
  }
  assert.equal(badStatus, 2);
});
