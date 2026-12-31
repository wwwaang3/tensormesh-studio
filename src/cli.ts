/**
 * src/cli.ts
 * Zero-cost runnable demonstration of TensorMesh Studio across all 3 workflows
 * plus a Chaos Lab failover replay (SN64 Chutes injected HTTP 503 -> SN4 Targon).
 */
import { createSubnetAdapters, loadFinneySnapshot } from "./index.ts";
import { WORKFLOWS, runWorkflow, verifyReceiptIntegrity } from "./pipeline.ts";
import { TensorMeshRouter } from "./router.ts";

async function main() {
  const snapshot = loadFinneySnapshot();
  console.log(
    `TensorMesh Studio — Finney Block #${snapshot.substrateBlockNumber} (${snapshot.totalActiveSubnets} live subnets verified, SHA-256 ${snapshot.payloadSha256.slice(0, 12)}...)`
  );

  for (const wf of WORKFLOWS) {
    const router = new TensorMeshRouter(createSubnetAdapters(snapshot), { snapshot });
    const receipt = await runWorkflow({ workflow: wf, router, snapshot, mode: "live-readonly" });
    console.log(
      `[OK] ${wf.id.padEnd(16)} | subnets=${receipt.uniqueSubnetCount} (${receipt.uniqueSubnetsUsed.map((n) => "SN" + n).join(",")}) | critPath=${receipt.criticalPathLatencyMs}ms | cost=$${receipt.totalCostUsd.toFixed(4)} | bonus5+=${receipt.qualifiesFivePlusBonus} | sha256=${verifyReceiptIntegrity(receipt)}`
    );
  }

  const chaosRouter = new TensorMeshRouter(createSubnetAdapters(snapshot), {
    snapshot,
    faults: { 64: "http-503" },
  });
  const chaosReceipt = await runWorkflow({
    workflow: WORKFLOWS[0]!,
    router: chaosRouter,
    snapshot,
    mode: "live-readonly",
  });
  console.log(
    `[CHAOS] SN64=503 -> status=${chaosReceipt.status} | fallbacks=${chaosReceipt.fallbackCount} | unique=${chaosReceipt.uniqueSubnetCount} | sha256=${verifyReceiptIntegrity(chaosReceipt)}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
