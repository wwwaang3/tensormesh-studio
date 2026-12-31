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

export function sha256Hex(value: unknown): string {
  const canonical = typeof value === "string" ? value : JSON.stringify(sortKeys(value));
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

function sortKeys(input: unknown): unknown {
  if (Array.isArray(input)) return input.map(sortKeys);
  if (input && typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(input as Record<string, unknown>).sort()) {
      out[key] = sortKeys((input as Record<string, unknown>)[key]);
    }
    return out;
  }
  return input;
}

export function deterministicInt(seed: string, min: number, max: number): number {
  const digest = crypto.createHash("sha256").update(seed).digest();
  const n = digest.readUInt32BE(0);
  const span = Math.max(1, max - min + 1);
  return min + (n % span);
}

export function loadFinneySnapshot(customPath?: string): FinneySnapshot {
  const target = customPath ?? DEFAULT_SNAPSHOT_PATH;
  const raw = fs.readFileSync(target, "utf8");
  return JSON.parse(raw) as FinneySnapshot;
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
