/**
 * src/adapters/base.ts
 * Shared helpers for Bittensor subnet adapters.
 * Supports three explicit modes:
 *   - "live-readonly": Attaches live Finney on-chain telemetry (zero spend, no paid API calls).
 *   - "byok": User supplies their own subnet gateway API key via env/request; falls back cleanly if absent.
 *   - "deterministic-sim": Reproducible zero-cost local replay for CI, testing, and browser demos.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FinneySnapshot, FinneySubnetTelemetry, SubnetNetuid } from "../types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SNAPSHOT_PATH = path.resolve(__dirname, "../../docs/finney-snapshot.json");
const MAX_SORT_DEPTH = 64;
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function isDangerousKey(key: string): boolean {
  return DANGEROUS_KEYS.has(key);
}

export function sanitizeControlChars(input: string, maxLen = 4096): string {
  return input
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "")
    .trim()
    .slice(0, maxLen);
}

function isPrivateOrLocalHost(hostname: string): boolean {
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

export function validateHttpsUrl(raw: string): URL {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new Error("Invalid endpoint URL: must be a non-empty string");
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid endpoint URL: ${raw}`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`Insecure endpoint protocol "${parsed.protocol}" rejected (https: required)`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Endpoint URL credentials are not allowed");
  }
  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error(`Blocked non-public endpoint host "${parsed.hostname}"`);
  }
  return parsed;
}

export function sanitizeHttpUrl(raw: unknown): string {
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

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function sha256Hex(value: unknown): string {
  const canonical =
    value === undefined
      ? "undefined"
      : typeof value === "string"
        ? value
        : JSON.stringify(sortKeys(value, new WeakSet<object>(), 0));
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

function sortKeys(input: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (depth > MAX_SORT_DEPTH) {
    throw new RangeError(`Canonical serialization depth exceeds ${MAX_SORT_DEPTH}`);
  }
  if (Array.isArray(input)) {
    if (seen.has(input)) {
      throw new TypeError("Circular reference detected during canonical serialization");
    }
    seen.add(input);
    try {
      return input.map((item) => sortKeys(item, seen, depth + 1));
    } finally {
      seen.delete(input);
    }
  }
  if (input && typeof input === "object") {
    if (seen.has(input)) {
      throw new TypeError("Circular reference detected during canonical serialization");
    }
    seen.add(input);
    try {
      const out: Record<string, unknown> = {};
      const record = input as Record<string, unknown>;
      for (const key of Object.keys(record).sort()) {
        Object.defineProperty(out, key, {
          value: sortKeys(record[key], seen, depth + 1),
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
      return out;
    } finally {
      seen.delete(input);
    }
  }
  return input;
}

export function deterministicInt(seed: string, min: number, max: number): number {
  const digest = crypto.createHash("sha256").update(seed).digest();
  const n = digest.readUInt32BE(0);
  const span = Math.max(1, max - min + 1);
  return min + (n % span);
}

export function validateFinneySnapshot(input: unknown): FinneySnapshot {
  if (!isPlainObject(input)) {
    throw new Error("Invalid Finney snapshot: expected JSON object");
  }
  const evmChainId = input.evmChainId;
  const substrateBlockNumber = input.substrateBlockNumber;
  const totalActiveSubnets = input.totalActiveSubnets;
  const payloadSha256 = input.payloadSha256;
  const integratedSubnets = input.integratedSubnets;

  if (typeof evmChainId !== "number" || !Number.isSafeInteger(evmChainId) || evmChainId <= 0) {
    throw new Error("Invalid Finney snapshot: evmChainId must be a positive integer");
  }
  if (
    typeof substrateBlockNumber !== "number" ||
    !Number.isSafeInteger(substrateBlockNumber) ||
    substrateBlockNumber < 0
  ) {
    throw new Error("Invalid Finney snapshot: substrateBlockNumber must be a non-negative integer");
  }
  if (
    typeof totalActiveSubnets !== "number" ||
    !Number.isSafeInteger(totalActiveSubnets) ||
    totalActiveSubnets < 0
  ) {
    throw new Error("Invalid Finney snapshot: totalActiveSubnets must be a non-negative integer");
  }
  if (typeof payloadSha256 !== "string" || !/^[0-9a-f]{64}$/.test(payloadSha256)) {
    throw new Error("Invalid Finney snapshot: payloadSha256 must be 64 lowercase hex chars");
  }
  if (!Array.isArray(integratedSubnets)) {
    throw new Error("Invalid Finney snapshot: integratedSubnets must be an array");
  }

  const seenNetuids = new Set<number>();
  for (const item of integratedSubnets) {
    if (!isPlainObject(item)) {
      throw new Error("Invalid Finney snapshot: subnet entry must be an object");
    }
    const netuid = item.netuid;
    if (typeof netuid !== "number" || !Number.isSafeInteger(netuid) || netuid <= 0) {
      throw new Error("Invalid Finney snapshot: subnet netuid must be a positive integer");
    }
    if (seenNetuids.has(netuid)) {
      throw new Error(`Invalid Finney snapshot: duplicate subnet netuid ${netuid}`);
    }
    seenNetuids.add(netuid);
    if (typeof item.name !== "string" || item.name.trim().length === 0) {
      throw new Error(`Invalid Finney snapshot: SN${netuid} name must be a non-empty string`);
    }
    if (typeof item.taoIn !== "number" || !Number.isFinite(item.taoIn) || item.taoIn < 0) {
      throw new Error(`Invalid Finney snapshot: SN${netuid} taoIn must be finite and >= 0`);
    }
    if (typeof item.spotPriceTao !== "number" || !Number.isFinite(item.spotPriceTao) || item.spotPriceTao < 0) {
      throw new Error(`Invalid Finney snapshot: SN${netuid} spotPriceTao must be finite and >= 0`);
    }
  }

  return input as unknown as FinneySnapshot;
}

export function loadFinneySnapshot(customPath?: string): FinneySnapshot {
  const target = customPath ?? DEFAULT_SNAPSHOT_PATH;
  if (typeof target !== "string" || target.trim().length === 0 || target.includes("\0")) {
    throw new Error("Invalid snapshot path");
  }
  const raw = fs.readFileSync(target, "utf8");
  const parsed: unknown = JSON.parse(raw);
  return validateFinneySnapshot(parsed);
}

export function getTelemetryByNetuid(
  snapshot: FinneySnapshot,
  netuid: SubnetNetuid
): FinneySubnetTelemetry | undefined {
  return snapshot.integratedSubnets.find((s) => s.netuid === netuid);
}

export function buildFallbackTelemetry(
  netuid: SubnetNetuid,
  name: string,
  role: string
): Pick<FinneySubnetTelemetry, "netuid" | "name" | "role" | "taoIn" | "spotPriceTao"> {
  return { netuid, name, role, taoIn: 0, spotPriceTao: 0 };
}
