/**
 * src/cli.ts
 * Zero-cost runnable demonstration of TensorMesh Studio across all 3 workflows
 * plus a Chaos Lab failover replay (SN64 Chutes injected HTTP 503 -> SN4 Targon).
 * Supports strict flags: --help, --workflow, --mode, --fault <netuid>:<kind>, --query, --json.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ALL_TARGET_NETUIDS,
  createSubnetAdapters,
  loadFinneySnapshot,
  sanitizeControlChars,
} from "./index.ts";
import { WORKFLOWS, getWorkflow, runWorkflow, verifyReceiptIntegrity } from "./pipeline.ts";
import { TensorMeshRouter, VALID_FAULT_KINDS } from "./router.ts";
import type { ExecutionMode, FaultKind, SubnetNetuid, WorkflowSpec } from "./types.ts";

export interface ParsedCliArgs {
  help: boolean;
  json: boolean;
  workflowId?: WorkflowSpec["id"];
  mode: ExecutionMode;
  query?: string;
  faults: Partial<Record<SubnetNetuid, FaultKind>>;
}

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

const VALID_MODES: readonly ExecutionMode[] = ["live-readonly", "deterministic-sim", "byok"];
const VALID_WF_IDS: readonly WorkflowSpec["id"][] = WORKFLOWS.map((w) => w.id);

export function parseArgs(argv: readonly string[]): ParsedCliArgs {
  const parsed: ParsedCliArgs = {
    help: false,
    json: false,
    mode: "live-readonly",
    faults: {},
  };

  const requireValue = (flag: string, idx: number): string => {
    const val = argv[idx + 1];
    if (val === undefined || val.startsWith("-")) {
      throw new CliUsageError(`Missing value for ${flag}`);
    }
    return val;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      parsed.help = true;
    } else if (arg === "--json") {
      parsed.json = true;
    } else if (arg === "--workflow") {
      const val = requireValue(arg, i);
      i += 1;
      if (!(VALID_WF_IDS as readonly string[]).includes(val)) {
        throw new CliUsageError(`Unknown workflow "${val}". Expected one of: ${VALID_WF_IDS.join(", ")}`);
      }
      parsed.workflowId = val as WorkflowSpec["id"];
    } else if (arg === "--mode") {
      const val = requireValue(arg, i);
      i += 1;
      if (!(VALID_MODES as readonly string[]).includes(val)) {
        throw new CliUsageError(`Unknown mode "${val}". Expected one of: ${VALID_MODES.join(", ")}`);
      }
      parsed.mode = val as ExecutionMode;
    } else if (arg === "--query") {
      const val = requireValue(arg, i);
      i += 1;
      if (val.length > 4096) {
        throw new CliUsageError("Query exceeds maximum length (4096 characters)");
      }
      parsed.query = sanitizeControlChars(val, 4096);
    } else if (arg === "--fault") {
      const val = requireValue(arg, i);
      i += 1;
      const parts = val.split(":");
      if (parts.length !== 2 || !/^[1-9]\d*$/.test(parts[0]!)) {
        throw new CliUsageError(
          `Invalid --fault "${val}". Expected <netuid>:<${VALID_FAULT_KINDS.join("|")}>`
        );
      }
      const netuid = Number(parts[0]) as SubnetNetuid;
      const kind = parts[1]!;
      if (!ALL_TARGET_NETUIDS.includes(netuid)) {
        throw new CliUsageError(
          `Unsupported subnet netuid ${netuid}. Expected one of: ${ALL_TARGET_NETUIDS.join(", ")}`
        );
      }
      if (!(VALID_FAULT_KINDS as readonly string[]).includes(kind)) {
        throw new CliUsageError(
          `Unknown fault kind "${kind}". Expected one of: ${VALID_FAULT_KINDS.join(", ")}`
        );
      }
      parsed.faults[netuid] = kind as FaultKind;
    } else {
      throw new CliUsageError(`Unknown flag "${sanitizeControlChars(arg, 64)}". Use --help for usage.`);
    }
  }

  return parsed;
}

function printHelp(): void {
  console.log(`TensorMesh Studio CLI (zero-cost live-readonly default)

Usage:
  node --experimental-strip-types src/cli.ts [options]

Options:
  --workflow <id>          Run a single workflow (${VALID_WF_IDS.join(" | ")})
  --mode <mode>            Execution mode (${VALID_MODES.join(" | ")}) [default: live-readonly]
  --fault <netuid>:<kind>  Inject fault (repeatable; netuid in ${ALL_TARGET_NETUIDS.join(",")}; kind in ${VALID_FAULT_KINDS.join("|")})
  --query <text>           Custom prompt query (max 4096 chars)
  --json                   Output receipts as JSON
  -h, --help               Show this help text and exit 0`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const snapshot = loadFinneySnapshot();

  if (args.workflowId) {
    const wf = getWorkflow(args.workflowId);
    const router = new TensorMeshRouter(createSubnetAdapters(snapshot), {
      snapshot,
      faults: args.faults,
    });
    const receipt = await runWorkflow({
      workflow: wf,
      router,
      snapshot,
      query: args.query,
      mode: args.mode,
    });
    if (args.json) {
      console.log(JSON.stringify(receipt, null, 2));
    } else {
      console.log(
        `[${receipt.status === "succeeded" ? "OK" : "CHAOS"}] ${wf.id.padEnd(16)} | subnets=${receipt.uniqueSubnetCount} (${receipt.uniqueSubnetsUsed.map((n) => "SN" + n).join(",")}) | fallbacks=${receipt.fallbackCount} | critPath=${receipt.criticalPathLatencyMs}ms | cost=$${receipt.totalCostUsd.toFixed(4)} | bonus5+=${receipt.qualifiesFivePlusBonus} | sha256=${verifyReceiptIntegrity(receipt)}`
      );
    }
    return;
  }

  const results = [];
  if (!args.json) {
    console.log(
      `TensorMesh Studio — Finney Block #${snapshot.substrateBlockNumber} (${snapshot.totalActiveSubnets} live subnets verified, SHA-256 ${snapshot.payloadSha256.slice(0, 12)}...)`
    );
  }

  for (const wf of WORKFLOWS) {
    const router = new TensorMeshRouter(createSubnetAdapters(snapshot), {
      snapshot,
      faults: args.faults,
    });
    const receipt = await runWorkflow({
      workflow: wf,
      router,
      snapshot,
      query: args.query,
      mode: args.mode,
    });
    results.push(receipt);
    if (!args.json) {
      console.log(
        `[OK] ${wf.id.padEnd(16)} | subnets=${receipt.uniqueSubnetCount} (${receipt.uniqueSubnetsUsed.map((n) => "SN" + n).join(",")}) | critPath=${receipt.criticalPathLatencyMs}ms | cost=$${receipt.totalCostUsd.toFixed(4)} | bonus5+=${receipt.qualifiesFivePlusBonus} | sha256=${verifyReceiptIntegrity(receipt)}`
      );
    }
  }

  const chaosRouter = new TensorMeshRouter(createSubnetAdapters(snapshot), {
    snapshot,
    faults: { ...args.faults, 64: "http-503" },
  });
  const chaosReceipt = await runWorkflow({
    workflow: WORKFLOWS[0]!,
    router: chaosRouter,
    snapshot,
    query: args.query,
    mode: args.mode,
  });
  if (args.json) {
    console.log(
      JSON.stringify(
        {
          finneyBlockNumber: snapshot.substrateBlockNumber,
          workflows: results,
          chaosReplay: chaosReceipt,
        },
        null,
        2
      )
    );
  } else {
    console.log(
      `[CHAOS] SN64=503 -> status=${chaosReceipt.status} | fallbacks=${chaosReceipt.fallbackCount} | unique=${chaosReceipt.uniqueSubnetCount} | sha256=${verifyReceiptIntegrity(chaosReceipt)}`
    );
  }
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  main().catch((err) => {
    const msg = err instanceof Error ? sanitizeControlChars(err.message, 512) : sanitizeControlChars(String(err), 512);
    console.error(msg);
    process.exit(err instanceof CliUsageError ? 2 : 1);
  });
}
