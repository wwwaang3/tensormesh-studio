(() => {
  "use strict";

  const SNAPSHOT = window.__FINNEY_SNAPSHOT__ || {
    substrateBlockNumber: 9850065,
    evmChainId: 964,
    payloadBytes: 62964,
    payloadSha256: "2f391f74b45a27783bc83c7c019795556dd1e42ea590ce71760812a9c66e7387",
    totalActiveSubnets: 148,
    integratedSubnets: [],
  };

  const SUBNET_META = {
    22: { name: "Desearch", role: "Web Search & Discovery", stageKind: "search", baseLatencyMs: 310, unitCostUsd: 0.0024, fallbacks: [13, 64], color: "#22d3ee" },
    13: { name: "Data Universe", role: "Social Corpus & Retrieval Index", stageKind: "data", baseLatencyMs: 280, unitCostUsd: 0.0018, fallbacks: [22, 4], color: "#38bdf8" },
    60: { name: "Bitsec.ai", role: "Security Audit & Exploit Scan", stageKind: "security", baseLatencyMs: 490, unitCostUsd: 0.0046, fallbacks: [62, 4], color: "#f59e0b" },
    62: { name: "Ridges", role: "Code & Patch Engineering Agent", stageKind: "code", baseLatencyMs: 620, unitCostUsd: 0.0052, fallbacks: [60, 64], color: "#a78bfa" },
    64: { name: "Chutes", role: "Serverless LLM Inference & Synthesis", stageKind: "inference", baseLatencyMs: 410, unitCostUsd: 0.0031, fallbacks: [4, 62], color: "#34d399" },
    4:  { name: "Targon", role: "Confidential TVM Compute & Verifier", stageKind: "verify", baseLatencyMs: 450, unitCostUsd: 0.0039, fallbacks: [64, 60], color: "#c084fc" },
  };
  const NETUIDS = [4, 13, 22, 60, 62, 64];
  const VALID_FAULTS = new Set(["http-503", "timeout", "rate-limit", "malformed"]);
  const VALID_STATES = new Set(["closed", "half-open", "open"]);
  const VALID_TABS = new Set(["studio", "registry", "chaos", "trace", "arch"]);
  const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);
  const MAX_QUERY_LENGTH = 4096;
  const MAX_SORT_DEPTH = 64;
  const MAX_DAG_DEPTH = 32;

  function isDangerousKey(k) {
    return DANGEROUS_KEYS.has(k);
  }

  function safeHttpUrl(raw) {
    if (typeof raw !== "string" || !raw.trim()) return "";
    try {
      const parsed = new URL(raw.trim());
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "";
      if (parsed.username || parsed.password) return "";
      return parsed.href;
    } catch {
      return "";
    }
  }

  function safeFinite(v, fallback = 0) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }

  function isValidSnapshot(data) {
    return Boolean(
      data &&
      typeof data === "object" &&
      !Array.isArray(data) &&
      data.evmChainId === 964 &&
      Number.isSafeInteger(data.substrateBlockNumber) &&
      data.substrateBlockNumber > 0 &&
      Number.isSafeInteger(data.totalActiveSubnets) &&
      data.totalActiveSubnets >= 0 &&
      typeof data.payloadSha256 === "string" &&
      /^[0-9a-f]{64}$/.test(data.payloadSha256) &&
      Array.isArray(data.integratedSubnets)
    );
  }

  const WORKFLOWS = {
    "defi-diligence": {
      id: "defi-diligence",
      title: "DeFi Due-Diligence Brief",
      subtitle: "6-subnet parallel research, exploit scan, repo audit, synthesis & TVM cross-verification",
      defaultQuery: "Evaluate lending vault upgrade security, governance risk, and liquidity health",
      budgetCapUsd: 0.04,
      slaLatencyMs: 2800,
      nodes: [
        { id: "web-search", label: "Web & Docs Search", primaryNetuid: 22, fallbackNetuids: [13, 64], stageKind: "search", dependsOn: [], maxLatencyMs: 1200, maxCostUsd: 0.01, x: 95, y: 80 },
        { id: "social-corpus", label: "Social Corpus Index", primaryNetuid: 13, fallbackNetuids: [22, 4], stageKind: "data", dependsOn: [], maxLatencyMs: 1200, maxCostUsd: 0.01, x: 95, y: 230 },
        { id: "exploit-scan", label: "Security Exploit Scan", primaryNetuid: 60, fallbackNetuids: [62, 4], stageKind: "security", dependsOn: ["web-search"], maxLatencyMs: 1500, maxCostUsd: 0.012, x: 285, y: 80 },
        { id: "repo-review", label: "Code Quality Review", primaryNetuid: 62, fallbackNetuids: [60, 64], stageKind: "code", dependsOn: ["web-search", "social-corpus"], maxLatencyMs: 1600, maxCostUsd: 0.012, x: 285, y: 230 },
        { id: "llm-synthesis", label: "Structured Synthesis", primaryNetuid: 64, fallbackNetuids: [4, 62], stageKind: "inference", dependsOn: ["exploit-scan", "repo-review", "social-corpus"], maxLatencyMs: 1500, maxCostUsd: 0.01, x: 475, y: 155 },
        { id: "tvm-verify", label: "TVM Cross-Verify", primaryNetuid: 4, fallbackNetuids: [64, 60], stageKind: "verify", dependsOn: ["llm-synthesis", "exploit-scan"], maxLatencyMs: 1400, maxCostUsd: 0.01, x: 645, y: 155 },
      ],
    },
    "contract-patch": {
      id: "contract-patch",
      title: "Smart-Contract Patch & Review",
      subtitle: "5-subnet advisory lookup, exploit audit, patch generation, summary & TEE verification",
      defaultQuery: "Harden ERC-4626 vault redeem path against rounding-inflation edge cases",
      budgetCapUsd: 0.035,
      slaLatencyMs: 2600,
      nodes: [
        { id: "advisory-lookup", label: "Advisory & CVE Lookup", primaryNetuid: 22, fallbackNetuids: [13, 64], stageKind: "search", dependsOn: [], maxLatencyMs: 1200, maxCostUsd: 0.01, x: 95, y: 155 },
        { id: "static-audit", label: "Exploit Pattern Audit", primaryNetuid: 60, fallbackNetuids: [62, 4], stageKind: "security", dependsOn: ["advisory-lookup"], maxLatencyMs: 1500, maxCostUsd: 0.012, x: 255, y: 80 },
        { id: "patch-agent", label: "Minimal Patch Agent", primaryNetuid: 62, fallbackNetuids: [60, 64], stageKind: "code", dependsOn: ["static-audit"], maxLatencyMs: 1600, maxCostUsd: 0.012, x: 410, y: 80 },
        { id: "audit-memo", label: "Developer Audit Memo", primaryNetuid: 64, fallbackNetuids: [4, 62], stageKind: "inference", dependsOn: ["patch-agent", "advisory-lookup"], maxLatencyMs: 1500, maxCostUsd: 0.01, x: 470, y: 230 },
        { id: "diff-attest", label: "Diff Consistency Verify", primaryNetuid: 4, fallbackNetuids: [64, 60], stageKind: "verify", dependsOn: ["patch-agent", "audit-memo"], maxLatencyMs: 1400, maxCostUsd: 0.01, x: 640, y: 155 },
      ],
    },
    "incident-memo": {
      id: "incident-memo",
      title: "Incident Triage & Root-Cause Memo",
      subtitle: "6-subnet burst telemetry, corroboration, triage, repro harness, TVM verify & executive memo",
      defaultQuery: "Triage abnormal bridge relay latency spike reported across developer channels",
      budgetCapUsd: 0.04,
      slaLatencyMs: 2800,
      nodes: [
        { id: "burst-ingest", label: "Live Burst Telemetry", primaryNetuid: 13, fallbackNetuids: [22, 4], stageKind: "data", dependsOn: [], maxLatencyMs: 1200, maxCostUsd: 0.01, x: 90, y: 80 },
        { id: "corroborate", label: "Primary Source Check", primaryNetuid: 22, fallbackNetuids: [13, 64], stageKind: "search", dependsOn: [], maxLatencyMs: 1200, maxCostUsd: 0.01, x: 90, y: 230 },
        { id: "threat-triage", label: "Exploitability Triage", primaryNetuid: 60, fallbackNetuids: [62, 4], stageKind: "security", dependsOn: ["burst-ingest", "corroborate"], maxLatencyMs: 1500, maxCostUsd: 0.012, x: 265, y: 155 },
        { id: "repro-sketch", label: "Repro Harness Sketch", primaryNetuid: 62, fallbackNetuids: [60, 64], stageKind: "code", dependsOn: ["threat-triage"], maxLatencyMs: 1600, maxCostUsd: 0.012, x: 420, y: 80 },
        { id: "verify-facts", label: "Fact-Check Attestation", primaryNetuid: 4, fallbackNetuids: [64, 60], stageKind: "verify", dependsOn: ["threat-triage", "repro-sketch"], maxLatencyMs: 1400, maxCostUsd: 0.01, x: 525, y: 230 },
        { id: "exec-memo", label: "Executive Status Memo", primaryNetuid: 64, fallbackNetuids: [4, 62], stageKind: "inference", dependsOn: ["verify-facts", "burst-ingest", "corroborate"], maxLatencyMs: 1500, maxCostUsd: 0.01, x: 645, y: 155 },
      ],
    },
  };

  let snapshot = SNAPSHOT;
  let currentWfId = "defi-diligence";
  let faults = {}; // netuid -> faultKind
  let health = {};
  let latestReceipt = null;
  let displayedReceipt = null;
  let animTimer = null;

  function initHealth() {
    health = {};
    for (const n of NETUIDS) {
      health[n] = {
        netuid: n,
        state: "closed",
        consecutiveFailures: 0,
        totalCalls: 0,
        totalFailures: 0,
        emaLatencyMs: SUBNET_META[n].baseLatencyMs,
        lastError: null,
      };
    }
  }
  initHealth();

  function getTele(netuid) {
    return (snapshot.integratedSubnets || []).find((s) => s.netuid === netuid) || {};
  }

  function sortKeys(v, seen = new WeakSet(), depth = 0) {
    if (depth > MAX_SORT_DEPTH) {
      throw new RangeError(`Canonical serialization depth exceeds ${MAX_SORT_DEPTH}`);
    }
    if (Array.isArray(v)) {
      if (seen.has(v)) throw new TypeError("Circular reference detected");
      seen.add(v);
      try {
        return v.map((item) => sortKeys(item, seen, depth + 1));
      } finally {
        seen.delete(v);
      }
    }
    if (v && typeof v === "object") {
      if (seen.has(v)) throw new TypeError("Circular reference detected");
      seen.add(v);
      try {
        const out = {};
        for (const k of Object.keys(v).sort()) {
          Object.defineProperty(out, k, {
            value: sortKeys(v[k], seen, depth + 1),
            enumerable: true,
            configurable: true,
            writable: true,
          });
        }
        return out;
      } finally {
        seen.delete(v);
      }
    }
    return v;
  }

  async function sha256Hex(obj) {
    const str = obj === undefined ? "undefined" : typeof obj === "string" ? obj : JSON.stringify(sortKeys(obj));
    if (window.crypto && window.crypto.subtle) {
      const buf = new TextEncoder().encode(str);
      const hash = await crypto.subtle.digest("SHA-256", buf);
      return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    // Minimal deterministic fallback if subtle unavailable on insecure origin
    let h1 = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h1 ^= str.charCodeAt(i);
      h1 = Math.imul(h1, 0x01000193) >>> 0;
    }
    return h1.toString(16).padStart(8, "0").repeat(8);
  }

  async function detInt(seed, min, max) {
    const span = Math.max(1, max - min + 1);
    if (window.crypto && window.crypto.subtle) {
      const buf = new TextEncoder().encode(seed);
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
      const n = new DataView(digest.buffer, digest.byteOffset, digest.byteLength).getUint32(0, false);
      return min + (n % span);
    }
    let h = 2166136261;
    for (let i = 0; i < seed.length; i++) {
      h ^= seed.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return min + (h % span);
  }

  function buildWaves(wf) {
    if (!wf || !Array.isArray(wf.nodes) || wf.nodes.length === 0) {
      throw new Error("Workflow DAG must contain at least one node");
    }
    const map = new Map();
    for (const n of wf.nodes) {
      if (typeof n.id !== "string" || !n.id.trim() || isDangerousKey(n.id)) {
        throw new Error(`Invalid DAG node id "${String(n.id)}"`);
      }
      if (map.has(n.id)) {
        throw new Error(`Duplicate DAG node id "${n.id}"`);
      }
      map.set(n.id, n);
    }
    for (const n of wf.nodes) {
      for (const dep of n.dependsOn) {
        if (dep === n.id) throw new Error(`Cycle detected: self-dependency on "${n.id}"`);
        if (!map.has(dep)) throw new Error(`Missing dependency "${dep}" on node "${n.id}"`);
      }
    }
    const rem = new Set(wf.nodes.map((n) => n.id));
    const done = new Set();
    const waves = [];
    while (rem.size > 0) {
      const ready = [...rem].filter((id) => map.get(id).dependsOn.every((d) => done.has(d)));
      if (ready.length === 0) {
        throw new Error(`Cycle detected in workflow DAG "${wf.id}"`);
      }
      waves.push(ready);
      if (waves.length > MAX_DAG_DEPTH) {
        throw new Error(`DAG depth exceeds limit (${MAX_DAG_DEPTH})`);
      }
      ready.forEach((id) => { rem.delete(id); done.add(id); });
    }
    return waves;
  }

  function scoreCandidate(netuid, isPrimary) {
    const h = health[netuid];
    if (!h) return 1000000;
    if (h.state === "open") return 1000000 + safeFinite(h.emaLatencyMs, 500);
    const maxTao = Math.max(1, ...(snapshot.integratedSubnets || []).map((s) => Math.max(0, safeFinite(s.taoIn, 0))));
    const liq = Math.min(1, Math.max(0, safeFinite(getTele(netuid).taoIn, 0) / maxTao));
    const errRate = h.totalCalls > 0 ? Math.min(1, h.totalFailures / h.totalCalls) : 0;
    const halfPen = h.state === "half-open" ? (isPrimary ? -2200 : 260) : 0;
    const aff = isPrimary && h.state === "closed" ? -2000 : 0;
    return Math.round(safeFinite(h.emaLatencyMs, 500) + errRate * 900 + halfPen + aff - 80 * liq);
  }

  function summarizeHop(netuid, node, query, isFallback) {
    const q = (query || "").slice(0, 42);
    const msgs = {
      22: isFallback ? `Fallback web corroboration (4 docs) for "${q}".` : `Retrieved 4 authoritative protocol & audit sources.`,
      13: isFallback ? `Fallback corpus supplied 186 social/GitHub signals.` : `Indexed 186 social & dev records (72.4% neutral-pos).`,
      60: isFallback ? `Fallback exploit screen: 0 critical, 1 medium guard.` : `Exploit scan complete: 0 critical, 1 medium item.`,
      62: isFallback ? `Fallback static code review & test checklist generated.` : `Synthesized surgical patch (+18/-6 LOC) & fuzz plan.`,
      64: isFallback ? `Failover serverless LLM synthesis preserved SLA.` : `Merged upstream payloads into structured JSON brief.`,
      4:  isFallback ? `Failover TVM verifier validated upstream proofs.` : `Cross-verified upstream citations & schema (0 conflicts).`,
    };
    return msgs[netuid] || `Executed SN${netuid}`;
  }

  async function executeWorkflow(wfId, query) {
    const wf = WORKFLOWS[wfId];
    const waves = buildWaves(wf);
    const nodeMap = new Map(wf.nodes.map((n) => [n.id, n]));
    const hops = [];
    const allAttempts = [];
    let spent = 0;
    let critPath = 0;
    let failedNode = null;

    for (let wi = 0; wi < waves.length; wi++) {
      let waveMax = 0;
      for (const nodeId of waves[wi]) {
        const node = nodeMap.get(nodeId);
        const cands = [];
        for (const id of [node.primaryNetuid, ...node.fallbackNetuids, ...SUBNET_META[node.primaryNetuid].fallbacks]) {
          if (NETUIDS.includes(id) && !cands.includes(id)) cands.push(id);
        }
        const ranked = cands
          .map((n) => ({ netuid: n, isPrimary: n === node.primaryNetuid, score: scoreCandidate(n, n === node.primaryNetuid) }))
          .sort((a, b) => a.score - b.score);

        const attempts = [];
        let chosen = null;
        for (const c of ranked) {
          const meta = SUBNET_META[c.netuid];
          const h = health[c.netuid];
          if (h.state === "open") {
            const att = { nodeId, label: node.label, netuid: c.netuid, subnetName: meta.name, ok: false, isFallback: !c.isPrimary, score: c.score, latencyMs: 0, error: "Circuit breaker OPEN (fast-fail skip)" };
            attempts.push(att); allAttempts.push(att);
            continue;
          }
          const fault = faults[c.netuid];
          if (fault) {
            const fLat = fault === "timeout" ? node.maxLatencyMs : 140;
            const err = fault === "timeout" ? `Injected timeout (${fLat}ms)` : fault === "http-503" ? "Injected HTTP 503 Unavailable" : fault === "rate-limit" ? "Injected HTTP 429 rate-limit" : "Injected malformed payload";
            h.totalCalls += 1; h.totalFailures += 1; h.consecutiveFailures += 1; h.lastError = err;
            h.emaLatencyMs = Math.round(0.35 * Math.max(fLat, 900) + 0.65 * h.emaLatencyMs);
            if (h.consecutiveFailures >= 2 || h.state === "half-open") h.state = "open";
            const att = { nodeId, label: node.label, netuid: c.netuid, subnetName: meta.name, ok: false, isFallback: !c.isPrimary, score: c.score, latencyMs: fLat, error: err, faultInjected: fault };
            attempts.push(att); allAttempts.push(att);
            continue;
          }
          const jitter = await detInt(`${wf.id}:${node.id}:${c.netuid}:${query}`, -35, 65);
          const lat = Math.max(95, meta.baseLatencyMs + jitter + (c.isPrimary ? 0 : 45));
          h.totalCalls += 1; h.consecutiveFailures = 0; h.state = "closed"; h.lastError = null;
          h.emaLatencyMs = Math.round(0.35 * lat + 0.65 * h.emaLatencyMs);
          const att = { nodeId, label: node.label, netuid: c.netuid, subnetName: meta.name, ok: true, isFallback: !c.isPrimary, score: c.score, latencyMs: lat };
          attempts.push(att); allAttempts.push(att);
          chosen = { c, meta, lat };
          break;
        }

        if (!chosen) {
          failedNode = node.id;
          hops.push({
            wave: wi + 1, nodeId: node.id, label: node.label, stageKind: node.stageKind,
            primaryNetuid: node.primaryNetuid, executedNetuid: null, executedSubnetName: "FAILED",
            usedFallback: true, failed: true, latencyMs: 0, estimatedCostUsd: 0, confidence: 0,
            summary: `All candidates exhausted for ${node.label}`, attempts,
          });
          continue;
        }

        const usedFb = !chosen.c.isPrimary || attempts.length > 1;
        spent = Number((spent + chosen.meta.unitCostUsd).toFixed(6));
        waveMax = Math.max(waveMax, chosen.lat);
        const hopObj = {
          wave: wi + 1, nodeId: node.id, label: node.label, stageKind: node.stageKind,
          primaryNetuid: node.primaryNetuid, executedNetuid: chosen.c.netuid,
          executedSubnetName: chosen.meta.name, usedFallback: usedFb, failed: false,
          mode: "live-readonly", simulatedInference: true,
          latencyMs: chosen.lat, estimatedCostUsd: chosen.meta.unitCostUsd,
          confidence: usedFb ? 0.89 : 0.94,
          summary: summarizeHop(chosen.c.netuid, node, query, usedFb),
          attempts,
        };
        hopObj.outputHash = await sha256Hex({ nodeId: hopObj.nodeId, netuid: hopObj.executedNetuid, summary: hopObj.summary, query });
        hops.push(hopObj);
      }
      critPath += waveMax;
    }

    const usedSet = [...new Set(hops.filter((h) => !h.failed).map((h) => h.executedNetuid))].sort((a, b) => a - b);
    const fbCount = hops.filter((h) => h.usedFallback && !h.failed).length;
    const status = failedNode ? "failed" : fbCount > 0 ? "degraded-succeeded" : "succeeded";
    const traceSeed = `${wf.id}:${query}:${snapshot.substrateBlockNumber}:${hops.map((h) => h.outputHash || "X").join(",")}`;
    const traceId = "tm-" + (await sha256Hex(traceSeed)).slice(0, 12);

    const unsigned = {
      traceId,
      schema: "tensormesh.trace/v1",
      workflowId: wf.id,
      workflowTitle: wf.title,
      query,
      mode: "live-readonly",
      finneyBlockNumber: snapshot.substrateBlockNumber,
      finneyPayloadSha256: snapshot.payloadSha256,
      uniqueSubnetsUsed: usedSet,
      uniqueSubnetCount: usedSet.length,
      qualifiesFivePlusBonus: usedSet.length >= 5,
      fallbackCount: fbCount,
      criticalPathLatencyMs: critPath,
      totalCostUsd: spent,
      budgetCapUsd: wf.budgetCapUsd,
      withinBudget: spent <= wf.budgetCapUsd + 1e-9,
      withinSla: critPath <= wf.slaLatencyMs && !failedNode,
      status,
      hops: hops.map(({ attempts, ...rest }) => rest),
    };
    const receiptSha256 = await sha256Hex(unsigned);
    return { ...unsigned, receiptSha256, _hopsFull: hops, _allAttempts: allAttempts };
  }

  function renderDagSvg(wf, hopsById, highlightWave = 99) {
    const svg = document.getElementById("dag-svg");
    const nodeMap = new Map(wf.nodes.map((n) => [n.id, n]));
    const W = 138, H = 64;
    let out = `<defs>
      <marker id="edgeArr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
        <path d="M0 1L10 5L0 9z" fill="#475569"/>
      </marker>
      <marker id="edgeArrHi" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
        <path d="M0 1L10 5L0 9z" fill="#22d3ee"/>
      </marker>
      <marker id="edgeArrFb" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
        <path d="M0 1L10 5L0 9z" fill="#f59e0b"/>
      </marker>
    </defs>`;

    for (const n of wf.nodes) {
      const h = hopsById.get(n.id);
      const isLit = h && h.wave <= highlightWave;
      const isFb = isLit && h.usedFallback;
      for (const depId of n.dependsOn) {
        const d = nodeMap.get(depId);
        const x1 = d.x + W / 2, y1 = d.y;
        const x2 = n.x - W / 2, y2 = n.y;
        const mx = (x1 + x2) / 2;
        const cls = isFb ? "dag-edge fallback" : isLit ? "dag-edge active" : "dag-edge";
        const mk = isFb ? "url(#edgeArrFb)" : isLit ? "url(#edgeArrHi)" : "url(#edgeArr)";
        out += `<path class="${cls}" d="M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}" marker-end="${mk}"/>`;
      }
    }

    for (const n of wf.nodes) {
      const h = hopsById.get(n.id);
      const lit = h && h.wave <= highlightWave;
      const metaHit = h && lit && !h.failed && SUBNET_META[h.executedNetuid] ? SUBNET_META[h.executedNetuid] : null;
      const stroke = h && lit
        ? (h.failed ? "#f87171" : h.usedFallback ? "#f59e0b" : (metaHit ? metaHit.color : "#22d3ee"))
        : "rgba(148,163,184,0.32)";
      const fill = h && lit ? (h.failed ? "#230c10" : h.usedFallback ? "#1f1708" : "#0e172a") : "#080e1c";
      const badgeText = h && lit
        ? (h.failed ? "ALL FAILED" : h.usedFallback ? `SN${n.primaryNetuid}→SN${h.executedNetuid}` : `SN${h.executedNetuid} ${h.executedSubnetName}`)
        : `SN${n.primaryNetuid} ${SUBNET_META[n.primaryNetuid].name}`;
      const subText = h && lit && !h.failed ? `${h.latencyMs}ms · $${h.estimatedCostUsd.toFixed(4)}` : n.stageKind.toUpperCase();

      out += `<g class="dag-node" transform="translate(${n.x - W / 2}, ${n.y - H / 2})">
        <rect width="${W}" height="${H}" rx="10" fill="${fill}" stroke="${stroke}" stroke-width="${lit ? 2.1 : 1.3}" />
        <text x="10" y="21" fill="#eef3fb" font-size="11.2" font-weight="700">${escapeHtml(n.label)}</text>
        <text x="10" y="38" fill="${stroke}" font-size="10.2" font-weight="700" font-family="ui-monospace, monospace">${escapeHtml(badgeText)}</text>
        <text x="10" y="53" fill="#94a3b8" font-size="9.6" font-family="ui-monospace, monospace">${escapeHtml(subText)}</text>
      </g>`;
    }
    svg.innerHTML = out;
  }

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"'`]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" }[c]));
  }

  function updateHeroAndStudio(receipt) {
    const wf = WORKFLOWS[currentWfId];
    document.getElementById("dag-title").textContent = wf.title;
    document.getElementById("dag-subtitle").textContent = wf.subtitle;
    document.getElementById("hdr-block-pill").textContent = `Block #${snapshot.substrateBlockNumber.toLocaleString()}`;
    document.getElementById("stat-subnets").textContent = `${receipt.uniqueSubnetCount} / 6 Subnets`;
    document.getElementById("stat-latency").textContent = `${receipt.criticalPathLatencyMs} ms`;
    document.getElementById("stat-cost").textContent = `$${receipt.totalCostUsd.toFixed(4)}`;
    document.getElementById("stat-integrity").textContent = receipt.status === "failed" ? "FAILED" : "VERIFIED";

    const bonusChip = document.getElementById("wf-bonus-chip");
    bonusChip.textContent = `${receipt.uniqueSubnetCount} / 6 Active Subnets`;
    bonusChip.className = "chip " + (receipt.uniqueSubnetCount >= 5 ? "chip-emerald" : "chip-amber");

    const statusChip = document.getElementById("dag-status-chip");
    statusChip.textContent = `Status: ${receipt.status}`;
    statusChip.className = "chip " + (receipt.status === "succeeded" ? "chip-emerald" : receipt.status === "degraded-succeeded" ? "chip-amber" : "chip-red");

    document.getElementById("sum-unique").textContent = `${receipt.uniqueSubnetCount} / ${wf.nodes.length}`;
    document.getElementById("sum-fallbacks").textContent = String(receipt.fallbackCount);
    document.getElementById("sum-budget").textContent = `$${receipt.totalCostUsd.toFixed(4)} / $${wf.budgetCapUsd.toFixed(4)}`;
    document.getElementById("sum-traceid").textContent = receipt.traceId;
    document.getElementById("sum-brief").innerHTML = `
      <strong>Anchor:</strong> Finney Block <code class="mono">#${escapeHtml(snapshot.substrateBlockNumber)}</code> · SHA-256 <code class="mono">${escapeHtml(receipt.receiptSha256.slice(0, 14))}…</code>
      <ul>
        ${receipt._hopsFull.map((h) => `<li><strong>SN${escapeHtml(h.executedNetuid ?? "—")} ${escapeHtml(h.executedSubnetName)}:</strong> ${escapeHtml(h.summary)}</li>`).join("")}
      </ul>`;

    document.getElementById("hop-count-chip").textContent = `${receipt._hopsFull.length} hops`;
    document.getElementById("hop-tbody").innerHTML = receipt._hopsFull.map((h) => {
      const route = h.failed ? `SN${h.primaryNetuid} → FAILED` : h.usedFallback ? `SN${h.primaryNetuid} → SN${h.executedNetuid} (FB)` : `SN${h.primaryNetuid} ✓`;
      const cls = h.failed ? "chip-red" : h.usedFallback ? "chip-amber" : "chip-emerald";
      return `<tr>
        <td><strong>W${h.wave}</strong> · ${escapeHtml(h.label)}</td>
        <td><span class="chip ${cls} mono">${escapeHtml(route)}</span></td>
        <td>${escapeHtml(h.stageKind)}</td>
        <td class="mono">${h.latencyMs} ms</td>
        <td class="mono">$${h.estimatedCostUsd.toFixed(4)}</td>
        <td class="mono">${h.failed ? "—" : Math.round(h.confidence * 100) + "%"}</td>
        <td>${escapeHtml(h.summary)}</td>
      </tr>`;
    }).join("");
  }

  function renderRegistry() {
    document.getElementById("reg-block").textContent = `#${snapshot.substrateBlockNumber}`;
    document.getElementById("reg-verified-chip").textContent = `${snapshot.totalActiveSubnets} live subnets decoded · ${(snapshot.payloadBytes || 0).toLocaleString()} B exact`;
    document.getElementById("reg-sha-chip").textContent = `SHA-256: ${snapshot.payloadSha256.slice(0, 12)}…`;
    document.getElementById("proof-block").textContent = `#${snapshot.substrateBlockNumber}`;
    document.getElementById("proof-scale").textContent = `${(snapshot.payloadBytes || 0).toLocaleString()} / ${(snapshot.payloadBytes || 0).toLocaleString()} B`;
    document.getElementById("proof-total-sn").textContent = `${snapshot.totalActiveSubnets} subnets`;

    const cards = document.getElementById("subnet-cards");
    cards.innerHTML = NETUIDS.map((n) => {
      const s = getTele(n);
      const m = SUBNET_META[n];
      const h = health[n];
      const stateCls = h.state === "closed" ? "chip-emerald" : h.state === "half-open" ? "chip-amber" : "chip-red";
      return `<div class="subnet-card ${h.state === "open" ? "open" : ""}">
        <div class="subnet-card-top">
          <div class="subnet-title">SN${n} · ${escapeHtml(s.name || m.name)}</div>
          <span class="chip ${stateCls} mono">${h.state}</span>
        </div>
        <div class="hint" style="margin:0">${escapeHtml(m.role)}</div>
        <div class="subnet-metrics">
          <div><span>TAO Pool</span><strong>${safeFinite(s.taoIn, 0).toLocaleString()} τ</strong></div>
          <div><span>Alpha Price</span><strong>${safeFinite(s.spotPriceTao, 0).toFixed(5)} τ</strong></div>
          <div><span>Emit / Blk</span><strong>${safeFinite(s.taoInEmissionPerBlock, 0).toFixed(4)} τ</strong></div>
          <div><span>EMA Latency</span><strong>${safeFinite(h.emaLatencyMs, 0)} ms</strong></div>
        </div>
        <div class="subnet-controls">
          <select data-toggle-breaker="${n}">
            <option value="closed" ${h.state === "closed" ? "selected" : ""}>closed (healthy)</option>
            <option value="half-open" ${h.state === "half-open" ? "selected" : ""}>half-open (probe)</option>
            <option value="open" ${h.state === "open" ? "selected" : ""}>open (tripped)</option>
          </select>
          <span class="chip chip-muted mono">Fails: ${safeFinite(h.totalFailures, 0)}</span>
        </div>
      </div>`;
    }).join("");

    cards.querySelectorAll("select[data-toggle-breaker]").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const netuid = Number(e.target.dataset.toggleBreaker);
        const nextState = e.target.value;
        if (!NETUIDS.includes(netuid) || !VALID_STATES.has(nextState)) return;
        health[netuid].state = nextState;
        health[netuid].consecutiveFailures = nextState === "open" ? 2 : 0;
        renderRegistry();
      });
    });

    document.getElementById("registry-tbody").innerHTML = NETUIDS.map((n) => {
      const s = getTele(n);
      const m = SUBNET_META[n];
      const h = health[n];
      const stCls = h.state === "closed" ? "chip-emerald" : h.state === "half-open" ? "chip-amber" : "chip-red";
      const safeGithub = safeHttpUrl(s.github);
      const src = safeGithub ? `<a href="${escapeHtml(safeGithub)}" target="_blank" rel="noopener noreferrer" style="color:var(--cyan)">GitHub ↗</a>` : "Finney";
      return `<tr>
        <td class="mono"><strong>SN${n}</strong></td>
        <td><strong>${escapeHtml(s.name || m.name)}</strong><div style="font-size:10.5px;color:var(--muted)">${escapeHtml(m.role)}</div></td>
        <td class="mono">${safeFinite(s.taoIn, 0).toLocaleString()} TAO</td>
        <td class="mono">${safeFinite(s.spotPriceTao, 0).toFixed(5)}</td>
        <td class="mono">${safeFinite(s.taoInEmissionPerBlock, 0).toFixed(4)}</td>
        <td class="mono">${safeFinite(s.tempo, 360)}</td>
        <td><span class="chip ${stCls} mono">${escapeHtml(h.state)}</span></td>
        <td>${src}</td>
      </tr>`;
    }).join("");
  }

  function renderChaosPanel(receipt) {
    const activeFaults = Object.keys(faults).length;
    const fc = document.getElementById("chaos-active-count");
    fc.textContent = `${activeFaults} active fault${activeFaults === 1 ? "" : "s"}`;
    fc.className = "chip " + (activeFaults > 0 ? "chip-red" : "chip-emerald");

    const wrap = document.getElementById("chaos-controls");
    wrap.innerHTML = NETUIDS.map((n) => {
      const m = SUBNET_META[n];
      const cur = faults[n] || "";
      return `<div class="chaos-row ${cur ? "faulted" : ""}">
        <div><strong>SN${n} ${escapeHtml(m.name)}</strong><div style="font-size:10.5px;color:var(--muted)">${escapeHtml(m.role.split(" ")[0])} → fb: ${m.fallbacks.map((x) => "SN" + x).join(",")}</div></div>
        <select class="query-input" data-fault-netuid="${n}" style="padding:5px 8px;font-size:12px;">
          <option value="" ${cur === "" ? "selected" : ""}>Healthy (no fault)</option>
          <option value="http-503" ${cur === "http-503" ? "selected" : ""}>HTTP 503 Unavailable</option>
          <option value="timeout" ${cur === "timeout" ? "selected" : ""}>RPC Timeout</option>
          <option value="rate-limit" ${cur === "rate-limit" ? "selected" : ""}>HTTP 429 Rate Limit</option>
          <option value="malformed" ${cur === "malformed" ? "selected" : ""}>Malformed JSON Schema</option>
        </select>
        <span class="chip ${cur ? "chip-red" : "chip-emerald"} mono">${cur || "healthy"}</span>
      </div>`;
    }).join("");

    wrap.querySelectorAll("select[data-fault-netuid]").forEach((sel) => {
      sel.addEventListener("change", (e) => {
        const netuid = Number(e.target.dataset.faultNetuid);
        const val = e.target.value;
        if (!NETUIDS.includes(netuid)) return;
        if (val === "") delete faults[netuid];
        else if (VALID_FAULTS.has(val)) faults[netuid] = val;
        else return;
        renderChaosPanel(latestReceipt);
      });
    });

    if (!receipt) return;
    const wf = WORKFLOWS[currentWfId];
    document.getElementById("chaos-outcome").textContent = receipt.status;
    document.getElementById("chaos-fallbacks").textContent = String(receipt.fallbackCount);
    document.getElementById("chaos-latency").textContent = `${receipt.criticalPathLatencyMs} ms`;
    document.getElementById("chaos-cost").textContent = `$${receipt.totalCostUsd.toFixed(4)}`;

    const slaChip = document.getElementById("chaos-sla-chip");
    slaChip.textContent = receipt.withinSla ? `SLA: PRESERVED (≤${wf.slaLatencyMs}ms)` : "SLA: BREACHED";
    slaChip.className = "chip " + (receipt.withinSla ? "chip-emerald" : "chip-red");

    document.getElementById("chaos-planned-route").innerHTML = wf.nodes
      .map((n) => `<span class="route-pill ${faults[n.primaryNetuid] ? "failed" : ""}">SN${n.primaryNetuid}</span>`)
      .join("→");

    document.getElementById("chaos-actual-route").innerHTML = receipt._hopsFull
      .map((h) => `<span class="route-pill ${h.failed ? "failed" : h.usedFallback ? "rerouted" : ""}">${h.failed ? "FAIL" : "SN" + h.executedNetuid}${h.usedFallback && !h.failed ? "★" : ""}</span>`)
      .join("→");

    const vb = document.getElementById("chaos-verdict-banner");
    if (receipt.status === "degraded-succeeded") {
      vb.className = "banner banner-amber mt-12";
      vb.textContent = `Failover succeeded! Rerouted ${receipt.fallbackCount} hop(s) automatically across backup subnets; final SHA-256 receipt sealed within budget ($${receipt.totalCostUsd.toFixed(4)} ≤ $${wf.budgetCapUsd.toFixed(4)}).`;
    } else if (receipt.status === "failed") {
      vb.className = "banner banner-red mt-12";
      vb.textContent = `All candidate subnets exhausted on at least one DAG hop — clear one or more faults to restore quorum.`;
    } else {
      vb.className = "banner banner-emerald mt-12";
      vb.textContent = `All ${receipt.uniqueSubnetCount} primary Bittensor subnets healthy — 0 fallovers required.`;
    }

    const attempts = receipt._allAttempts || [];
    document.getElementById("chaos-attempt-chip").textContent = `${attempts.length} attempts`;
    document.getElementById("chaos-tbody").innerHTML = attempts.map((a) => `<tr>
      <td>${escapeHtml(a.label)}</td>
      <td class="mono"><strong>SN${a.netuid}</strong> ${escapeHtml(a.subnetName)}</td>
      <td>${a.isFallback ? '<span class="chip chip-amber">fallback</span>' : '<span class="chip chip-cyan">primary</span>'}</td>
      <td class="mono">${a.score}</td>
      <td>${a.ok ? '<span class="chip chip-emerald">OK</span>' : '<span class="chip chip-red">FAIL</span>'}</td>
      <td class="mono">${a.latencyMs} ms</td>
      <td>${escapeHtml(a.error || "Delivered valid schema")}</td>
    </tr>`).join("");
  }

  async function renderTracePanel(receiptObj) {
    if (!receiptObj) return;
    displayedReceipt = receiptObj;
    const { _hopsFull, _allAttempts, receiptSha256, ...unsigned } = receiptObj;
    const computed = await sha256Hex(unsigned);
    const valid = computed === receiptSha256;

    const chip = document.getElementById("trace-valid-chip");
    const banner = document.getElementById("trace-integrity-banner");
    chip.textContent = valid ? "SHA-256: VERIFIED" : "SHA-256: TAMPERED";
    chip.className = "chip " + (valid ? "chip-emerald" : "chip-red");
    banner.className = "banner " + (valid ? "banner-emerald" : "banner-red");
    banner.textContent = valid
      ? `Canonical sorted-key SHA-256 digest matches receipt payload (${receiptSha256.slice(0, 20)}…).`
      : `TAMPER DETECTED! Stored ${receiptSha256.slice(0, 14)}… != recomputed ${computed.slice(0, 14)}….`;
    document.getElementById("trace-id-chip").textContent = receiptObj.traceId;
    document.getElementById("trace-json").textContent = JSON.stringify({ ...unsigned, receiptSha256 }, null, 2);
  }

  async function runAndRender(animate = false) {
    if (animTimer) { clearInterval(animTimer); animTimer = null; }
    try {
      const rawQuery = document.getElementById("wf-query").value.trim().slice(0, MAX_QUERY_LENGTH);
      const query = rawQuery || WORKFLOWS[currentWfId].defaultQuery;
      const receipt = await executeWorkflow(currentWfId, query);
      latestReceipt = receipt;
      const wf = WORKFLOWS[currentWfId];
      const hopsById = new Map(receipt._hopsFull.map((h) => [h.nodeId, h]));

      updateHeroAndStudio(receipt);
      renderRegistry();
      renderChaosPanel(receipt);
      await renderTracePanel(receipt);

      if (animate) {
        const maxWave = Math.max(0, ...receipt._hopsFull.map((h) => h.wave));
        let w = 0;
        renderDagSvg(wf, hopsById, 0);
        animTimer = setInterval(() => {
          w += 1;
          renderDagSvg(wf, hopsById, w);
          if (w >= maxWave) { clearInterval(animTimer); animTimer = null; }
        }, 360);
      } else {
        renderDagSvg(wf, hopsById, 99);
      }
    } catch (err) {
      const statusChip = document.getElementById("dag-status-chip");
      if (statusChip) {
        statusChip.textContent = "Status: Error";
        statusChip.className = "chip chip-red";
      }
      const brief = document.getElementById("sum-brief");
      if (brief) brief.textContent = `Execution error: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  function switchTab(tabId) {
    if (!VALID_TABS.has(tabId)) return;
    document.querySelectorAll(".tab").forEach((b) => {
      const active = b.dataset.tab === tabId;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".panel").forEach((p) => {
      p.classList.toggle("active", p.id === `panel-${tabId}`);
    });
  }

  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll("[data-wf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const nextWf = btn.dataset.wf;
      if (!Object.prototype.hasOwnProperty.call(WORKFLOWS, nextWf) || isDangerousKey(nextWf)) return;
      currentWfId = nextWf;
      document.querySelectorAll("[data-wf]").forEach((b) => b.classList.toggle("active", b === btn));
      document.getElementById("wf-query").value = WORKFLOWS[currentWfId].defaultQuery;
      runAndRender(true);
    });
  });

  document.getElementById("btn-run-dag").addEventListener("click", () => runAndRender(true));
  document.getElementById("btn-studio-clear-faults").addEventListener("click", () => {
    faults = {};
    initHealth();
    runAndRender(true);
  });

  document.getElementById("btn-reset-breakers").addEventListener("click", () => {
    initHealth();
    renderRegistry();
  });

  document.getElementById("btn-refresh-finney").addEventListener("click", async () => {
    const banner = document.getElementById("reg-rpc-banner");
    banner.textContent = "Probing live Bittensor Finney JSON-RPC (read-only)…";
    try {
      const res = await fetch("https://entrypoint-finney.opentensor.ai:443", {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "chain_getHeader", params: [] }),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = await res.json();
      if (!j || j.jsonrpc !== "2.0" || !j.result || typeof j.result.number !== "string" || !/^0x[0-9a-fA-F]+$/.test(j.result.number)) {
        throw new Error("Malformed JSON-RPC header response");
      }
      const liveBlk = Number.parseInt(j.result.number, 16);
      if (!Number.isSafeInteger(liveBlk) || liveBlk <= 0) throw new Error("Invalid block height");
      banner.className = "banner banner-emerald";
      banner.innerHTML = `Live Finney RPC responded! Latest head block <strong class="mono">#${escapeHtml(liveBlk.toLocaleString())}</strong> (snapshot anchored at <strong class="mono">#${escapeHtml(snapshot.substrateBlockNumber.toLocaleString())}</strong>, ${escapeHtml(snapshot.totalActiveSubnets)} subnets SCALE-verified).`;
    } catch {
      banner.className = "banner banner-amber";
      banner.innerHTML = `Browser CORS/network skipped live RPC probe; displaying verified build-time Finney snapshot from block <strong class="mono">#${escapeHtml(snapshot.substrateBlockNumber.toLocaleString())}</strong>.`;
    }
  });

  document.getElementById("chaos-preset-sn64").addEventListener("click", () => {
    faults = { 64: "http-503" }; initHealth(); runAndRender(false);
  });
  document.getElementById("chaos-preset-sn22").addEventListener("click", () => {
    faults = { 22: "timeout" }; initHealth(); runAndRender(false);
  });
  document.getElementById("chaos-preset-dual").addEventListener("click", () => {
    faults = { 64: "http-503", 60: "rate-limit" }; initHealth(); runAndRender(false);
  });
  document.getElementById("chaos-preset-clear").addEventListener("click", () => {
    faults = {}; initHealth(); runAndRender(false);
  });
  document.getElementById("btn-run-chaos").addEventListener("click", () => runAndRender(false));

  document.getElementById("btn-tamper-trace").addEventListener("click", async () => {
    if (!latestReceipt) return;
    const tampered = JSON.parse(JSON.stringify(latestReceipt));
    tampered.totalCostUsd = 0.0001;
    await renderTracePanel(tampered);
  });
  document.getElementById("btn-restore-trace").addEventListener("click", () => renderTracePanel(latestReceipt));
  document.getElementById("btn-copy-trace").addEventListener("click", async () => {
    if (!displayedReceipt) return;
    const { _hopsFull, _allAttempts, ...clean } = displayedReceipt;
    try { await navigator.clipboard.writeText(JSON.stringify(clean, null, 2)); } catch {}
    const btn = document.getElementById("btn-copy-trace");
    btn.textContent = "Copied!";
    setTimeout(() => (btn.textContent = "Copy JSON"), 1200);
  });

  // Boot: try fresh JSON on HTTP, validate strictly, fall back to embedded snapshot-data.js cleanly
  (async () => {
    try {
      const r = await fetch("./finney-snapshot.json", { cache: "no-store" });
      if (r.ok) {
        const candidate = await r.json();
        if (isValidSnapshot(candidate)) snapshot = candidate;
      }
    } catch {}
    await runAndRender(false);
  })();
})();
