#!/usr/bin/env node
/**
 * scripts/verify-finney.mjs
 *
 * Zero-cost, read-only live probe against Bittensor Finney (Subtensor EVM Chain 964).
 * Decodes real on-chain `DynamicInfo` structs via `SubnetInfoRuntimeApi_get_all_dynamic_info`
 * using a strict zero-dependency SCALE decoder verified against `opentensor/subtensor`.
 *
 * Outputs verified telemetry snapshot to `docs/finney-snapshot.json`.
 * No private keys, no transactions, $0.00 spent.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_PATH = path.resolve(__dirname, "../docs/finney-snapshot.json");

const RPC_ENDPOINTS = [
  "https://entrypoint-finney.opentensor.ai:443",
  "https://lite.chain.opentensor.ai",
];

// Six verified real Bittensor subnets integrated in TensorMesh Studio
export const TARGET_NETUIDS = [4, 13, 22, 60, 62, 64];

const ROLE_MAP = {
  22: { role: "Web Search & Discovery", stageKind: "search" },
  13: { role: "Social Corpus & Retrieval Index", stageKind: "data" },
  60: { role: "Security Audit & Exploit Scan", stageKind: "security" },
  62: { role: "Code & Patch Engineering Agent", stageKind: "code" },
  64: { role: "Serverless LLM Inference & Synthesis", stageKind: "inference" },
  4: { role: "Confidential TVM Compute & Verifier", stageKind: "verify" },
};

async function rpcCall(method, params = [], timeoutMs = 20000) {
  let lastErr = null;
  for (const url of RPC_ENDPOINTS) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      const json = await res.json();
      if (json.error) throw new Error(`RPC error ${json.error.code}: ${json.error.message}`);
      return { url, result: json.result };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("All Finney RPC endpoints failed");
}

function createScaleReader(buf) {
  let off = 0;
  const readBytes = (n) => {
    if (off + n > buf.length) throw new Error(`SCALE EOF at ${off}+${n}/${buf.length}`);
    const slice = buf.subarray(off, off + n);
    off += n;
    return slice;
  };
  const readCompact = () => {
    const first = buf[off];
    if (first === undefined) throw new Error(`SCALE compact EOF at ${off}`);
    const mode = first & 0x03;
    if (mode === 0) {
      off += 1;
      return BigInt(first >> 2);
    }
    if (mode === 1) {
      const v = buf.readUInt16LE(off);
      off += 2;
      return BigInt(v >> 2);
    }
    if (mode === 2) {
      const v = buf.readUInt32LE(off);
      off += 4;
      return BigInt(v >> 2);
    }
    const len = (first >> 2) + 4;
    off += 1;
    let val = 0n;
    for (let i = 0; i < len; i++) {
      val |= BigInt(buf[off + i]) << BigInt(8 * i);
    }
    off += len;
    return val;
  };
  const readVecU8 = () => readBytes(Number(readCompact()));
  const readVecCompactU8 = () => {
    const len = Number(readCompact());
    const out = Buffer.alloc(len);
    for (let i = 0; i < len; i++) out[i] = Number(readCompact());
    return out;
  };
  const readU8 = () => readBytes(1)[0];
  const readI96F32 = () => {
    const b = readBytes(16);
    let val = 0n;
    for (let i = 0; i < 16; i++) val |= BigInt(b[i]) << BigInt(8 * i);
    if (val >= 1n << 127n) val -= 1n << 128n;
    return Number(val) / Number(1n << 32n);
  };
  return {
    get offset() { return off; },
    length: buf.length,
    readBytes,
    readCompact,
    readVecU8,
    readVecCompactU8,
    readU8,
    readI96F32,
  };
}

function decodeAllDynamicInfo(hexPayload) {
  const buf = Buffer.from(hexPayload.startsWith("0x") ? hexPayload.slice(2) : hexPayload, "hex");
  const r = createScaleReader(buf);
  const count = Number(r.readCompact());
  const subnets = [];
  for (let i = 0; i < count; i++) {
    if (r.readU8() === 0) continue;
    const netuid = Number(r.readCompact());
    const ownerHotkeyHex = "0x" + r.readBytes(32).toString("hex");
    const ownerColdkeyHex = "0x" + r.readBytes(32).toString("hex");
    const rawName = r.readVecCompactU8().toString("utf8");
    const tokenSymbol = r.readVecCompactU8().toString("utf8");
    const tempo = Number(r.readCompact());
    const lastStep = Number(r.readCompact());
    const blocksSinceLastStep = Number(r.readCompact());
    const _emission = r.readCompact();
    const alphaInRao = r.readCompact();
    const alphaOutRao = r.readCompact();
    const taoInRao = r.readCompact();
    const alphaOutEmissionRao = r.readCompact();
    const alphaInEmissionRao = r.readCompact();
    const taoInEmissionRao = r.readCompact();
    const pendingAlphaEmissionRao = r.readCompact();
    const _pendingRootEmissionRao = r.readCompact();
    const subnetVolumeRao = r.readCompact();
    const networkRegisteredAt = Number(r.readCompact());
    const hasId = r.readU8();
    let identity = null;
    if (hasId === 1) {
      identity = {
        name: r.readVecU8().toString("utf8"),
        github: r.readVecU8().toString("utf8"),
        contact: r.readVecU8().toString("utf8"),
        url: r.readVecU8().toString("utf8"),
        discord: r.readVecU8().toString("utf8"),
        description: r.readVecU8().toString("utf8"),
        logoUrl: r.readVecU8().toString("utf8"),
        additional: r.readVecU8().toString("utf8"),
      };
    }
    const movingPriceTao = r.readI96F32();
    const taoIn = Number(taoInRao) / 1e9;
    const alphaIn = Number(alphaInRao) / 1e9;
    const alphaOut = Number(alphaOutRao) / 1e9;
    const spotPriceTao = alphaIn > 0 ? taoIn / alphaIn : 0;

    subnets.push({
      netuid,
      name: identity?.name || rawName || `Subnet ${netuid}`,
      rawName,
      symbol: tokenSymbol || "α",
      ownerHotkeyHex,
      ownerColdkeyHex,
      tempo,
      lastStep,
      blocksSinceLastStep,
      taoIn: Number(taoIn.toFixed(2)),
      alphaIn: Number(alphaIn.toFixed(2)),
      alphaOut: Number(alphaOut.toFixed(2)),
      spotPriceTao: Number(spotPriceTao.toFixed(6)),
      movingPriceTao: Number(movingPriceTao.toFixed(6)),
      taoInEmissionPerBlock: Number((Number(taoInEmissionRao) / 1e9).toFixed(6)),
      alphaInEmissionPerBlock: Number((Number(alphaInEmissionRao) / 1e9).toFixed(6)),
      alphaOutEmissionPerBlock: Number((Number(alphaOutEmissionRao) / 1e9).toFixed(6)),
      pendingAlphaEmission: Number((Number(pendingAlphaEmissionRao) / 1e9).toFixed(4)),
      subnetVolumeTao: Number((Number(subnetVolumeRao) / 1e9).toFixed(2)),
      networkRegisteredAt,
      github: identity?.github || "",
      url: identity?.url || "",
      description: (identity?.description || "").replace(/\s+/g, " ").trim(),
    });
  }
  return {
    totalSlots: count,
    decodedCount: subnets.length,
    bytesDecoded: r.offset,
    bytesTotal: r.length,
    exactByteMatch: r.offset === r.length,
    subnets,
  };
}

async function main() {
  const startedAt = new Date().toISOString();
  const t0 = performance.now();

  const [chainRes, verRes, evmIdRes, evmBlockRes, headerRes, dynRes] = await Promise.all([
    rpcCall("system_chain"),
    rpcCall("system_version"),
    rpcCall("eth_chainId"),
    rpcCall("eth_blockNumber"),
    rpcCall("chain_getHeader"),
    rpcCall("state_call", ["SubnetInfoRuntimeApi_get_all_dynamic_info", "0x"], 30000),
  ]);

  const probeLatencyMs = Math.round(performance.now() - t0);
  const decoded = decodeAllDynamicInfo(dynRes.result);
  if (!decoded.exactByteMatch) {
    throw new Error(`SCALE decode mismatch: ${decoded.bytesDecoded}/${decoded.bytesTotal}`);
  }

  const byId = new Map(decoded.subnets.map((s) => [s.netuid, s]));
  const integrated = TARGET_NETUIDS.map((netuid) => {
    const s = byId.get(netuid);
    if (!s) throw new Error(`Target netuid ${netuid} not found on live Finney!`);
    return {
      ...s,
      ...ROLE_MAP[netuid],
      verifiedLive: true,
    };
  });

  const payloadSha256 = crypto
    .createHash("sha256")
    .update(dynRes.result)
    .digest("hex");

  const blockNumber = parseInt(headerRes.result.number, 16);
  const evmBlockNumber = parseInt(evmBlockRes.result, 16);
  const evmChainId = parseInt(evmIdRes.result, 16);

  const snapshot = {
    schema: "tensormesh.finney.snapshot/v1",
    verifiedAt: startedAt,
    rpcEndpoint: dynRes.url,
    evmEndpoint: evmIdRes.url,
    chain: chainRes.result,
    nodeVersion: verRes.result,
    evmChainId,
    evmBlockNumber,
    substrateBlockNumber: blockNumber,
    parentHash: headerRes.result.parentHash,
    stateRoot: headerRes.result.stateRoot,
    probeLatencyMs,
    runtimeCall: "SubnetInfoRuntimeApi_get_all_dynamic_info",
    payloadBytes: decoded.bytesTotal,
    payloadSha256,
    exactScaleMatch: decoded.exactByteMatch,
    totalActiveSubnets: decoded.decodedCount,
    totalTaoInAllPools: Number(
      decoded.subnets.reduce((acc, s) => acc + s.taoIn, 0).toFixed(2)
    ),
    integratedNetuids: TARGET_NETUIDS,
    integratedSubnets: integrated,
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(snapshot, null, 2) + "\n");

  console.log(`Finney live check OK (${probeLatencyMs} ms)`);
  console.log(`  Chain: ${snapshot.chain} | EVM Chain ID: ${snapshot.evmChainId} | Block: ${snapshot.substrateBlockNumber} (EVM ${snapshot.evmBlockNumber})`);
  console.log(`  Decoded: ${snapshot.totalActiveSubnets} subnets (${decoded.bytesDecoded}/${decoded.bytesTotal} bytes exact=${decoded.exactByteMatch})`);
  console.log(`  SHA-256: ${snapshot.payloadSha256}`);
  for (const s of integrated) {
    console.log(`  SN${String(s.netuid).padEnd(2)} ${s.name.padEnd(14)} | ${s.role.padEnd(36)} | taoIn=${String(s.taoIn).padStart(9)} | px=${s.spotPriceTao.toFixed(5)} TAO | emit=${s.taoInEmissionPerBlock.toFixed(4)} | tempo=${s.tempo}`);
  }
  console.log(`Saved -> ${OUT_PATH}`);
}

main().catch((err) => {
  console.error("verify-finney failed:", err);
  process.exit(1);
});
