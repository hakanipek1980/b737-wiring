/* ==========================================================================
   B737NG / 737MAX WDM EXPLORER MODULE
   Live Supabase Indexed Lookup + Interactive 737 SVG Station/WL/BL Map
   + WDM 00-00-00 Symbols Reference + Cross-Links to SWPM Connectors
   ========================================================================== */
(() => {
  "use strict";

  const WDM_CACHE_KEY = "b737-wdm-recent-entities-v1";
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
    relatedWireRows: null, // e.g. other rows for same wire or bundle sample
    loadingList: false,
    loadingDetail: false,
    lastQuery: "",
    lastError: null,
    tableFilter: "",
    entityCache: {}, // id -> full record
    unifiedHits: [], // latest hits for Hero autocomplete
  };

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

      // Fetch sibling rows (other effectivities of same wire + endpoint locations)
      const sb = bridge?.getSupabase?.();
      if (sb && bridge.isSupabaseReady() && navigator.onLine && m.bundle && m.wireNo) {
        try {
          const [sameWireRes, eqLocRes] = await Promise.all([
            sb
              .from("wdm_wires")
              .select("*")
              .eq("aircraft", hit.aircraft)
              .eq("bundle", m.bundle)
              .eq("wire_no", m.wireNo)
              .limit(25),
            m.fromEquip || m.toEquip
              ? sb
                  .from("wdm_entities")
                  .select("code,kind,location,station_num,wl_num,bl_side,bl_num,panel_zone,chart_ref,title")
                  .eq("aircraft", hit.aircraft)
                  .in("code", [m.fromEquip, m.toEquip].filter(Boolean))
                  .limit(6)
              : Promise.resolve({ data: [] }),
          ]);
          if (wdmState.selectedId === hit.id) {
            wdmState.relatedWireRows = sameWireRes.data || [];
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
        return `
          <button type="button" class="match-pill ${active}" data-wdm-select="${esc(r.id)}">
            <span class="pill-ref">${esc(r.code)}</span>
            <span class="pill-pn">${esc(km.short)} &bull; ${esc(r.aircraft)}</span>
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
    const isSpare = Boolean(rec.is_spare || rec.kind === "spare_wire");
    const fromConnBtn = rec.from_equip && /^D\d/i.test(rec.from_equip)
      ? `<button type="button" class="secondary-btn compact-btn" data-jump-swpm="${esc(rec.from_equip)}">SWPM Tooling: ${esc(rec.from_equip)}</button>`
      : "";
    const toConnBtn = rec.to_equip && /^D\d/i.test(rec.to_equip)
      ? `<button type="button" class="secondary-btn compact-btn" data-jump-swpm="${esc(rec.to_equip)}">SWPM Tooling: ${esc(rec.to_equip)}</button>`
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
            </div>
            <h2 class="detail-title mono-val">${esc(rec.full_wire || `${rec.bundle}-${rec.wire_no}`)}</h2>
            <p class="detail-sub">${esc(rec.bundle_desc || `Bundle ${rec.bundle}`)}</p>
          </div>
          <div class="detail-actions">
            ${fromConnBtn}
            ${toConnBtn}
          </div>
        </div>

        <!-- Visual Signal Routing Path -->
        <div class="wdm-route-banner">
          <div class="wdm-endpoint-box">
            <span class="wdm-ep-tag">FROM</span>
            <div class="wdm-ep-code">${linkToken(rec.from_equip, guessKindForEquip(rec.from_equip))}</div>
            <div class="wdm-ep-meta">
              Term: <strong class="mono-val">${esc(rec.from_term || "—")}</strong>
              ${rec.from_type ? ` &bull; Type ${esc(rec.from_type)}` : ""}
              ${rec.from_splice ? ` &bull; Splice ${esc(rec.from_splice)}` : ""}
              ${rec.from_bracket ? `<div>Bracket: ${linkToken(rec.from_bracket.split(" ")[0], "disconnect", rec.from_bracket)}</div>` : ""}
            </div>
          </div>
          <div class="wdm-wire-bridge">
            <div class="wdm-wire-line"></div>
            <div class="wdm-wire-pill mono-val">
              ${esc(rec.gauge ? `${rec.gauge} AWG` : "SHIELD / SPEC")}
              ${rec.wire_type ? ` &bull; TY ${esc(rec.wire_type)}` : ""}
              ${rec.length_ft_in ? ` &bull; ${esc(rec.length_ft_in)} FT-IN` : ""}
            </div>
          </div>
          <div class="wdm-endpoint-box">
            <span class="wdm-ep-tag">TO</span>
            <div class="wdm-ep-code">${linkToken(rec.to_equip, guessKindForEquip(rec.to_equip))}</div>
            <div class="wdm-ep-meta">
              Term: <strong class="mono-val">${esc(rec.to_term || "—")}</strong>
              ${rec.to_type ? ` &bull; Type ${esc(rec.to_type)}` : ""}
              ${rec.to_splice ? ` &bull; Splice ${esc(rec.to_splice)}` : ""}
              ${rec.to_bracket ? `<div>Bracket: ${linkToken(rec.to_bracket.split(" ")[0], "disconnect", rec.to_bracket)}</div>` : ""}
            </div>
          </div>
        </div>

        <div class="spec-grid">
          <div class="spec-item"><span class="spec-label">Wire Number</span>${copyCell(rec.full_wire)}</div>
          <div class="spec-item"><span class="spec-label">Master Bundle</span>${linkToken(rec.bundle, "bundle")}</div>
          <div class="spec-item"><span class="spec-label">Bundle P/N</span>${copyCell(rec.bundle_pn)}</div>
          <div class="spec-item"><span class="spec-label">Gauge (AWG) / Color</span><span class="mono-val">${esc(rec.gauge || "—")} / ${esc(rec.color || "—")}</span></div>
          <div class="spec-item"><span class="spec-label">Wire Type / Family</span><span class="mono-val">${esc(rec.wire_type || "—")} / ${esc(rec.family || "—")}</span></div>
          <div class="spec-item"><span class="spec-label">Length (FT-IN)</span><span class="mono-val">${esc(rec.length_ft_in || "—")}</span></div>
          <div class="spec-item"><span class="spec-label">WDM Diagram</span>${copyCell(rec.diagram)}</div>
          <div class="spec-item"><span class="spec-label">Effectivity</span><span class="mono-val">${esc(rec.effectivity || "—")}</span></div>
        </div>

        ${
          siblings.length > 1
            ? `
          <div class="section-block">
            <h3 class="section-title">All Effectivity Variants for ${esc(rec.full_wire)} (${siblings.length})</h3>
            <div class="table-wrap">
              <table class="tech-table compact-table">
                <thead>
                  <tr><th>AWG</th><th>TY</th><th>Len</th><th>From</th><th>To</th><th>Diagram</th><th>Effectivity</th></tr>
                </thead>
                <tbody>
                  ${siblings
                    .map(
                      (s) => `
                    <tr>
                      <td class="mono-val">${esc(s.gauge || "—")}</td>
                      <td class="mono-val">${esc(s.wire_type || "—")}</td>
                      <td class="mono-val">${esc(s.length_ft_in || "—")}</td>
                      <td class="mono-val">${esc(s.from_equip || "—")} (${esc(s.from_term || "—")})</td>
                      <td class="mono-val">${esc(s.to_equip || "—")} (${esc(s.to_term || "—")})</td>
                      <td class="mono-val">${esc(s.diagram || "—")}</td>
                      <td class="mono-val">${esc(s.effectivity || "—")}</td>
                    </tr>`
                    )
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
                    <td>${copyCell(e.diagram)}</td>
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
          ${rec.diagram ? `<div class="spec-item"><span class="spec-label">Diagrams</span>${copyCell(rec.diagram)}</div>` : ""}
          ${rec.effectivity ? `<div class="spec-item"><span class="spec-label">Effectivity</span><span class="mono-val">${esc(rec.effectivity)}</span></div>` : ""}
          ${p.maxPositions ? `<div class="spec-item"><span class="spec-label">Max Positions</span><span class="mono-val">${esc(p.maxPositions)}</span></div>` : ""}
          ${p.panelDesc ? `<div class="spec-item"><span class="spec-label">Panel Description</span><span>${esc(p.panelDesc)}</span></div>` : ""}
        </div>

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
                <th>Type</th>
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
                    <td class="mono-val">${esc(r.type || "—")}</td>
                    <td>${linkToken(r.bundle, "bundle")}</td>
                    <td>${r.wireNo ? linkToken(fullW, "wire", r.wireNo) : "—"}</td>
                    <td class="mono-val">${esc(r.gauge || "—")}</td>
                    <td class="mono-val">${esc(r.diagram || "—")}</td>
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
      bindWdmEvents();
      await loadLocalMeta();
      await refreshStats();
      renderSubFilterBar();
    },

    onAuthReady() {
      refreshStats();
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
      return wdmState.unifiedHits.slice(0, 6).map((h) => ({
        tab: "wdm",
        tabLabel: `WDM ${(KIND_META[h.kind]?.short || "WDM")}`,
        id: h.id,
        code: h.code,
        title: `${h.title || ""}${h.location ? ` · ${h.location}` : ""}`.trim(),
        verified: false,
        parsed: true,
        _wdmHit: h,
      }));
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
  };
})();
