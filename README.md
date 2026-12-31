# TensorMesh Studio — 6-Subnet Bittensor DAG Router & Orchestrator

**Fault-tolerant multi-subnet DAG orchestration across 6 live-verified Bittensor Finney subnets (`SN4`, `SN13`, `SN22`, `SN60`, `SN62`, `SN64`) with 3-state circuit breakers, latency-EMA routing, automatic cross-subnet failover, budget ceilings, and canonical SHA-256 trace receipts.**

Built for the **2026 Bittensor Global Hackathon** (HackQuest, closes `2027-01-19T15:59Z`) — **Track 3: Build with Bittensor Subnets** (`$3,000` on-chain USDC; targets the **`+10` bonus criterion** for orchestrating **`5+` Bittensor subnets** in one seamless workflow with reliable routing!).

- **Live Demo (GitHub Pages):** https://wwwaang3.github.io/tensormesh-studio/
- **Narrated Demo Video:** https://wwwaang3.github.io/tensormesh-studio/media/tensormesh_demo.mp4
- **Repository:** https://github.com/wwwaang3/tensormesh-studio
- **Live Finney Snapshot JSON:** [`docs/finney-snapshot.json`](docs/finney-snapshot.json)

> **Honest Scope & Zero-Spend Disclosure:** All 6 subnet identities, pool liquidity reserves (`taoIn`), spot alpha prices, emissions, tempo, and block roots are verified **live read-only on Bittensor Finney (`Chain ID 964`, block `#9,841,265`)** via an exact zero-dependency SCALE decoder (`62,863 / 62,863` bytes exact match across `147` active subnets). Paid subnet inference APIs are **explicitly flagged `simulatedInference: true`** in CI, tests, and the browser dashboard so **`$0.00`** real funds were spent. Developers may opt into real subnet endpoints anytime by supplying their own API keys in `.env` (see [`.env.example`](.env.example)).

---

## Six Live-Verified Bittensor Subnets (Finney Block `#9,841,265`)

Verified read-only on `2026-12-31` via `node scripts/verify-finney.mjs` (`SubnetInfoRuntimeApi_get_all_dynamic_info`, payload SHA-256 `efca2e0b404bf3499d5580993b3efbdf78ec120b5de9019f5554351f53ad236a`):

| NetUID | Subnet | Stage Role | TAO Pool (`taoIn`) | Spot α Price | Emit / Blk | Primary Fallback |
| --- | --- | --- | ---: | ---: | ---: | --- |
| **SN22** | [Desearch](https://github.com/datura-ai/desearch) | Web Search & Discovery | `6,394.08 τ` | `0.00263 τ` | `0.0002 τ` | `SN13` → `SN64` |
| **SN13** | [Data Universe](https://github.com/macrocosm-os/data-universe) | Social Corpus & Retrieval Index | `15,243.08 τ` | `0.00397 τ` | `0.0005 τ` | `SN22` → `SN4` |
| **SN60** | [Bitsec.ai](https://taostats.io/subnets/60) | Security Audit & Exploit Scan | `5,345.17 τ` | `0.00247 τ` | `0.0001 τ` | `SN62` → `SN4` |
| **SN62** | [Ridges](https://github.com/ridgesai/ridges) | Code & Patch Engineering Agent | `22,600.27 τ` | `0.00581 τ` | `0.0008 τ` | `SN60` → `SN64` |
| **SN64** | [Chutes](https://github.com/chutesai/chutes) | Serverless LLM Inference & Synthesis | `180,837.92 τ` | `0.05643 τ` | `0.0071 τ` | `SN4` → `SN62` |
| **SN4** | [Targon](https://github.com/manifold-inc/targon) | Confidential TVM Compute & Verifier | `126,088.86 τ` | `0.04416 τ` | `0.0055 τ` | `SN64` → `SN60` |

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

1. **DeFi Due-Diligence Brief (`6` subnets)** — Parallel root fan-out (`SN22` + `SN13`) → `SN60` exploit scan & `SN62` code review → `SN64` synthesis → `SN4` confidential cross-verification (`critPath 1,847 ms`, est. `$0.0210`).
2. **Smart-Contract Patch & Review (`5` subnets)** — `SN22` advisory lookup → `SN60` static exploit audit → `SN62` minimal patch agent → `SN64` audit memo → `SN4` diff consistency verification (`critPath 2,451 ms`, est. `$0.0192`).
3. **Incident Triage & Root-Cause Memo (`6` subnets)** — Parallel `SN13` burst ingest + `SN22` source corroboration → `SN60` triage → `SN62` repro harness → `SN4` fact-check attestation → `SN64` executive status memo (`critPath 2,366 ms`, est. `$0.0210`).

All three workflows qualify for Track 3's **`5+` subnet bonus (`+10` points)**.

---

## Core Engineering Highlights

- **Exact zero-dependency Finney SCALE decoder (`scripts/verify-finney.mjs`):** Queries `SubnetInfoRuntimeApi_get_all_dynamic_info` directly against public Finney JSON-RPC and verifies `bytesDecoded === bytesTotal` (`62,863 / 62,863`).
- **3-State Circuit Breaker (`src/router.ts`):** `closed` → `open` after `failureThreshold` consecutive failures → fast-fail skip during `cooldownMs` → `half-open` canary probe → recovers `closed` on success.
- **Stage-aware candidate scoring:** Healthy specialized primary subnets keep priority until tripped; fallback peers rank dynamically by EMA latency, error rate, and live on-chain TAO pool liquidity.
- **Budget & SLA guardrails:** Throws `BudgetExceededError` before dispatching any call exceeding per-node or remaining workflow budget caps; surfaces full attempt history in `AllSubnetsFailedError` if all fallback peers fail.
- **Tamper-evident trace receipts (`tensormesh.trace/v1`):** Canonical sorted-key SHA-256 sealing across workflow metadata, Finney anchor block, and per-hop `outputHash` values — verifiable directly in the browser via WebCrypto.
- **Clean BYOK opt-in (`src/adapters/subnets.ts`):** Explicit `live-readonly`, `byok`, and `deterministic-sim` modes. BYOK fails fast when an API key is unset rather than silently fabricating a live call.

---

## Quickstart & Verification

```bash
npm install
npm run verify:finney   # Live read-only Finney RPC probe -> docs/finney-snapshot.json ($0)
npx tsc --noEmit        # Strict TypeScript check (noUncheckedIndexedAccess)
npm test                # 13/13 Node test suite (DAG, breakers, chaos 6/6, SHA-256, BYOK)
npm run demo:cli        # Runs all 3 workflows + SN64=503 chaos failover replay
npm run ui:check        # JS syntax verification
npm run ui:serve        # Serves 5-tab dashboard on http://localhost:4174
```

### License

MIT
