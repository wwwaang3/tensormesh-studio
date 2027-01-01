# TensorMesh Studio — 6-Subnet Bittensor DAG Router & Orchestrator

**Fault-tolerant multi-subnet DAG orchestration across 6 live-verified Bittensor Finney subnets (`SN4`, `SN13`, `SN22`, `SN60`, `SN62`, `SN64`) with 3-state circuit breakers, latency-EMA routing, automatic cross-subnet failover, budget ceilings, and canonical SHA-256 trace receipts.**

Built for the **2026 Bittensor Global Hackathon** (HackQuest, closes `2027-01-19T15:59Z`) — **Track 3: Build with Bittensor Subnets** (`$3,000` on-chain USDC).

- **Live Demo (GitHub Pages):** https://wwwaang3.github.io/tensormesh-studio/
- **Narrated Demo Video:** https://wwwaang3.github.io/tensormesh-studio/media/tensormesh_demo.mp4
- **Repository:** https://github.com/wwwaang3/tensormesh-studio
- **Live Finney Snapshot JSON:** [`docs/finney-snapshot.json`](docs/finney-snapshot.json)
- **License:** MIT ([`LICENSE`](LICENSE))

> **Honest Scope & Zero-Spend Disclosure:** All 6 subnet identities, pool liquidity reserves (`taoIn`), spot alpha prices, emissions, tempo, and block roots are verified **live read-only on Bittensor Finney (`Chain ID 964`, block `#9,850,065`)** via an exact zero-dependency SCALE decoder (`62,964 / 62,964` bytes exact match across `148` active subnets). Paid subnet inference APIs are **explicitly flagged `simulatedInference: true`** in CI, tests, and the browser dashboard so **`$0.00`** real funds were spent. Developers may opt into real subnet endpoints anytime by supplying their own API keys in `.env` (see [`.env.example`](.env.example)).

---

## Six Live-Verified Bittensor Subnets (Finney Block `#9,850,065`)

Verified read-only on `2027-01-01` via `node scripts/verify-finney.mjs` (`SubnetInfoRuntimeApi_get_all_dynamic_info`, payload SHA-256 `2f391f74b45a27783bc83c7c019795556dd1e42ea590ce71760812a9c66e7387`):

| NetUID | Subnet | Stage Role | TAO Pool (`taoIn`) | Spot α Price | `taoIn` Emit / Blk | `alphaOut` Emit / Blk | Pending α | Primary Fallback |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| **SN22** | [Desearch](https://github.com/datura-ai/desearch) | Web Search & Discovery | `6,331.49 τ` | `0.00258 τ` | `0.0002 τ` | `+1.0000 α` | `+0.0477 α` | `SN13` → `SN64` |
| **SN13** | [Data Universe](https://github.com/macrocosm-os/data-universe) | Social Corpus & Retrieval Index | `15,202.43 τ` | `0.00395 τ` | `0.0005 τ` | `+1.0000 α` | `+8.4356 α` | `SN22` → `SN4` |
| **SN60** | [Bitsec.ai](https://taostats.io/subnets/60) | Security Audit & Exploit Scan | `5,231.98 τ` | `0.00237 τ` | `0.0001 τ` | `+1.0000 α` | `+0.1367 α` | `SN62` → `SN4` |
| **SN62** | [Ridges](https://github.com/ridgesai/ridges) | Code & Patch Engineering Agent | `22,485.98 τ` | `0.00576 τ` | `0.0008 τ` | `+1.0000 α` | `+45.8082 α` | `SN60` → `SN64` |
| **SN64** | [Chutes](https://github.com/chutesai/chutes) | Serverless LLM Inference & Synthesis | `181,879.75 τ` | `0.05712 τ` | `0.0072 τ` | `+1.0000 α` | `+47.6558 α` | `SN4` → `SN62` |
| **SN4** | [Targon](https://github.com/manifold-inc/targon) | Confidential TVM Compute & Verifier | `125,831.53 τ` | `0.04400 τ` | `0.0055 τ` | `+1.0000 α` | `+1.5375 α` | `SN64` → `SN60` |

> **Wave-15 Critical Fix:** Fixed SCALE compact decoding in `scripts/verify-finney.mjs` (`BigInt(v) >> 2n` / unsigned `>>> 2` instead of signed 32-bit `v >> 2`), eliminating negative wraparound on mode-2 values `>= 2^29` rao (`alphaOutEmissionPerBlock` now decodes cleanly to `+1.0000 α/blk` across all 6 subnets, and all `pendingAlphaEmission` values are positive). Added explicit regression tests covering `2^29`, `1_000_000_000` rao (`1.0 τ/α`), and `2^30 - 1`.

---

## Architecture

```mermaid
flowchart LR
    U["CLI / SDK / 5-Tab UI"] --> P["DAG Topological Scheduler\n(src/pipeline.ts)"]
    P --> R["TensorMeshRouter\n3-State Breakers · EMA Latency\nLiquidity Weight · Budget Cap"]
    R --> SN22["SN22 Desearch\n(Web Search)"]
    R --> SN13["SN13 Data Universe\n(Social Index)"]
    R --> SN60["SN60 Bitsec.ai\n(Exploit Scan)"]
    R --> SN62["SN62 Ridges\n(Code / Patch)"]
    R --> SN64["SN64 Chutes\n(LLM Synthesis)"]
    R --> SN4["SN4 Targon\n(TVM Verify)"]
    SN22 & SN13 & SN60 & SN62 & SN64 & SN4 --> T["Canonical Trace Receipt\nSHA-256 + Finney Block Anchor"]
```

### Three End-to-End Multi-Subnet Workflows

1. **DeFi Due-Diligence Brief (`6` subnets)** — Parallel root fan-out (`SN22` + `SN13`) → `SN60` exploit scan & `SN62` code review → `SN64` synthesis → `SN4` confidential cross-verification (`critPath 1,847 ms`, est. `$0.0210` — exact match between CLI & browser UI).
2. **Smart-Contract Patch & Review (`5` subnets)** — `SN22` advisory lookup → `SN60` static exploit audit → `SN62` minimal patch agent → `SN64` audit memo → `SN4` diff consistency verification (`critPath 2,451 ms`, est. `$0.0192`).
3. **Incident Triage & Root-Cause Memo (`6` subnets)** — Parallel `SN13` burst ingest + `SN22` source corroboration → `SN60` triage → `SN62` repro harness → `SN4` fact-check attestation → `SN64` executive status memo (`critPath 2,366 ms`, est. `$0.0210`).

---

## Core Engineering Highlights

- **Exact zero-dependency Finney SCALE decoder (`scripts/verify-finney.mjs`):** Queries `SubnetInfoRuntimeApi_get_all_dynamic_info` directly against public Finney JSON-RPC, uses unsigned `BigInt` compact decoding (`>>> 2` / `BigInt(v) >> 2n`), and verifies `bytesDecoded === bytesTotal` (`62,964 / 62,964`) with strict bounds checks, `redirect: "error"`, SSRF validation, and atomic updates to both `docs/finney-snapshot.json` and `docs/snapshot-data.js`.
- **3-State Circuit Breaker (`src/router.ts`):** `closed` → `open` after `failureThreshold` consecutive failures → fast-fail skip during `cooldownMs` → `half-open` canary probe → recovers `closed` on success.
- **Stage-aware candidate scoring:** Healthy specialized primary subnets keep priority until tripped; fallback peers rank dynamically by EMA latency, error rate, and sanitized live on-chain TAO pool liquidity.
- **Budget & SLA guardrails:** Wave-parallel `BudgetLedger` reservations prevent concurrent overspend; throws `BudgetExceededError` on `NaN`/negative/over-cap costs before or after dispatch; enforces adapter timeouts and schema validation; surfaces full attempt history in `AllSubnetsFailedError` if all fallback peers fail.
- **Tamper-evident trace receipts (`tensormesh.trace/v1`):** Canonical sorted-key SHA-256 sealing with cycle/depth guards, prototype-pollution protection, and constant-time `timingSafeEqual` verification — also verifiable directly in the browser via WebCrypto.
- **Clean BYOK opt-in (`src/adapters/subnets.ts`):** Explicit `live-readonly`, `byok`, and `deterministic-sim` modes. BYOK enforces HTTPS SSRF validation, `redirect: "error"`, CRLF header-injection rejection, response-size limits, secret redaction, and fails fast when an API key is unset.

## Security Hardening Audit

Adversarial audit (`44 / 44` tests passing, `npx tsc --noEmit` strict clean, CI template at `ci/ci.yml` — move to `.github/workflows/ci.yml` with `workflow` OAuth scope) verified and hardened:
- **DAG scheduler (`src/pipeline.ts`):** Rejects empty graphs, duplicate/blank/`__proto__`/`constructor`/`prototype` node IDs, self-dependencies, missing deps, cycles, `>64` nodes, `>32` wave depth, `>4096`-char queries, and wave-parallel budget races.
- **Router (`src/router.ts`):** Validates constructor thresholds/EMA/costs/fault keys, deduplicates `fallbackNetuids`, guards `NaN`/negative/infinite budgets and `taoIn`, wraps adapters in hard timeouts, and validates returned payloads before mutating health EMA.
- **Adapters & RPC/SCALE (`src/adapters/base.ts`, `src/adapters/subnets.ts`, `scripts/verify-finney.mjs`):** SSRF/URL allowlisting, `redirect: "error"`, bounded HTTP body reads, unsigned compact mode-2 `BigInt` decoding, strict vector/Option-tag bounds, duplicate `netuid` rejection, and `chainId === 964` verification.
- **CLI & Dashboard (`src/cli.ts`, `docs/app.js`, `docs/index.html`):** Strict CLI flag parsing with exit code `2` on usage errors (`--help`, `--workflow`, `--mode`, `--fault`, `--query`, `--json`), exact CLI/UI jitter parity (`-35..65`), `safeHttpUrl` neutralization of non-HTTP `github` metadata links, cycle-safe `buildWaves`, snapshot schema validation, `innerHTML` escaping, and inline SVG favicon (zero 404s).

---

## Quickstart & Verification

```bash
npm install
npm run verify:finney   # Live read-only Finney RPC probe -> snapshot JSON + JS ($0)
npx tsc --noEmit        # Strict TypeScript check (noUncheckedIndexedAccess)
npm test                # 44/44 Node test suite (DAG, router, chaos, SCALE, SSRF, CLI)
npm run demo:cli        # All 3 workflows + SN64=503 chaos replay (--help for flags)
npm run ui:check        # JS syntax verification
npm run ui:serve        # Serves 5-tab dashboard on http://localhost:4174
```

### License

MIT — see [`LICENSE`](LICENSE). Copyright (c) 2026 Rufa Wang (`@wwwaang3`).
