/* ==========================================================================
   B737NG / 737MAX WDM EXPLORER MODULE
   Live Supabase Indexed Lookup + Interactive 737 SVG Station/WL/BL Map
   + WDM 00-00-00 Symbols Reference + Cross-Links to SWPM Connectors
   ========================================================================== */
(() => {
  "use strict";

  const WDM_CACHE_KEY = "b737-wdm-recent-entities-v1";
  const WDM_CODES_CACHE_KEY = "b737-wdm-codes-v2";
  const WDM_META_PATH = "./data/wdm-meta.json";
  const MAX_CACHED_ENTITIES = 35;

  const KIND_META = {
    all: { label: "All WDM", short: "ALL", section: "WDM Ch. 91 & 00", badge: "badge-cyan" },
    wire: { label: "Wire List", short: "WIRE", section: "91-21-11 Wire List", badge: "badge-cyan" },
    bundle: { label: "Master Bundles", short: "BUNDLE", section: "91-21-13 Master Bundle List", badge: "badge-violet" },
    spare_wire: { label: "Spare Wires", short: "SPARE", section: "91-21-12 Spare Wire List", badge: "badge-amber" },
    terminal_block: { label: "Terminal Blocks", short: "TB", section: "91-21-41 Terminal Strip List", badge: "badge-emerald" },
    splice: { label: "Splices", short: "SPLICE", section: "91-21-31 Splice List", badge: "badge-amber" },
    ground: { label: "Grounds", short: "GROUND", section: "91-21-21 Ground List", badge: "badge-emerald" },
    disconnect: { label: "Disconnect Brackets", short: "BRACKET", section: "91-04-00 Disconnect Bracket List", badge: "badge-violet" },
    circuit_breaker: { label: "Circuit Breakers", short: "CB", section: "91-02-00 Circuit Breaker List", badge: "badge-crimson" },
    hookup: { label: "Equip Hookups", short: "HOOKUP", section: "91-21-51 Hookup List", badge: "badge-cyan" },
    symbol: { label: "WDM Symbols", short: "SYMBOL", section: "00-00-00 WDM Symbols", badge: "badge-neutral" },
  };

  let bridge = null;
  let searchTimer = null;
  let searchSeq = 0;

  const wdmState = {
    meta: null,
    stats: null,
    subKind: "all",
    results: [],
    selectedId: null,
    selectedRecord: null, // full entity or wire row
    relatedHookup: null, // e.g. CB hookup rows from 0J
    relatedWireRows: null, // e.g. other rows for same wire
    relatedFamilyRows: null, // e.g. sibling wires sharing bundle + FA (family)
    loadingList: false,
    loadingDetail: false,
    lastQuery: "",
    lastError: null,
    tableFilter: "",
    entityCache: {}, // id -> full record
    unifiedHits: [], // latest hits for Hero autocomplete
    codes: {
      termTypes: {},
      wireTypes: {},
      colorCodes: {},
      stdColors: {},
      altWires: {},
      jacketTools: {},
      stripTools: {},
      wireOd: {},
      terminalLugs: {},
      lugSuppliers: {},
      source: "",
    },
  };

  function applyCodesPayload(payload) {
    if (!payload || typeof payload !== "object") return;
    wdmState.codes = {
      termTypes: payload.termTypes || {},
      wireTypes: payload.wireTypes || {},
      colorCodes: payload.colorCodes || {},
      stdColors: payload.stdColors || {},
      altWires: payload.altWires || {},
      jacketTools: payload.jacketTools || {},
      stripTools: payload.stripTools || {},
      wireOd: payload.wireOd || {},
      terminalLugs: payload.terminalLugs || {},
      lugSuppliers: payload.lugSuppliers || {},
      source: payload.source || "Boeing WDM FM CODES + SWPM 20-00 / 20-30",
    };
  }

  function loadCodesCache() {
    try {
      const parsed = JSON.parse(localStorage.getItem(WDM_CODES_CACHE_KEY) || "null");
      if (parsed && parsed.termTypes && typeof parsed.termTypes === "object") {
        applyCodesPayload(parsed);
      }
    } catch {
      /* ignore */
    }
  }

  async function refreshWdmCodes() {
    const sb = bridge?.getSupabase?.();
    if (!sb || !bridge.isSupabaseReady() || !navigator.onLine) return;
    try {
      const { data, error } = await sb
        .from("app_meta")
        .select("payload")
        .eq("key", "wdm_codes")
        .maybeSingle();
      if (!error && data?.payload?.termTypes) {
        applyCodesPayload(data.payload);
        try {
          localStorage.setItem(WDM_CODES_CACHE_KEY, JSON.stringify(data.payload));
        } catch {
          /* ignore quota */
        }
        if (bridge?.getActiveTab?.() === "wdm" && wdmState.selectedRecord) {
          renderPanel();
        }
      }
    } catch {
      /* non-fatal; cached codes remain active */
    }
  }

  /* ========================================================================
     BOEING SWPM 20-00-13/14/15/16 & 20-30-11 DETERMINISTIC P/N RESOLVERS
     ======================================================================== */
  function normalizeAwg(rawGauge) {
    const g = String(rawGauge || "").trim().toUpperCase();
    if (!g || g === "—") return "";
    if (/^\*([1-4])$/.test(g)) return `${g[1]}/0`; // Boeing WDM Data List *1 -> 1/0
    if (/^0([1-9])$/.test(g)) return g[1]; // "02" -> "2", "08" -> "8"
    return g;
  }

  function awgToRank(awg) {
    // Higher number = smaller wire (26 > 24 > ... > 2 > 1 > 1/0(0) > 2/0(-1) > 3/0(-2) > 4/0(-3))
    const a = normalizeAwg(awg);
    if (!a) return null;
    const m = a.match(/^([1-4])\/0$/);
    if (m) return 1 - Number(m[1]);
    if (/^\d{1,2}$/.test(a)) return Number(a);
    return null;
  }

  function awgInRange(awg, rangeStr) {
    const r = awgToRank(awg);
    if (r === null) return false;
    const clean = String(rangeStr || "").trim().toUpperCase();
    if (!clean) return false;
    const parts = clean.split(/\s*-\s*/);
    if (parts.length === 1) {
      return awgToRank(parts[0]) === r;
    }
    const r1 = awgToRank(parts[0]);
    const r2 = awgToRank(parts[1]);
    if (r1 === null || r2 === null) return false;
    return r >= Math.min(r1, r2) && r <= Math.max(r1, r2);
  }

  function romanToNum(token) {
    const s = String(token || "").trim().toUpperCase();
    if (/^\d+$/.test(s)) return Number(s);
    const map = { I: 1, V: 5, X: 10, L: 50 };
    if (!/^[IVXL]+$/.test(s)) return null;
    let total = 0;
    for (let i = 0; i < s.length; i++) {
      const cur = map[s[i]];
      const nxt = map[s[i + 1]] || 0;
      total += cur < nxt ? -cur : cur;
    }
    return total || null;
  }

  function buildBoeingWirePn(spec, rawGauge, rawColor) {
    const sp = String(spec || "").trim();
    if (!sp) return null;
    const awg = normalizeAwg(rawGauge);
    // Match Boeing Material Specification: BMS 13-XX Type Y Class Z
    const m = sp.match(/^BMS\s*13-(\d+)\s+Type\s+([A-Za-z0-9]+)(?:\s+Class\s+([A-Za-z0-9]+))?/i);
    if (m) {
      const bmsNum = m[1];
      const tRaw = m[2];
      const cRaw = m[3] || "";
      // Only synthesize exact BMS13-XXTYYCZZGAAA when spec is numeric/roman Type & Class (SWPM 20-00-13 Para 4.A)
      const tNum = romanToNum(tRaw);
      const cNum = cRaw ? romanToNum(cRaw) : null;
      if (tNum !== null && (cNum !== null || !cRaw) && awg) {
        const tPart = `T${String(tNum).padStart(2, "0")}`;
        const cPart = cNum !== null ? `C${String(cNum).padStart(2, "0")}` : "";
        let gPart = "";
        if (/^[1-4]\/0$/.test(awg)) {
          gPart = `G${awg}`;
        } else if (/^\d{1,2}$/.test(awg)) {
          gPart = `G${String(awg).padStart(3, "0")}`;
        }
        if (gPart) {
          const colCode = String(rawColor || "").trim().toUpperCase();
          const validNonStdColor = colCode && wdmState.codes.colorCodes[colCode] ? colCode : "";
          return {
            fullPn: `BMS13-${bmsNum}${tPart}${cPart}${gPart}${validNonStdColor}`,
            synthesized: true,
            bmsBase: `BMS13-${bmsNum}`,
          };
        }
      }
      return { fullPn: sp, synthesized: false, bmsBase: `BMS13-${bmsNum}` };
    }
    // Direct part number (e.g., S280W502-6, 10-60816-16, MIL-C-17/163, etc.)
    const primaryToken = sp.split(",")[0].trim();
    return { fullPn: primaryToken, synthesized: false, bmsBase: "" };
  }

  function resolveWireInfo(rec) {
    const ty = String(rec.wire_type || "").trim();
    const awgNorm = normalizeAwg(rec.gauge);
    const colRaw = String(rec.color || "").trim().toUpperCase();
    const wt = ty ? (wdmState.codes.wireTypes[ty] || wdmState.codes.wireTypes[ty.toUpperCase()] || null) : null;

    const spec = wt?.spec || "";
    const pnObj = spec ? buildBoeingWirePn(spec, rec.gauge, colRaw) : null;

    // Color resolution (SWPM 20-00-13 Tables 3 & 4)
    let colorLabel = "";
    if (colRaw && wdmState.codes.colorCodes[colRaw]) {
      colorLabel = `${colRaw} — ${wdmState.codes.colorCodes[colRaw]} (Nonstandard, SWPM 20-00-13 Table 3)`;
    } else if (pnObj?.bmsBase && wdmState.codes.stdColors[pnObj.bmsBase]) {
      colorLabel = `Standard: ${wdmState.codes.stdColors[pnObj.bmsBase]}`;
    } else if (colRaw) {
      colorLabel = colRaw;
    }

    // Alternative Wires (SWPM 20-00-14 Table 1)
    let altWires = [];
    if (spec) {
      const up = spec.toUpperCase().replace(/\s+/g, " ");
      const noClass = up.replace(/\s+CLASS\s+[A-Z0-9]+$/, "");
      const primary = up.split(",")[0].trim();
      const baseBms = up.match(/^BMS\s*13-\d+/)?.[0] || "";
      altWires =
        wdmState.codes.altWires[up] ||
        wdmState.codes.altWires[noClass] ||
        wdmState.codes.altWires[primary] ||
        (baseBms && wdmState.codes.altWires[baseBms]) ||
        [];
    }

    // Wire Stripper & Jacket Removal Tools (SWPM 20-00-15)
    const jacketTool = ty ? (wdmState.codes.jacketTools[ty] || wdmState.codes.jacketTools[ty.toUpperCase()] || null) : null;
    const stripEntries = ty ? (wdmState.codes.stripTools[ty] || wdmState.codes.stripTools[ty.toUpperCase()] || []) : [];
    const matchingStripTools = awgNorm
      ? stripEntries.filter(([mn, mx]) => awgInRange(awgNorm, `${mn}-${mx}`))
      : stripEntries;

    // Wire O.D. (SWPM 20-00-16)
    let wireOd = "";
    if (spec) {
      const up = spec.toUpperCase().replace(/\s+/g, " ").replace(/^BMS13-/, "BMS 13-");
      const noClass = up.replace(/\s+CLASS\s+[A-Z0-9]+$/, "");
      const baseBms = up.match(/^BMS 13-\d+/)?.[0] || "";
      const odRows = wdmState.codes.wireOd[noClass] || wdmState.codes.wireOd[baseBms] || [];
      const hitOd = awgNorm ? odRows.find(([rng]) => awgInRange(awgNorm, rng)) : null;
      if (hitOd) {
        wireOd = `${hitOd[1]} in. (AWG ${hitOd[0]})`;
      } else if (odRows.length > 0 && !awgNorm) {
        wireOd = odRows.map(([rng, val]) => `AWG ${rng}: ${val}"`).join("; ");
      }
    }

    return {
      ty,
      awgNorm,
      wt,
      spec,
      fullPn: pnObj?.fullPn || "",
      synthesized: Boolean(pnObj?.synthesized),
      colorLabel,
      altWires,
      jacketTool,
      stripTools: matchingStripTools.length > 0 ? matchingStripTools : stripEntries,
      stripExactMatch: matchingStripTools.length > 0 && Boolean(awgNorm),
      wireOd,
    };
  }

  function lookupTermType(code) {
    const raw = String(code || "").trim();
    if (!raw || raw === "—") return null;
    return wdmState.codes.termTypes[raw] || wdmState.codes.termTypes[raw.toUpperCase()] || null;
  }

  function extractStudFromDesc(desc) {
    const d = String(desc || "");
    const frac = d.match(/\b(1\/4|5\/16|3\/8|1\/2|5\/8|3\/4|7\/8)\s*"?\s*(?:Dual\s+)?Stud/i);
    if (frac) return frac[1];
    const hash = d.match(/#(2|4|6|8|10)\s*(?:Dual\s+)?Stud/i);
    if (hash) return hash[1];
    return "";
  }

  function resolveTermTypeFull(code, rawGauge) {
    const raw = String(code || "").trim();
    if (!raw || raw === "—") return null;
    const entry = lookupTermType(raw);
    if (!entry) return { code: raw, known: false, desc: "", fmPn: "", exactLugs: [], suppliers: [] };

    const fmPn = String(entry.pn || "").trim();
    const desc = String(entry.desc || "").trim();
    const awg = normalizeAwg(rawGauge);
    const stud = extractStudFromDesc(desc);
    const lugsMap = wdmState.codes.terminalLugs || {};
    const supMap = wdmState.codes.lugSuppliers || {};

    // Case 1: FM P/N is already a specific BACT12... part number (e.g. BACT12G23, BACT12G102, BACT12AC43)
    const directMatch = fmPn.match(/^(BACT12(?:AC|AR|E|G|M)[A-Z0-9\-]+)$/);
    if (directMatch) {
      const exactPn = directMatch[1];
      let lugMeta = null;
      for (const arr of Object.values(lugsMap)) {
        const hit = arr.find((r) => r.p === exactPn);
        if (hit) {
          lugMeta = hit;
          break;
        }
      }
      return {
        code: raw,
        known: true,
        desc,
        fmPn,
        exactLugs: [{
          pn: exactPn,
          awg: lugMeta?.a || awg,
          stud: lugMeta?.s || stud,
          cau: lugMeta?.c || "",
          color: lugMeta?.col || "",
          suppliers: supMap[exactPn] || [],
        }],
      };
    }

    // Case 2: Parametric BACT12 series (e.g. "BACT12M()", "BACT12AR() or AC()", "BACT12E()", "BACT12AC3, 8, 12...")
    const exactLugs = [];
    if (awg && stud) {
      const candidateSeries = [];
      if (/BACT12M/i.test(fmPn)) candidateSeries.push("BACT12M");
      if (/BACT12AR/i.test(fmPn) || /\bAR\(\)/i.test(fmPn)) candidateSeries.push("BACT12AR");
      if (/BACT12AC/i.test(fmPn) || /\bAC\(\)/i.test(fmPn)) candidateSeries.push("BACT12AC");
      if (/BACT12E/i.test(fmPn)) candidateSeries.push("BACT12E");
      if (/BACT12G/i.test(fmPn)) candidateSeries.push("BACT12G");

      const seenPn = new Set();
      for (const ser of candidateSeries) {
        const arr = lugsMap[ser] || [];
        for (const r of arr) {
          if (r.s === stud && awgInRange(awg, r.a) && !seenPn.has(r.p)) {
            seenPn.add(r.p);
            exactLugs.push({
              pn: r.p,
              series: ser,
              awg: r.a,
              stud: r.s,
              cau: r.c || "",
              color: r.col || "",
              suppliers: supMap[r.p] || [],
            });
          }
        }
      }
    }

    return {
      code: raw,
      known: true,
      desc,
      fmPn,
      exactLugs,
    };
  }

  function renderTermTypeBlock(code, rawGauge) {
    const info = resolveTermTypeFull(code, rawGauge);
    if (!info) return "";
    if (!info.known) {
      return `<div class="wdm-tt-box"><span class="wdm-tt-code">TT: ${esc(info.code)}</span><span class="wdm-tt-desc">Not listed in FM CODES table</span></div>`;
    }
    const exact = info.exactLugs || [];
    if (exact.length > 0) {
      const itemsHtml = exact
        .map((lg) => {
          const metaBits = [];
          if (lg.color) metaBits.push(`Color: ${lg.color}`);
          if (lg.cau) metaBits.push(`CAU: ${lg.cau}`);
          if (lg.suppliers?.length) metaBits.push(`Supplier: ${lg.suppliers.slice(0, 2).join(", ")}`);
          return `
            <div class="wdm-tt-exact-item">
              <div class="wdm-tt-row">
                <span class="wdm-tt-code">TT: ${esc(info.code)}</span>
                <span class="wdm-tt-pn">${copyCell(lg.pn)}</span>
                <span class="badge badge-emerald wdm-tt-swpm-tag">SWPM 20-30-11</span>
              </div>
              ${metaBits.length ? `<div class="wdm-tt-sup">${esc(metaBits.join(" • "))}</div>` : ""}
            </div>
          `;
        })
        .join("");
      return `
        <div class="wdm-tt-box" title="Source: ${esc(wdmState.codes.source || "Boeing FM CODES + SWPM 20-30-11")}">
          ${itemsHtml}
          ${info.desc ? `<div class="wdm-tt-desc">${esc(info.desc)}${info.fmPn && !exact.some((e) => e.pn === info.fmPn) ? ` (FM Base: ${esc(info.fmPn)})` : ""}</div>` : ""}
        </div>
      `;
    }

    const pn = info.fmPn;
    const canCopyPn = Boolean(pn && !/^see swpm$/i.test(pn));
    const pnHtml = pn
      ? `<span class="wdm-tt-pn">${canCopyPn ? copyCell(pn) : `<code class="mono-val">${esc(pn)}</code>`}</span>`
      : `<span class="wdm-tt-pn muted">No P/N specified</span>`;
    return `
      <div class="wdm-tt-box" title="Source: ${esc(wdmState.codes.source || "Boeing WDM FM CODES")}">
        <div class="wdm-tt-row">
          <span class="wdm-tt-code">TT: ${esc(info.code)}</span>
          ${pnHtml}
        </div>
        ${info.desc ? `<div class="wdm-tt-desc">${esc(info.desc)}</div>` : ""}
      </div>
    `;
  }

  function renderTermTypeCell(code, rawGauge) {
    const info = resolveTermTypeFull(code, rawGauge);
    if (!info) return `<span class="mono-val">—</span>`;
    if (!info.known) return `<span class="mono-val">${esc(info.code)}</span>`;
    const exact = info.exactLugs || [];
    if (exact.length > 0) {
      const top = exact[0];
      const more = exact.length > 1 ? ` (+${exact.length - 1} alt: ${exact.slice(1).map((x) => x.pn).join(", ")})` : "";
      const supText = top.suppliers?.length ? top.suppliers[0] : "";
      return `
        <div class="wdm-tt-cell" title="${esc(`${info.code}: ${info.desc} -> ${exact.map((x) => x.pn).join(" / ")}`)}">
          <div class="wdm-tt-cell-top">
            <span class="wdm-tt-code-sm">${esc(info.code)}</span>
            ${copyCell(top.pn)}
          </div>
          ${supText ? `<div class="wdm-tt-cell-sup">${esc(supText)}${esc(more)}</div>` : (more ? `<div class="wdm-tt-cell-sup">${esc(more)}</div>` : "")}
          ${info.desc ? `<div class="wdm-tt-cell-desc">${esc(info.desc)}</div>` : ""}
        </div>
      `;
    }
    const pn = info.fmPn;
    const canCopyPn = Boolean(pn && !/^see swpm$/i.test(pn));
    return `
      <div class="wdm-tt-cell" title="${esc(`${info.code}: ${info.desc || ""}${pn ? ` (${pn})` : ""}`)}">
        <div class="wdm-tt-cell-top">
          <span class="wdm-tt-code-sm">${esc(info.code)}</span>
          ${pn ? (canCopyPn ? copyCell(pn) : `<span class="mono-val">${esc(pn)}</span>`) : ""}
        </div>
        ${info.desc ? `<div class="wdm-tt-cell-desc">${esc(info.desc)}</div>` : ""}
      </div>
    `;
  }

  function renderSwpmConnectorSummary(code) {
    const matches = bridge?.lookupSwpmConnector?.(code) || [];
    if (matches.length === 0) return "";
    const primary = matches[0];
    const allPns = matches.map((m) => m.connectorPn).filter(Boolean);
    const uniqPns = Array.from(new Set(allPns));
    const contacts = primary.contacts || [];
    return `
      <div class="section-block wdm-swpm-panel">
        <div class="wdm-table-toolbar">
          <h3 class="section-title">SWPM Ch. 20 Connector &amp; Tooling Summary (${esc(primary.wdmRef || code)})</h3>
          <button type="button" class="secondary-btn compact-btn" data-jump-swpm="${esc(code)}">Open Full SWPM Sheet &rarr;</button>
        </div>
        <div class="spec-grid" style="margin-top:0.4rem;">
          <div class="spec-item"><span class="spec-label">Connector P/N (${uniqPns.length})</span><div class="wdm-pn-stack">${uniqPns.slice(0, 4).map((pn) => copyCell(pn)).join("")}</div></div>
          <div class="spec-item"><span class="spec-label">SWPM Series / Ref</span><span class="mono-val">${esc(primary.swpmSeriesKey || "—")}${primary.swpmRef ? ` (${esc(primary.swpmRef)})` : ""}</span></div>
          ${primary.connectorType ? `<div class="spec-item"><span class="spec-label">Connector Type</span><span>${esc(primary.connectorType)}</span></div>` : ""}
          ${primary.title ? `<div class="spec-item"><span class="spec-label">SWPM Description</span><span>${esc(primary.title)}</span></div>` : ""}
        </div>
        ${
          contacts.length > 0
            ? `
          <div class="table-wrap">
            <table class="tech-table compact-table">
              <thead>
                <tr><th>Contact P/N &amp; AWG</th><th>Crimp Tool &amp; Positioner</th><th>Ins / Rem Tool</th><th>Strip</th></tr>
              </thead>
              <tbody>
                ${contacts
                  .map(
                    (c) => `
                  <tr>
                    <td>
                      <div>${copyCell(c.contactPn)}</div>
                      <div class="wdm-tt-cell-desc">${esc(c.role || "Contact")} &bull; AWG ${esc(c.wireGaugeAwg || "—")}</div>
                    </td>
                    <td>
                      <div>${copyCell(c.crimpToolPn)}</div>
                      <div class="wdm-tt-cell-desc">Pos: ${esc(c.turretPositionerPn || "—")}${c.selectorSetting ? ` • Sel ${esc(c.selectorSetting)}` : ""}</div>
                    </td>
                    <td>${copyCell(c.insRemToolPn)}</td>
                    <td class="mono-val">${esc(c.stripLength || "—")}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>`
            : ""
        }
      </div>
    `;
  }

  function shortEff(eff, maxLen = 28) {
    const s = String(eff || "").trim();
    if (!s) return "";
    if (s.length <= maxLen) return s;
    return `${s.slice(0, maxLen - 1)}…`;
  }

  function loadEntityCache() {
    try {
      wdmState.entityCache = JSON.parse(localStorage.getItem(WDM_CACHE_KEY) || "{}");
    } catch {
      wdmState.entityCache = {};
    }
  }

  function cacheEntity(id, record) {
    if (!id || !record) return;
    wdmState.entityCache[id] = { _ts: Date.now(), data: record };
    const keys = Object.keys(wdmState.entityCache);
    if (keys.length > MAX_CACHED_ENTITIES) {
      keys
        .sort((a, b) => (wdmState.entityCache[a]._ts || 0) - (wdmState.entityCache[b]._ts || 0))
        .slice(0, keys.length - MAX_CACHED_ENTITIES)
        .forEach((k) => delete wdmState.entityCache[k]);
    }
    try {
      localStorage.setItem(WDM_CACHE_KEY, JSON.stringify(wdmState.entityCache));
    } catch {
      /* ignore quota */
    }
  }

  function getCachedEntity(id) {
    return wdmState.entityCache[id]?.data || null;
  }

  function esc(v) {
    return bridge ? bridge.escapeHtml(v) : String(v ?? "");
  }

  function copyCell(v, allow = true) {
    return bridge ? bridge.copyableCell(v, allow) : `<code>${esc(v || "—")}</code>`;
  }

  function diagCell(v, showTitle = false) {
    if (!v || v === "—") return `<span class="mono-val">—</span>`;
    if (window.B737DiagramIndex) {
      const s = String(v).trim();
      if (/^\d{2}-\d{2}-\d{2}$/.test(s)) {
        return window.B737DiagramIndex.renderBadge(s, { showTitle });
      }
      return window.B737DiagramIndex.renderBadgesFromText(s, { showTitle });
    }
    return copyCell(v);
  }

  function kindBadge(kind) {
    const km = KIND_META[kind] || { short: String(kind || "WDM").toUpperCase(), badge: "badge-neutral" };
    return `<span class="badge ${km.badge}">${esc(km.short)}</span>`;
  }

  function aircraftBadge(ac) {
    if (ac === "737MAX") return `<span class="badge badge-violet">737MAX</span>`;
    if (ac === "737NG") return `<span class="badge badge-cyan">737NG</span>`;
    return `<span class="badge badge-neutral">${esc(ac || "737")}</span>`;
  }

  function linkToken(code, targetKind = "all", label = null) {
    const clean = String(code || "").trim();
    if (!clean || clean === "—" || clean === "UNUSED" || clean === "SPARE") {
      return `<span class="mono-val">${esc(clean || "—")}</span>`;
    }
    return `<button type="button" class="wdm-xref-btn" data-wdm-jump="${esc(clean)}" data-wdm-jump-kind="${esc(targetKind)}" title="Inspect ${esc(clean)} in WDM / SWPM">${esc(label || clean)}</button>`;
  }

  function guessKindForEquip(code) {
    const c = String(code || "").trim().toUpperCase();
    if (/^TB\d/.test(c)) return "terminal_block";
    if (/^SP\d/.test(c)) return "splice";
    if (/^GD\d/.test(c)) return "ground";
    if (/^A[BEP]\d/.test(c)) return "disconnect";
    if (/^C\d{4,6}/.test(c)) return "circuit_breaker";
    if (/^W\d{3,5}/.test(c)) return "bundle";
    return "all";
  }

  /* ========================================================================
     METADATA & SUPABASE QUERIES
     ======================================================================== */
  async function loadLocalMeta() {
    try {
      const resp = await fetch(WDM_META_PATH, { cache: "no-cache" });
      if (resp.ok) {
        wdmState.meta = await resp.json();
      }
    } catch {
      /* file:// or offline without cache */
    }
  }

  async function refreshStats() {
    const sb = bridge?.getSupabase?.();
    if (sb && bridge.isSupabaseReady()) {
      try {
        const { data, error } = await sb.rpc("get_wdm_stats");
        if (!error && data) {
          wdmState.stats = data;
          updateNavCount();
          return;
        }
      } catch {
        /* fallback to local meta */
      }
    }
    if (wdmState.meta?.stats) {
      wdmState.stats = wdmState.meta.stats;
      updateNavCount();
    }
  }

  function updateNavCount() {
    const countEl = document.getElementById("count-wdm");
    if (!countEl) return;
    if (wdmState.lastQuery && wdmState.results.length > 0) {
      countEl.textContent = `${wdmState.results.length}${wdmState.results.length >= 40 ? "+" : ""}`;
      return;
    }
    const st = wdmState.stats || wdmState.meta?.stats;
    if (st) {
      const entSum = Object.values(st.entitiesByKind || {}).reduce((a, b) => a + Number(b || 0), 0);
      const total = entSum + Number(st.wiresTotal || 0) + Number(st.spareWiresTotal || 0);
      if (total > 0) {
        countEl.textContent = total >= 1000 ? `${Math.round(total / 1000)}k+` : String(total);
        return;
      }
    }
    countEl.textContent = "WDM";
  }

  function searchOfflineFallback(q, kind) {
    const ql = (q || "").trim().toLowerCase();
    const out = [];
    // 1. Symbols from wdm-meta.json
    if (kind === "all" || kind === "symbol") {
      (wdmState.meta?.symbols || []).forEach((s) => {
        if (!ql || (s.search_text || "").includes(ql) || (s.title || "").toLowerCase().includes(ql)) {
          out.push({
            source_table: "entity",
            id: s.id,
            kind: "symbol",
            aircraft: s.aircraft,
            doc: s.doc,
            rev: s.rev,
            code: s.code,
            part_number: null,
            title: s.title,
            location: s.location,
            diagram: s.diagram,
            effectivity: s.effectivity,
            wire_count: 0,
            rank_score: 60,
            meta: { panelZone: s.panel_zone, chartRef: s.chart_ref },
            _localFull: s,
          });
        }
      });
    }
    // 2. Recently cached entities in localStorage
    Object.values(wdmState.entityCache).forEach((entry) => {
      const rec = entry?.data;
      if (!rec) return;
      if (kind !== "all" && rec.kind !== kind) return;
      const hay = `${rec.code || ""} ${rec.full_wire || ""} ${rec.part_number || ""} ${rec.title || ""} ${rec.location || ""}`.toLowerCase();
      if (!ql || hay.includes(ql)) {
        out.push({
          source_table: rec._sourceTable || (rec.full_wire ? "wire" : "entity"),
          id: rec.id,
          kind: rec.kind || (rec.is_spare ? "spare_wire" : "wire"),
          aircraft: rec.aircraft,
          doc: rec.doc,
          rev: rec.rev,
          code: rec.code || rec.full_wire,
          part_number: rec.part_number || rec.bundle_pn,
          title: rec.title || rec.bundle_desc || rec.bundle,
          location: rec.location || `${rec.from_equip || ""} -> ${rec.to_equip || ""}`,
          diagram: rec.diagram,
          effectivity: rec.effectivity,
          wire_count: rec.wire_count || 1,
          rank_score: 70,
          meta: rec._meta || {},
          _localFull: rec,
        });
      }
    });
    return out.slice(0, 40);
  }

  async function runSearch(query, kind = wdmState.subKind, autoSelectFirst = true) {
    const seq = ++searchSeq;
    const q = (query || "").trim();
    const ac = bridge?.getAircraftFilter?.() || "all";
    wdmState.lastQuery = q;
    wdmState.lastError = null;

    // Fast path for Symbols tab (always available locally + in Supabase)
    if (kind === "symbol" && wdmState.meta?.symbols?.length) {
      const hits = searchOfflineFallback(q, "symbol");
      wdmState.results = hits;
      wdmState.unifiedHits = hits.slice(0, 8);
      wdmState.loadingList = false;
      if (autoSelectFirst && (!wdmState.selectedId || !hits.some((h) => h.id === wdmState.selectedId))) {
        wdmState.selectedId = hits[0]?.id || null;
        wdmState.selectedRecord = hits[0]?._localFull || null;
      }
      renderPanel();
      updateNavCount();
      return hits;
    }

    const sb = bridge?.getSupabase?.();
    if (!sb || !bridge.isSupabaseReady() || !navigator.onLine) {
      const fallback = searchOfflineFallback(q, kind);
      wdmState.results = fallback;
      wdmState.unifiedHits = fallback.slice(0, 8);
      wdmState.loadingList = false;
      if (!navigator.onLine) {
        wdmState.lastError = "Offline mode: showing cached WDM lookups & Symbols. Connect online to query all 100k+ WDM wires & hookups.";
      } else if (!bridge.isSupabaseReady()) {
        wdmState.lastError = "Sign in via Supabase HTTPS mode for live indexed WDM lookup (showing local Symbols & cached lookups).";
      }
      if (autoSelectFirst) {
        wdmState.selectedId = fallback[0]?.id || null;
        wdmState.selectedRecord = fallback[0]?._localFull || null;
      }
      renderPanel();
      updateNavCount();
      return fallback;
    }

    wdmState.loadingList = true;
    renderPanel();

    try {
      const { data, error } = await sb.rpc("search_wdm", {
        p_query: q,
        p_kind: kind,
        p_aircraft: ac,
        p_limit: 40,
      });
      if (seq !== searchSeq) return [];
      if (error) throw error;

      const rows = Array.isArray(data) ? data : [];
      wdmState.results = rows;
      wdmState.unifiedHits = rows.slice(0, 8);
      wdmState.loadingList = false;
      updateNavCount();

      if (autoSelectFirst && rows.length > 0) {
        if (!wdmState.selectedId || !rows.some((r) => r.id === wdmState.selectedId)) {
          await selectResult(rows[0]);
        } else {
          renderPanel();
        }
      } else if (rows.length === 0) {
        wdmState.selectedId = null;
        wdmState.selectedRecord = null;
        wdmState.relatedHookup = null;
        wdmState.relatedWireRows = null;
        renderPanel();
      } else {
        renderPanel();
      }

      // Let Hero Autocomplete refresh with live WDM hits
      bridge?.refreshAutocomplete?.();
      return rows;
    } catch (err) {
      if (seq !== searchSeq) return [];
      wdmState.loadingList = false;
      wdmState.lastError = `WDM query error: ${err?.message || "request failed"}`;
      wdmState.results = searchOfflineFallback(q, kind);
      renderPanel();
      return [];
    }
  }

  async function selectResult(hit) {
    if (!hit) return;
    wdmState.selectedId = hit.id;
    wdmState.tableFilter = "";
    wdmState.relatedHookup = null;
    wdmState.relatedWireRows = null;
    wdmState.relatedFamilyRows = null;

    if (hit._localFull) {
      wdmState.selectedRecord = hit._localFull;
      renderPanel();
      bridge?.syncVisual?.();
      return;
    }

    // Immediate optimistic preview from search hit while full payload loads
    if (hit.source_table === "wire") {
      const m = hit.meta || {};
      const fullWireObj = {
        id: hit.id,
        _sourceTable: "wire",
        kind: hit.kind,
        is_spare: Boolean(m.isSpare || hit.kind === "spare_wire"),
        aircraft: hit.aircraft,
        doc: hit.doc,
        rev: hit.rev,
        bundle: m.bundle || "",
        bundle_pn: hit.part_number,
        bundle_desc: hit.title,
        wire_no: m.wireNo || "",
        full_wire: hit.code,
        gauge: m.gauge,
        color: m.color,
        wire_type: m.wireType,
        family: m.family,
        length_ft_in: m.length,
        diagram: hit.diagram,
        from_equip: m.fromEquip,
        from_term: m.fromTerm,
        from_type: m.fromType,
        from_splice: m.fromSplice,
        to_equip: m.toEquip,
        to_term: m.toTerm,
        to_type: m.toType,
        to_splice: m.toSplice,
        from_bracket: m.fromBracket,
        to_bracket: m.toBracket,
        separation: m.separation,
        effectivity: hit.effectivity,
      };
      wdmState.selectedRecord = fullWireObj;
      cacheEntity(hit.id, fullWireObj);
      renderPanel();
      bridge?.syncVisual?.();

      // Fetch sibling rows (all effectivities / aircraft variants of same wire + endpoint locations)
      const sb = bridge?.getSupabase?.();
      if (sb && bridge.isSupabaseReady() && navigator.onLine && m.bundle && m.wireNo) {
        try {
          const acFilter = bridge?.getAircraftFilter?.() || "all";
          let wireQuery = sb
            .from("wdm_wires")
            .select("*")
            .eq("bundle", m.bundle)
            .eq("wire_no", m.wireNo);
          if (acFilter !== "all") {
            wireQuery = wireQuery.eq("aircraft", acFilter);
          }
          const [sameWireRes, eqLocRes, familyRes] = await Promise.all([
            wireQuery.order("aircraft", { ascending: true }).order("length_ft_in", { ascending: true }).limit(30),
            m.fromEquip || m.toEquip
              ? sb
                  .from("wdm_entities")
                  .select("code,kind,part_number,location,station_num,wl_num,bl_side,bl_num,panel_zone,chart_ref,title")
                  .eq("aircraft", hit.aircraft)
                  .in("code", [m.fromEquip, m.toEquip].filter(Boolean))
                  .limit(8)
              : Promise.resolve({ data: [] }),
            m.family
              ? sb
                  .from("wdm_wires")
                  .select("id,aircraft,bundle,wire_no,full_wire,gauge,wire_type,family,length_ft_in,from_equip,from_term,from_type,to_equip,to_term,to_type,diagram,effectivity,is_spare")
                  .eq("aircraft", hit.aircraft)
                  .eq("bundle", m.bundle)
                  .eq("family", m.family)
                  .order("wire_no", { ascending: true })
                  .limit(30)
              : Promise.resolve({ data: [] }),
          ]);
          if (wdmState.selectedId === hit.id) {
            wdmState.relatedWireRows = sameWireRes.data || [];
            wdmState.relatedFamilyRows = familyRes.data || [];
            wdmState.selectedRecord._endpointLocs = eqLocRes.data || [];
            renderPanel();
            bridge?.syncVisual?.();
          }
        } catch {
          /* non-fatal */
        }
      }
      return;
    }

    // Entity lookup: check cache first, then fetch full JSONB payload from Supabase
    const cached = getCachedEntity(hit.id);
    if (cached && cached.payload) {
      wdmState.selectedRecord = cached;
      renderPanel();
      bridge?.syncVisual?.();
    } else {
      wdmState.loadingDetail = true;
      wdmState.selectedRecord = {
        ...hit,
        station_num: hit.meta?.stationNum ?? null,
        wl_num: hit.meta?.wlNum ?? null,
        bl_side: hit.meta?.blSide ?? null,
        bl_num: hit.meta?.blNum ?? null,
        panel_zone: hit.meta?.panelZone ?? null,
        chart_ref: hit.meta?.chartRef ?? null,
        payload: {},
      };
      renderPanel();
      bridge?.syncVisual?.();
    }

    const sb = bridge?.getSupabase?.();
    if (!sb || !bridge.isSupabaseReady() || !navigator.onLine) {
      wdmState.loadingDetail = false;
      renderPanel();
      return;
    }

    try {
      const { data, error } = await sb.from("wdm_entities").select("*").eq("id", hit.id).maybeSingle();
      if (wdmState.selectedId !== hit.id) return;
      if (!error && data) {
        data._sourceTable = "entity";
        wdmState.selectedRecord = data;
        cacheEntity(hit.id, data);

        // If Circuit Breaker, also pull its Hookup List from 0J if available
        if (data.kind === "circuit_breaker" && data.code) {
          const hk = await sb
            .from("wdm_entities")
            .select("id,code,location,payload")
            .eq("aircraft", data.aircraft)
            .eq("kind", "hookup")
            .eq("code", data.code)
            .maybeSingle();
          if (wdmState.selectedId === hit.id && !hk.error && hk.data) {
            wdmState.relatedHookup = hk.data;
          }
        }
      }
    } catch {
      /* keep optimistic or cached */
    } finally {
      if (wdmState.selectedId === hit.id) {
        wdmState.loadingDetail = false;
        renderPanel();
        bridge?.syncVisual?.();
      }
    }
  }

  /* ========================================================================
     INTERACTIVE 737 SVG FUSELAGE / STATION / WL / BL LOCATOR MAP
     ======================================================================== */
  function render737LocatorSvg(rec) {
    // Resolve coordinates (either directly on entity or from wire's From/To endpoints)
    let pts = [];
    if (rec.station_num != null) {
      pts.push({
        label: rec.code,
        sta: Number(rec.station_num),
        wl: rec.wl_num != null ? Number(rec.wl_num) : 210,
        blSide: rec.bl_side || "C",
        bl: rec.bl_num != null ? Number(rec.bl_num) : 0,
        isPanelApprox: Boolean(rec.panel_zone && (!rec.location || !/^\d/.test(rec.location))),
        color: "#f43f5e",
      });
    } else if (Array.isArray(rec._endpointLocs) && rec._endpointLocs.length > 0) {
      rec._endpointLocs.forEach((ep, i) => {
        if (ep.station_num != null) {
          pts.push({
            label: `${i === 0 ? "FROM" : "TO"} ${ep.code}`,
            sta: Number(ep.station_num),
            wl: ep.wl_num != null ? Number(ep.wl_num) : 210,
            blSide: ep.bl_side || "C",
            bl: ep.bl_num != null ? Number(ep.bl_num) : 0,
            isPanelApprox: Boolean(ep.panel_zone && (!ep.location || !/^\d/.test(ep.location))),
            color: i === 0 ? "#38bdf8" : "#f59e0b",
          });
        }
      });
    }

    // Map Boeing 737 STA [130..1160] -> SVG x [36..484]
    const mapX = (sta) => {
      const clamped = Math.max(130, Math.min(1160, sta));
      return 36 + ((clamped - 130) / (1160 - 130)) * 448;
    };
    // Map Waterline WL [120..330] -> side profile y [132..36] (higher WL = higher on fuselage)
    const mapY_side = (wl) => {
      const clamped = Math.max(120, Math.min(330, wl));
      return 132 - ((clamped - 120) / (330 - 120)) * 96;
    };
    // Map Buttock Line BL [-80 (L) .. +80 (R)] -> top planform y [44..128], CL = 86
    const mapY_top = (blSide, bl) => {
      const signed = blSide === "L" ? -Math.abs(bl) : blSide === "R" ? Math.abs(bl) : 0;
      const clamped = Math.max(-80, Math.min(80, signed));
      return 86 + (clamped / 80) * 40;
    };

    const staTicks = [130, 292, 400, 540, 727, 900, 1016, 1156];
    const sideTicksHtml = staTicks
      .map((st) => {
        const x = mapX(st).toFixed(1);
        return `<line x1="${x}" y1="24" x2="${x}" y2="142" stroke="currentColor" stroke-opacity="0.16" stroke-dasharray="2 3"/>
                <text x="${x}" y="155" text-anchor="middle" font-size="8.5" font-family="monospace" fill="currentColor" opacity="0.65">${st}</text>`;
      })
      .join("");

    const sidePinsHtml = pts
      .map((p) => {
        const cx = mapX(p.sta).toFixed(1);
        const cy = mapY_side(p.wl).toFixed(1);
        return `
          <line x1="${cx}" y1="24" x2="${cx}" y2="142" stroke="${p.color}" stroke-width="1" stroke-dasharray="3 2" opacity="0.65"/>
          <line x1="30" y1="${cy}" x2="490" y2="${cy}" stroke="${p.color}" stroke-width="1" stroke-dasharray="3 2" opacity="0.55"/>
          <circle cx="${cx}" cy="${cy}" r="9" fill="${p.color}" fill-opacity="0.22">
            <animate attributeName="r" values="6;13;6" dur="2.2s" repeatCount="indefinite"/>
            <animate attributeName="fill-opacity" values="0.32;0.05;0.32" dur="2.2s" repeatCount="indefinite"/>
          </circle>
          <circle cx="${cx}" cy="${cy}" r="4.2" fill="${p.color}" stroke="#ffffff" stroke-width="1.4"/>
          <rect x="${Math.min(395, Math.max(32, Number(cx) - 36))}" y="${Math.max(8, Number(cy) - 24)}" width="78" height="15" rx="4" fill="#0b1322" stroke="${p.color}" stroke-width="1"/>
          <text x="${Math.min(434, Math.max(71, Number(cx) + 3))}" y="${Math.max(18.5, Number(cy) - 13.5)}" text-anchor="middle" font-size="8.5" font-weight="700" font-family="monospace" fill="#f8fafc">${esc(p.label)}</text>
        `;
      })
      .join("");

    const topPinsHtml = pts
      .map((p) => {
        const cx = mapX(p.sta).toFixed(1);
        const cy = mapY_top(p.blSide, p.bl).toFixed(1);
        return `
          <line x1="${cx}" y1="18" x2="${cx}" y2="152" stroke="${p.color}" stroke-width="1" stroke-dasharray="3 2" opacity="0.55"/>
          <circle cx="${cx}" cy="${cy}" r="9" fill="${p.color}" fill-opacity="0.22">
            <animate attributeName="r" values="6;13;6" dur="2.2s" repeatCount="indefinite"/>
          </circle>
          <circle cx="${cx}" cy="${cy}" r="4.2" fill="${p.color}" stroke="#ffffff" stroke-width="1.4"/>
        `;
      })
      .join("");

    // Connecting dashed line if wire has both FROM & TO plotted
    let wireLinkSide = "";
    let wireLinkTop = "";
    if (pts.length === 2) {
      wireLinkSide = `<line x1="${mapX(pts[0].sta).toFixed(1)}" y1="${mapY_side(pts[0].wl).toFixed(1)}" x2="${mapX(pts[1].sta).toFixed(1)}" y2="${mapY_side(pts[1].wl).toFixed(1)}" stroke="#38bdf8" stroke-width="1.6" stroke-dasharray="4 3" opacity="0.85"/>`;
      wireLinkTop = `<line x1="${mapX(pts[0].sta).toFixed(1)}" y1="${mapY_top(pts[0].blSide, pts[0].bl).toFixed(1)}" x2="${mapX(pts[1].sta).toFixed(1)}" y2="${mapY_top(pts[1].blSide, pts[1].bl).toFixed(1)}" stroke="#38bdf8" stroke-width="1.6" stroke-dasharray="4 3" opacity="0.85"/>`;
    }

    const coordMeta = pts[0];
    return `
      <div class="wdm-map-wrap">
        <div class="wdm-map-section-head">
          <span>SIDE PROFILE &bull; STA / WATERLINE</span>
          <span class="mono-val">${coordMeta ? `STA ${coordMeta.sta} / WL ${coordMeta.wl}` : "ZONE OVERVIEW"}</span>
        </div>
        <svg class="wdm-737-svg" viewBox="0 0 520 164" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Boeing 737 Side Profile Station Locator">
          ${sideTicksHtml}
          <!-- Cabin Floor WL 208 -->
          <line x1="65" y1="${mapY_side(208).toFixed(1)}" x2="445" y2="${mapY_side(208).toFixed(1)}" stroke="#38bdf8" stroke-opacity="0.28" stroke-dasharray="5 3"/>
          <!-- E&E Bay Highlight (STA 292-400, Lower Deck) -->
          <rect x="${mapX(292).toFixed(1)}" y="${mapY_side(205).toFixed(1)}" width="${(mapX(400) - mapX(292)).toFixed(1)}" height="32" rx="3" fill="#f59e0b" fill-opacity="0.12" stroke="#f59e0b" stroke-opacity="0.45" stroke-width="1"/>
          <text x="${mapX(346).toFixed(1)}" y="${(mapY_side(205) + 20).toFixed(1)}" text-anchor="middle" font-size="8" font-family="monospace" fill="#f59e0b" opacity="0.9">E/E BAY</text>
          <!-- Wingbox Highlight (STA 540-727) -->
          <rect x="${mapX(540).toFixed(1)}" y="${mapY_side(205).toFixed(1)}" width="${(mapX(727) - mapX(540)).toFixed(1)}" height="28" rx="3" fill="#38bdf8" fill-opacity="0.09" stroke="#38bdf8" stroke-opacity="0.3" stroke-width="1"/>
          <text x="${mapX(633).toFixed(1)}" y="${(mapY_side(205) + 17).toFixed(1)}" text-anchor="middle" font-size="7.5" font-family="monospace" fill="#38bdf8" opacity="0.75">WING BOX</text>
          <!-- 737 Fuselage + Tail Fin Silhouette -->
          <path d="M 36 108 C 46 84, 72 64, 112 58 L 418 58 L 444 12 L 474 12 L 464 62 L 486 78 L 486 90 L 420 124 L 96 124 C 60 124, 42 118, 36 108 Z"
                fill="currentColor" fill-opacity="0.06" stroke="currentColor" stroke-width="1.6" stroke-opacity="0.65"/>
          <!-- Cockpit Window -->
          <path d="M 63 82 L 82 70 L 92 70 L 92 84 Z" fill="#38bdf8" fill-opacity="0.28" stroke="#38bdf8" stroke-width="1"/>
          ${wireLinkSide}
          ${sidePinsHtml}
        </svg>

        <div class="wdm-map-section-head" style="margin-top:0.55rem;">
          <span>TOP PLANFORM &bull; LEFT / RIGHT BUTTOCK LINE (BL)</span>
          <span class="mono-val">${coordMeta ? `${coordMeta.blSide}${String(coordMeta.bl).padStart(3, "0")}` : "L / CL / R"}</span>
        </div>
        <svg class="wdm-737-svg" viewBox="0 0 520 166" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Boeing 737 Top Planform Buttock Line Locator">
          <!-- Centerline -->
          <line x1="26" y1="86" x2="494" y2="86" stroke="currentColor" stroke-opacity="0.25" stroke-dasharray="6 4"/>
          <text x="16" y="34" font-size="8.5" font-family="monospace" fill="#10b981" font-weight="700">L (CAPT)</text>
          <text x="16" y="89" font-size="8" font-family="monospace" fill="currentColor" opacity="0.55">CL</text>
          <text x="16" y="148" font-size="8.5" font-family="monospace" fill="#f59e0b" font-weight="700">R (F/O)</text>
          <!-- Swept Wings -->
          <path d="M 210 64 L 285 10 L 315 10 L 288 64 Z" fill="currentColor" fill-opacity="0.05" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.3"/>
          <path d="M 210 108 L 285 162 L 315 162 L 288 108 Z" fill="currentColor" fill-opacity="0.05" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.3"/>
          <!-- Horizontal Stabilizer -->
          <path d="M 432 76 L 468 38 L 486 38 L 466 76 Z" fill="currentColor" fill-opacity="0.05" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.2"/>
          <path d="M 432 96 L 468 134 L 486 134 L 466 96 Z" fill="currentColor" fill-opacity="0.05" stroke="currentColor" stroke-opacity="0.45" stroke-width="1.2"/>
          <!-- Fuselage Tube Top View -->
          <path d="M 36 86 C 46 68, 72 62, 112 62 L 418 62 C 448 64, 472 74, 486 86 C 472 98, 448 108, 418 110 L 112 110 C 72 110, 46 104, 36 86 Z"
                fill="currentColor" fill-opacity="0.07" stroke="currentColor" stroke-width="1.6" stroke-opacity="0.7"/>
          ${wireLinkTop}
          ${topPinsHtml}
        </svg>

        <div class="wdm-map-readout">
          <div><span class="muted">Location:</span> <strong class="mono-val">${esc(rec.location || (pts[0] ? `STA ${pts[0].sta}` : "Not specified"))}</strong></div>
          <div><span class="muted">Ch. 91 Chart:</span> <strong class="mono-val">${esc(rec.chart_ref || "WDM Chapter 91")}</strong></div>
          ${coordMeta?.isPanelApprox ? `<div class="muted" style="font-size:0.74rem;">Pin shows nominal 737 Panel / E-Bay zone; verify exact rack grid in WDM Ch. 91.</div>` : ""}
          ${pts.length === 0 ? `<div class="muted" style="font-size:0.74rem;">No numeric Sta/WL/BL coordinate on this record; click a connected equipment code to locate its fuselage station.</div>` : ""}
        </div>
      </div>
    `;
  }

  /* ========================================================================
     WDM 00-00-00 VECTOR SYMBOLS RENDERER
     ======================================================================== */
  function renderSymbolSvg(svgKey) {
    const shapes = {
      single_wire: `<line x1="20" y1="70" x2="220" y2="70" stroke="currentColor" stroke-width="2.6"/><text x="120" y="54" text-anchor="middle" font-size="11" font-family="monospace" fill="currentColor">W0141-2107R-24</text>`,
      shielded_wire: `<line x1="20" y1="70" x2="220" y2="70" stroke="currentColor" stroke-width="2.4"/><ellipse cx="75" cy="70" rx="8" ry="22" fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="4 3"/><ellipse cx="165" cy="70" rx="8" ry="22" fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="4 3"/><line x1="75" y1="92" x2="75" y2="112" stroke="#10b981" stroke-width="2"/><line x1="63" y1="112" x2="87" y2="112" stroke="#10b981" stroke-width="2"/><line x1="68" y1="118" x2="82" y2="118" stroke="#10b981" stroke-width="2"/><line x1="72" y1="124" x2="78" y2="124" stroke="#10b981" stroke-width="2"/><text x="120" y="122" font-size="10" font-family="monospace" fill="#10b981">GDXXXXX-XX</text>`,
      twisted_pair: `<path d="M 20 55 C 55 55, 65 85, 100 85 C 135 85, 145 55, 180 55 L 220 55" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M 20 85 C 55 85, 65 55, 100 55 C 135 55, 145 85, 180 85 L 220 85" fill="none" stroke="#f59e0b" stroke-width="2.2"/><text x="120" y="34" text-anchor="middle" font-size="10" font-family="monospace" fill="currentColor">TWISTED PAIR (B / C)</text>`,
      coax_cable: `<line x1="20" y1="70" x2="220" y2="70" stroke="currentColor" stroke-width="2.4"/><rect x="65" y="54" width="110" height="32" rx="14" fill="none" stroke="#38bdf8" stroke-width="2" stroke-dasharray="5 3"/><text x="120" y="38" text-anchor="middle" font-size="10" font-family="monospace" fill="#38bdf8">COAX / TWINAX / TRIAX</text>`,
      fiber_optic: `<line x1="20" y1="70" x2="220" y2="70" stroke="#a78bfa" stroke-width="2.6"/><circle cx="80" cy="70" r="6" fill="none" stroke="#a78bfa" stroke-width="2"/><circle cx="160" cy="70" r="6" fill="none" stroke="#a78bfa" stroke-width="2"/><text x="120" y="46" text-anchor="middle" font-size="10" font-family="monospace" fill="#a78bfa">FIBER OPTIC</text>`,
      stowed_wire: `<line x1="20" y1="70" x2="145" y2="70" stroke="currentColor" stroke-width="2.4"/><path d="M 145 58 L 165 58 C 175 58, 175 82, 165 82 L 145 82 Z" fill="#f59e0b" fill-opacity="0.22" stroke="#f59e0b" stroke-width="2"/><text x="120" y="110" text-anchor="middle" font-size="9.5" font-family="monospace" fill="#f59e0b">CAP &amp; STOW NEAR DXXXXXX</text>`,
      ground_std: `<line x1="120" y1="25" x2="120" y2="78" stroke="currentColor" stroke-width="2.6"/><line x1="88" y1="78" x2="152" y2="78" stroke="currentColor" stroke-width="2.6"/><line x1="98" y1="90" x2="142" y2="90" stroke="currentColor" stroke-width="2.4"/><line x1="108" y1="102" x2="132" y2="102" stroke="currentColor" stroke-width="2.2"/><text x="120" y="124" text-anchor="middle" font-size="10" font-family="monospace" fill="#10b981">GDXXXXX</text>`,
      ground_crit: `<circle cx="120" cy="72" r="38" fill="#f43f5e" fill-opacity="0.1" stroke="#f43f5e" stroke-width="2"/><line x1="120" y1="42" x2="120" y2="72" stroke="#f43f5e" stroke-width="2.6"/><line x1="98" y1="72" x2="142" y2="72" stroke="#f43f5e" stroke-width="2.6"/><line x1="105" y1="82" x2="135" y2="82" stroke="#f43f5e" stroke-width="2.2"/><line x1="112" y1="92" x2="128" y2="92" stroke="#f43f5e" stroke-width="2"/><text x="120" y="128" text-anchor="middle" font-size="9.5" font-family="monospace" fill="#f43f5e">CRITICAL GROUND</text>`,
      splice_env: `<line x1="20" y1="70" x2="72" y2="70" stroke="currentColor" stroke-width="2.4"/><line x1="168" y1="70" x2="220" y2="70" stroke="currentColor" stroke-width="2.4"/><rect x="72" y="54" width="96" height="32" rx="16" fill="#f59e0b" fill-opacity="0.15" stroke="#f59e0b" stroke-width="2.2"/><line x1="88" y1="70" x2="152" y2="70" stroke="#f59e0b" stroke-width="2"/><text x="120" y="110" text-anchor="middle" font-size="10" font-family="monospace" fill="#f59e0b">SPXXXXX (SEALED)</text>`,
      broken_conn: `<path d="M 85 32 L 155 32 L 155 106 L 135 96 L 118 110 L 102 96 L 85 106 Z" fill="currentColor" fill-opacity="0.08" stroke="#38bdf8" stroke-width="2.2"/><text x="120" y="72" text-anchor="middle" font-size="11" font-family="monospace" fill="currentColor">DXXXXX</text><text x="120" y="128" text-anchor="middle" font-size="9" font-family="monospace" fill="#38bdf8">SEE CH. 91 HOOKUP</text>`,
      terminal_strip: `<rect x="72" y="24" width="96" height="92" rx="6" fill="currentColor" fill-opacity="0.06" stroke="currentColor" stroke-width="2"/><circle cx="120" cy="46" r="8" fill="none" stroke="#10b981" stroke-width="2"/><circle cx="120" cy="70" r="8" fill="none" stroke="#10b981" stroke-width="2"/><circle cx="120" cy="94" r="8" fill="none" stroke="#10b981" stroke-width="2"/><line x1="120" y1="54" x2="120" y2="62" stroke="#10b981" stroke-width="2.4"/><text x="120" y="132" text-anchor="middle" font-size="10" font-family="monospace" fill="#10b981">TBXXXX</text>`,
      lug_ring: `<line x1="30" y1="70" x2="122" y2="70" stroke="currentColor" stroke-width="2.6"/><circle cx="148" cy="70" r="20" fill="none" stroke="#38bdf8" stroke-width="2.6"/><circle cx="148" cy="70" r="8" fill="none" stroke="#38bdf8" stroke-width="2"/><text x="120" y="118" text-anchor="middle" font-size="9.5" font-family="monospace" fill="currentColor">STUD #4 / #6 / #8 / #10</text>`,
      cb_fuse: `<line x1="24" y1="74" x2="84" y2="74" stroke="currentColor" stroke-width="2.4"/><line x1="156" y1="74" x2="216" y2="74" stroke="currentColor" stroke-width="2.4"/><path d="M 84 74 C 94 42, 146 42, 156 74" fill="none" stroke="#f43f5e" stroke-width="2.8"/><circle cx="84" cy="74" r="4" fill="#f43f5e"/><circle cx="156" cy="74" r="4" fill="#f43f5e"/><text x="120" y="108" text-anchor="middle" font-size="10" font-family="monospace" fill="#f43f5e">CXXXXX (CB)</text>`,
      relay_td: `<rect x="74" y="34" width="92" height="58" rx="4" fill="currentColor" fill-opacity="0.06" stroke="#a78bfa" stroke-width="2.2"/><line x1="74" y1="63" x2="166" y2="63" stroke="#a78bfa" stroke-width="1.5" stroke-dasharray="4 3"/><text x="120" y="54" text-anchor="middle" font-size="10" font-family="monospace" fill="currentColor">KXXXX</text><text x="120" y="80" text-anchor="middle" font-size="9" font-family="monospace" fill="#a78bfa">TIME DELAY</text>`,
      transformer: `<path d="M 86 32 C 102 32, 102 52, 86 52 C 102 52, 102 72, 86 72 C 102 72, 102 92, 86 92 C 102 92, 102 112, 86 112" fill="none" stroke="currentColor" stroke-width="2.4"/><line x1="114" y1="32" x2="114" y2="112" stroke="#38bdf8" stroke-width="2"/><line x1="126" y1="32" x2="126" y2="112" stroke="#38bdf8" stroke-width="2"/><path d="M 154 32 C 138 32, 138 52, 154 52 C 138 52, 138 72, 154 72 C 138 72, 138 92, 154 92 C 138 92, 138 112, 154 112" fill="none" stroke="currentColor" stroke-width="2.4"/>`,
      diode_led: `<line x1="32" y1="70" x2="96" y2="70" stroke="currentColor" stroke-width="2.4"/><polygon points="96,48 96,92 144,70" fill="#38bdf8" fill-opacity="0.22" stroke="#38bdf8" stroke-width="2.4"/><line x1="144" y1="46" x2="144" y2="94" stroke="#38bdf8" stroke-width="2.8"/><line x1="144" y1="70" x2="208" y2="70" stroke="currentColor" stroke-width="2.4"/><text x="86" y="42" font-size="10" font-family="monospace" fill="currentColor">A</text><text x="150" y="42" font-size="10" font-family="monospace" fill="currentColor">C</text>`,
      resistor: `<polyline points="24,70 62,70 72,52 90,88 108,52 126,88 144,52 162,88 172,70 216,70" fill="none" stroke="#f59e0b" stroke-width="2.5"/><text x="120" y="114" text-anchor="middle" font-size="10" font-family="monospace" fill="currentColor">RESISTOR / SHUNT / HEATER</text>`,
      fire_loop: `<rect x="44" y="48" width="152" height="44" rx="22" fill="#f43f5e" fill-opacity="0.1" stroke="#f43f5e" stroke-width="2.2"/><line x1="68" y1="70" x2="172" y2="70" stroke="#f43f5e" stroke-width="2" stroke-dasharray="6 3"/><text x="120" y="114" text-anchor="middle" font-size="9.5" font-family="monospace" fill="#f43f5e">CONTINUOUS FIRE LOOP</text>`,
      flag_notes: `<polygon points="68,94 94,44 120,94" fill="#f59e0b" fill-opacity="0.18" stroke="#f59e0b" stroke-width="2.2"/><text x="94" y="84" text-anchor="middle" font-size="13" font-weight="700" font-family="monospace" fill="#f59e0b">1</text><polygon points="140,46 184,46 196,68 184,90 140,90" fill="#38bdf8" fill-opacity="0.18" stroke="#38bdf8" stroke-width="2"/><text x="164" y="72" text-anchor="middle" font-size="11" font-weight="700" font-family="monospace" fill="#38bdf8">SB</text>`,
    };
    return `
      <div class="wdm-symbol-stage">
        <svg class="wdm-symbol-svg" viewBox="0 0 240 140" xmlns="http://www.w3.org/2000/svg">
          ${shapes[svgKey] || shapes.single_wire}
        </svg>
      </div>
    `;
  }

  /* ========================================================================
     RENDER LEFT WORKSPACE PANEL
     ======================================================================== */
  function renderSubFilterBar() {
    const bar = document.getElementById("wdm-subfilters");
    if (!bar) return;
    const st = wdmState.stats || wdmState.meta?.stats || {};
    const byK = st.entitiesByKind || {};
    const countFor = (k) => {
      if (k === "wire") return st.wiresTotal || 0;
      if (k === "spare_wire") return st.spareWiresTotal || 0;
      if (k === "all") return null;
      return byK[k] || 0;
    };

    const order = [
      "all",
      "wire",
      "bundle",
      "spare_wire",
      "terminal_block",
      "splice",
      "ground",
      "disconnect",
      "circuit_breaker",
      "hookup",
      "symbol",
    ];

    bar.innerHTML = order
      .map((k) => {
        const km = KIND_META[k];
        const cnt = countFor(k);
        const cntHtml = cnt != null && cnt > 0 ? `<span class="wdm-pill-cnt">${cnt >= 1000 ? `${(cnt / 1000).toFixed(1)}k` : cnt}</span>` : "";
        return `<button type="button" class="wdm-kind-pill ${wdmState.subKind === k ? "active" : ""}" data-wdm-kind="${k}">${esc(km.label)}${cntHtml}</button>`;
      })
      .join("");
  }

  function renderMatchList() {
    const sel = document.getElementById("wdm-selector");
    if (!sel) return;

    if (wdmState.loadingList) {
      sel.innerHTML = `<div class="wdm-status-line">Searching WDM database...</div>`;
      sel.classList.remove("hidden");
      return;
    }

    if (wdmState.results.length === 0) {
      sel.classList.add("hidden");
      return;
    }

    const pills = wdmState.results
      .slice(0, 28)
      .map((r) => {
        const active = r.id === wdmState.selectedId ? "active" : "";
        const km = KIND_META[r.kind] || { short: "WDM" };
        const acCls = r.aircraft === "737MAX" ? "pill-ac-max" : r.aircraft === "737NG" ? "pill-ac-ng" : "";
        const lenStr = r.source_table === "wire" && r.meta?.length ? `Len ${r.meta.length}` : "";
        const effStr = r.effectivity ? `Eff: ${shortEff(r.effectivity, 24)}` : "";
        const subMeta = [km.short, lenStr, effStr].filter(Boolean).join(" • ");
        const fullTip = [r.code, r.aircraft, km.short, lenStr, r.effectivity ? `Effectivity: ${r.effectivity}` : ""].filter(Boolean).join(" | ");
        return `
          <button type="button" class="match-pill wdm-match-pill ${active}" data-wdm-select="${esc(r.id)}" title="${esc(fullTip)}">
            <span class="pill-top-row">
              <span class="pill-ref">${esc(r.code)}</span>
              <span class="pill-ac ${acCls}">${esc(r.aircraft || "737")}</span>
            </span>
            <span class="pill-pn pill-eff">${esc(subMeta)}</span>
          </button>
        `;
      })
      .join("");

    sel.innerHTML = `
      <div class="selector-head">
        <span>${wdmState.results.length}${wdmState.results.length >= 40 ? "+" : ""} WDM matches${wdmState.lastQuery ? ` for "${esc(wdmState.lastQuery)}"` : ""}</span>
        <span class="muted">Live indexed Rev 049 (NG) / Rev 027 (MAX)</span>
      </div>
      <div class="match-pills">${pills}</div>
    `;
    sel.classList.remove("hidden");
  }

  function filterRows(rows, q) {
    if (!q) return rows;
    const ql = q.toLowerCase();
    return rows.filter((r) => Object.values(r).some((v) => String(v || "").toLowerCase().includes(ql)));
  }

  function renderWireDetail(rec) {
    const siblings = wdmState.relatedWireRows || [];
    const familyRows = wdmState.relatedFamilyRows || [];
    const isSpare = Boolean(rec.is_spare || rec.kind === "spare_wire");
    const wireInfo = resolveWireInfo(rec);
    const epLocs = Array.isArray(rec._endpointLocs) ? rec._endpointLocs : [];

    const findEpInfo = (code) => {
      if (!code) return null;
      const matches = epLocs.filter((e) => e.code === code);
      // Prefer non-hookup entity with title/part_number/location, else hookup
      return matches.find((e) => e.title || e.part_number) || matches[0] || null;
    };
    const renderEndpointMeta = (code) => {
      const ep = findEpInfo(code);
      const swpm = /^D\d/i.test(code || "") ? (bridge?.lookupSwpmConnector?.(code) || []) : [];
      const bits = [];
      if (ep?.title) bits.push(`<div class="wdm-ep-title">${esc(ep.title)}</div>`);
      if (ep?.part_number) bits.push(`<div class="wdm-ep-pn">P/N: ${copyCell(ep.part_number)}</div>`);
      else if (swpm[0]?.connectorPn) bits.push(`<div class="wdm-ep-pn">Conn P/N: ${copyCell(swpm[0].connectorPn)}</div>`);
      if (ep?.location) bits.push(`<div class="wdm-ep-loc">Loc: <span class="mono-val">${esc(ep.location)}</span></div>`);
      return bits.join("");
    };

    const fromConnBtn = rec.from_equip && /^D\d/i.test(rec.from_equip)
      ? `<button type="button" class="secondary-btn compact-btn" data-jump-swpm="${esc(rec.from_equip)}">SWPM Tooling: ${esc(rec.from_equip)}</button>`
      : "";
    const toConnBtn = rec.to_equip && /^D\d/i.test(rec.to_equip)
      ? `<button type="button" class="secondary-btn compact-btn" data-jump-swpm="${esc(rec.to_equip)}">SWPM Tooling: ${esc(rec.to_equip)}</button>`
      : "";

    const displayAwg = wireInfo.awgNorm || rec.gauge || "";
    const stripToolsHtml =
      wireInfo.stripTools.length > 0
        ? wireInfo.stripTools
            .map(([mn, mx, tool]) => `<span class="wdm-tool-pill">${copyCell(tool)} <span class="muted">(${esc(mn)}–${esc(mx)} AWG)</span></span>`)
            .join(" ")
        : `<span class="muted">—</span>`;
    const jacketToolHtml = wireInfo.jacketTool
      ? `${copyCell(wireInfo.jacketTool.u)} <span class="muted">Blade:</span> ${copyCell(wireInfo.jacketTool.b)}`
      : `<span class="muted">—</span>`;
    const altWiresHtml =
      wireInfo.altWires.length > 0
        ? `
          <div class="wdm-alt-wires">
            <span class="spec-label">Approved Alternative Wires (SWPM 20-00-14 Table 1)</span>
            <div class="wdm-alt-list">
              ${wireInfo.altWires
                .map((a) => {
                  const altPn = buildBoeingWirePn(a.alt, rec.gauge, rec.color);
                  const isOtherModelOnly = a.cond && /747|767|777/i.test(a.cond) && !/737/i.test(a.cond);
                  return `
                    <div class="wdm-alt-chip ${isOtherModelOnly ? "wdm-alt-warn" : ""}">
                      <span class="mono-val"><strong>${esc(a.alt)}</strong></span>
                      ${altPn?.synthesized ? `<span class="wdm-alt-fullpn">${copyCell(altPn.fullPn)}</span>` : ""}
                      <span class="muted">(${esc(a.sup)})</span>
                      ${a.cond ? `<span class="badge ${isOtherModelOnly ? "badge-crimson" : "badge-amber"}">${esc(a.cond)}</span>` : ""}
                    </div>
                  `;
                })
                .join("")}
            </div>
          </div>`
        : "";

    const wireSpecPanelHtml = wireInfo.wt || wireInfo.fullPn
      ? `
        <div class="wdm-wire-pn-card">
          <div class="wdm-wire-pn-head">
            <div>
              <span class="spec-label">Resolved Wire Part Number (SWPM 20-00-13${wireInfo.synthesized ? " Para 4.A" : " Table 1"})</span>
              <div class="wdm-wire-pn-main">
                ${wireInfo.fullPn ? copyCell(wireInfo.fullPn) : `<span class="mono-val">${esc(wireInfo.spec)}</span>`}
                ${wireInfo.wt?.cond ? `<span class="badge badge-cyan">${esc(wireInfo.wt.cond)} COND</span>` : ""}
                ${wireInfo.wt?.notes ? `<span class="badge badge-amber">${esc(wireInfo.wt.notes)}</span>` : ""}
              </div>
            </div>
            <div class="wdm-wire-pn-spec">
              <span class="spec-label">WTC "${esc(wireInfo.ty)}" Specification</span>
              <span class="mono-val">${esc(wireInfo.spec || "—")}</span>
            </div>
          </div>
          <div class="wdm-wire-pn-meta">
            ${wireInfo.colorLabel ? `<div><span class="muted">Color:</span> <strong>${esc(wireInfo.colorLabel)}</strong></div>` : ""}
            ${wireInfo.wireOd ? `<div><span class="muted">Wire O.D. (20-00-16):</span> <strong class="mono-val">${esc(wireInfo.wireOd)}</strong></div>` : ""}
            ${wireInfo.stripTools.length > 0 ? `<div><span class="muted">Insulation Stripper (20-00-15):</span> ${stripToolsHtml}</div>` : ""}
            ${wireInfo.jacketTool ? `<div><span class="muted">Jacket Stripper (20-00-15):</span> ${jacketToolHtml}</div>` : ""}
          </div>
          ${altWiresHtml}
        </div>`
      : "";

    return `
      <article class="detail-card">
        <div class="detail-header">
          <div>
            <div class="badge-row">
              ${kindBadge(isSpare ? "spare_wire" : "wire")}
              ${aircraftBadge(rec.aircraft)}
              <span class="badge badge-parsed">${esc(rec.doc)} REV ${esc(rec.rev)}</span>
              ${rec.separation ? `<span class="badge badge-amber">SEP ${esc(rec.separation)}</span>` : ""}
              ${rec.family ? `<span class="badge badge-violet">FAMILY ${esc(rec.family)}</span>` : ""}
            </div>
            <h2 class="detail-title mono-val">${esc(rec.full_wire || `${rec.bundle}-${rec.wire_no}`)}</h2>
            <p class="detail-sub">${esc(rec.bundle_desc || `Bundle ${rec.bundle}`)}</p>
          </div>
          <div class="detail-actions">
            ${fromConnBtn}
            ${toConnBtn}
          </div>
        </div>

        ${wireSpecPanelHtml}

        <!-- Visual Signal Routing Path -->
        <div class="wdm-route-banner">
          <div class="wdm-endpoint-box">
            <span class="wdm-ep-tag">FROM</span>
            <div class="wdm-ep-code">${linkToken(rec.from_equip, guessKindForEquip(rec.from_equip))}</div>
            ${renderEndpointMeta(rec.from_equip)}
            <div class="wdm-ep-meta">
              Term: <strong class="mono-val">${esc(rec.from_term || "—")}</strong>
              ${rec.from_splice ? ` &bull; Splice ${esc(rec.from_splice)}` : ""}
              ${rec.from_bracket ? `<div>Bracket: ${linkToken(rec.from_bracket.split(" ")[0], "disconnect", rec.from_bracket)}</div>` : ""}
            </div>
            ${renderTermTypeBlock(rec.from_type, rec.gauge)}
          </div>
          <div class="wdm-wire-bridge">
            <div class="wdm-wire-line"></div>
            <div class="wdm-wire-pill mono-val">
              ${esc(displayAwg ? `${displayAwg} AWG` : "SHIELD / SPEC")}
              ${rec.wire_type ? ` &bull; TY ${esc(rec.wire_type)}` : ""}
              ${rec.length_ft_in ? ` &bull; ${esc(rec.length_ft_in)} FT-IN` : ""}
            </div>
          </div>
          <div class="wdm-endpoint-box">
            <span class="wdm-ep-tag">TO</span>
            <div class="wdm-ep-code">${linkToken(rec.to_equip, guessKindForEquip(rec.to_equip))}</div>
            ${renderEndpointMeta(rec.to_equip)}
            <div class="wdm-ep-meta">
              Term: <strong class="mono-val">${esc(rec.to_term || "—")}</strong>
              ${rec.to_splice ? ` &bull; Splice ${esc(rec.to_splice)}` : ""}
              ${rec.to_bracket ? `<div>Bracket: ${linkToken(rec.to_bracket.split(" ")[0], "disconnect", rec.to_bracket)}</div>` : ""}
            </div>
            ${renderTermTypeBlock(rec.to_type, rec.gauge)}
          </div>
        </div>

        <div class="spec-grid">
          <div class="spec-item"><span class="spec-label">Wire Number</span>${copyCell(rec.full_wire)}</div>
          <div class="spec-item"><span class="spec-label">Master Bundle</span>${linkToken(rec.bundle, "bundle")}</div>
          <div class="spec-item"><span class="spec-label">Bundle P/N</span>${copyCell(rec.bundle_pn)}</div>
          <div class="spec-item"><span class="spec-label">Gauge (AWG) / Color</span><span class="mono-val">${esc(displayAwg || "—")} / ${esc(rec.color || "Std")}</span></div>
          <div class="spec-item"><span class="spec-label">Wire Type (TY) / Family (FA)</span><span class="mono-val">${esc(rec.wire_type || "—")} / ${esc(rec.family || "—")}</span></div>
          <div class="spec-item"><span class="spec-label">Length (FT-IN)</span><span class="mono-val">${esc(rec.length_ft_in || "—")}</span></div>
          <div class="spec-item"><span class="spec-label">WDM Diagram</span>${diagCell(rec.diagram, true)}</div>
          <div class="spec-item"><span class="spec-label">Effectivity (${esc(rec.aircraft || "737")})</span><span class="mono-val">${esc(rec.effectivity || "—")}</span></div>
        </div>

        ${
          familyRows.length > 1
            ? `
          <div class="section-block">
            <h3 class="section-title">Wire Family Group — Bundle ${esc(rec.bundle)} / FA "${esc(rec.family)}" (${familyRows.length} conductors)</h3>
            <div class="table-wrap">
              <table class="tech-table compact-table">
                <thead>
                  <tr><th>Wire</th><th>AWG / TY</th><th>Len</th><th>From</th><th>To</th><th>Diagram</th><th>Effectivity</th></tr>
                </thead>
                <tbody>
                  ${familyRows
                    .map((f) => {
                      const isCur = f.id === rec.id;
                      return `
                    <tr class="wdm-variant-row ${isCur ? "active-variant" : ""}">
                      <td>${linkToken(f.full_wire, "wire")}</td>
                      <td class="mono-val">${esc(normalizeAwg(f.gauge) || "—")} / ${esc(f.wire_type || "—")}</td>
                      <td class="mono-val">${esc(f.length_ft_in || "—")}</td>
                      <td class="mono-val">${esc(f.from_equip || "—")} (${esc(f.from_term || "—")})</td>
                      <td class="mono-val">${esc(f.to_equip || "—")} (${esc(f.to_term || "—")})</td>
                      <td>${diagCell(f.diagram)}</td>
                      <td class="mono-val">${esc(f.effectivity || "—")}</td>
                    </tr>`;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>`
            : ""
        }

        ${
          siblings.length > 1
            ? `
          <div class="section-block">
            <h3 class="section-title">All Aircraft &amp; Effectivity Variants for ${esc(rec.full_wire)} (${siblings.length})</h3>
            <div class="table-wrap">
              <table class="tech-table compact-table">
                <thead>
                  <tr><th>Aircraft</th><th>AWG / TY</th><th>Len</th><th>From (Term &amp; TT P/N)</th><th>To (Term &amp; TT P/N)</th><th>Diagram</th><th>Effectivity</th></tr>
                </thead>
                <tbody>
                  ${siblings
                    .map((s) => {
                      const isCur = s.id === rec.id;
                      const fInfo = s.from_type ? resolveTermTypeFull(s.from_type, s.gauge) : null;
                      const tInfo = s.to_type ? resolveTermTypeFull(s.to_type, s.gauge) : null;
                      const fPn = fInfo?.exactLugs?.[0]?.pn || fInfo?.fmPn || "";
                      const tPn = tInfo?.exactLugs?.[0]?.pn || tInfo?.fmPn || "";
                      return `
                    <tr class="wdm-variant-row ${isCur ? "active-variant" : ""}" data-wdm-select-variant="${esc(s.id)}" title="Click to inspect this ${esc(s.aircraft)} variant">
                      <td>${aircraftBadge(s.aircraft)}</td>
                      <td class="mono-val">${esc(normalizeAwg(s.gauge) || "—")} / ${esc(s.wire_type || "—")}</td>
                      <td class="mono-val"><strong>${esc(s.length_ft_in || "—")}</strong></td>
                      <td class="mono-val">
                        <div>${esc(s.from_equip || "—")} (${esc(s.from_term || "—")})</div>
                        ${s.from_type ? `<div class="wdm-var-tt">TT ${esc(s.from_type)}${fPn ? `: <strong>${esc(fPn)}</strong>` : ""}</div>` : ""}
                      </td>
                      <td class="mono-val">
                        <div>${esc(s.to_equip || "—")} (${esc(s.to_term || "—")})</div>
                        ${s.to_type ? `<div class="wdm-var-tt">TT ${esc(s.to_type)}${tPn ? `: <strong>${esc(tPn)}</strong>` : ""}</div>` : ""}
                      </td>
                      <td>${diagCell(s.diagram)}</td>
                      <td class="mono-val">${esc(s.effectivity || "—")}</td>
                    </tr>`;
                    })
                    .join("")}
                </tbody>
              </table>
            </div>
          </div>`
            : ""
        }
      </article>
    `;
  }

  function renderEntityDetail(rec) {
    const p = rec.payload || {};
    const km = KIND_META[rec.kind] || { label: rec.kind, section: "WDM" };
    const filterQ = wdmState.tableFilter;

    // Symbol card
    if (rec.kind === "symbol") {
      return `
        <article class="detail-card">
          <div class="detail-header">
            <div>
              <div class="badge-row">
                ${kindBadge("symbol")}
                <span class="badge badge-parsed">WDM ${esc(p.sheet || "00-00-00")}</span>
                <span class="badge badge-neutral">${esc(p.category || "General")}</span>
              </div>
              <h2 class="detail-title">${esc(rec.title)}</h2>
              <p class="detail-sub">${esc(p.description || "")}</p>
            </div>
          </div>
          ${renderSymbolSvg(p.svgKey)}
          <div class="spec-grid">
            <div class="spec-item"><span class="spec-label">Reference Code</span>${copyCell(rec.code)}</div>
            <div class="spec-item"><span class="spec-label">WDM Manual Sheet</span><span class="mono-val">${esc(p.sheet || "00-00-00")}</span></div>
            <div class="spec-item"><span class="spec-label">Manuals</span><span class="mono-val">${esc(rec.doc)} (Rev ${esc(rec.rev)})</span></div>
          </div>
        </article>
      `;
    }

    const canJumpSwpm = /^D\d/i.test(rec.code || "");
    const swpmBtn = canJumpSwpm
      ? `<button type="button" class="primary-btn compact-btn" data-jump-swpm="${esc(rec.code)}">Open in Connectors &amp; SWPM Tooling &rarr;</button>`
      : "";
    const bundleWiresBtn =
      rec.kind === "bundle"
        ? `<button type="button" class="primary-btn compact-btn" data-wdm-jump="${esc(rec.code)}" data-wdm-jump-kind="wire">View Wires in ${esc(rec.code)} &rarr;</button>`
        : "";

    let bodyHtml = "";

    if (wdmState.loadingDetail) {
      bodyHtml = `<div class="wdm-status-line">Loading full hookup / detail rows from Supabase...</div>`;
    } else if (rec.kind === "disconnect") {
      const allRows = p.positions || [];
      const rows = filterRows(allRows, filterQ);
      bodyHtml = `
        <div class="section-block">
          <div class="wdm-table-toolbar">
            <h3 class="section-title">Disconnect Bracket Positions (${rows.length} / ${allRows.length})</h3>
            <input type="search" class="wdm-inline-filter" data-wdm-table-filter placeholder="Filter pos, D-connector, bundle..." value="${esc(filterQ)}" />
          </div>
          <div class="table-wrap">
            <table class="tech-table compact-table">
              <thead><tr><th>Pos</th><th>Receptacle</th><th>Rcpt Bundle</th><th>Plug</th><th>Plug Bundle</th><th>Effectivity</th></tr></thead>
              <tbody>
                ${rows
                  .slice(0, 200)
                  .map(
                    (r) => `
                  <tr>
                    <td class="mono-val">${esc(r.pos || "—")}</td>
                    <td>${linkToken(r.receptacle, "hookup")}</td>
                    <td>${linkToken(r.rcptBundle, "bundle")}</td>
                    <td>${linkToken(r.plug, "hookup")}</td>
                    <td>${linkToken(r.plugBundle, "bundle")}</td>
                    <td class="mono-val">${esc(r.effectivity || "—")}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (rec.kind === "bundle") {
      const allRows = p.items || [];
      const rows = filterRows(allRows, filterQ);
      bodyHtml = `
        <div class="section-block">
          <div class="wdm-table-toolbar">
            <h3 class="section-title">Master Bundle Connected Equipment (${rows.length} / ${allRows.length})</h3>
            <input type="search" class="wdm-inline-filter" data-wdm-table-filter placeholder="Filter equipment, bracket, location..." value="${esc(filterQ)}" />
          </div>
          <div class="table-wrap">
            <table class="tech-table compact-table">
              <thead><tr><th>Equipment</th><th>Matewith</th><th>Location</th><th>MW Connector</th><th>MW Bundle</th><th>Effectivity</th></tr></thead>
              <tbody>
                ${rows
                  .slice(0, 250)
                  .map(
                    (r) => `
                  <tr>
                    <td>${linkToken(r.equip, guessKindForEquip(r.equip))}</td>
                    <td>${linkToken(r.matewith, guessKindForEquip(r.matewith))}</td>
                    <td class="mono-val">${esc(r.location || "—")}</td>
                    <td>${linkToken(r.mwConnector, guessKindForEquip(r.mwConnector))}</td>
                    <td>${linkToken(r.mwBundle, "bundle")}</td>
                    <td class="mono-val">${esc(r.effectivity || "—")}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (rec.kind === "circuit_breaker") {
      const entries = p.entries || [];
      const cbHookups = wdmState.relatedHookup?.payload?.hookups || [];
      bodyHtml = `
        <div class="section-block">
          <h3 class="section-title">Circuit Breaker Panel Entries (${entries.length})</h3>
          <div class="table-wrap">
            <table class="tech-table compact-table">
              <thead><tr><th>Panel</th><th>Grid</th><th>CB No</th><th>Description</th><th>Diagram</th><th>Effectivity</th></tr></thead>
              <tbody>
                ${entries
                  .map(
                    (e) => `
                  <tr>
                    <td class="mono-val">${esc(e.panel)}</td>
                    <td class="mono-val"><strong>${esc(e.grid)}</strong></td>
                    <td>${copyCell(e.cbNo)}</td>
                    <td>${esc(e.name)}</td>
                    <td>${diagCell(e.diagram)}</td>
                    <td class="mono-val">${esc(e.effectivity || "—")}</td>
                  </tr>`
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        </div>
        ${
          cbHookups.length > 0
            ? renderHookupTableSection(`Connected Wires — Hookup List 91-21-51 (${cbHookups.length})`, cbHookups, filterQ, true)
            : ""
        }
      `;
    } else {
      // terminal_block, splice, ground, hookup
      const allRows = p.hookups || [];
      const hasTerm = rec.kind !== "splice";
      const extraPns = Array.isArray(p.partNumbers) && p.partNumbers.length > 1
        ? `<div class="section-block"><h3 class="section-title">Terminal Block Part Numbers (${p.partNumbers.length})</h3><div class="table-wrap"><table class="tech-table compact-table"><thead><tr><th>Fix</th><th>Part Number</th><th>Location</th><th>Effectivity</th></tr></thead><tbody>${p.partNumbers
            .map((x) => `<tr><td class="mono-val">${esc(x.fix || "—")}</td><td>${copyCell(x.pn)}</td><td class="mono-val">${esc(x.location || "—")}</td><td class="mono-val">${esc(x.effectivity || "—")}</td></tr>`)
            .join("")}</tbody></table></div></div>`
        : "";
      bodyHtml = extraPns + renderHookupTableSection(`Hookup List — Connected Wires (${allRows.length})`, allRows, filterQ, hasTerm);
    }

    return `
      <article class="detail-card">
        <div class="detail-header">
          <div>
            <div class="badge-row">
              ${kindBadge(rec.kind)}
              ${aircraftBadge(rec.aircraft)}
              <span class="badge badge-parsed">${esc(rec.doc)} REV ${esc(rec.rev)}</span>
              ${p.separation ? `<span class="badge badge-amber">EWIS SEP ${esc(p.separation)}</span>` : ""}
            </div>
            <h2 class="detail-title mono-val">${esc(rec.code)}</h2>
            <p class="detail-sub">${esc(rec.title || km.label)}</p>
          </div>
          <div class="detail-actions">
            ${swpmBtn}
            ${bundleWiresBtn}
          </div>
        </div>

        <div class="spec-grid">
          <div class="spec-item"><span class="spec-label">WDM Designator</span>${copyCell(rec.code)}</div>
          <div class="spec-item"><span class="spec-label">Part Number</span>${copyCell(rec.part_number)}</div>
          <div class="spec-item"><span class="spec-label">Location (Sta / WL / BL)</span>${copyCell(rec.location)}</div>
          <div class="spec-item"><span class="spec-label">WDM Ch. 91 Chart Ref</span><span class="mono-val">${esc(rec.chart_ref || km.section)}</span></div>
          ${rec.diagram ? `<div class="spec-item"><span class="spec-label">Diagrams</span>${diagCell(rec.diagram)}</div>` : ""}
          ${rec.effectivity ? `<div class="spec-item"><span class="spec-label">Effectivity</span><span class="mono-val">${esc(rec.effectivity)}</span></div>` : ""}
          ${p.maxPositions ? `<div class="spec-item"><span class="spec-label">Max Positions</span><span class="mono-val">${esc(p.maxPositions)}</span></div>` : ""}
          ${p.panelDesc ? `<div class="spec-item"><span class="spec-label">Panel Description</span><span>${esc(p.panelDesc)}</span></div>` : ""}
        </div>

        ${canJumpSwpm ? renderSwpmConnectorSummary(rec.code) : ""}

        ${bodyHtml}
      </article>
    `;
  }

  function renderHookupTableSection(title, allRows, filterQ, showTerm) {
    const rows = filterRows(allRows, filterQ);
    if (allRows.length === 0) {
      return `<div class="section-block"><p class="muted">No hookup rows recorded in this WDM list.</p></div>`;
    }
    return `
      <div class="section-block">
        <div class="wdm-table-toolbar">
          <h3 class="section-title">${esc(title)}${filterQ ? ` — filtered: ${rows.length}` : ""}</h3>
          <input type="search" class="wdm-inline-filter" data-wdm-table-filter placeholder="Filter term, bundle, wire, diagram..." value="${esc(filterQ)}" />
        </div>
        <div class="table-wrap">
          <table class="tech-table compact-table">
            <thead>
              <tr>
                ${showTerm ? "<th>Term / Pin</th>" : ""}
                <th>TT / Part Number</th>
                <th>Bundle</th>
                <th>Wire No</th>
                <th>AWG</th>
                <th>Diagram</th>
                <th>Effectivity</th>
              </tr>
            </thead>
            <tbody>
              ${rows
                .slice(0, 250)
                .map((r) => {
                  const fullW = r.bundle && r.wireNo ? `${r.bundle}-${r.wireNo}` : r.wireNo;
                  return `
                  <tr>
                    ${showTerm ? `<td class="mono-val"><strong>${esc(r.term || "—")}</strong></td>` : ""}
                    <td>${renderTermTypeCell(r.type, r.gauge)}</td>
                    <td>${linkToken(r.bundle, "bundle")}</td>
                    <td>${r.wireNo ? linkToken(fullW, "wire", r.wireNo) : "—"}</td>
                    <td class="mono-val">${esc(normalizeAwg(r.gauge) || "—")}</td>
                    <td>${diagCell(r.diagram)}</td>
                    <td class="mono-val">${esc(r.effectivity || "—")}</td>
                  </tr>`;
                })
                .join("")}
            </tbody>
          </table>
          ${rows.length > 250 ? `<p class="muted" style="padding:0.5rem;">Showing first 250 of ${rows.length} rows — use the filter box above to narrow down.</p>` : ""}
        </div>
      </div>
    `;
  }

  function renderPanel() {
    renderSubFilterBar();
    renderMatchList();

    const detail = document.getElementById("wdm-detail");
    if (!detail) return;

    const noticeHtml = wdmState.lastError
      ? `<div class="wdm-notice-inline">${esc(wdmState.lastError)}</div>`
      : "";

    if (!wdmState.selectedRecord) {
      if (wdmState.loadingList) {
        detail.innerHTML = `${noticeHtml}<div class="detail-card"><p class="muted">Querying Boeing 737NG (Rev 049) &amp; 737MAX (Rev 027) WDM database...</p></div>`;
      } else if (wdmState.lastQuery) {
        detail.innerHTML = `${noticeHtml}
          <div class="detail-card">
            <span class="badge badge-template">ZERO HALLUCINATION GUARD</span>
            <h3 style="margin:0.5rem 0 0.25rem;color:var(--amber);">Not found in registered WDM sources</h3>
            <p class="muted">No 737NG (D280A312 Rev 049) or 737MAX (D280AM1165 Rev 027) WDM record matched <code>${esc(wdmState.lastQuery)}</code> under filter <strong>${esc(KIND_META[wdmState.subKind]?.label || wdmState.subKind)}</strong>.</p>
          </div>`;
      } else {
        detail.innerHTML = `${noticeHtml}
          <div class="detail-card">
            <h3>Boeing 737NG &amp; 737MAX WDM Explorer</h3>
            <p class="muted">Search any <strong>Wire Number</strong> (e.g. <code>W0141-2107R</code>, <code>2107R</code>), <strong>Master Bundle</strong> (<code>W3164</code>), <strong>Terminal Block</strong> (<code>TB1302</code>), <strong>Splice</strong> (<code>SP00748</code>), <strong>Ground</strong> (<code>GD00811</code>), <strong>Disconnect Bracket</strong> (<code>AE0303A</code>), <strong>Circuit Breaker</strong> (<code>C01976</code>, <code>P006-11</code>), or <strong>WDM Symbol</strong>.</p>
          </div>`;
      }
      return;
    }

    const rec = wdmState.selectedRecord;
    const html = rec._sourceTable === "wire" || rec.full_wire ? renderWireDetail(rec) : renderEntityDetail(rec);
    detail.innerHTML = noticeHtml + html;
  }

  /* ========================================================================
     SHARED AIRFRAME COORDINATE PARSER & EXTERNAL LOCATOR (Connectors / Splices)
     ======================================================================== */
  const PANEL_ZONE_COORDS = {
    P1: [198, 224, "L", 18, "WDM 91-02-01 (P1 PANEL)"],
    P2: [198, 224, "C", 0, "WDM 91-02-02 (P2 PANEL)"],
    P3: [198, 224, "R", 18, "WDM 91-02-03 (P3 PANEL)"],
    P5: [214, 260, "C", 0, "WDM 91-02-05 (P5 OVERHEAD)"],
    P6: [248, 232, "R", 34, "WDM 91-02-06 (P6 CB PANEL)"],
    P7: [200, 236, "C", 0, "WDM 91-02-07 (P7 GLARESHIELD)"],
    P8: [222, 206, "C", 0, "WDM 91-02-08 (P8 AFT PEDESTAL)"],
    P9: [208, 210, "C", 0, "WDM 91-02-09 (P9 FWD PEDESTAL)"],
    P10: [215, 214, "C", 0, "WDM 91-02-10 (P10 CONTROL STAND)"],
    P13: [275, 235, "L", 40, "WDM 91-03-13 (P13 PANEL)"],
    P18: [248, 232, "L", 34, "WDM 91-02-18 (P18 CB PANEL)"],
    P91: [315, 178, "L", 28, "WDM 91-02-91 (P91 POWER PANEL)"],
    P92: [315, 178, "R", 28, "WDM 91-02-92 (P92 POWER PANEL)"],
    E1: [312, 178, "R", 16, "WDM 91-03-01 (E1 RACK)"],
    E2: [338, 178, "L", 16, "WDM 91-03-02 (E2 RACK)"],
    E3: [368, 178, "L", 16, "WDM 91-03-03 (E3 RACK)"],
    E4: [338, 178, "R", 16, "WDM 91-03-04 (E4 RACK)"],
    E5: [312, 178, "L", 26, "WDM 91-03-05 (E5 RACK)"],
    E6: [368, 178, "R", 26, "WDM 91-03-06 (E6 RACK)"],
    E7: [385, 178, "L", 16, "WDM 91-03-07 (E7 RACK)"],
    E8: [385, 178, "R", 16, "WDM 91-03-08 (E8 RACK)"],
    J9: [248, 232, "L", 30, "WDM 91-01-03 (J9 PANEL)"],
  };

  function parseAirframeLocation(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return null;

    // 1. Explicit STA / WL / BL coordinate (e.g. "668/167/L025", "NSTA 202/136/L012", "610/143/0")
    const mSta = text.match(/(?:^|[\s:;@,])(?:([NFW]?STA)\s*)?(\d{2,4}(?:\.\d+)?)\s*\/\s*(\d{2,3}(?:\.\d+)?)\s*\/\s*([LR]?)(\d{1,3}(?:\.\d+)?)/i);
    if (mSta) {
      const sta = Number(mSta[2]);
      const wl = Number(mSta[3]);
      const blSide = (mSta[4] || "").toUpperCase() || "C";
      const bl = Number(mSta[5] || 0);
      if (!Number.isNaN(sta) && sta >= 50 && sta <= 1400) {
        const prefix = mSta[1] ? `${mSta[1].toUpperCase()} ` : "";
        const locStr = `${prefix}${mSta[2]}/${mSta[3]}/${mSta[4] ? mSta[4].toUpperCase() : ""}${mSta[5]}`;
        return {
          location: locStr,
          station_num: sta,
          wl_num: Number.isNaN(wl) ? 210 : wl,
          bl_side: blSide,
          bl_num: Number.isNaN(bl) ? 0 : bl,
          panel_zone: null,
          chart_ref: "WDM Ch. 91 (STA / WL / BL)",
        };
      }
    }

    // 2. Named Flight Deck Panel / E&E Bay Rack (e.g. "E005-02/ /", "P001-03//", "P18-1", "J009")
    const mPan = text.match(/\b([EPJ])0*(\d{1,2})(?:-[A-Z0-9]+)?(?=\s*\/|\s|$|[,;:])/i);
    if (mPan) {
      const key = `${mPan[1].toUpperCase()}${Number(mPan[2])}`;
      const info = PANEL_ZONE_COORDS[key];
      if (info) {
        const rawTok = text.match(/\b[EPJ]0*\d{1,2}(?:-[A-Z0-9]+)?(?:\s*\/\s*\/)?/i)?.[0] || key;
        return {
          location: rawTok.replace(/\s+/g, " ").trim(),
          station_num: info[0],
          wl_num: info[1],
          bl_side: info[2],
          bl_num: info[3],
          panel_zone: key,
          chart_ref: info[4],
        };
      }
    }

    return null;
  }

  function renderExternalAirframeLocator(opts, stageEl, titleEl, footerEl, zoomBtn, thumbsEl) {
    const parsed = parseAirframeLocation(opts?.locationText);
    if (!parsed || !stageEl) return false;
    if (zoomBtn) zoomBtn.classList.add("hidden");
    if (thumbsEl) thumbsEl.classList.add("hidden");
    const rec = {
      code: opts.code || "EQUIP",
      location: parsed.location,
      station_num: parsed.station_num,
      wl_num: parsed.wl_num,
      bl_side: parsed.bl_side,
      bl_num: parsed.bl_num,
      panel_zone: parsed.panel_zone,
      chart_ref: parsed.chart_ref,
    };
    if (titleEl) titleEl.textContent = `${rec.code} — 737 Airframe Locator`;
    stageEl.innerHTML = render737LocatorSvg(rec);
    if (footerEl) {
      footerEl.innerHTML = `
        <div class="visual-actions">
          ${opts.doc ? `<span class="badge badge-parsed">${esc(opts.doc)}</span>` : ""}
          <span class="badge badge-neutral">${esc(parsed.chart_ref)}</span>
        </div>
        <p class="visual-path-hint">Reference locator derived from WDM Sta/WL/BL &amp; Panel coordinates. Always confirm exact access panel in Boeing WDM Chapter 91.</p>
      `;
    }
    return true;
  }

  /* ========================================================================
     RIGHT VISUAL PANEL INTEGRATION
     ======================================================================== */
  function renderVisual(stageEl, titleEl, footerEl, zoomBtn, catTabs, thumbsEl) {
    if (zoomBtn) zoomBtn.classList.add("hidden");
    if (catTabs) catTabs.classList.add("hidden");
    if (thumbsEl) thumbsEl.classList.add("hidden");

    const rec = wdmState.selectedRecord;
    if (!rec) {
      titleEl.textContent = "737 WDM Location & Symbols";
      stageEl.innerHTML = render737LocatorSvg({});
      footerEl.innerHTML = `<p class="visual-path-hint">Select any WDM record to plot its Station / WL / BL or Panel location on the 737 airframe.</p>`;
      return;
    }

    if (rec.kind === "symbol") {
      titleEl.textContent = `${rec.title} (${rec.payload?.sheet || "00-00-00"})`;
      stageEl.innerHTML = renderSymbolSvg(rec.payload?.svgKey);
      footerEl.innerHTML = `<p class="visual-path-hint">${esc(rec.payload?.description || "")}</p>`;
      return;
    }

    titleEl.textContent = `${rec.code || rec.full_wire} — 737 Airframe Locator`;
    stageEl.innerHTML = render737LocatorSvg(rec);
    footerEl.innerHTML = `
      <div class="visual-actions">
        <span class="badge badge-parsed">${esc(rec.doc)} REV ${esc(rec.rev)}</span>
        <span class="badge badge-neutral">${esc(rec.chart_ref || KIND_META[rec.kind]?.section || "WDM Ch. 91")}</span>
      </div>
      <p class="visual-path-hint">Reference locator derived from WDM Sta/WL/BL &amp; Panel coordinates. Always confirm exact access panel in Boeing WDM Chapter 91.</p>
    `;
  }

  /* ========================================================================
     PUBLIC API & EVENT DELEGATION
     ======================================================================== */
  function bindWdmEvents() {
    document.addEventListener("click", (e) => {
      const kindBtn = e.target.closest("[data-wdm-kind]");
      if (kindBtn) {
        wdmState.subKind = kindBtn.dataset.wdmKind || "all";
        runSearch(bridge?.getQuery?.() || "", wdmState.subKind, true);
        return;
      }

      const selBtn = e.target.closest("[data-wdm-select]");
      if (selBtn) {
        const hit = wdmState.results.find((r) => r.id === selBtn.dataset.wdmSelect);
        if (hit) selectResult(hit);
        return;
      }

      const varRow = e.target.closest("[data-wdm-select-variant]");
      if (varRow && !e.target.closest("button")) {
        const vid = varRow.dataset.wdmSelectVariant;
        const foundHit = wdmState.results.find((r) => r.id === vid);
        if (foundHit) {
          selectResult(foundHit);
        } else {
          const sib = (wdmState.relatedWireRows || []).find((s) => s.id === vid);
          if (sib) {
            wdmState.selectedId = sib.id;
            wdmState.selectedRecord = {
              ...sib,
              _sourceTable: "wire",
              kind: sib.is_spare ? "spare_wire" : "wire",
              _endpointLocs: wdmState.selectedRecord?._endpointLocs || [],
            };
            renderPanel();
            bridge?.syncVisual?.();
          }
        }
        return;
      }

      const xrefBtn = e.target.closest("[data-wdm-jump]");
      if (xrefBtn) {
        const code = xrefBtn.dataset.wdmJump;
        const kind = xrefBtn.dataset.wdmJumpKind || "all";
        wdmState.subKind = kind;
        bridge?.setHeroQuery?.(code);
        bridge?.switchTab?.("wdm");
        runSearch(code, kind, true);
        return;
      }

      const swpmBtn = e.target.closest("[data-jump-swpm]");
      if (swpmBtn) {
        const code = swpmBtn.dataset.jumpSwpm;
        bridge?.jumpToConnector?.(code);
        return;
      }
    });

    document.addEventListener("input", (e) => {
      const tf = e.target.closest("[data-wdm-table-filter]");
      if (tf) {
        wdmState.tableFilter = tf.value;
        const pos = tf.selectionStart;
        renderPanel();
        const fresh = document.querySelector("[data-wdm-table-filter]");
        if (fresh) {
          fresh.focus();
          try {
            fresh.setSelectionRange(pos, pos);
          } catch {
            /* ignore */
          }
        }
      }
    });
  }

  window.WdmExplorer = {
    async init(appBridge) {
      bridge = appBridge;
      loadEntityCache();
      loadCodesCache();
      bindWdmEvents();
      await loadLocalMeta();
      await Promise.all([refreshStats(), refreshWdmCodes()]);
      renderSubFilterBar();
    },

    onAuthReady() {
      refreshStats();
      refreshWdmCodes();
      if (bridge?.getActiveTab?.() === "wdm") {
        runSearch(bridge.getQuery() || "", wdmState.subKind, true);
      }
    },

    onTabActive() {
      renderSubFilterBar();
      const q = bridge?.getQuery?.() || "";
      if (wdmState.results.length === 0 || wdmState.lastQuery !== q.trim()) {
        runSearch(q, wdmState.subKind, true);
      } else {
        renderPanel();
        bridge?.syncVisual?.();
      }
    },

    onQueryChange(q) {
      clearTimeout(searchTimer);
      const clean = (q || "").trim();
      const activeTab = bridge?.getActiveTab?.();
      if (!clean) {
        wdmState.unifiedHits = [];
        if (activeTab === "wdm") {
          runSearch("", wdmState.subKind, true);
        } else {
          wdmState.lastQuery = "";
          updateNavCount();
        }
        return;
      }
      // Debounce live Supabase RPC queries (180ms)
      searchTimer = setTimeout(() => {
        const kind = activeTab === "wdm" ? wdmState.subKind : "all";
        runSearch(clean, kind, activeTab === "wdm");
      }, 180);
    },

    onAircraftFilterChange() {
      const q = bridge?.getQuery?.() || "";
      if (bridge?.getActiveTab?.() === "wdm" || q.trim()) {
        runSearch(q, wdmState.subKind, bridge?.getActiveTab?.() === "wdm");
      }
    },

    getUnifiedSuggestions() {
      return wdmState.unifiedHits.slice(0, 8).map((h) => {
        const isWire = h.source_table === "wire";
        const parts = [];
        if (isWire && h.meta?.gauge) parts.push(`${h.meta.gauge} AWG`);
        if (isWire && h.meta?.length) parts.push(`Len ${h.meta.length}`);
        if (h.effectivity) parts.push(`Eff: ${shortEff(h.effectivity, 36)}`);
        const subline = parts.join(" · ");
        return {
          tab: "wdm",
          tabLabel: `WDM ${(KIND_META[h.kind]?.short || "WDM")}`,
          id: h.id,
          code: h.code,
          aircraft: h.aircraft || "",
          title: `${h.title || ""}${h.location ? ` · ${h.location}` : ""}`.trim(),
          subline,
          verified: false,
          parsed: true,
          _wdmHit: h,
        };
      });
    },

    async selectFromUnifiedSearch(id) {
      const hit = wdmState.unifiedHits.find((h) => h.id === id) || wdmState.results.find((h) => h.id === id);
      if (hit) {
        await selectResult(hit);
      }
    },

    hasQueryMatches() {
      return wdmState.results.length > 0;
    },

    renderVisual,
    parseAirframeLocation,
    renderExternalAirframeLocator,
  };
})();
