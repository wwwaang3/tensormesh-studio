import test from "node:test";
import assert from "node:assert/strict";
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
  verifyReceiptIntegrity,
} from "../src/index.ts";
import type { SubnetAdapter, SubnetNetuid, WorkflowSpec } from "../src/types.ts";

const snapshot = loadFinneySnapshot();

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
    assert.ok(s.name.length > 0);
  }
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
