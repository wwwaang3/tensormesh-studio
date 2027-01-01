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
const SNAPSHOT_JS_PATH = path.resolve(__dirname, "../docs/snapshot-data.js");

const MAX_RPC_BYTES = 5 * 1024 * 1024;
const MAX_VEC_BYTES = 16 * 1024;
const MAX_SUBNET_COUNT = 4096;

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

function isPrivateOrLocalHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "::1"
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  if (host.includes(":")) {
    if (
      host.startsWith("fc") ||
      host.startsWith("fd") ||
      host.startsWith("fe80:") ||
      host.startsWith("::ffff:")
    ) {
      return true;
    }
  }
  return false;
}

export function validateRpcUrl(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error("Invalid RPC URL: must be non-empty string");
  }
  const parsed = new URL(raw);
  if (parsed.protocol !== "https:") {
    throw new Error(`Insecure RPC protocol "${parsed.protocol}" rejected`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("RPC URL credentials are not allowed");
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error(`Blocked non-public RPC host "${parsed.hostname}"`);
  }
  return parsed.href;
}

export function sanitizeHttpUrl(raw) {
  if (typeof raw !== "string" || raw.trim().length === 0) return "";
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
    if (parsed.username || parsed.password) return "";
    return parsed.href;
  } catch {
    return "";
  }
}

async function readBoundedText(res, maxBytes) {
  const lenHeader = res.headers.get("content-length");
  if (lenHeader) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      throw new Error(`RPC response exceeds ${maxBytes} byte limit`);
    }
  }
  if (!res.body) {
    const text = await res.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error(`RPC response exceeds ${maxBytes} byte limit`);
    }
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`RPC response exceeds ${maxBytes} byte limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString("utf8");
}

function writeAtomic(filePath, contents) {
  const tmpPath = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmpPath, contents, "utf8");
  fs.renameSync(tmpPath, filePath);
}

async function rpcCall(method, params = [], timeoutMs = 20000) {
  const safeTimeout =
    Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.min(60_000, Math.max(500, Math.round(timeoutMs)))
      : 20_000;
  let lastErr = null;
  for (const rawUrl of RPC_ENDPOINTS) {
    try {
      const url = validateRpcUrl(rawUrl);
      const res = await fetch(url, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(safeTimeout),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
      const text = await readBoundedText(res, MAX_RPC_BYTES);
      const json = JSON.parse(text);
      if (!json || typeof json !== "object" || Array.isArray(json) || json.jsonrpc !== "2.0") {
        throw new Error(`Malformed JSON-RPC envelope from ${url}`);
      }
      if (json.error) {
        throw new Error(`RPC error ${json.error.code}: ${json.error.message}`);
      }
      if (!("result" in json) || json.result === undefined) {
        throw new Error(`Missing JSON-RPC result field for ${method} from ${url}`);
      }
      return { url, result: json.result };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("All Finney RPC endpoints failed");
}

export function createScaleReader(buf) {
  if (!Buffer.isBuffer(buf)) {
    throw new TypeError("SCALE reader expects a Buffer");
  }
  let off = 0;
  const ensure = (n) => {
    if (!Number.isInteger(n) || n < 0 || off + n > buf.length) {
      throw new Error(`SCALE EOF at ${off}+${n}/${buf.length}`);
    }
  };
  const readBytes = (n) => {
    ensure(n);
    const slice = buf.subarray(off, off + n);
    off += n;
    return slice;
  };
  const readCompact = () => {
    ensure(1);
    const first = buf[off];
    const mode = first & 0x03;
    if (mode === 0) {
      off += 1;
      return BigInt(first >>> 2);
    }
    if (mode === 1) {
      ensure(2);
      const v = buf.readUInt16LE(off);
      off += 2;
      return BigInt(v >>> 2);
    }
    if (mode === 2) {
      ensure(4);
      const v = buf.readUInt32LE(off);
      off += 4;
      return BigInt(v) >> 2n;
    }
    const len = (first >>> 2) + 4;
    if (len > 67) {
      throw new Error(`SCALE compact integer length overflow: ${len}`);
    }
    ensure(1 + len);
    off += 1;
    let val = 0n;
    for (let i = 0; i < len; i++) {
      val |= BigInt(buf[off + i]) << BigInt(8 * i);
    }
    off += len;
    return val;
  };
  const readBoundedLen = () => {
    const rawLen = readCompact();
    const maxAvail = BigInt(Math.min(buf.length - off, MAX_VEC_BYTES));
    if (rawLen < 0n || rawLen > maxAvail) {
      throw new Error(`SCALE vector length out of bounds: ${rawLen} > ${maxAvail}`);
    }
    return Number(rawLen);
  };
  const readVecU8 = () => readBytes(readBoundedLen());
  const readVecCompactU8 = () => {
    const len = readBoundedLen();
    const out = Buffer.alloc(len);
    for (let i = 0; i < len; i++) {
      const byteVal = readCompact();
      if (byteVal < 0n || byteVal > 255n) {
        throw new Error(`SCALE compact<u8> out of range: ${byteVal}`);
      }
      out[i] = Number(byteVal);
    }
    return out;
  };
  const readU8 = () => readBytes(1)[0];
  const readI96F32 = () => {
    const b = readBytes(16);
    let val = 0n;
    for (let i = 0; i < 16; i++) val |= BigInt(b[i]) << BigInt(8 * i);
    if (val >= 1n << 127n) val -= 1n << 128n;
    const num = Number(val) / Number(1n << 32n);
    if (!Number.isFinite(num)) {
      throw new Error("SCALE I96F32 decoded to non-finite value");
    }
    return num;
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

export function decodeAllDynamicInfo(hexPayload) {
  if (typeof hexPayload !== "string") {
    throw new TypeError("SCALE payload must be a hex string");
  }
  const cleanHex = hexPayload.startsWith("0x") ? hexPayload.slice(2) : hexPayload;
  if (cleanHex.length === 0 || cleanHex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleanHex)) {
    throw new Error("Malformed hex SCALE payload");
  }
  const buf = Buffer.from(cleanHex, "hex");
  const r = createScaleReader(buf);
  const rawCount = r.readCompact();
  const maxCount = BigInt(Math.min(buf.length - r.offset, MAX_SUBNET_COUNT));
  if (rawCount < 0n || rawCount > maxCount) {
    throw new Error(`SCALE subnet count out of bounds: ${rawCount} > ${maxCount}`);
  }
  const count = Number(rawCount);
  const subnets = [];
  const seenNetuids = new Set();

  for (let i = 0; i < count; i++) {
    const optionTag = r.readU8();
    if (optionTag === 0) continue;
    if (optionTag !== 1) {
      throw new Error(`Invalid SCALE Option discriminant ${optionTag} at slot ${i}`);
    }
    const netuidBig = r.readCompact();
    if (netuidBig > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error(`SCALE netuid overflow: ${netuidBig}`);
    }
    const netuid = Number(netuidBig);
    if (seenNetuids.has(netuid)) {
      throw new Error(`Duplicate subnet netuid ${netuid} in SCALE payload`);
    }
    seenNetuids.add(netuid);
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
    if (hasId !== 0 && hasId !== 1) {
      throw new Error(`Invalid SCALE identity Option discriminant ${hasId} for SN${netuid}`);
    }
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
    const taoInEmissionPerBlock = Number(taoInEmissionRao) / 1e9;
    const alphaInEmissionPerBlock = Number(alphaInEmissionRao) / 1e9;
    const alphaOutEmissionPerBlock = Number(alphaOutEmissionRao) / 1e9;
    const pendingAlphaEmission = Number(pendingAlphaEmissionRao) / 1e9;
    const subnetVolumeTao = Number(subnetVolumeRao) / 1e9;

    const numericFields = [
      taoIn,
      alphaIn,
      alphaOut,
      spotPriceTao,
      movingPriceTao,
      taoInEmissionPerBlock,
      alphaInEmissionPerBlock,
      alphaOutEmissionPerBlock,
      pendingAlphaEmission,
      subnetVolumeTao,
    ];
    if (numericFields.some((n) => !Number.isFinite(n))) {
      throw new Error(`Non-finite decoded telemetry value for SN${netuid}`);
    }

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
      taoInEmissionPerBlock: Number(taoInEmissionPerBlock.toFixed(6)),
      alphaInEmissionPerBlock: Number(alphaInEmissionPerBlock.toFixed(6)),
      alphaOutEmissionPerBlock: Number(alphaOutEmissionPerBlock.toFixed(6)),
      pendingAlphaEmission: Number(pendingAlphaEmission.toFixed(4)),
      subnetVolumeTao: Number(subnetVolumeTao.toFixed(2)),
      networkRegisteredAt,
      github: sanitizeHttpUrl(identity?.github || ""),
      url: sanitizeHttpUrl(identity?.url || ""),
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

function parseHexQuantity(raw, label) {
  if (typeof raw !== "string" || !/^0x[0-9a-fA-F]+$/.test(raw)) {
    throw new Error(`Invalid hex quantity for ${label}: ${String(raw)}`);
  }
  const value = Number.parseInt(raw, 16);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Out-of-range hex quantity for ${label}: ${raw}`);
  }
  return value;
}

function validateHexHash(raw, label) {
  if (typeof raw !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error(`Invalid 32-byte hex hash for ${label}: ${String(raw)}`);
  }
  return raw;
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

  if (typeof chainRes.result !== "string" || typeof verRes.result !== "string") {
    throw new Error("Malformed chain/version RPC response");
  }
  if (!headerRes.result || typeof headerRes.result !== "object" || Array.isArray(headerRes.result)) {
    throw new Error("Malformed chain_getHeader response");
  }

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

  const blockNumber = parseHexQuantity(headerRes.result.number, "chain_getHeader.number");
  const evmBlockNumber = parseHexQuantity(evmBlockRes.result, "eth_blockNumber");
  const evmChainId = parseHexQuantity(evmIdRes.result, "eth_chainId");
  const parentHash = validateHexHash(headerRes.result.parentHash, "chain_getHeader.parentHash");
  const stateRoot = validateHexHash(headerRes.result.stateRoot, "chain_getHeader.stateRoot");

  if (evmChainId !== 964) {
    throw new Error(`Unexpected EVM chain ID ${evmChainId} (expected Bittensor Finney 964)`);
  }
  if (blockNumber <= 0 || evmBlockNumber <= 0) {
    throw new Error(`Unexpected block height: substrate=${blockNumber} evm=${evmBlockNumber}`);
  }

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
    parentHash,
    stateRoot,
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
  writeAtomic(OUT_PATH, JSON.stringify(snapshot, null, 2) + "\n");
  writeAtomic(SNAPSHOT_JS_PATH, `window.__FINNEY_SNAPSHOT__ = ${JSON.stringify(snapshot)};\n`);

  console.log(`Finney live check OK (${probeLatencyMs} ms)`);
  console.log(`  Chain: ${snapshot.chain} | EVM Chain ID: ${snapshot.evmChainId} | Block: ${snapshot.substrateBlockNumber} (EVM ${snapshot.evmBlockNumber})`);
  console.log(`  Decoded: ${snapshot.totalActiveSubnets} subnets (${decoded.bytesDecoded}/${decoded.bytesTotal} bytes exact=${decoded.exactByteMatch})`);
  console.log(`  SHA-256: ${snapshot.payloadSha256}`);
  for (const s of integrated) {
    console.log(`  SN${String(s.netuid).padEnd(2)} ${s.name.padEnd(14)} | ${s.role.padEnd(36)} | taoIn=${String(s.taoIn).padStart(9)} | px=${s.spotPriceTao.toFixed(5)} TAO | emit=${s.taoInEmissionPerBlock.toFixed(4)} | tempo=${s.tempo}`);
  }
  console.log(`Saved -> ${OUT_PATH}`);
  console.log(`Saved -> ${SNAPSHOT_JS_PATH}`);
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((err) => {
    console.error("verify-finney failed:", err);
    process.exit(1);
  });
}
