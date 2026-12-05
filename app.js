(() => {
  "use strict";

  const CORE_PATH = "./data/core.json";
  const DIAGRAM_INDEX_PATH = "./data/diagram-index.json";
  const OFFLINE_BUNDLE_PATH = "./data/wiring-db.offline.js";
  const SUPABASE_URL = "https://aignbcbnbjqfhwemudsz.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_WGuLSa_iz9eJCGRXxnY7xw_WR4KVQ6F";
  const IDB_NAME = "b737-wiring-secure-db-v1";
  const MAX_SELECTOR_PILLS = 24;
  const STORAGE_KEYS = {
    theme: "b737-wiring-theme-v2",
    recent: "b737-wiring-recent-v2",
    favorites: "b737-wiring-favorites-v2",
  };

  let supabaseClient = null;

  const state = {
    db: null,
    diagramIndex: null,
    authUser: null,
    dataSourceMode: "unknown", // "supabase" | "local"
    activeTab: "connectors",
    aircraftFilter: "all",
    layerFilter: "all",
    query: "",
    ewisOnly: false,
    showTemplates: true,
    selectedIds: {
      connectors: null,
      splices: null,
      procedures: null,
      decoder: null,
    },
    activeImageIndex: 0,
    activeImageCat: "all",
    acHighlightIndex: -1,
    recentSearches: [],
    favorites: [],
  };

  const el = {
    disclaimerText: document.getElementById("disclaimer-text"),
    heroTelemetry: document.getElementById("hero-telemetry"),
    heroInput: document.getElementById("hero-search-input"),
    heroClearBtn: document.getElementById("hero-clear-btn"),
    autocompleteList: document.getElementById("autocomplete-list"),
    favoritesStrip: document.getElementById("favorites-strip"),
    favoritesChips: document.getElementById("favorites-chips"),
    recentStrip: document.getElementById("recent-strip"),
    recentChips: document.getElementById("recent-chips"),
    searchScopeHint: document.getElementById("search-scope-hint"),
    ewisToggle: document.getElementById("ewis-only-toggle"),
    templatesToggle: document.getElementById("show-templates-toggle"),
    themeToggle: document.getElementById("theme-toggle"),
    themeIcon: document.getElementById("theme-icon"),
    themeLabel: document.getElementById("theme-label"),
    dataNotice: document.getElementById("data-notice"),
    globalNotFound: document.getElementById("global-not-found"),
    splitWorkbench: document.getElementById("split-workbench"),

    countConnectors: document.getElementById("count-connectors"),
    countSplices: document.getElementById("count-splices"),
    countProcedures: document.getElementById("count-procedures"),
    countDecoder: document.getElementById("count-decoder"),
    countSources: document.getElementById("count-sources"),

    connectorsSelector: document.getElementById("connectors-selector"),
    connectorsDetail: document.getElementById("connectors-detail"),
    splicesSelector: document.getElementById("splices-selector"),
    splicesDetail: document.getElementById("splices-detail"),
    proceduresSelector: document.getElementById("procedures-selector"),
    proceduresDetail: document.getElementById("procedures-detail"),
    decoderDetail: document.getElementById("decoder-detail"),

    wireCodeInput: document.getElementById("wire-code-input"),
    wireDecodeBtn: document.getElementById("wire-decode-btn"),
    wireDecodeOutput: document.getElementById("wire-decode-output"),

    visualTitle: document.getElementById("visual-title"),
    visualZoomBtn: document.getElementById("visual-zoom-btn"),
    visualCatTabs: document.getElementById("visual-cat-tabs"),
    blueprintStage: document.getElementById("blueprint-stage"),
    visualThumbs: document.getElementById("visual-thumbs"),
    visualFooter: document.getElementById("visual-footer"),

    sourcesKpis: document.getElementById("sources-kpis"),
    sourcesList: document.getElementById("sources-list"),
    jsonFileInput: document.getElementById("json-file-input"),
    footerMeta: document.getElementById("footer-meta"),

    lightboxModal: document.getElementById("lightbox-modal"),
    lightboxCaption: document.getElementById("lightbox-caption"),
    lightboxZoomReadout: document.getElementById("lightbox-zoom-readout"),
    lightboxImg: document.getElementById("lightbox-img"),
    lightboxClose: document.getElementById("lightbox-close"),
    diagramModal: document.getElementById("diagram-modal"),
    diagModalKicker: document.getElementById("diag-modal-kicker"),
    diagModalTitle: document.getElementById("diag-modal-title"),
    diagModalSubtitle: document.getElementById("diag-modal-subtitle"),
    diagModalBody: document.getElementById("diag-modal-body"),
    diagModalClose: document.getElementById("diag-modal-close"),
    toast: document.getElementById("toast"),

    authGate: document.getElementById("auth-gate"),
    authLoginForm: document.getElementById("auth-login-form"),
    authEmailInput: document.getElementById("auth-email-input"),
    authPasswordInput: document.getElementById("auth-password-input"),
    authErrorMsg: document.getElementById("auth-error-msg"),
    authSubmitBtn: document.getElementById("auth-submit-btn"),
    authUserBar: document.getElementById("auth-user-bar"),
    authUserEmail: document.getElementById("auth-user-email"),
    authSyncBtn: document.getElementById("auth-sync-btn"),
    authPwdBtn: document.getElementById("auth-pwd-btn"),
    authSignoutBtn: document.getElementById("auth-signout-btn"),

    pwdModal: document.getElementById("pwd-modal"),
    pwdChangeForm: document.getElementById("pwd-change-form"),
    pwdNewInput: document.getElementById("pwd-new-input"),
    pwdConfirmInput: document.getElementById("pwd-confirm-input"),
    pwdErrorMsg: document.getElementById("pwd-error-msg"),
    pwdCancelBtn: document.getElementById("pwd-cancel-btn"),
    pwdSubmitBtn: document.getElementById("pwd-submit-btn"),
  };

  let toastTimer = null;

  /* ========================================================================
     UTILITIES
     ======================================================================== */
  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove("show"), 2000);
  }

  async function copyText(text, btn) {
    if (!text) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      if (btn) {
        const orig = btn.textContent;
        btn.textContent = "Copied";
        btn.classList.add("copied");
        setTimeout(() => {
          btn.textContent = orig;
          btn.classList.remove("copied");
        }, 1200);
      }
      showToast(`Copied: ${text}`);
    } catch {
      showToast("Clipboard copy failed");
    }
  }

  function copyableCell(value, allowCopy = true) {
    const clean = value || "—";
    const isPlaceholder =
      !value ||
      value === "—" ||
      value === "N/A" ||
      String(value).startsWith("[");
    if (!allowCopy || isPlaceholder) {
      return `<span class="mono-val">${escapeHtml(clean)}</span>`;
    }
    return `
      <span class="copy-cell">
        <span class="mono-val">${escapeHtml(clean)}</span>
        <button type="button" class="copy-btn" data-copy="${escapeHtml(clean)}">Copy</button>
      </span>
    `;
  }

  function buildDatasheetUrl(term) {
    return `https://www.google.com/search?q=${encodeURIComponent(`${term} aerospace datasheet connector pinout`)}`;
  }

  function buildImageSearchUrl(term) {
    return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${term} aerospace connector diagram`)}`;
  }

  function loadPersistedState() {
    try {
      state.recentSearches = JSON.parse(localStorage.getItem(STORAGE_KEYS.recent) || "[]");
      state.favorites = JSON.parse(localStorage.getItem(STORAGE_KEYS.favorites) || "[]");
    } catch {
      state.recentSearches = [];
      state.favorites = [];
    }
  }

  function saveRecent(term) {
    const clean = term.trim();
    if (clean.length < 2) return;
    state.recentSearches = [clean, ...state.recentSearches.filter((x) => x.toLowerCase() !== clean.toLowerCase())].slice(0, 6);
    try {
      localStorage.setItem(STORAGE_KEYS.recent, JSON.stringify(state.recentSearches));
    } catch {
      /* ignore */
    }
    renderQuickChips();
  }

  function toggleFavorite(id, label, tab) {
    const exists = state.favorites.some((f) => f.id === id);
    if (exists) {
      state.favorites = state.favorites.filter((f) => f.id !== id);
      showToast("Removed from pinned favorites");
    } else {
      state.favorites = [{ id, label, tab }, ...state.favorites].slice(0, 8);
      showToast(`Pinned: ${label}`);
    }
    try {
      localStorage.setItem(STORAGE_KEYS.favorites, JSON.stringify(state.favorites));
    } catch {
      /* ignore */
    }
    renderQuickChips();
    renderActiveWorkspace();
  }

  function isFavorite(id) {
    return state.favorites.some((f) => f.id === id);
  }

  /* ========================================================================
     THEME MANAGEMENT
     ======================================================================== */
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    el.themeLabel.textContent = theme === "dark" ? "Daylight" : "Avionics Dark";
    if (el.themeIcon) {
      el.themeIcon.innerHTML =
        theme === "dark"
          ? `<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>`
          : `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`;
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(STORAGE_KEYS.theme) || "dark";
    applyTheme(saved);
    el.themeToggle.addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      applyTheme(next);
      try {
        localStorage.setItem(STORAGE_KEYS.theme, next);
      } catch {
        /* ignore */
      }
    });
  }

  /* ========================================================================
     SWPM SERIES EXPANSION & SEARCH INDEXING (FAST <5ms FOR 5000+ RECORDS)
     ======================================================================== */
  function getSeriesProfile(item) {
    if (!item?.swpmSeriesKey || !state.db?.swpmSeriesMap) return null;
    return state.db.swpmSeriesMap[item.swpmSeriesKey] || null;
  }

  function getResolvedContacts(item) {
    if (Array.isArray(item.contacts) && item.contacts.length > 0) return item.contacts;
    const profile = getSeriesProfile(item);
    return profile?.contacts || [];
  }

  function getResolvedSuperseding(item) {
    if (Array.isArray(item.supersedingPns) && item.supersedingPns.length > 0) return item.supersedingPns;
    const profile = getSeriesProfile(item);
    return profile?.supersedingPns || [];
  }

  function buildSearchIndex() {
    if (!state.db) return;
    const seriesSearchCache = {};
    const seriesMap = state.db.swpmSeriesMap || {};
    Object.keys(seriesMap).forEach((k) => {
      const p = seriesMap[k];
      const ct = (p.contacts || []).map((c) => Object.values(c).join(" ")).join(" ");
      const sp = (p.supersedingPns || []).map((s) => `${s.partNumber} ${s.notes || ""}`).join(" ");
      seriesSearchCache[k] = `${p.seriesName || ""} ${p.swpmRef || ""} ${ct} ${sp}`.toLowerCase();
    });

    (state.db.connectors || []).forEach((item) => {
      const accArr = Array.isArray(item.accessories) ? item.accessories : (item.accessories ? [item.accessories] : []);
      const pinArr = Array.isArray(item.hookupPins) ? item.hookupPins : (item.hookupPins && typeof item.hookupPins === "object" ? [item.hookupPins] : []);
      const acc = accArr.join(" ");
      const pins = pinArr.map((p) => `${p.bundle || ""} ${p.wire || ""} ${p.diagram || ""}`).join(" ");
      const sText = item.swpmSeriesKey ? seriesSearchCache[item.swpmSeriesKey] || "" : "";
      // Split DB: index records carry a precomputed search string `s` for fields that live in detail chunks.
      const detailText =
        typeof item.s === "string"
          ? item.s
          : `${item.location || ""} ${item.effectivity || ""} ${item.wdmDiagrams || ""} ${acc} ${pins} ${item.sourceRef?.chapterSection || ""}`;
      item._search = `${item.wdmRef || ""} ${item.connectorPn || ""} ${item.title || ""} ${item.connectorType || ""} ${detailText} ${sText}`.toLowerCase();
      item._key = `${(item.wdmRef || "").toLowerCase()} ${(item.connectorPn || "").toLowerCase()}`;
    });

    (state.db.splicesAndTerminals || []).forEach((item) => {
      item._search = `${item.partNumber || ""} ${item.category || ""} ${item.title || ""} ${item.wireRangeAwg || ""} ${item.dieOrLocator || ""} ${item.torqueOrLimit || ""} ${item.notes || ""}`.toLowerCase();
      item._key = (item.partNumber || "").toLowerCase();
    });

    (state.db.swpmProcedures || []).forEach((item) => {
      item._search = `${item.swpmRef || ""} ${item.category || ""} ${item.title || ""} ${item.summary || ""} ${(item.toolsRequired || []).join(" ")} ${(item.steps || []).join(" ")} ${(item.warnings || []).join(" ")}`.toLowerCase();
      item._key = (item.swpmRef || "").toLowerCase();
    });

    (state.db.wireDecoders || []).forEach((item) => {
      item._search = `${item.title || ""} ${item.specType || ""} ${item.patternExample || ""} ${item.summary || ""} ${(item.segments || []).map((s) => `${s.token} ${s.meaning}`).join(" ")}`.toLowerCase();
      item._key = (item.specType || "").toLowerCase();
    });
  }

  function passesCommonFilters(item) {
    if (!state.showTemplates && item.isTemplate) return false;
    if (state.ewisOnly && !item.ewisCritical && item.ewisLevel !== "EWIS CRITICAL") return false;
    if (state.aircraftFilter !== "all") {
      if (!Array.isArray(item.aircraft) || !item.aircraft.includes(state.aircraftFilter)) {
        return false;
      }
    }
    if (state.layerFilter !== "all") {
      if ((item.layer || "primary-737") !== state.layerFilter) {
        return false;
      }
    }
    return true;
  }

  function getFilteredRecords(tab) {
    if (!state.db) return [];
    const map = {
      connectors: state.db.connectors || [],
      splices: state.db.splicesAndTerminals || [],
      procedures: state.db.swpmProcedures || [],
      decoder: state.db.wireDecoders || [],
    };
    const q = state.query.trim().toLowerCase();
    const list = map[tab] || [];
    const exact = [];
    const prefix = [];
    const rest = [];

    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!passesCommonFilters(item)) continue;
      if (!q) {
        rest.push(item);
        continue;
      }
      if (!item._search || !item._search.includes(q)) continue;
      const wdm = (item.wdmRef || item.partNumber || "").toLowerCase();
      const pn = (item.connectorPn || "").toLowerCase();
      if (wdm === q || pn === q) {
        exact.push(item);
      } else if (wdm.startsWith(q) || pn.startsWith(q)) {
        prefix.push(item);
      } else {
        rest.push(item);
      }
    }
    return exact.concat(prefix, rest);
  }

  function getRecordPrimaryLabel(tab, item) {
    if (tab === "connectors") {
      return item.wdmRef && !item.wdmRef.startsWith("[")
        ? `${item.wdmRef} · ${item.connectorPn}`
        : item.connectorPn;
    }
    if (tab === "splices") return item.partNumber;
    if (tab === "procedures") return item.swpmRef;
    return item.title;
  }

  function getRecordLookupTerm(tab, item) {
    if (!item) return "";
    if (tab === "connectors") return item.connectorPn;
    if (tab === "splices") return item.partNumber;
    if (tab === "procedures") return item.swpmRef;
    return item.specType || item.title;
  }

  function renderStatusBadges(item) {
    const verifiedBadge = item.verified
      ? `<span class="badge badge-verified">VERIFIED SOURCE</span>`
      : item.confidence
        ? `<span class="badge badge-parsed" title="Machine-parsed from Boeing WDM source lists; not human-verified. Confirm against current WDM/SWPM.">WDM PARSED &bull; NOT HUMAN-VERIFIED</span>`
        : `<span class="badge badge-template">SCHEMA PREVIEW</span>`;
    const layerBadge =
      item.layer === "secondary-industry"
        ? `<span class="badge badge-secondary">SECONDARY &bull; INDUSTRY TOOLING</span>`
        : `<span class="badge badge-primary">PRIMARY &bull; 737 SWPM / WDM</span>`;
    const ewisBadge =
      item.ewisCritical || item.ewisLevel === "EWIS CRITICAL"
        ? `<span class="badge badge-ewis">EWIS CRITICAL</span>`
        : "";
    const aircraftBadges = (item.aircraft || [])
      .map((ac) => `<span class="badge badge-neutral">${escapeHtml(ac)}</span>`)
      .join("");
    return `${verifiedBadge}${layerBadge}${ewisBadge}${aircraftBadges}`;
  }

  /* ========================================================================
     RENDERING: QUICK CHIPS & AUTOCOMPLETE
     ======================================================================== */
  function renderQuickChips() {
    if (state.favorites.length > 0) {
      el.favoritesStrip.classList.remove("hidden");
      el.favoritesChips.innerHTML = state.favorites
        .map(
          (f) => `
            <button type="button" class="quick-chip fav-chip" data-jump-tab="${escapeHtml(f.tab)}" data-jump-id="${escapeHtml(f.id)}">
              &#9733; ${escapeHtml(f.label)}
            </button>
          `
        )
        .join("");
    } else {
      el.favoritesStrip.classList.add("hidden");
    }

    if (state.recentSearches.length > 0) {
      el.recentStrip.classList.remove("hidden");
      el.recentChips.innerHTML = state.recentSearches
        .map(
          (term) => `
            <button type="button" class="quick-chip" data-recent-term="${escapeHtml(term)}">
              ${escapeHtml(term)}
            </button>
          `
        )
        .join("");
    } else {
      el.recentStrip.classList.add("hidden");
    }

    if (el.searchScopeHint) {
      const hasQuickChips = state.favorites.length > 0 || state.recentSearches.length > 0;
      el.searchScopeHint.classList.toggle("hidden", hasQuickChips);
    }
  }

  function renderAutocomplete() {
    const q = state.query.trim();
    if (!q) {
      el.autocompleteList.classList.add("hidden");
      state.acHighlightIndex = -1;
      return;
    }

    const tabs = [
      { key: "connectors", label: "Connectors" },
      { key: "splices", label: "Splices / Gnd" },
      { key: "procedures", label: "SWPM Ch. 20" },
      { key: "decoder", label: "Decoder" },
    ];

    const suggestions = [];
    const wdmSuggs = window.WdmExplorer?.getUnifiedSuggestions?.() || [];
    for (const t of tabs) {
      const hits = getFilteredRecords(t.key);
      for (let i = 0; i < Math.min(hits.length, 5); i++) {
        const item = hits[i];
        suggestions.push({
          tab: t.key,
          tabLabel: t.label,
          id: item.id,
          code: getRecordPrimaryLabel(t.key, item),
          title: item.title,
          verified: Boolean(item.verified),
          parsed: !item.verified && !item.isTemplate,
        });
        if (suggestions.length >= 6) break;
      }
      if (suggestions.length >= 6) break;
    }
    for (const ws of wdmSuggs) {
      suggestions.push(ws);
      if (suggestions.length >= 12) break;
    }

    if (suggestions.length === 0) {
      el.autocompleteList.innerHTML = `
        <div class="ac-item" style="cursor:default;">
          <div class="ac-main">
            <span class="ac-code" style="color:var(--amber);">Not found in registered SWPM sources</span>
            <span class="ac-title">No verified record matches "${escapeHtml(q)}" — zero fabricated data generated.</span>
          </div>
        </div>
      `;
      el.autocompleteList.classList.remove("hidden");
      state.acHighlightIndex = -1;
      return;
    }

    el.autocompleteList.innerHTML = suggestions
      .map((s, idx) => {
        const acBadge =
          s.aircraft === "737MAX"
            ? `<span class="badge badge-violet">737MAX</span>`
            : s.aircraft === "737NG"
              ? `<span class="badge badge-cyan">737NG</span>`
              : s.aircraft
                ? `<span class="badge badge-neutral">${escapeHtml(s.aircraft)}</span>`
                : "";
        return `
          <button type="button" class="ac-item ${idx === state.acHighlightIndex ? "active" : ""}" role="option" data-ac-tab="${escapeHtml(s.tab)}" data-ac-id="${escapeHtml(s.id)}">
            <div class="ac-main">
              <span class="ac-code">${escapeHtml(s.code)}</span>
              <span class="ac-title">${escapeHtml(s.title)}</span>
              ${s.subline ? `<span class="ac-sub">${escapeHtml(s.subline)}</span>` : ""}
            </div>
            <div class="ac-meta">
              ${acBadge}
              <span class="badge badge-neutral">${escapeHtml(s.tabLabel)}</span>
              <span class="badge ${s.verified ? "badge-verified" : s.parsed ? "badge-parsed" : "badge-template"}">${s.verified ? "VERIFIED" : s.parsed ? "WDM" : "SCHEMA"}</span>
            </div>
          </button>
        `;
      })
      .join("");

    el.autocompleteList.classList.remove("hidden");
  }

  /* ========================================================================
     RENDERING: LEFT COLUMN MODULES
     ======================================================================== */
  function renderTemplateRibbon(item) {
    if (!item?.isTemplate) return "";
    return `
      <div class="template-ribbon">
        <span>SCHEMA PREVIEW &bull; ZERO FABRICATED PART NUMBERS</span>
        <span>Awaiting verified 737NG / 737MAX source in context/kaynaklar/</span>
      </div>
    `;
  }

  function renderMatchSelector(container, tab, records, activeId) {
    // Connectors & Splices are navigated via Hero Search + live Autocomplete;
    // keep the compact selector pills only on small reference tabs (Procedures / Decoder).
    if (tab === "connectors" || tab === "splices" || records.length <= 1) {
      container.classList.add("hidden");
      container.innerHTML = "";
      return;
    }
    container.classList.remove("hidden");
    const visible = records.slice(0, MAX_SELECTOR_PILLS);
    const remaining = records.length - visible.length;

    container.innerHTML =
      visible
        .map((item) => {
          const label = getRecordPrimaryLabel(tab, item);
          return `
            <button type="button" class="match-pill ${item.id === activeId ? "active" : ""}" data-select-tab="${escapeHtml(tab)}" data-select-id="${escapeHtml(item.id)}">
              ${escapeHtml(label)}
            </button>
          `;
        })
        .join("") +
      (remaining > 0
        ? `<span class="badge badge-neutral" style="align-self:center;">+${remaining.toLocaleString()} more &bull; refine search</span>`
        : "");
  }

  /* ========================================================================
     PIN MAP (schematic contact-face index built from WDM hookup rows)
     Pin ORDER comes from the WDM hookup list; positions are NOT insert geometry.
     ======================================================================== */
  const TAIL_STORAGE_KEY = "b737-wiring-tail-v1";
  const FLEET_DOC_BY_AC = { MAX: "D280AM1165", NG: "D280A312" };
  const pinMapState = { itemId: null, ac: "all", tail: "", pin: null };

  try {
    pinMapState.tail = localStorage.getItem(TAIL_STORAGE_KEY) || "";
  } catch {
    pinMapState.tail = "";
  }

  function parseEffRanges(text) {
    const out = [];
    for (const raw of String(text || "").split(",")) {
      const t = raw.trim();
      if (t === "ALL") out.push(["", "￿"]);
      else if (/^[0-9A-Z]{5}-[0-9A-Z]{5}$/.test(t)) out.push(t.split("-"));
      else if (/^[0-9A-Z]{5}$/.test(t)) out.push([t, t]);
    }
    return out;
  }

  function effCovers(text, varNo) {
    return parseEffRanges(text).some(([lo, hi]) => lo <= varNo && varNo <= hi);
  }

  function naturalPinKey(pin) {
    return String(pin).replace(/\d+/g, (n) => n.padStart(4, "0"));
  }

  // AWG -> ordinal bin (thin -> thick). Non-numeric gauges (e.g. "*1") are "special".
  function awgBin(awg) {
    const n = parseInt(awg, 10);
    if (!/^\d+$/.test(String(awg)) || Number.isNaN(n)) return "special";
    if (n >= 24) return "1";
    if (n >= 22) return "2";
    if (n >= 20) return "3";
    if (n >= 16) return "4";
    return "5";
  }

  const AWG_LEGEND = [
    { bin: "1", label: "24–26" },
    { bin: "2", label: "22" },
    { bin: "3", label: "20" },
    { bin: "4", label: "18–16" },
    { bin: "5", label: "≤14" },
  ];

  function getSelectedTail() {
    if (!pinMapState.tail) return null;
    return (state.db.fleetEffectivity || []).find((f) => f.tailReg === pinMapState.tail) || null;
  }

  function pinRowMatchesFilter(p, tail) {
    if (tail) {
      const tailAc = tail.aircraft === "737MAX" ? "MAX" : "NG";
      if (p.ac !== tailAc) return false;
      if (p.doc && p.doc !== tail.doc) return false;
      return effCovers(p.eff, tail.varNo);
    }
    return pinMapState.ac === "all" || p.ac === pinMapState.ac;
  }

  function buildPinGroups(item, tail) {
    const pins = Array.isArray(item.hookupPins) ? item.hookupPins : [];
    const byPin = new Map();
    const other = new Map();
    for (const p of pins) {
      if (!pinRowMatchesFilter(p, tail)) continue;
      const target = /^(DED|CAP)$/.test(p.pin) ? other : byPin;
      if (!target.has(p.pin)) target.set(p.pin, []);
      target.get(p.pin).push(p);
    }
    const groups = new Map();
    for (const [pin, rows] of byPin) {
      const m = /^([A-Z]{1,2})-(.+)$/.exec(pin);
      const module = m ? m[1] : "";
      const wired = rows.filter((r) => !r.unused);
      const wireKeys = new Set(wired.map((r) => `${r.bundle}|${r.wire}`));
      const gauges = [...new Set(wired.map((r) => r.awg))];
      const numeric = gauges.map((g) => parseInt(g, 10)).filter((n) => !Number.isNaN(n));
      const thickest = numeric.length ? String(Math.min(...numeric)) : gauges[0] || "—";
      const info = {
        pin,
        face: m ? m[2] : pin,
        rows,
        status: wired.length === 0 ? "unused" : "wired",
        wireCount: wireKeys.size,
        varies: wireKeys.size > 1 || (wired.length > 0 && rows.some((r) => r.unused)),
        awgLabel: wired.length === 0 ? "—" : numeric.length ? (numeric.length > 1 && new Set(numeric).size > 1 ? `${Math.max(...numeric)}/${Math.min(...numeric)}` : String(numeric[0])) : thickest,
        bin: wired.length === 0 ? "none" : awgBin(thickest),
      };
      if (!groups.has(module)) groups.set(module, []);
      groups.get(module).push(info);
    }
    const sorted = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    for (const [, list] of sorted) list.sort((a, b) => naturalPinKey(a.pin).localeCompare(naturalPinKey(b.pin)));
    return { groups: sorted, other: [...other.entries()] };
  }

  function renderPinDetail(item, tail) {
    if (!pinMapState.pin) {
      return `<p class="pinmap-hint">Tap a contact to see its wire(s), bundle, gauge, WDM diagram and effectivity.</p>`;
    }
    const rows = (item.hookupPins || []).filter((p) => p.pin === pinMapState.pin && pinRowMatchesFilter(p, tail));
    if (rows.length === 0) {
      return `<p class="pinmap-hint">Pin <span class="mono-val">${escapeHtml(pinMapState.pin)}</span> has no rows for the current aircraft / tail filter.</p>`;
    }
    return `
      <div class="pinmap-detail-head">
        <span class="pinmap-detail-pin">Pin ${escapeHtml(pinMapState.pin)}</span>
        <span class="muted">${rows.length} WDM row${rows.length > 1 ? "s" : ""}</span>
        <button type="button" class="secondary-btn compact-btn" data-pm-clear="1">Clear</button>
      </div>
      <div class="pinmap-detail-rows">
        ${rows
          .map(
            (r) => `
              <div class="pinmap-detail-row${r.unused ? " is-unused" : ""}">
                <div><span class="pm-k">Wire</span>${r.unused ? `<span class="mono-val">${escapeHtml(r.wire)}</span>` : copyableCell(r.wire)}</div>
                <div><span class="pm-k">Bundle</span><span class="mono-val">${escapeHtml(r.bundle)}</span></div>
                <div><span class="pm-k">AWG</span><span class="mono-val">${escapeHtml(r.awg)}</span></div>
                <div><span class="pm-k">Diagram</span>${renderDiagramBadge(r.diagram, { equip: item.wdmRef })}</div>
                <div><span class="pm-k">A/C</span><span class="mono-val">${escapeHtml(r.ac || "—")}${r.doc ? ` &middot; ${escapeHtml(r.doc)}` : ""}</span></div>
                <div class="pm-eff"><span class="pm-k">Effectivity</span><span class="mono-val">${escapeHtml(r.eff)}</span></div>
              </div>
            `
          )
          .join("")}
      </div>
    `;
  }

  function renderPinMapEmpty(item) {
    const conf = item.confidence?.hookup;
    const reason =
      conf === "ambiguous" || conf === "partial-ambiguous"
        ? `WDM 91-21-51 lists hookup rows for <span class="mono-val">${escapeHtml(item.wdmRef || "")}</span>, but this equipment number maps to several P/Ns and the rows could not be assigned to <span class="mono-val">${escapeHtml(item.connectorPn)}</span> by effectivity. Check the WDM hookup list directly.`
        : `No WDM 91-21-51 hookup rows for <span class="mono-val">${escapeHtml(item.wdmRef || "this equipment number")}</span> in the parsed source lists, so no pin map can be drawn. This is a source-coverage gap, not an unused connector &mdash; check the WDM hookup list directly.`;
    return `
      <section class="pinmap pinmap-empty" id="pinmap" aria-label="Schematic pin map">
        <div class="pinmap-head">
          <h4 class="section-label" style="margin:0;">Pin Map &middot; Schematic</h4>
        </div>
        <p class="pinmap-caveat" style="margin-bottom:0;">${reason}</p>
      </section>`;
  }

  function renderPinMap(item) {
    const pins = Array.isArray(item.hookupPins) ? item.hookupPins : [];
    if (pins.length === 0) return renderPinMapEmpty(item);
    if (pinMapState.itemId !== item.id) {
      pinMapState.itemId = item.id;
      pinMapState.ac = "all";
      pinMapState.pin = null;
    }

    const acsPresent = [...new Set(pins.map((p) => p.ac).filter(Boolean))].sort(); // MAX, NG
    let tail = getSelectedTail();
    const tailAc = tail ? (tail.aircraft === "737MAX" ? "MAX" : "NG") : null;
    const tailNotApplicable = tail && !acsPresent.includes(tailAc);
    if (tailNotApplicable) tail = null;

    const { groups, other } = buildPinGroups(item, tail);
    const all = groups.flatMap(([, list]) => list);
    const wiredCount = all.filter((p) => p.status === "wired").length;
    const unusedCount = all.filter((p) => p.status === "unused").length;
    const variesCount = all.filter((p) => p.varies).length;
    const hasA106 = pins.some((p) => p.doc === "D280A106");

    const fleet = (state.db.fleetEffectivity || [])
      .filter((f) => acsPresent.includes(f.aircraft === "737MAX" ? "MAX" : "NG"))
      .slice()
      .sort((a, b) => a.tailReg.localeCompare(b.tailReg));

    const acButtons =
      acsPresent.length > 1 && !tail
        ? `<div class="pm-seg" role="group" aria-label="Aircraft type">
            ${["all", ...acsPresent]
              .map(
                (ac) =>
                  `<button type="button" class="pm-seg-btn${pinMapState.ac === ac ? " active" : ""}" data-pm-ac="${ac}" aria-pressed="${pinMapState.ac === ac}">${ac === "all" ? "All" : ac}</button>`
              )
              .join("")}
          </div>`
        : "";

    const tailSelect = `
      <label class="pm-tail">
        <span class="pm-k">Tail</span>
        <select data-pm-tail="1" aria-label="Filter by aircraft tail registration">
          <option value="">All effectivity</option>
          ${fleet
            .map(
              (f) =>
                `<option value="${escapeHtml(f.tailReg)}"${pinMapState.tail === f.tailReg ? " selected" : ""}>${escapeHtml(f.tailReg)} &middot; ${escapeHtml(f.model)} &middot; ${escapeHtml(f.varNo)}</option>`
            )
            .join("")}
        </select>
      </label>`;

    const tile = (p) => {
      const title = `Pin ${p.pin} — ${p.status === "unused" ? "UNUSED" : `${p.wireCount} wire(s), AWG ${p.awgLabel}`}${p.varies ? " — varies by effectivity" : ""}`;
      return `
        <button type="button" class="pm-pin${pinMapState.pin === p.pin ? " selected" : ""}" data-pm-pin="${escapeHtml(p.pin)}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">
          <span class="pm-disc pm-bin-${p.bin}${p.varies ? " pm-varies" : ""}">${p.wireCount > 1 ? `<span class="pm-count">${p.wireCount}</span>` : ""}</span>
          <span class="pm-label">${escapeHtml(p.face)}</span>
          <span class="pm-awg">${escapeHtml(p.awgLabel)}</span>
        </button>`;
    };

    const groupsHtml = groups
      .map(
        ([module, list]) => `
          <div class="pm-group">
            ${module ? `<div class="pm-group-label">Module ${escapeHtml(module)} <span class="muted">(${list.length})</span></div>` : ""}
            <div class="pm-grid">${list.map(tile).join("")}</div>
          </div>`
      )
      .join("");

    const otherHtml = other.length
      ? `<div class="pm-other"><span class="pm-k">Other terminations</span>${other
          .map(([pin, rows]) => `<span class="tool-chip mono-val">${escapeHtml(pin)} &times;${rows.length}</span>`)
          .join("")}</div>`
      : "";

    const notes = [];
    if (tailNotApplicable) {
      notes.push(`Selected tail <span class="mono-val">${escapeHtml(pinMapState.tail)}</span> is a ${escapeHtml(tailAc)} aircraft; this connector has no ${escapeHtml(tailAc)} hookup rows. Showing all effectivity.`);
    }
    if (tail && hasA106 && tailAc === "NG") {
      notes.push(`Rows from WDM D280A106 are hidden for tail filtering (no fleet effectivity table for that document in sources).`);
    }

    return `
      <section class="pinmap" id="pinmap" aria-label="Schematic pin map">
        <div class="pinmap-head">
          <h4 class="section-label" style="margin:0;">Pin Map &middot; Schematic</h4>
          <div class="pinmap-controls">${acButtons}${tailSelect}</div>
        </div>
        <p class="pinmap-caveat">Contact index built from WDM 91-21-51 hookup rows, ordered by pin designation. <strong>Not insert geometry / not to scale</strong> &mdash; locate cavities with the SWPM insert arrangement and the connector face marking.</p>
        ${notes.map((n) => `<div class="note-box pinmap-note">${n}</div>`).join("")}
        <div class="pinmap-stats">
          <span><strong>${wiredCount}</strong> wired</span>
          <span><strong>${unusedCount}</strong> unused</span>
          <span><strong>${variesCount}</strong> vary by effectivity / multi-wire</span>
          ${tail ? `<span class="badge badge-parsed">${escapeHtml(tail.tailReg)} &middot; ${escapeHtml(tail.varNo)}</span>` : ""}
        </div>
        ${all.length ? groupsHtml : `<p class="pinmap-hint">No hookup rows match the current filter.</p>`}
        ${otherHtml}
        <div class="pm-legend" aria-label="Legend">
          <span class="pm-k">Wire gauge (AWG)</span>
          ${AWG_LEGEND.map((l) => `<span class="pm-leg"><span class="pm-disc pm-bin-${l.bin} pm-disc-sm"></span>${l.label}</span>`).join("")}
          <span class="pm-leg"><span class="pm-disc pm-bin-special pm-disc-sm"></span>Special (*n)</span>
          <span class="pm-leg"><span class="pm-disc pm-bin-none pm-disc-sm"></span>Unused</span>
          <span class="pm-leg"><span class="pm-disc pm-bin-3 pm-varies pm-disc-sm"></span>Varies / multi-wire</span>
        </div>
        <div class="pinmap-detail" aria-live="polite">${renderPinDetail(item, tail)}</div>
      </section>
    `;
  }

  // Keep the hookup table in step with the pin map filter + selected pin.
  function syncHookupTable(item) {
    const tbody = el.connectorsDetail.querySelector("[data-hookup-body]");
    if (!tbody) return;
    let tail = getSelectedTail();
    const acs = new Set((item.hookupPins || []).map((p) => p.ac));
    if (tail && !acs.has(tail.aircraft === "737MAX" ? "MAX" : "NG")) tail = null;
    let shown = 0;
    let firstHl = null;
    tbody.querySelectorAll("tr[data-row-idx]").forEach((tr) => {
      const p = item.hookupPins[Number(tr.dataset.rowIdx)];
      const visible = pinRowMatchesFilter(p, tail);
      tr.hidden = !visible;
      const hl = visible && pinMapState.pin === p.pin;
      tr.classList.toggle("row-hl", hl);
      if (hl && !firstHl) firstHl = tr;
      if (visible) shown++;
    });
    const countEl = el.connectorsDetail.querySelector("[data-hookup-count]");
    if (countEl) {
      countEl.textContent = shown === item.hookupPins.length ? `${shown} rows` : `${shown} of ${item.hookupPins.length} rows`;
    }
    return firstHl;
  }

  function rerenderPinMap(scrollToRow) {
    const item = (state.db.connectors || []).find((c) => c.id === pinMapState.itemId);
    const host = el.connectorsDetail.querySelector("#pinmap");
    if (!item || !host) return;
    host.outerHTML = renderPinMap(item);
    const firstHl = syncHookupTable(item);
    if (scrollToRow && firstHl) {
      const wrap = firstHl.closest(".tech-table-wrap");
      if (wrap) wrap.scrollTop = firstHl.offsetTop - 40;
    }
  }

  function bindPinMapEvents() {
    el.connectorsDetail.addEventListener("click", (e) => {
      const pinBtn = e.target.closest("[data-pm-pin]");
      if (pinBtn) {
        const pin = pinBtn.dataset.pmPin;
        pinMapState.pin = pinMapState.pin === pin ? null : pin;
        rerenderPinMap(true);
        return;
      }
      const acBtn = e.target.closest("[data-pm-ac]");
      if (acBtn) {
        pinMapState.ac = acBtn.dataset.pmAc;
        rerenderPinMap(false);
        return;
      }
      if (e.target.closest("[data-pm-clear]")) {
        pinMapState.pin = null;
        rerenderPinMap(false);
      }
    });
    el.connectorsDetail.addEventListener("change", (e) => {
      const sel = e.target.closest("[data-pm-tail]");
      if (!sel) return;
      pinMapState.tail = sel.value;
      try {
        if (sel.value) localStorage.setItem(TAIL_STORAGE_KEY, sel.value);
        else localStorage.removeItem(TAIL_STORAGE_KEY);
      } catch {
        /* storage unavailable: filter still applies for this session */
      }
      rerenderPinMap(false);
    });
  }

  function renderConnectorDetail(item) {
    if (!item) {
      el.connectorsDetail.innerHTML = renderModuleEmpty("Connectors & Tooling");
      return;
    }

    if (!isHydrated(item)) {
      el.connectorsDetail.innerHTML = `
        <article class="spec-sheet">
          <div class="sheet-header">
            <div>
              <div class="sheet-id-row">
                <span class="wdm-ref-pill">${escapeHtml(item.wdmRef || "WDM REF —")}</span>
                <span class="hero-pn">${escapeHtml(item.connectorPn)}</span>
              </div>
              <p class="sheet-subtitle">${escapeHtml(item.title || "")}</p>
            </div>
          </div>
          <p class="pinmap-hint" data-detail-loading>Loading connector detail&hellip;</p>
        </article>`;
      ensureHydrated(item)
        .then(() => {
          if (state.selectedIds.connectors === item.id) renderActiveWorkspace();
        })
        .catch(() => {
          const msg = el.connectorsDetail.querySelector("[data-detail-loading]");
          if (msg && state.selectedIds.connectors === item.id) {
            msg.innerHTML = `<strong>Connector detail is not available offline yet.</strong> Open the app once while online so all data packs are cached for airplane mode.`;
          }
        });
      return;
    }

    const contacts = getResolvedContacts(item);
    const superseding = getResolvedSuperseding(item);
    const profile = getSeriesProfile(item);

    const contactsRows =
      contacts.length > 0
        ? contacts
            .map(
              (c) => `
                <tr>
                  <td>
                    <div class="cell-stack">
                      <div>${copyableCell(c.contactPn)}</div>
                      <div class="cell-sub">
                        <span class="role-tag">${escapeHtml(c.role || "Contact")}</span>
                        <span>AWG: <span class="mono-val">${escapeHtml(c.wireGaugeAwg || "—")}</span></span>
                      </div>
                    </div>
                  </td>
                  <td>
                    <div class="cell-stack">
                      <div>${copyableCell(c.crimpToolPn)}</div>
                      <div class="cell-sub">
                        <span>Turret/Pos: ${copyableCell(c.turretPositionerPn)}</span>
                        ${c.selectorSetting ? `<span>&bull; <span class="mono-val">${escapeHtml(c.selectorSetting)}</span></span>` : ""}
                      </div>
                      ${renderToolCardChips(`${c.crimpToolPn || ""} ${c.turretPositionerPn || ""}`)}
                    </div>
                  </td>
                  <td>
                    <div class="cell-stack">
                      <div>${copyableCell(c.insRemToolPn)}</div>
                      ${c.insRemToolType ? `<div class="cell-sub">${escapeHtml(c.insRemToolType)}</div>` : ""}
                      ${renderToolCardChips(c.insRemToolPn || "")}
                    </div>
                  </td>
                  <td><span class="mono-val">${escapeHtml(c.stripLength || "—")}</span></td>
                </tr>
              `
            )
            .join("")
        : `<tr><td colspan="4" class="muted">SWPM Chapter 20 contact/tooling table is not auto-mapped for series <code>${escapeHtml(item.connectorPn)}</code> yet — verify directly in SWPM Chapter 20.</td></tr>`;

    const supRows =
      superseding.length > 0
        ? superseding
            .map(
              (s) => `
                <tr>
                  <td>${escapeHtml(s.relation || "Alternate")}</td>
                  <td>${copyableCell(s.partNumber)}</td>
                  <td>${escapeHtml(s.notes || "—")}</td>
                </tr>
              `
            )
            .join("")
        : `<tr><td colspan="3" class="muted">No alternate or superseding part numbers listed in mapped source.</td></tr>`;

    const accessoriesHtml =
      Array.isArray(item.accessories) && item.accessories.length > 0
        ? `<div class="tools-chips">${item.accessories.map((a) => `<span class="tool-chip">${escapeHtml(a)}</span>`).join("")}</div>`
        : "";

    const hookupConf = item.confidence?.hookup || "";
    const hookupConfNote = {
      "effectivity-matched":
        "This equipment number maps to more than one P/N in the WDM. Rows below were assigned to this P/N by effectivity overlap — confirm the aircraft effectivity before use.",
      "partial-ambiguous":
        "Hookup could not be resolved for every WDM document (P/N effectivity unknown). Only resolved rows are shown — check WDM 91-21-51 directly.",
      ambiguous:
        "Hookup exists in the WDM but could not be assigned to this P/N (several P/Ns share this equipment number without effectivity). Check WDM 91-21-51 directly.",
    }[hookupConf];
    const hookupNoteHtml = hookupConfNote
      ? `<div class="note-box" style="margin-bottom:0.6rem;"><strong>Hookup confidence:</strong> ${escapeHtml(hookupConfNote)}</div>`
      : "";

    const hookupHtml =
      Array.isArray(item.hookupPins) && item.hookupPins.length > 0
        ? `
          <h4 class="section-label">WDM 91-21-51 Hookup / Pin-Out (<span data-hookup-count>${item.hookupPins.length} rows</span>)</h4>
          ${hookupNoteHtml}
          <div class="tech-table-wrap" style="max-height:28rem;overflow:auto;">
            <table class="tech-table compact-table">
              <thead>
                <tr>
                  <th>Pin / Term</th>
                  <th>Bundle</th>
                  <th>Wire #</th>
                  <th>AWG</th>
                  <th>WDM Diagram</th>
                  <th>A/C</th>
                  <th>Effectivity</th>
                </tr>
              </thead>
              <tbody data-hookup-body>
                ${item.hookupPins
                  .map(
                    (p, idx) => `
                      <tr data-row-idx="${idx}"${p.unused ? ' style="opacity:0.55;"' : ""}>
                        <td><span class="mono-val">${escapeHtml(p.pin)}</span></td>
                        <td><span class="mono-val">${escapeHtml(p.bundle)}</span></td>
                        <td>${p.unused ? `<span class="mono-val">${escapeHtml(p.wire)}</span>` : copyableCell(p.wire)}</td>
                        <td><span class="mono-val">${escapeHtml(p.awg)}</span></td>
                        <td>${renderDiagramBadge(p.diagram, { equip: item.wdmRef })}</td>
                        <td><span class="mono-val">${escapeHtml(p.ac || "—")}</span></td>
                        <td><span class="mono-val" style="font-size:0.75rem;">${escapeHtml(p.eff)}</span></td>
                      </tr>
                    `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        `
        : hookupNoteHtml
          ? `<h4 class="section-label">WDM 91-21-51 Hookup / Pin-Out</h4>${hookupNoteHtml}`
          : "";

    const starred = isFavorite(item.id);
    const favLabel = getRecordPrimaryLabel("connectors", item);

    el.connectorsDetail.innerHTML = `
      <article class="spec-sheet ${item.isTemplate ? "is-template" : ""}">
        ${renderTemplateRibbon(item)}
        <div class="sheet-header">
          <div>
            <div class="sheet-id-row">
              <span class="wdm-ref-pill">${escapeHtml(item.wdmRef || "WDM REF —")}</span>
              <span class="hero-pn">${escapeHtml(item.connectorPn)}</span>
            </div>
            <p class="sheet-subtitle">${escapeHtml(item.title)}</p>
          </div>

          <div class="sheet-actions">
            ${
              !item.connectorPn.startsWith("[")
                ? `<button type="button" class="secondary-btn compact-btn" data-copy="${escapeHtml(item.connectorPn)}">Copy P/N</button>`
                : ""
            }
            <button type="button" class="star-btn ${starred ? "starred" : ""}" data-fav-id="${escapeHtml(item.id)}" data-fav-label="${escapeHtml(favLabel)}" data-fav-tab="connectors" title="Pin to Favorites">
              ${starred ? "&#9733;" : "&#9734;"}
            </button>
          </div>
        </div>

        <div class="badge-row">${renderStatusBadges(item)}</div>

        <h4 class="section-label">Connector Configuration &amp; WDM Identity</h4>
        <div class="tech-table-wrap">
          <table class="tech-table kv-table">
            <tbody>
              <tr><th>Connector P/N</th><td>${copyableCell(item.connectorPn)}</td></tr>
              <tr><th>Equipment No (WDM Ref)</th><td>${copyableCell(item.wdmRef)}</td></tr>
              <tr><th>Connector Type / Series</th><td>${escapeHtml(item.connectorType || "—")} ${profile ? `<span class="badge badge-primary" style="margin-left:0.35rem;">${escapeHtml(profile.swpmRef)}</span>` : ""}</td></tr>
              <tr><th>Insert / Hookup Summary</th><td><span class="mono-val">${escapeHtml(item.insertArrangement || "—")}</span></td></tr>
              ${item.location ? `<tr><th>Location (STA / WL / BL)</th><td><span class="mono-val">${escapeHtml(item.location)}</span> ${item.cageCode ? `&bull; CAGE <span class="mono-val">${escapeHtml(item.cageCode)}</span>` : ""}</td></tr>` : ""}
              ${item.effectivity ? `<tr><th>Fleet Effectivity</th><td><span class="mono-val" style="font-size:0.8rem;">${escapeHtml(item.effectivity)}</span></td></tr>` : ""}
              <tr><th>SWPM / WDM Reference</th><td><span class="mono-val">${escapeHtml(item.sourceRef?.chapterSection || "—")}</span> &bull; ${escapeHtml(item.sourceRef?.page || "—")}</td></tr>
            </tbody>
          </table>
        </div>

        ${renderPinMap(item)}

        ${renderSchematicLocatorCard(item.wdmRef, item.schematicRefs)}

        ${accessoriesHtml ? `<h4 class="section-label">Backshell / Clamp Accessories (WDM Equipment List)</h4>${accessoriesHtml}` : ""}

        <h4 class="section-label">Compatible Contacts, Wire Gauge &amp; Tooling Matrix</h4>
        ${
          item.confidence?.tooling === "derived-series-rule"
            ? `<p class="sheet-subtitle" style="margin:0 0 0.5rem;font-size:0.8rem;">Derived from the SWPM Ch. 20 series rule for this P/N prefix &mdash; not a P/N-specific SWPM table. Confirm contact size and tooling in SWPM.</p>`
            : item.confidence?.tooling === "swpm-pn-table"
            ? `<p class="sheet-subtitle" style="margin:0 0 0.5rem;font-size:0.8rem;">From the SWPM tooling tables that name this connector P/N (${escapeHtml(item.sourceRef?.chapterSection || "SWPM Ch. 20")}). Machine-transcribed &mdash; confirm against the current SWPM revision.</p>`
            : ""
        }
        <div class="tech-table-wrap">
          <table class="tech-table compact-table">
            <thead>
              <tr>
                <th>Contact P/N &amp; AWG</th>
                <th>Crimp Tool &amp; Turret / Selector</th>
                <th>Insertion / Removal Tool</th>
                <th>Strip Length</th>
              </tr>
            </thead>
            <tbody>${contactsRows}</tbody>
          </table>
        </div>

        ${hookupHtml}

        <h4 class="section-label">Alternate / Superseding Part Numbers</h4>
        <div class="tech-table-wrap">
          <table class="tech-table compact-table">
            <thead>
              <tr>
                <th>Relation</th>
                <th>Part Number</th>
                <th>Remarks</th>
              </tr>
            </thead>
            <tbody>${supRows}</tbody>
          </table>
        </div>

        ${item.notes ? `<div class="note-box"><strong>Technical Notes:</strong> ${escapeHtml(item.notes)}</div>` : ""}

        <div class="source-trace">
          <span><strong>Manual:</strong> ${escapeHtml(item.sourceRef?.manual || "—")}</span>
          <span><strong>Section:</strong> ${escapeHtml(item.sourceRef?.chapterSection || "—")}</span>
          <span><strong>Rev:</strong> ${escapeHtml(item.sourceRef?.revision || "—")}</span>
        </div>
      </article>
    `;
    syncHookupTable(item);
  }

  function renderSpliceDetail(item) {
    if (!item) {
      el.splicesDetail.innerHTML = renderModuleEmpty("Splices, Terminals & Grounding");
      return;
    }

    const starred = isFavorite(item.id);
    const favLabel = getRecordPrimaryLabel("splices", item);

    el.splicesDetail.innerHTML = `
      <article class="spec-sheet ${item.isTemplate ? "is-template" : ""}">
        ${renderTemplateRibbon(item)}
        <div class="sheet-header">
          <div>
            <div class="sheet-id-row">
              <span class="wdm-ref-pill">${escapeHtml(item.category || "Splice / Terminal")}</span>
              <span class="hero-pn">${escapeHtml(item.partNumber)}</span>
            </div>
            <p class="sheet-subtitle">${escapeHtml(item.title)}</p>
          </div>

          <div class="sheet-actions">
            <button type="button" class="star-btn ${starred ? "starred" : ""}" data-fav-id="${escapeHtml(item.id)}" data-fav-label="${escapeHtml(favLabel)}" data-fav-tab="splices" title="Pin to Favorites">
              ${starred ? "&#9733;" : "&#9734;"}
            </button>
          </div>
        </div>

        <div class="badge-row">${renderStatusBadges(item)}</div>

        <h4 class="section-label">WDM Location, Gauge &amp; Termination Reference</h4>
        <div class="tech-table-wrap">
          <table class="tech-table kv-table">
            <tbody>
              <tr><th>Equipment / Part No</th><td>${copyableCell(item.partNumber)}</td></tr>
              <tr><th>Wire Range (AWG)</th><td><span class="mono-val">${escapeHtml(item.wireRangeAwg || "—")}</span></td></tr>
              <tr><th>WDM System Diagrams</th><td>${renderDiagramBadgesFromText(item.dieOrLocator, { equip: item.partNumber })}</td></tr>
              <tr><th>Location &amp; Effectivity</th><td><span class="mono-val">${escapeHtml(item.torqueOrLimit || "—")}</span></td></tr>
              <tr><th>Crimp / SWPM Procedure</th><td><span class="mono-val">${escapeHtml(item.crimpToolPn || "—")}</span> &bull; ${escapeHtml(item.stripLength || "—")}</td></tr>
            </tbody>
          </table>
        </div>

        ${renderSchematicLocatorCard(item.partNumber, item.schematicRefs)}

        ${item.notes ? `<div class="note-box"><strong>Connected Wires / Notes:</strong> ${escapeHtml(item.notes)}</div>` : ""}

        <div class="source-trace">
          <span><strong>Manual:</strong> ${escapeHtml(item.sourceRef?.manual || "—")}</span>
          <span><strong>Section:</strong> ${escapeHtml(item.sourceRef?.chapterSection || "—")}</span>
          <span><strong>File:</strong> ${escapeHtml(item.sourceRef?.page || "—")}</span>
          <span><strong>Rev:</strong> ${escapeHtml(item.sourceRef?.revision || "—")}</span>
        </div>
      </article>
    `;
  }

  function renderProcedureDetail(item) {
    if (!item) {
      el.proceduresDetail.innerHTML = renderModuleEmpty("SWPM Ch. 20 Procedures");
      return;
    }

    const starred = isFavorite(item.id);
    const toolsHtml = (item.toolsRequired || [])
      .map((t) => `<span class="tool-chip">${escapeHtml(t)}</span>`)
      .join("");
    const stepsHtml = (item.steps || [])
      .map(
        (step, i) => `
          <li>
            <label>
              <input type="checkbox" data-step-key="${escapeHtml(item.id)}-${i}" />
              <span><strong>${i + 1}.</strong> ${escapeHtml(step)}</span>
            </label>
          </li>
        `
      )
      .join("");
    const warningsHtml = (item.warnings || [])
      .map((w) => `<div class="ewis-warning-box"><strong>WARNING / EWIS:</strong> ${escapeHtml(w)}</div>`)
      .join("");

    el.proceduresDetail.innerHTML = `
      <article class="spec-sheet ${item.isTemplate ? "is-template" : ""}">
        ${renderTemplateRibbon(item)}
        <div class="sheet-header">
          <div>
            <div class="sheet-id-row">
              <span class="wdm-ref-pill">${escapeHtml(item.swpmRef)}</span>
            </div>
            <p class="sheet-subtitle" style="font-size:1.05rem;font-weight:700;color:var(--text);">${escapeHtml(item.title)}</p>
          </div>
          <div class="sheet-actions">
            <button type="button" class="star-btn ${starred ? "starred" : ""}" data-fav-id="${escapeHtml(item.id)}" data-fav-label="${escapeHtml(item.swpmRef)}" data-fav-tab="procedures" title="Pin to Favorites">
              ${starred ? "&#9733;" : "&#9734;"}
            </button>
          </div>
        </div>

        <div class="badge-row">${renderStatusBadges(item)}</div>

        <p class="note-box">${escapeHtml(item.summary || "")}</p>

        ${toolsHtml ? `<h4 class="section-label">Required Tooling &amp; Consumables</h4><div class="tools-chips">${toolsHtml}</div>` : ""}

        <h4 class="section-label">Procedure Verification Checklist</h4>
        <ul class="checklist">${stepsHtml}</ul>

        ${warningsHtml}

        <div class="source-trace">
          <span><strong>Manual:</strong> ${escapeHtml(item.sourceRef?.manual || "—")}</span>
          <span><strong>Section:</strong> ${escapeHtml(item.sourceRef?.chapterSection || "—")}</span>
          <span><strong>Ref:</strong> ${escapeHtml(item.sourceRef?.page || "—")}</span>
        </div>
      </article>
    `;
  }

  function renderDecoderDetail(item) {
    if (!item) {
      el.decoderDetail.innerHTML = renderModuleEmpty("Wire & Code Decoder");
      return;
    }

    const segmentRows = (item.segments || [])
      .map(
        (seg) => `
          <tr>
            <td><span class="mono-val">${escapeHtml(seg.token)}</span></td>
            <td>${escapeHtml(seg.meaning)}</td>
          </tr>
        `
      )
      .join("");

    const fleetSample = (state.db.fleetEffectivity || []).slice(0, 12);
    const fleetRows = fleetSample
      .map(
        (f) => `
          <tr>
            <td>${copyableCell(f.tailReg)}</td>
            <td>${copyableCell(f.varNo)}</td>
            <td><span class="mono-val">${escapeHtml(f.model)}</span> (${escapeHtml(f.aircraft)})</td>
            <td><span class="mono-val">${escapeHtml(f.serial)} / LN ${escapeHtml(f.lineNo)}</span></td>
            <td><span class="mono-val">${escapeHtml(f.doc)}</span></td>
          </tr>
        `
      )
      .join("");

    el.decoderDetail.innerHTML = `
      <article class="spec-sheet ${item.isTemplate ? "is-template" : ""}">
        ${renderTemplateRibbon(item)}
        <div class="sheet-header">
          <div>
            <div class="sheet-id-row">
              <span class="wdm-ref-pill">${escapeHtml(item.specType || "Wire / Effectivity Spec")}</span>
            </div>
            <p class="sheet-subtitle" style="font-size:1.02rem;font-weight:700;color:var(--text);">${escapeHtml(item.title)}</p>
          </div>
        </div>

        <div class="badge-row">${renderStatusBadges(item)}</div>

        <div class="note-box">
          <strong>Format Pattern:</strong> <span class="mono-val">${escapeHtml(item.patternExample || "—")}</span>
          <p style="margin:0.45rem 0 0;">${escapeHtml(item.summary || "")}</p>
        </div>

        <h4 class="section-label">WDM &amp; Fleet Coding Structure</h4>
        <div class="tech-table-wrap">
          <table class="tech-table compact-table">
            <thead>
              <tr>
                <th>Segment / Token</th>
                <th>Meaning &amp; Verification Rule</th>
              </tr>
            </thead>
            <tbody>${segmentRows}</tbody>
          </table>
        </div>

        ${
          fleetSample.length > 0
            ? `
          <h4 class="section-label">SunExpress 737 Fleet Effectivity Sample (Use Inspector Box Above for All ${(state.db.fleetEffectivity || []).length} Tails)</h4>
          <div class="tech-table-wrap">
            <table class="tech-table compact-table">
              <thead>
                <tr>
                  <th>Tail Reg</th>
                  <th>Effectivity / Var No</th>
                  <th>Model</th>
                  <th>MSN / Line No</th>
                  <th>WDM Doc</th>
                </tr>
              </thead>
              <tbody>${fleetRows}</tbody>
            </table>
          </div>
        `
            : ""
        }

        <div class="source-trace">
          <span><strong>Manual:</strong> ${escapeHtml(item.sourceRef?.manual || "—")}</span>
          <span><strong>Section:</strong> ${escapeHtml(item.sourceRef?.chapterSection || "—")}</span>
          <span><strong>Rev:</strong> ${escapeHtml(item.sourceRef?.revision || "—")}</span>
        </div>
      </article>
    `;
  }

  function renderModuleEmpty(moduleName) {
    return `
      <div class="spec-sheet" style="text-align:center;padding:2.2rem 1.25rem;">
        <span class="badge badge-template">NO MATCH IN MODULE</span>
        <h3 style="margin:0.65rem 0 0.3rem;">No records in ${escapeHtml(moduleName)}</h3>
        <p class="muted">Adjust active filters or refine your search query.</p>
      </div>
    `;
  }

  /* ========================================================================
     RENDERING: RIGHT COLUMN VISUAL & DIAGRAM INSPECTOR
     ======================================================================== */
  function renderBlueprintSvg(label, swpmRef) {
    return `
      <svg class="schematic-svg" viewBox="0 0 260 175" fill="none" aria-hidden="true">
        <path d="M10 22V10H22M238 10H250V22M10 153V165H22M238 165H250V153" stroke="currentColor" stroke-width="1.3" opacity="0.55"/>
        <line x1="82" y1="22" x2="82" y2="148" stroke="currentColor" stroke-width="0.8" stroke-dasharray="3 3" opacity="0.35"/>
        <line x1="20" y1="86" x2="144" y2="86" stroke="currentColor" stroke-width="0.8" stroke-dasharray="3 3" opacity="0.35"/>
        <circle cx="82" cy="86" r="48" stroke="currentColor" stroke-width="1.7"/>
        <circle cx="82" cy="86" r="38" stroke="currentColor" stroke-width="1.1" opacity="0.72"/>
        <rect x="77" y="36" width="10" height="7" fill="currentColor" opacity="0.85"/>
        <circle cx="82" cy="61" r="6" stroke="currentColor" stroke-width="1.3"/>
        <text x="82" y="63.5" text-anchor="middle" fill="currentColor" font-size="7" font-family="monospace">A</text>
        <circle cx="62" cy="75" r="6" stroke="currentColor" stroke-width="1.3"/>
        <text x="62" y="77.5" text-anchor="middle" fill="currentColor" font-size="7" font-family="monospace">F</text>
        <circle cx="102" cy="75" r="6" stroke="currentColor" stroke-width="1.3"/>
        <text x="102" y="77.5" text-anchor="middle" fill="currentColor" font-size="7" font-family="monospace">B</text>
        <circle cx="62" cy="98" r="6" stroke="currentColor" stroke-width="1.3"/>
        <text x="62" y="100.5" text-anchor="middle" fill="currentColor" font-size="7" font-family="monospace">E</text>
        <circle cx="102" cy="98" r="6" stroke="currentColor" stroke-width="1.3"/>
        <text x="102" y="100.5" text-anchor="middle" fill="currentColor" font-size="7" font-family="monospace">C</text>
        <circle cx="82" cy="86" r="6" stroke="#F59E0B" stroke-width="1.6"/>
        <text x="82" y="88.5" text-anchor="middle" fill="#F59E0B" font-size="7" font-family="monospace">G</text>
        <circle cx="82" cy="111" r="6" stroke="currentColor" stroke-width="1.3"/>
        <text x="82" y="113.5" text-anchor="middle" fill="currentColor" font-size="7" font-family="monospace">D</text>
        <text x="154" y="46" fill="currentColor" font-size="7.5" font-family="monospace" opacity="0.75">SECTION A-A</text>
        <rect x="154" y="68" width="44" height="22" rx="2.5" stroke="currentColor" stroke-width="1.4"/>
        <circle cx="187" cy="79" r="3" stroke="#F59E0B" stroke-width="1.3"/>
        <line x1="198" y1="75" x2="238" y2="75" stroke="#F59E0B" stroke-width="1.8"/>
        <line x1="198" y1="83" x2="238" y2="83" stroke="#F59E0B" stroke-width="1.8"/>
        <rect x="218" y="71" width="24" height="16" rx="2" stroke="currentColor" stroke-width="1.2" opacity="0.8"/>
        <line x1="198" y1="100" x2="218" y2="100" stroke="#F59E0B" stroke-width="1"/>
        <line x1="198" y1="96" x2="198" y2="104" stroke="#F59E0B" stroke-width="1"/>
        <line x1="218" y1="96" x2="218" y2="104" stroke="#F59E0B" stroke-width="1"/>
        <text x="154" y="116" fill="#F59E0B" font-size="7" font-family="monospace">INSPECT / STRIP</text>
        <text x="154" y="132" fill="currentColor" font-size="7.5" font-family="monospace" opacity="0.85">${escapeHtml(swpmRef || "SWPM ATA 20")}</text>
      </svg>
    `;
  }

  function resolveImageSrc(fileName) {
    if (!fileName) return "";
    if (/^https?:\/\//i.test(fileName) || fileName.startsWith("./") || fileName.startsWith("../")) {
      return fileName;
    }
    return `./assets/gorseller/${fileName}`;
  }

  function getResolvedImages(tab, item) {
    if (!item) return [];
    const direct = Array.isArray(item.images) ? item.images : [];
    const profile = tab === "connectors" ? getSeriesProfile(item) : null;
    const inherited = Array.isArray(profile?.images) ? profile.images : [];

    // Reorder / prioritize exact body-style photo first for BACC63BP / BACC63BV / BACC63CB / CN0966 / CN0967 / MS3126
    const combined = [...direct];
    const seen = new Set(direct.map((i) => i.file));

    if (tab === "connectors" && item.connectorPn) {
      const pn = item.connectorPn.toUpperCase();
      let heroImg = null;
      if (/^(BACC63BP|CN0966)/.test(pn)) {
        heroImg = { file: "bacc63bp-cn0966-plug.png", caption: "BACC63BP / CN0966 Self-Locking Plug (Threaded Coupling)", scope: "series", seriesCode: "BACC63BP / CN0966" };
      } else if (/^(BACC63BV|CN0967)/.test(pn)) {
        heroImg = { file: "bacc63bv-cn0967-receptacle.png", caption: "BACC63BV / CN0967 Vibration-Resistant Receptacle", scope: "series", seriesCode: "BACC63BV / CN0967" };
      } else if (/^(BACC63CB|CN1020)/.test(pn)) {
        heroImg = { file: "bacc63cb-cn1020-plug.png", caption: "BACC63CB / CN1020 Bayonet Vibration-Proof Plug", scope: "series", seriesCode: "BACC63CB / CN1020" };
      } else if (/^MS3126/.test(pn)) {
        heroImg = { file: "ms3126-pt06se-plug.png", caption: "MS3126 / PT06SE Straight Plug Engineering Drawing", scope: "series", seriesCode: "MS3126" };
      }
      if (heroImg && !seen.has(heroImg.file)) {
        combined.unshift(heroImg);
        seen.add(heroImg.file);
      }
    }

    inherited.forEach((img) => {
      if (img?.file && !seen.has(img.file)) {
        combined.push(img);
        seen.add(img.file);
      }
    });
    // Part-specific photos first, then series references, then tooling / procedure images.
    const rank = (im) => (im.scope === "part" ? 0 : classifyImageCategory(im) === "series" ? 1 : 2);
    return combined.map((im, i) => [im, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([im]) => im);
  }

  function classifyImageCategory(img) {
    if (img?.scope === "part") return "part";
    if (img?.scope === "series") return "series";
    const f = String(img?.file || "").toLowerCase();
    if (/(m22520|k817|wa22|wa27|crimp|turret|positioner|amp-|burndy|ad1377|hx4|615708|615717|kth-|ktm-|-die\.)/.test(f)) {
      return "crimp";
    }
    if (/(m81969|st2220|1738894|m39029|strip|removal|extraction|megohmmeter|tracer|d436|bms13)/.test(f)) {
      return "removal";
    }
    // Untagged, non-tool images (SWPM cross-sections, procedure figures, older JSON) stay generic.
    return "connector";
  }

  function seriesNoticeHtml(img, item) {
    if (img?.scope !== "series") return "";
    const fam = img.seriesCode || "this connector family";
    return `<div class="series-ribbon" role="note"><strong>SERIES REFERENCE &mdash; ${escapeHtml(fam)}</strong><span>Not a photo of ${escapeHtml(item?.connectorPn || "this P/N")}. Shell size, insert arrangement, pin count and keying may differ &mdash; use the pin map and SWPM insert chart.</span></div>`;
  }

  function renderVisualPanel(tab, item) {
    if (tab === "wdm" && window.WdmExplorer) {
      window.WdmExplorer.renderVisual(
        el.blueprintStage,
        el.visualTitle,
        el.visualFooter,
        el.visualZoomBtn,
        el.visualCatTabs,
        el.visualThumbs
      );
      return;
    }
    if (!item) {
      el.visualTitle.textContent = "No Record Selected";
      el.visualZoomBtn.classList.add("hidden");
      el.visualCatTabs?.classList.add("hidden");
      el.visualThumbs.classList.add("hidden");
      el.blueprintStage.innerHTML = `
        <div class="blueprint-placeholder">
          ${renderBlueprintSvg("STANDBY", "ATA 20")}
          <p class="placeholder-desc">Select a connector, splice, or SWPM procedure on the left to inspect attached diagrams.</p>
        </div>
      `;
      el.visualFooter.innerHTML = `<p class="visual-path-hint">Local diagram folder: <code>app/assets/gorseller/</code> &amp; <code>context/kaynaklar/gorseller/</code></p>`;
      return;
    }

    const lookupTerm = getRecordLookupTerm(tab, item);
    const displayLabel = getRecordPrimaryLabel(tab, item);
    const allImages = getResolvedImages(tab, item);
    const swpmTag = item.sourceRef?.chapterSection || item.swpmRef || "ATA 20";

    const airframeLocText =
      tab === "connectors"
        ? item.location || ""
        : tab === "splices"
          ? `${item.torqueOrLimit || ""} ${item.title || ""}`
          : "";
    const hasAirframe = Boolean(
      airframeLocText && window.WdmExplorer?.parseAirframeLocation?.(airframeLocText)
    );
    const airframeOpts = hasAirframe
      ? {
          code: tab === "connectors" ? item.wdmRef || item.connectorPn : item.partNumber || displayLabel,
          locationText: airframeLocText,
          doc: item.sourceRef?.manual || "",
        }
      : null;

    el.visualTitle.textContent = displayLabel;

    // Build clean category tabs (All | This P/N | Series Ref | Reference | Crimp | Removal / BIN | Airframe)
    const catCounts = { part: 0, series: 0, connector: 0, crimp: 0, removal: 0 };
    allImages.forEach((im) => {
      catCounts[classifyImageCategory(im)] += 1;
    });
    const activeCatCount = Object.values(catCounts).filter((n) => n > 0).length;

    if (el.visualCatTabs) {
      const showTabs = allImages.length > 0 && (activeCatCount >= 2 || hasAirframe);
      if (showTabs) {
        if (state.activeImageCat === "airframe" && !hasAirframe) {
          state.activeImageCat = "all";
        } else if (state.activeImageCat !== "all" && state.activeImageCat !== "airframe" && catCounts[state.activeImageCat] === 0) {
          state.activeImageCat = "all";
        }
        const defs = [
          { key: "all", label: `All (${allImages.length})`, count: allImages.length },
          { key: "part", label: `This P/N (${catCounts.part})`, count: catCounts.part },
          { key: "series", label: `Series Ref (${catCounts.series})`, count: catCounts.series },
          { key: "connector", label: `Reference (${catCounts.connector})`, count: catCounts.connector },
          { key: "crimp", label: `Crimp (${catCounts.crimp})`, count: catCounts.crimp },
          { key: "removal", label: `Removal / BIN (${catCounts.removal})`, count: catCounts.removal },
        ].filter((d) => d.count > 0);
        if (hasAirframe) {
          defs.push({ key: "airframe", label: "Airframe", count: 1 });
        }
        el.visualCatTabs.classList.remove("hidden");
        el.visualCatTabs.innerHTML = defs
          .map(
            (d) =>
              `<button type="button" class="visual-cat-tab ${state.activeImageCat === d.key ? "active" : ""}" data-visual-cat="${d.key}">${d.label}</button>`
          )
          .join("");
      } else {
        state.activeImageCat = "all";
        el.visualCatTabs.classList.add("hidden");
        el.visualCatTabs.innerHTML = "";
      }
    }

    // Airframe Locator view: explicit Airframe tab (Connectors) OR automatic fallback when no local photo (Splices/TB/Grounds)
    if (hasAirframe && (state.activeImageCat === "airframe" || allImages.length === 0)) {
      if (
        window.WdmExplorer.renderExternalAirframeLocator(
          airframeOpts,
          el.blueprintStage,
          el.visualTitle,
          el.visualFooter,
          el.visualZoomBtn,
          el.visualThumbs
        )
      ) {
        return;
      }
    }

    const images =
      state.activeImageCat === "all"
        ? allImages
        : allImages.filter((im) => classifyImageCategory(im) === state.activeImageCat);

    if (images.length > 0) {
      const idx = Math.min(state.activeImageIndex, images.length - 1);
      const activeImg = images[idx];
      const primarySrc = resolveImageSrc(activeImg.file);
      const fallbackSrc = `../context/kaynaklar/gorseller/${activeImg.file}`;

      el.visualZoomBtn.classList.remove("hidden");
      el.visualZoomBtn.dataset.zoomSrc = primarySrc;
      el.visualZoomBtn.dataset.zoomCaption =
        (activeImg.scope === "series" ? `SERIES REFERENCE (${activeImg.seriesCode || "family"}) — not this exact P/N · ` : "") +
        (activeImg.caption || displayLabel);

      el.blueprintStage.innerHTML = `
        <img
          id="active-diagram-img"
          class="diagram-img"
          src="${escapeHtml(primarySrc)}"
          data-fallback="${escapeHtml(fallbackSrc)}"
          alt="${escapeHtml(activeImg.caption || displayLabel)}"
          title="Click to enlarge"
        />
        ${seriesNoticeHtml(activeImg, item)}
        <div class="diagram-caption-bar">${activeImg.scope === "part" ? `<span class="scope-tag scope-part">THIS P/N</span> ` : activeImg.scope === "series" ? `<span class="scope-tag scope-series">SERIES</span> ` : ""}${escapeHtml(activeImg.caption || displayLabel)} (${idx + 1}/${images.length})</div>
      `;

      const imgNode = document.getElementById("active-diagram-img");
      imgNode.addEventListener("error", () => {
        if (imgNode.dataset.triedFallback !== "1") {
          imgNode.dataset.triedFallback = "1";
          imgNode.src = fallbackSrc;
          el.visualZoomBtn.dataset.zoomSrc = fallbackSrc;
        } else {
          renderNoLocalImageState(lookupTerm, swpmTag, `Local file "${activeImg.file}" not found in assets/gorseller/.`);
        }
      });
      imgNode.addEventListener("click", () => {
        openLightbox(imgNode.src, el.visualZoomBtn.dataset.zoomCaption || activeImg.caption || displayLabel);
      });

      if (images.length > 1) {
        el.visualThumbs.classList.remove("hidden");
        el.visualThumbs.innerHTML = images
          .map(
            (img, i) => `
              <button type="button" class="thumb-btn ${i === idx ? "active" : ""}" data-thumb-idx="${i}" title="${escapeHtml(`${img.scope === "series" ? "[Series reference] " : img.scope === "part" ? "[This P/N] " : ""}${img.caption || `Diagram ${i + 1}`}`)}">
                <img src="${escapeHtml(resolveImageSrc(img.file))}" alt="" />
                ${img.scope === "series" ? `<span class="thumb-scope">SERIES</span>` : img.scope === "part" ? `<span class="thumb-scope thumb-scope-part">P/N</span>` : ""}
              </button>
            `
          )
          .join("");
      } else {
        el.visualThumbs.classList.add("hidden");
      }
    } else {
      el.visualZoomBtn.classList.add("hidden");
      el.visualThumbs.classList.add("hidden");
      renderNoLocalImageState(lookupTerm, swpmTag, "No local pin-out, SWPM cross-section, or tool diagram attached yet.");
    }

    const webQuery = lookupTerm && !lookupTerm.startsWith("[") ? lookupTerm : "Boeing 737 SWPM connector";
    el.visualFooter.innerHTML = `
      <div class="visual-actions">
        <a class="secondary-btn compact-btn" href="${buildDatasheetUrl(webQuery)}" target="_blank" rel="noopener noreferrer">
          Datasheet Search (Web) &#8599;
        </a>
        <a class="secondary-btn compact-btn" href="${buildImageSearchUrl(webQuery)}" target="_blank" rel="noopener noreferrer">
          Pin-Out / Photo (Web) &#8599;
        </a>
      </div>
      <p class="visual-path-hint">Drop local diagrams into <code>context/kaynaklar/gorseller/</code> (synced to <code>app/assets/gorseller/</code>).</p>
    `;
  }

  function renderNoLocalImageState(lookupTerm, swpmTag, message) {
    el.visualZoomBtn.classList.add("hidden");
    el.blueprintStage.innerHTML = `
      <div class="blueprint-placeholder">
        ${renderBlueprintSvg(lookupTerm, swpmTag)}
        <span class="placeholder-code">${escapeHtml(lookupTerm || "AWAITING SOURCE")}</span>
        <p class="placeholder-desc">${escapeHtml(message)}</p>
        <div class="blueprint-titleblock">
          <span>STATUS: <strong>AWAITING ASSET</strong></span>
          <span>SCALE: <strong>NTS</strong></span>
          <span>REF: <strong>${escapeHtml(swpmTag || "ATA 20")}</strong></span>
        </div>
      </div>
    `;
  }

  /* ========================================================================
     LIGHTBOX ZOOM MODAL
     ======================================================================== */
  function setLightboxZoom(scale) {
    el.lightboxImg.style.transform = `scale(${scale})`;
    if (el.lightboxZoomReadout) {
      el.lightboxZoomReadout.textContent = `${Math.round(Number(scale) * 100)}%`;
    }
    document.querySelectorAll("[data-zoom]").forEach((btn) => {
      btn.classList.toggle("active-zoom", Number(btn.dataset.zoom) === Number(scale));
    });
  }

  function openLightbox(src, caption) {
    el.lightboxImg.src = src;
    setLightboxZoom(1);
    el.lightboxCaption.textContent = caption || "Diagram Preview";
    el.lightboxModal.classList.remove("hidden");
  }

  function closeLightbox() {
    el.lightboxModal.classList.add("hidden");
  }

  /* ========================================================================
     RENDERING: SOURCES & DATABASE AUDIT
     ======================================================================== */
  function renderSourcesDashboard() {
    const isSourced = (r) => r.verified || !r.isTemplate;
    const connCount = (state.db.connectors || []).filter(isSourced).length;
    const spliceCount = (state.db.splicesAndTerminals || []).filter(isSourced).length;
    const procCount = (state.db.swpmProcedures || []).filter(isSourced).length;
    const decCount = (state.db.wireDecoders || []).filter(isSourced).length;
    const verifiedTotal = connCount + spliceCount + procCount + decCount;
    const sources = state.db.meta?.sourcesIndex || [];
    const mapped = state.db.meta?.stats?.swpmMappedConnectors || 0;

    el.countSources.textContent = String(sources.length);
    el.heroTelemetry.textContent = `${verifiedTotal.toLocaleString()} Source-Parsed 737 Records • ${mapped.toLocaleString()} SWPM-Linked Connectors • ${state.offlineReady ? "Offline Ready" : "Zero Hallucination Mode"}`;

    el.sourcesKpis.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-value">${connCount.toLocaleString()}</div>
        <div class="kpi-label">WDM Connector Records (Machine-Parsed)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-value">${mapped.toLocaleString()}</div>
        <div class="kpi-label">Auto-Linked to SWPM Ch. 20 Tooling</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-value">${spliceCount.toLocaleString()}</div>
        <div class="kpi-label">Splices, Grounds &amp; Terminal Strips (Machine-Parsed)</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-value">${(state.db.fleetEffectivity || []).length}</div>
        <div class="kpi-label">SunExpress 737NG / MAX Fleet Tails Indexed</div>
      </div>
    `;

    if (sources.length === 0) {
      el.sourcesList.innerHTML = `<p class="muted">${escapeHtml(state.db.meta?.dataPolicy || "")}</p>`;
    } else {
      el.sourcesList.innerHTML = `
        <p class="muted">${escapeHtml(state.db.meta?.dataPolicy || "")}</p>
        ${sources
          .map(
            (src) => `
              <div class="source-doc-item">
                <h4>${escapeHtml(src.docNumber ? `${src.docNumber} — ` : "")}${escapeHtml(src.fileName || src.title)}</h4>
                <p class="muted">
                  <strong>Layer:</strong> ${escapeHtml(src.layer || "primary-737")} &bull;
                  <strong>Rev:</strong> ${escapeHtml(src.revision || "—")} &bull;
                  <strong>Added:</strong> ${escapeHtml(src.addedDate || "—")}
                </p>
                ${src.scope ? `<p class="muted" style="margin-top:0.2rem;">${escapeHtml(src.scope)}</p>` : ""}
              </div>
            `
          )
          .join("")}
      `;
    }
  }

  /* ========================================================================
     MASTER RENDER ORCHESTRATION
     ======================================================================== */
  function renderActiveWorkspace() {
    if (!state.db) return;

    const connRecords = getFilteredRecords("connectors");
    const spliceRecords = getFilteredRecords("splices");
    const procRecords = getFilteredRecords("procedures");
    const decRecords = getFilteredRecords("decoder");

    el.countConnectors.textContent = connRecords.length.toLocaleString();
    el.countSplices.textContent = spliceRecords.length.toLocaleString();
    el.countProcedures.textContent = procRecords.length.toLocaleString();
    el.countDecoder.textContent = decRecords.length.toLocaleString();

    const totalMatches = connRecords.length + spliceRecords.length + procRecords.length + decRecords.length;
    const hasQuery = state.query.trim().length > 0;
    const hasWdmMatches = Boolean(window.WdmExplorer?.hasQueryMatches?.());

    if (hasQuery && totalMatches === 0 && state.activeTab !== "sources" && state.activeTab !== "wdm") {
      const q = state.query.trim();
      const wdmJumpBtn = hasWdmMatches
        ? `<button type="button" class="primary-btn" id="not-found-wdm-btn">View Matching WDM Explorer Records &rarr;</button>`
        : `<button type="button" class="primary-btn" id="not-found-wdm-btn">Search in WDM Explorer (Wires / TB / CB / Splice) &rarr;</button>`;
      el.globalNotFound.innerHTML = `
        <span class="badge badge-template">ZERO HALLUCINATION GUARD</span>
        <h2>Not found in registered SWPM sources</h2>
        <p>
          No verified Boeing 737NG/737MAX SWPM connector or tooling record matched <code>${escapeHtml(q)}</code>.
          Try WDM Explorer for Wire List, Terminal Blocks, Splices, Grounds, Circuit Breakers &amp; Disconnects, or check external datasheets below.
        </p>
        <div class="not-found-actions">
          ${wdmJumpBtn}
          <a class="secondary-btn" href="${buildDatasheetUrl(q)}" target="_blank" rel="noopener noreferrer">
            Search Datasheet on Web &#8599;
          </a>
          <button type="button" class="secondary-btn" id="not-found-reset-btn">Clear Search</button>
        </div>
      `;
      el.globalNotFound.classList.remove("hidden");
      el.splitWorkbench.classList.add("hidden");
      return;
    }

    el.globalNotFound.classList.add("hidden");
    el.splitWorkbench.classList.toggle("hidden", state.activeTab === "sources");

    const sets = {
      connectors: connRecords,
      splices: spliceRecords,
      procedures: procRecords,
      decoder: decRecords,
    };

    Object.entries(sets).forEach(([tabKey, list]) => {
      const current = state.selectedIds[tabKey];
      if (!list.some((r) => r.id === current)) {
        state.selectedIds[tabKey] = list[0]?.id || null;
      }
    });

    const activeConn = connRecords.find((r) => r.id === state.selectedIds.connectors) || null;
    const activeSplice = spliceRecords.find((r) => r.id === state.selectedIds.splices) || null;
    const activeProc = procRecords.find((r) => r.id === state.selectedIds.procedures) || null;
    const activeDec = decRecords.find((r) => r.id === state.selectedIds.decoder) || null;

    renderMatchSelector(el.connectorsSelector, "connectors", connRecords, activeConn?.id);
    renderConnectorDetail(activeConn);

    renderMatchSelector(el.splicesSelector, "splices", spliceRecords, activeSplice?.id);
    renderSpliceDetail(activeSplice);

    renderMatchSelector(el.proceduresSelector, "procedures", procRecords, activeProc?.id);
    renderProcedureDetail(activeProc);

    renderDecoderDetail(activeDec);

    const activeByTab = {
      connectors: activeConn,
      splices: activeSplice,
      procedures: activeProc,
      decoder: activeDec,
    };

    if (state.activeTab === "wdm" && window.WdmExplorer) {
      window.WdmExplorer.onTabActive();
      renderVisualPanel("wdm", null);
    } else if (state.activeTab !== "sources") {
      renderVisualPanel(state.activeTab, activeByTab[state.activeTab]);
    }
  }

  function switchTab(tab) {
    state.activeTab = tab;
    state.activeImageIndex = 0;
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.toggle("active", panel.id === `panel-${tab}`);
    });
    renderActiveWorkspace();
  }

  function renderAll() {
    if (!state.db) return;
    buildSearchIndex();
    if (state.db.meta?.disclaimer) {
      el.disclaimerText.textContent = state.db.meta.disclaimer;
    }
    el.footerMeta.textContent = `Schema v${state.db.meta?.schemaVersion || "1.1.0"} • Updated ${state.db.meta?.lastUpdated || "—"} • Static Offline & GitHub Pages Ready`;

    // Update Wire Decoder header badge if verified rules are loaded
    const decoderBadge = document.querySelector("#panel-decoder .decoder-input-header .badge");
    if (decoderBadge && (state.db.fleetEffectivity || []).length > 0) {
      decoderBadge.className = "badge badge-verified";
      decoderBadge.textContent = `VERIFIED (${state.db.fleetEffectivity.length} TAILS)`;
      el.wireCodeInput.placeholder = "Enter Tail Reg (e.g. TC-SMK, TC-SNV) or Effectivity Var No (e.g. 1K311, YC055)...";
    }

    renderQuickChips();
    renderSourcesDashboard();
    renderActiveWorkspace();
  }

  /* ========================================================================
     EVENT BINDINGS
     ======================================================================== */
  function bindEvents() {
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    document.querySelectorAll("[data-aircraft]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.aircraftFilter = btn.dataset.aircraft;
        document.querySelectorAll("[data-aircraft]").forEach((b) => b.classList.toggle("active", b === btn));
        renderActiveWorkspace();
        renderAutocomplete();
        window.WdmExplorer?.onAircraftFilterChange?.();
      });
    });

    document.querySelectorAll("[data-layer]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.layerFilter = btn.dataset.layer;
        document.querySelectorAll("[data-layer]").forEach((b) => b.classList.toggle("active", b === btn));
        renderActiveWorkspace();
        renderAutocomplete();
      });
    });

    el.heroInput.addEventListener("input", (e) => {
      state.query = e.target.value;
      el.heroClearBtn.classList.toggle("hidden", state.query.length === 0);
      state.acHighlightIndex = -1;
      renderAutocomplete();
      renderActiveWorkspace();
      window.WdmExplorer?.onQueryChange?.(state.query);
    });

    el.heroInput.addEventListener("keydown", (e) => {
      const items = Array.from(el.autocompleteList.querySelectorAll("[data-ac-id]"));
      if (e.key === "ArrowDown" && items.length > 0) {
        e.preventDefault();
        state.acHighlightIndex = (state.acHighlightIndex + 1) % items.length;
        renderAutocomplete();
      } else if (e.key === "ArrowUp" && items.length > 0) {
        e.preventDefault();
        state.acHighlightIndex = (state.acHighlightIndex - 1 + items.length) % items.length;
        renderAutocomplete();
      } else if (e.key === "Enter") {
        if (state.acHighlightIndex >= 0 && items[state.acHighlightIndex]) {
          e.preventDefault();
          items[state.acHighlightIndex].click();
        } else if (state.query.trim()) {
          saveRecent(state.query);
          el.autocompleteList.classList.add("hidden");
        }
      } else if (e.key === "Escape") {
        el.autocompleteList.classList.add("hidden");
      }
    });

    el.heroClearBtn.addEventListener("click", () => {
      state.query = "";
      el.heroInput.value = "";
      el.heroClearBtn.classList.add("hidden");
      el.autocompleteList.classList.add("hidden");
      renderActiveWorkspace();
      window.WdmExplorer?.onQueryChange?.("");
      el.heroInput.focus();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "/" && document.activeElement !== el.heroInput && document.activeElement !== el.wireCodeInput) {
        e.preventDefault();
        el.heroInput.focus();
        el.heroInput.select();
      } else if (e.key === "Escape") {
        closeLightbox();
        closeDiagramModal();
        el.autocompleteList.classList.add("hidden");
      }
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".hero-search-wrap")) {
        el.autocompleteList.classList.add("hidden");
      }
    });

    el.ewisToggle.addEventListener("change", (e) => {
      state.ewisOnly = e.target.checked;
      renderActiveWorkspace();
    });

    el.templatesToggle.addEventListener("change", (e) => {
      state.showTemplates = e.target.checked;
      renderActiveWorkspace();
    });

    // Live Fleet Effectivity & Wire Code Inspector
    el.wireCodeInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        el.wireDecodeBtn.click();
      }
    });

    el.wireDecodeBtn.addEventListener("click", () => {
      const code = el.wireCodeInput.value.trim();
      if (!code) {
        el.wireDecodeOutput.classList.add("hidden");
        return;
      }
      const q = code.toLowerCase();
      const fleetHits = (state.db.fleetEffectivity || []).filter(
        (f) =>
          f.tailReg.toLowerCase().includes(q) ||
          f.varNo.toLowerCase().includes(q) ||
          f.serial.toLowerCase().includes(q) ||
          f.lineNo.toLowerCase().includes(q)
      );

      if (fleetHits.length > 0) {
        el.wireDecodeOutput.style.background = "var(--emerald-soft)";
        el.wireDecodeOutput.style.borderColor = "var(--emerald-border)";
        el.wireDecodeOutput.innerHTML = `
          <strong>Verified SunExpress Fleet Match (${fleetHits.length}):</strong>
          <div style="margin-top:0.45rem;display:flex;flex-direction:column;gap:0.3rem;">
            ${fleetHits
              .slice(0, 8)
              .map(
                (f) => `
                  <div>
                    <span class="mono-val">${escapeHtml(f.tailReg)}</span> &harr;
                    Effectivity <span class="mono-val">${escapeHtml(f.varNo)}</span> &bull;
                    ${escapeHtml(f.model)} (${escapeHtml(f.aircraft)}) &bull;
                    MSN ${escapeHtml(f.serial)} / Line ${escapeHtml(f.lineNo)} &bull;
                    WDM <code>${escapeHtml(f.doc)}</code>
                  </div>
                `
              )
              .join("")}
          </div>
        `;
      } else {
        el.wireDecodeOutput.style.background = "var(--amber-soft)";
        el.wireDecodeOutput.style.borderColor = "var(--amber-border)";
        el.wireDecodeOutput.innerHTML = `
          <strong>Not found in registered SWPM/WDM Front Matter sources:</strong>
          No SunExpress tail registration, effectivity variable number, or verified wire rule matched <code>${escapeHtml(code)}</code>.
        `;
      }
      el.wireDecodeOutput.classList.remove("hidden");
    });

    el.visualZoomBtn.addEventListener("click", () => {
      if (el.visualZoomBtn.dataset.zoomSrc) {
        openLightbox(el.visualZoomBtn.dataset.zoomSrc, el.visualZoomBtn.dataset.zoomCaption);
      }
    });

    el.lightboxClose.addEventListener("click", closeLightbox);
    el.lightboxModal.addEventListener("click", (e) => {
      if (e.target === el.lightboxModal || e.target.id === "lightbox-canvas") {
        closeLightbox();
      }
    });

    document.querySelectorAll("[data-zoom]").forEach((btn) => {
      btn.addEventListener("click", () => setLightboxZoom(btn.dataset.zoom));
    });

    document.addEventListener("click", (e) => {
      const toolCardBtn = e.target.closest("[data-tool-card]");
      if (toolCardBtn) {
        const file = toolCardBtn.dataset.toolCard;
        const caption = toolCardBtn.dataset.toolCaption || file;
        openLightbox(resolveImageSrc(file), caption);
        return;
      }

      const diagBtn = e.target.closest("[data-diagram-code]");
      if (diagBtn) {
        openDiagramModal(diagBtn.dataset.diagramCode, diagBtn.dataset.diagramEquip || "");
        return;
      }

      const schToggle = e.target.closest("[data-schematic-toggle]");
      if (schToggle) {
        const card = schToggle.closest(".schematic-locator-card");
        if (card) {
          const hiddenRows = card.querySelectorAll(".schematic-ref-row.is-extra");
          const expanded = schToggle.dataset.expanded === "1";
          hiddenRows.forEach((r) => r.classList.toggle("hidden", expanded));
          schToggle.dataset.expanded = expanded ? "0" : "1";
          schToggle.textContent = expanded ? schToggle.dataset.labelMore : "Show fewer";
        }
        return;
      }

      if (e.target.closest("#diag-modal-close") || e.target === el.diagramModal) {
        closeDiagramModal();
        return;
      }

      const copyBtn = e.target.closest("[data-copy]");
      if (copyBtn) {
        copyText(copyBtn.dataset.copy, copyBtn);
        return;
      }

      const acItem = e.target.closest("[data-ac-id]");
      if (acItem) {
        const tab = acItem.dataset.acTab;
        const id = acItem.dataset.acId;
        if (state.query.trim()) saveRecent(state.query);
        if (tab === "wdm" && window.WdmExplorer) {
          el.autocompleteList.classList.add("hidden");
          switchTab("wdm");
          window.WdmExplorer.selectFromUnifiedSearch(id);
          return;
        }
        state.selectedIds[tab] = id;
        state.activeImageIndex = 0;
        state.activeImageCat = "all";
        el.autocompleteList.classList.add("hidden");
        switchTab(tab);
        return;
      }

      const selBtn = e.target.closest("[data-select-id]");
      if (selBtn) {
        state.selectedIds[selBtn.dataset.selectTab] = selBtn.dataset.selectId;
        state.activeImageIndex = 0;
        state.activeImageCat = "all";
        renderActiveWorkspace();
        return;
      }

      const visualCatBtn = e.target.closest("[data-visual-cat]");
      if (visualCatBtn) {
        state.activeImageCat = visualCatBtn.dataset.visualCat || "all";
        state.activeImageIndex = 0;
        renderActiveWorkspace();
        return;
      }

      const favBtn = e.target.closest("[data-fav-id]");
      if (favBtn) {
        toggleFavorite(favBtn.dataset.favId, favBtn.dataset.favLabel, favBtn.dataset.favTab);
        return;
      }

      const jumpBtn = e.target.closest("[data-jump-id]");
      if (jumpBtn) {
        state.query = "";
        el.heroInput.value = "";
        el.heroClearBtn.classList.add("hidden");
        state.selectedIds[jumpBtn.dataset.jumpTab] = jumpBtn.dataset.jumpId;
        switchTab(jumpBtn.dataset.jumpTab);
        return;
      }

      const recentBtn = e.target.closest("[data-recent-term]");
      if (recentBtn) {
        state.query = recentBtn.dataset.recentTerm;
        el.heroInput.value = state.query;
        el.heroClearBtn.classList.remove("hidden");
        renderActiveWorkspace();
        return;
      }

      const thumbBtn = e.target.closest("[data-thumb-idx]");
      if (thumbBtn) {
        state.activeImageIndex = Number(thumbBtn.dataset.thumbIdx) || 0;
        renderActiveWorkspace();
        return;
      }

      if (e.target.closest("#not-found-wdm-btn")) {
        switchTab("wdm");
        window.WdmExplorer?.onQueryChange?.(state.query);
        return;
      }

      if (e.target.closest("#not-found-reset-btn")) {
        state.query = "";
        el.heroInput.value = "";
        el.heroClearBtn.classList.add("hidden");
        renderActiveWorkspace();
        el.heroInput.focus();
      }
    });

    el.jsonFileInput.addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          setDatabase(JSON.parse(String(reader.result)));
          el.dataNotice.classList.add("hidden");
          renderAll();
          showToast(`Loaded database: ${file.name}`);
        } catch {
          showToast("Invalid JSON file");
        }
      };
      reader.readAsText(file);
    });
  }

  /* ========================================================================
     SECURE INDEXEDDB OFFLINE CACHE (USER-SCOPED, WIPED ON SIGN OUT)
     ======================================================================== */
  function openSecureCacheDb() {
    if (!("indexedDB" in window)) return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const idb = req.result;
          if (!idb.objectStoreNames.contains("core")) idb.createObjectStore("core");
          if (!idb.objectStoreNames.contains("buckets")) idb.createObjectStore("buckets");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function idbGet(storeName, key) {
    const idb = await openSecureCacheDb();
    if (!idb) return null;
    return new Promise((resolve) => {
      try {
        const tx = idb.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  async function idbPut(storeName, key, value) {
    const idb = await openSecureCacheDb();
    if (!idb) return;
    return new Promise((resolve) => {
      try {
        const tx = idb.transaction(storeName, "readwrite");
        tx.objectStore(storeName).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  async function clearBucketCache() {
    const idb = await openSecureCacheDb();
    if (!idb) return;
    return new Promise((resolve) => {
      try {
        const tx = idb.transaction(["buckets"], "readwrite");
        tx.objectStore("buckets").clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  function getDbVersionTag(db) {
    const m = db?.meta || {};
    const diagCount = Object.keys(db?.diagramIndex?.diagrams || {}).length;
    return `${m.lastUpdated || "0"}:${m.stats?.totalConnectors || (db?.connectors?.length || 0)}:${diagCount}`;
  }

  async function clearSecureCache() {
    const idb = await openSecureCacheDb();
    if (!idb) return;
    return new Promise((resolve) => {
      try {
        const tx = idb.transaction(["core", "buckets"], "readwrite");
        tx.objectStore("core").clear();
        tx.objectStore("buckets").clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  /* ========================================================================
     SUPABASE AUTH & POSTGRESQL DATA LOADER
     ======================================================================== */
  function initSupabaseClient() {
    if (supabaseClient) return supabaseClient;
    if (window.supabase && typeof window.supabase.createClient === "function") {
      supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: false,
        },
      });
    }
    return supabaseClient;
  }

  function showAuthGate(message) {
    if (!el.authGate) return;
    el.authGate.classList.remove("hidden");
    el.authUserBar?.classList.add("hidden");
    if (message && el.authErrorMsg) {
      el.authErrorMsg.textContent = message;
      el.authErrorMsg.classList.remove("hidden");
    } else if (el.authErrorMsg) {
      el.authErrorMsg.classList.add("hidden");
    }
  }

  function hideAuthGate(user) {
    el.authGate?.classList.add("hidden");
    if (user && el.authUserBar && el.authUserEmail) {
      el.authUserEmail.textContent = user.email || "Authorized User";
      el.authUserBar.classList.remove("hidden");
    }
  }

  async function fetchAllPages(table, columns, orderCol, pageSize = 1000) {
    const sb = initSupabaseClient();
    // First page with exact count
    const first = await sb
      .from(table)
      .select(columns, { count: "exact" })
      .order(orderCol, { ascending: true })
      .range(0, pageSize - 1);
    if (first.error) throw first.error;
    const rows = Array.isArray(first.data) ? [...first.data] : [];
    const total = typeof first.count === "number" ? first.count : rows.length;
    if (total <= rows.length) return rows;

    const offsets = [];
    for (let from = pageSize; from < total; from += pageSize) {
      offsets.push([from, Math.min(from + pageSize - 1, total - 1)]);
    }

    // Fetch remaining pages in parallel batches of 5 (fast over HTTP/2 without flooding)
    for (let i = 0; i < offsets.length; i += 5) {
      const slice = offsets.slice(i, i + 5);
      const results = await Promise.all(
        slice.map(([from, to]) =>
          sb.from(table).select(columns).order(orderCol, { ascending: true }).range(from, to)
        )
      );
      for (const r of results) {
        if (r.error) throw r.error;
        if (Array.isArray(r.data)) rows.push(...r.data);
      }
    }
    return rows;
  }

  async function fetchCoreFromSupabase() {
    const sb = initSupabaseClient();
    const [metaRes, diagRes, swpmRes, fleetRes, procRes, decRes, splicesRows, connRows] = await Promise.all([
      sb.from("app_meta").select("payload").eq("key", "main").maybeSingle(),
      sb.from("app_meta").select("payload").eq("key", "diagram_index").maybeSingle(),
      sb.from("swpm_series").select("series_key,payload"),
      sb.from("fleet_effectivity").select("payload").order("id", { ascending: true }),
      sb.from("swpm_procedures").select("payload").order("id", { ascending: true }),
      sb.from("wire_decoders").select("payload").order("id", { ascending: true }),
      fetchAllPages("splices_terminals", "payload", "id", 1000),
      fetchAllPages("connectors", "id,bucket,summary", "id", 1000),
    ]);

    if (metaRes.error) throw metaRes.error;
    if (swpmRes.error) throw swpmRes.error;
    if (fleetRes.error) throw fleetRes.error;
    if (procRes.error) throw procRes.error;
    if (decRes.error) throw decRes.error;

    const swpmSeriesMap = {};
    (swpmRes.data || []).forEach((r) => {
      if (r.series_key && r.payload) swpmSeriesMap[r.series_key] = r.payload;
    });

    const bucketSet = new Set();
    const connectors = (connRows || []).map((r) => {
      const obj = Object.assign({}, r.summary || {});
      obj.id = obj.id || r.id;
      obj.b = r.bucket;
      bucketSet.add(r.bucket);
      return obj;
    });

    const connectorChunks = {};
    Array.from(bucketSet)
      .sort((a, b) => a - b)
      .forEach((b) => {
        connectorChunks[String(b)] = `supabase:${b}`;
      });

    return {
      meta: metaRes.data?.payload || { appName: "B737NG / 737MAX Wiring & SWPM Reference" },
      diagramIndex: diagRes?.data?.payload || null,
      swpmSeriesMap,
      fleetEffectivity: (fleetRes.data || []).map((r) => r.payload),
      splicesAndTerminals: (splicesRows || []).map((r) => r.payload),
      swpmProcedures: (procRes.data || []).map((r) => r.payload),
      wireDecoders: (decRes.data || []).map((r) => r.payload),
      connectors,
      connectorChunks,
      _backend: "supabase",
    };
  }

  /* ========================================================================
     DATABASE INITIALIZATION
     ======================================================================== */
  // Full single-file bundle: only for file:// (fetch is blocked there) or as a last resort.
  function loadOfflineBundle() {
    if (window.__WIRING_DB_OFFLINE__) return Promise.resolve(window.__WIRING_DB_OFFLINE__);
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = OFFLINE_BUNDLE_PATH;
      s.onload = () => (window.__WIRING_DB_OFFLINE__ ? resolve(window.__WIRING_DB_OFFLINE__) : reject(new Error("empty bundle")));
      s.onerror = () => reject(new Error("bundle load failed"));
      document.head.appendChild(s);
    });
  }

  async function loadAuthenticatedSupabaseData(user, forceRefresh = false) {
    state.authUser = user;
    state.dataSourceMode = "supabase";
    hideAuthGate(user);

    const cacheKey = `core:${user.id}`;
    let loadedFromCache = false;
    let prevVersionTag = null;

    if (!forceRefresh) {
      const cachedCore = await idbGet("core", cacheKey);
      if (cachedCore && Array.isArray(cachedCore.connectors) && cachedCore.connectors.length > 0) {
        prevVersionTag = getDbVersionTag(cachedCore);
        setDatabase(cachedCore);
        el.dataNotice.classList.add("hidden");
        renderAll();
        window.WdmExplorer?.onAuthReady?.();
        loadedFromCache = true;
      }
    }

    if (!navigator.onLine) {
      if (!loadedFromCache) {
        el.dataNotice.textContent =
          "Offline mode: Sign in once while connected to Wi-Fi / mobile data so the 737 database caches on this device.";
        el.dataNotice.classList.remove("hidden");
      } else {
        state.offlineReady = true;
        renderSourcesDashboard();
      }
      return;
    }

    if (!loadedFromCache) {
      el.dataNotice.textContent = "Loading encrypted 737 wiring database from Supabase...";
      el.dataNotice.classList.remove("hidden");
    }

    try {
      const freshDb = await fetchCoreFromSupabase();
      if (!freshDb.connectors || freshDb.connectors.length === 0) {
        el.dataNotice.textContent =
          "Signed in to Supabase, but tables are currently empty. Run supabase-yukle.bat on your PC to upload the 737 dataset.";
        el.dataNotice.classList.remove("hidden");
        return;
      }
      const newVersionTag = getDbVersionTag(freshDb);
      if (forceRefresh || (prevVersionTag && prevVersionTag !== newVersionTag)) {
        await clearBucketCache();
      }
      await idbPut("core", cacheKey, freshDb);
      setDatabase(freshDb);
      el.dataNotice.classList.add("hidden");
      renderAll();
      window.WdmExplorer?.onAuthReady?.();
      if (forceRefresh) showToast("Synced latest 737 DB & cleared stale detail cache");
      scheduleOfflineWarmup();
    } catch (err) {
      if (!loadedFromCache) {
        const msg = err?.message || "Database request failed";
        if (/jwt|unauthorized|permission|401|403/i.test(msg)) {
          showAuthGate("Session expired or unauthorized. Please sign in again.");
        } else {
          el.dataNotice.textContent = `Could not load Supabase database (${msg}). Check connection or try Sync.`;
          el.dataNotice.classList.remove("hidden");
        }
      }
    }
  }

  async function loadDatabase() {
    // 1. Local file:// desktop mode — keep working offline without web login
    if (location.protocol === "file:") {
      state.dataSourceMode = "local";
      try {
        setDatabase(await loadOfflineBundle());
        el.dataNotice.classList.add("hidden");
        renderAll();
      } catch {
        el.dataNotice.textContent = "Could not load local wiring-db.offline.js bundle.";
        el.dataNotice.classList.remove("hidden");
      }
      return;
    }

    // 2. Localhost / 127.0.0.1 portable work-PC server — load local core.json directly if present
    if (location.hostname === "127.0.0.1" || location.hostname === "localhost") {
      try {
        const res = await fetch(CORE_PATH);
        if (res.ok) {
          state.dataSourceMode = "local";
          setDatabase(await res.json());
          el.dataNotice.classList.add("hidden");
          renderAll();
          loadLocalDiagramIndex();
          scheduleOfflineWarmup();
          return;
        }
      } catch {
        /* fall through to Supabase Auth */
      }
    }

    // 3. HTTPS / GitHub Pages / Android PWA mode — strictly gated by Supabase Auth + RLS
    const sb = initSupabaseClient();
    if (sb) {
      try {
        const { data } = await sb.auth.getSession();
        if (data?.session?.user) {
          await loadAuthenticatedSupabaseData(data.session.user, false);
          return;
        }
      } catch {
        /* fall through to auth gate */
      }
      showAuthGate("");
      return;
    }

    showAuthGate("Offline: Unable to reach authentication service. Reconnect once to sign in.");
  }

  function bindAuthEvents() {
    if (el.authLoginForm) {
      el.authLoginForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const sb = initSupabaseClient();
        if (!sb) {
          showAuthGate("Supabase client not loaded. Check internet connection and refresh.");
          return;
        }
        const email = (el.authEmailInput?.value || "").trim();
        const password = el.authPasswordInput?.value || "";
        if (!email || !password) return;

        el.authSubmitBtn.disabled = true;
        el.authSubmitBtn.textContent = "Signing in...";
        el.authErrorMsg?.classList.add("hidden");

        try {
          const { data, error } = await sb.auth.signInWithPassword({ email, password });
          if (error) throw error;
          if (!data?.user) throw new Error("No user session returned");
          if (el.authPasswordInput) el.authPasswordInput.value = "";
          await loadAuthenticatedSupabaseData(data.user, true);
        } catch (err) {
          showAuthGate(err?.message || "Invalid email or password.");
        } finally {
          el.authSubmitBtn.disabled = false;
          el.authSubmitBtn.textContent = "Sign In & Load Database";
        }
      });
    }

    if (el.authSyncBtn) {
      el.authSyncBtn.addEventListener("click", async () => {
        if (!state.authUser) return;
        el.authSyncBtn.disabled = true;
        el.authSyncBtn.textContent = "Syncing...";
        try {
          await loadAuthenticatedSupabaseData(state.authUser, true);
        } finally {
          el.authSyncBtn.disabled = false;
          el.authSyncBtn.textContent = "Sync";
        }
      });
    }

    if (el.authSignoutBtn) {
      el.authSignoutBtn.addEventListener("click", async () => {
        const sb = initSupabaseClient();
        try {
          if (sb) await sb.auth.signOut();
        } catch {
          /* ignore network signout failure */
        }
        await clearSecureCache();
        state.authUser = null;
        state.db = null;
        state.connById = new Map();
        chunkPromises.clear();
        el.connectorsDetail.innerHTML = "";
        el.splicesDetail.innerHTML = "";
        el.proceduresDetail.innerHTML = "";
        showAuthGate("");
        showToast("Signed out & cleared device cache");
      });
    }

    const closePwdModal = () => {
      el.pwdModal?.classList.add("hidden");
      if (el.pwdNewInput) el.pwdNewInput.value = "";
      if (el.pwdConfirmInput) el.pwdConfirmInput.value = "";
      el.pwdErrorMsg?.classList.add("hidden");
    };

    if (el.authPwdBtn) {
      el.authPwdBtn.addEventListener("click", () => {
        if (!el.pwdModal) return;
        el.pwdErrorMsg?.classList.add("hidden");
        el.pwdModal.classList.remove("hidden");
        el.pwdNewInput?.focus();
      });
    }

    el.pwdCancelBtn?.addEventListener("click", closePwdModal);
    el.pwdModal?.addEventListener("click", (e) => {
      if (e.target === el.pwdModal) closePwdModal();
    });

    if (el.pwdChangeForm) {
      el.pwdChangeForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const showPwdErr = (msg) => {
          if (!el.pwdErrorMsg) return;
          el.pwdErrorMsg.textContent = msg;
          el.pwdErrorMsg.classList.remove("hidden");
        };

        if (!navigator.onLine) {
          showPwdErr("Offline mode: Reconnect to internet to change your password.");
          return;
        }
        const p1 = el.pwdNewInput?.value || "";
        const p2 = el.pwdConfirmInput?.value || "";
        if (p1.length < 6) {
          showPwdErr("Password must be at least 6 characters.");
          return;
        }
        if (p1 !== p2) {
          showPwdErr("Passwords do not match.");
          return;
        }

        const sb = initSupabaseClient();
        if (!sb) {
          showPwdErr("Authentication client unavailable.");
          return;
        }

        el.pwdSubmitBtn.disabled = true;
        el.pwdSubmitBtn.textContent = "Updating...";
        el.pwdErrorMsg?.classList.add("hidden");
        try {
          const { error } = await sb.auth.updateUser({ password: p1 });
          if (error) throw error;
          closePwdModal();
          showToast("Password updated successfully");
        } catch (err) {
          showPwdErr(err?.message || "Failed to update password.");
        } finally {
          el.pwdSubmitBtn.disabled = false;
          el.pwdSubmitBtn.textContent = "Update Password";
        }
      });
    }
  }

  /* ========================================================================
     TOOLING HANGAR CARD QUICK-PREVIEW MAP (P/N-Stamped DMC Cards)
     ======================================================================== */
  const TOOL_CARD_ENTRIES = [
    { re: /\b(M81969\/19-06|M81969\/19-07|ST2220-3-13)\b/i, label: "M81969/19-06 (Sz 20)", file: "M81969-19-06_1.png", cap: "M81969/19-06 / ST2220-3-13 (DMC DRK20B / DRK56-20A) — Size 20 Front Release" },
    { re: /\b(M81969\/19-01|M81969\/19-08|ST2220-3-14)\b/i, label: "M81969/19-01 (Sz 16)", file: "M81969-19-01_1.png", cap: "M81969/19-01 / ST2220-3-14 (DMC DRK16B / DRK56-16A) — Size 16 Front Release" },
    { re: /\b(M81969\/19-02|M81969\/19-09|ST2220-3-15)\b/i, label: "M81969/19-02 (Sz 12)", file: "M81969-19-02_1.png", cap: "M81969/19-02 / ST2220-3-15 (DMC DRK12B / DRK56-12A) — Size 12 Front Release" },
    { re: /\bM81969\/14-01\b/i, label: "M81969/14-01 (22D)", file: "M81969-14-01_1.png", cap: "M81969/14-01 — Size 22D Rear Release Plastic (Green/White)" },
    { re: /\bM81969\/14-02\b/i, label: "M81969/14-02 (20)", file: "M81969-14-02_1.png", cap: "M81969/14-02 — Size 20 Rear Release Plastic (Red/White)" },
    { re: /\bM81969\/14-03\b/i, label: "M81969/14-03 (16)", file: "M81969-14-03_1.png", cap: "M81969/14-03 — Size 16 Rear Release Plastic (Blue/White)" },
    { re: /\bM81969\/14-04\b/i, label: "M81969/14-04 (12)", file: "M81969-14-04_1.png", cap: "M81969/14-04 — Size 12 Rear Release Plastic (Yellow/White)" },
    { re: /\bM81969\/14-11\b/i, label: "M81969/14-11 (20)", file: "M81969-14-11_1.png", cap: "M81969/14-11 — Size 20 MIL-C-83723 Rear Release Plastic (Red/White)" },
    { re: /\bM81969\/8-01\b/i, label: "M81969/8-01 (DAK95)", file: "M81969-8-01_1.png", cap: "M81969/8-01 (DMC DAK95-22MB) — Size 22D Metal Insertion Tweezer" },
    { re: /\bM81969\/8-02\b|\/-02\b/i, label: "M81969/8-02 (DRK95)", file: "M81969-8-02_1.png", cap: "M81969/8-02 (DMC DRK95-22MB) — Size 22D Metal Removal Tweezer" },
    { re: /\bM81969\/8-07\b/i, label: "M81969/8-07 (DAK95)", file: "M81969-8-07_1.png", cap: "M81969/8-07 (DMC DAK95-16B) — Size 16 Metal Insertion Tweezer" },
    { re: /\bM81969\/8-08\b|\/-08\b/i, label: "M81969/8-08 (DRK95)", file: "M81969-8-08_1.png", cap: "M81969/8-08 (DMC DRK95-16B) — Size 16 Metal Removal Tweezer" },
    { re: /\bM22520\/1-01\b/i, label: "M22520/1-01 (AF8)", file: "M22520-1-01_1.png", cap: "M22520/1-01 (DMC AF8) — Standard Adjustable Crimp Tool (12–26 AWG)" },
    { re: /\bM22520\/2-01\b/i, label: "M22520/2-01 (AFM8)", file: "M22520-2-01_1.png", cap: "M22520/2-01 (DMC AFM8) — Miniature Adjustable Crimp Tool (20–32 AWG)" },
    { re: /\bM22520\/1-02\b/i, label: "M22520/1-02 (TH1A)", file: "M22520-1-02_1.png", cap: "M22520/1-02 (DMC TH1A) — Color-Coded Turret Head" },
    { re: /\bM22520\/1-04\b/i, label: "M22520/1-04 (TH163)", file: "M22520-1-04_1.png", cap: "M22520/1-04 (DMC TH163) — Color-Coded Turret Head" },
    { re: /\bM22520\/2-02\b/i, label: "M22520/2-02 (K1S)", file: "M22520-2-02_1.png", cap: "M22520/2-02 (DMC K1S) — Bayonet Positioner" },
    { re: /\bM22520\/2-06\b/i, label: "M22520/2-06 (K41)", file: "M22520-2-06_1.png", cap: "M22520/2-06 (DMC K41) — Size 22D Socket Positioner" },
    { re: /\bM22520\/2-09\b/i, label: "M22520/2-09 (K42)", file: "M22520-2-09_1.png", cap: "M22520/2-09 (DMC K42) — Size 22D Pin Positioner" },
    { re: /\bM22520\/3-1\b|\bG125\b/i, label: "M22520/3-1 (G125)", file: "M22520-3-1_1.png", cap: "M22520/3-1 (DMC G125) — GO / NO-GO Inspection Gage" },
    { re: /\bM22520\/5-01\b|\bHX4\b/i, label: "M22520/5-01 (HX4)", file: "M22520-5-01_1.png", cap: "M22520/5-01 (DMC HX4) — Open-Frame Hex / Coax Crimp Tool" },
    { re: /\bK817-1(?:1)?\b/i, label: "K817-1 / -11", file: "K817-1_1.png", cap: "DMC K817-1 / K817-11 — MTC100 / MTCPQ Positioner" },
    { re: /\bWA22\b/i, label: "WA22", file: "WA22_1.png", cap: "DMC WA22 — Pneumatic Bench Crimp Tool" },
    { re: /\bWA27F\b/i, label: "WA27F", file: "WA27F_1.png", cap: "DMC WA27F — Pneumatic Bench Crimp Tool" },
    { re: /\bTG-70\b/i, label: "TG-70", file: "TG-70_1.png", cap: "TG-70 — Connector Strap Wrench" },
    { re: /\b1738894-1\b/i, label: "1738894-1 (ARINC)", file: "1738894-1_1.png", cap: "TE / AMP 1738894-1 — ARINC 600 Contact Insertion / Removal Tool" },
  ];

  function renderToolCardChips(rawText) {
    const s = String(rawText || "");
    if (!s) return "";
    const hits = [];
    const seen = new Set();
    for (const ent of TOOL_CARD_ENTRIES) {
      if (ent.re.test(s) && !seen.has(ent.file)) {
        seen.add(ent.file);
        hits.push(ent);
      }
    }
    if (hits.length === 0) return "";
    return `<div class="tool-card-chips">${hits
      .map(
        (h) =>
          `<button type="button" class="tool-card-chip" data-tool-card="${escapeHtml(h.file)}" data-tool-caption="${escapeHtml(h.cap)}" title="View P/N-stamped Hangar Card (${escapeHtml(h.cap)})">&#128247; ${escapeHtml(h.label)}</button>`
      )
      .join("")}</div>`;
  }

  /* ========================================================================
     LIGHTWEIGHT WDM / SSM DIAGRAM & PAGE LOCATOR INDEX
     ======================================================================== */
  const RX_DIAG_CODE = /\b\d{2}-\d{2}-\d{2}\b/g;

  function setDiagramIndex(payload) {
    if (payload && payload.diagrams && typeof payload.diagrams === "object") {
      state.diagramIndex = payload;
    }
  }

  async function loadLocalDiagramIndex() {
    if (state.diagramIndex) return state.diagramIndex;
    try {
      const res = await fetch(DIAGRAM_INDEX_PATH);
      if (!res.ok) return null;
      const data = await res.json();
      setDiagramIndex(data);
      if (state.db) renderActiveWorkspace();
      return data;
    } catch {
      return null;
    }
  }

  function getDiagramEntry(code) {
    const clean = String(code || "").trim();
    if (!clean || !state.diagramIndex?.diagrams) return null;
    return state.diagramIndex.diagrams[clean] || null;
  }

  function renderDiagramBadge(code, opts = {}) {
    const raw = String(code || "").trim();
    if (!raw || raw === "—") return `<span class="mono-val">—</span>`;
    if (!/^\d{2}-\d{2}-\d{2}$/.test(raw)) return `<span class="mono-val">${escapeHtml(raw)}</span>`;
    const entry = getDiagramEntry(raw);
    const title = entry?.title || "";
    const tooltip = title
      ? `${raw} — ${title} (click for WDM/SSM pages)`
      : `${raw} — Click for WDM / SSM page locator`;
    const equipAttr = opts.equip ? ` data-diagram-equip="${escapeHtml(opts.equip)}"` : "";
    const inlineTitle = opts.showTitle && title ? `<span class="diag-pill-meta">${escapeHtml(title)}</span>` : "";
    return `<button type="button" class="diag-pill" data-diagram-code="${escapeHtml(raw)}"${equipAttr} title="${escapeHtml(tooltip)}"><span>${escapeHtml(raw)}</span>${inlineTitle}</button>`;
  }

  function renderDiagramBadgesFromText(text, opts = {}) {
    const raw = String(text || "").trim();
    if (!raw || raw === "—") return `<span class="mono-val">—</span>`;
    const matches = Array.from(new Set(raw.match(RX_DIAG_CODE) || []));
    if (matches.length === 0) return `<span class="mono-val">${escapeHtml(raw)}</span>`;
    return `<span class="diag-pill-group">${matches.map((code) => renderDiagramBadge(code, opts)).join("")}</span>`;
  }

  function collectActiveEquipRefs(equipCode) {
    const code = String(equipCode || "").trim().toUpperCase();
    if (!code || !state.db) return [];
    const activeConn = state.selectedIds.connectors ? state.connById?.get(state.selectedIds.connectors) : null;
    if (activeConn && String(activeConn.wdmRef || "").toUpperCase() === code && Array.isArray(activeConn.schematicRefs)) {
      return activeConn.schematicRefs;
    }
    const activeSplice = (state.db.splicesAndTerminals || []).find(
      (s) => s.id === state.selectedIds.splices && String(s.partNumber || "").toUpperCase() === code
    );
    if (activeSplice && Array.isArray(activeSplice.schematicRefs)) return activeSplice.schematicRefs;
    return [];
  }

  function renderSchematicLocatorCard(equipCode, schematicRefs) {
    if (!Array.isArray(schematicRefs) || schematicRefs.length === 0) return "";
    const acFilter = state.aircraftFilter;
    const filtered = schematicRefs.filter((r) => {
      if (acFilter === "737MAX") return r[0] === "MAX";
      if (acFilter === "737NG") return r[0] === "NG";
      return true;
    });
    if (filtered.length === 0) return "";

    // Group by (ac, manual, diagCode) -> list of [sheet, pdfPage]
    const grouped = new Map();
    for (const [ac, man, diag, sheet, pdfPage] of filtered) {
      const k = `${ac}|${man}|${diag}`;
      if (!grouped.has(k)) grouped.set(k, { ac, man, diag, pages: [] });
      grouped.get(k).pages.push([sheet, pdfPage]);
    }
    const rows = Array.from(grouped.values());
    const LIMIT = 8;

    const rowsHtml = rows
      .map((g, idx) => {
        const isWdm = g.man === "W";
        const manLabel = `${g.ac} ${isWdm ? "WDM" : "SSM"}`;
        const manCls = isWdm ? "man-badge-wdm" : "man-badge-ssm";
        const entry = getDiagramEntry(g.diag);
        const acKey = g.ac === "MAX" ? "737MAX" : "737NG";
        const pdfName = entry?.[isWdm ? "wdm" : "ssm"]?.[acKey]?.pdf || `${g.diag.slice(0, 2)}___${g.ac === "MAX" ? "027" : "049"}.PDF`;
        const title = entry?.title || "";
        const pageChips = g.pages
          .slice(0, 6)
          .map(([sh, pp]) => {
            const copyVal = `${g.diag} | ${g.ac} ${isWdm ? "WDM" : "SSM"} ${pdfName} Sh.${sh} (p.${pp})`;
            return `<button type="button" class="page-chip" data-copy="${escapeHtml(copyVal)}" title="Copy PDF page reference">Sh.${escapeHtml(sh)} &middot; p.${escapeHtml(pp)}</button>`;
          })
          .join("");
        const morePages = g.pages.length > 6 ? `<span class="muted" style="font-size:0.72rem;">+${g.pages.length - 6}</span>` : "";
        const extraCls = idx >= LIMIT ? " is-extra hidden" : "";
        return `
          <div class="schematic-ref-row${extraCls}">
            <div class="schematic-ref-left">
              <span class="man-badge ${manCls}">${escapeHtml(manLabel)}</span>
              ${renderDiagramBadge(g.diag, { equip: equipCode })}
              ${title ? `<span class="schematic-ref-title">${escapeHtml(title)}</span>` : ""}
            </div>
            <div class="schematic-ref-pages">${pageChips}${morePages}</div>
          </div>`;
      })
      .join("");

    const toggleHtml =
      rows.length > LIMIT
        ? `<div style="margin-top:0.55rem;"><button type="button" class="secondary-btn compact-btn" data-schematic-toggle="1" data-expanded="0" data-label-more="Show all ${rows.length} diagram entries">Show all ${rows.length} diagram entries</button></div>`
        : "";

    return `
      <section class="schematic-locator-card" aria-label="WDM and SSM schematic page locator">
        <div class="schematic-locator-head">
          <h4 class="section-label">Schematic Page Locator &middot; WDM / SSM (${rows.length} diagrams &bull; ${filtered.length} pages)</h4>
          <span class="muted" style="font-size:0.74rem;">Click diagram for full sheet map &bull; click sheet to copy PDF ref</span>
        </div>
        <div class="schematic-ref-list">${rowsHtml}</div>
        ${toggleHtml}
      </section>`;
  }

  function closeDiagramModal() {
    el.diagramModal?.classList.add("hidden");
  }

  function openDiagramModal(code, equipCode = "") {
    if (!el.diagramModal) return;
    const clean = String(code || "").trim();
    const entry = getDiagramEntry(clean);

    el.diagModalKicker.textContent = entry
      ? `ATA ${entry.ata || clean.slice(0, 2)} — ${entry.chapter || "WDM / SSM INDEX"}`
      : "WDM / SSM DIAGRAM PAGE LOCATOR";
    el.diagModalTitle.textContent = entry?.title ? `${clean} — ${entry.title}` : clean;
    el.diagModalSubtitle.textContent = entry?.section
      ? `Section ${entry.section} • Boeing 737-8 MAX (Rev 027) & 737-800 NG (Rev 049)`
      : "Indexed from Boeing 737-8 MAX (Rev 027) & 737-800 NG (Rev 049) WDM / SSM PDFs";

    // Check whether active equipment has exact page hits on this diagram
    const eqRefs = equipCode ? collectActiveEquipRefs(equipCode).filter((r) => r[2] === clean) : [];
    const hitKeySet = new Set(eqRefs.map((r) => `${r[0]}|${r[1]}|${r[4]}`));

    const blocks = [];
    if (equipCode && eqRefs.length > 0) {
      const hitSummary = eqRefs
        .slice(0, 10)
        .map(([ac, man, , sh, pp]) => `${ac} ${man === "W" ? "WDM" : "SSM"} Sh.${sh} (p.${pp})`)
        .join(" • ");
      blocks.push(`
        <div class="diag-modal-context">
          <strong>&#9733; ${escapeHtml(equipCode)} appears on ${eqRefs.length} page${eqRefs.length > 1 ? "s" : ""} of ${escapeHtml(clean)}:</strong>
          <div class="mono-val" style="margin-top:0.25rem;font-size:0.75rem;">${escapeHtml(hitSummary)}${eqRefs.length > 10 ? ` (+${eqRefs.length - 10} more)` : ""}</div>
        </div>`);
    }

    if (!entry) {
      blocks.push(`
        <div class="diag-manual-group">
          <p class="muted" style="margin:0;">
            ${
              state.diagramIndex
                ? `Diagram <code>${escapeHtml(clean)}</code> was not found in the indexed ATA 21–80 WDM/SSM packages (it may belong to Chapter 91 charts or another revision).`
                : "Diagram index is not loaded yet. If running locally, ensure <code>app/data/diagram-index.json</code> is present or sync with Supabase."
            }
          </p>
        </div>`);
    } else {
      const specs = [
        { ac: "737MAX", acShort: "MAX", man: "wdm", manShort: "W", label: "737-8 MAX WDM", doc: "D280AM1165 Rev 027" },
        { ac: "737MAX", acShort: "MAX", man: "ssm", manShort: "S", label: "737-8 MAX SSM", doc: "D280AM1665 Rev 027" },
        { ac: "737NG", acShort: "NG", man: "wdm", manShort: "W", label: "737-800 NG WDM", doc: "D280A312 Rev 049" },
        { ac: "737NG", acShort: "NG", man: "ssm", manShort: "S", label: "737-800 NG SSM", doc: "D280A412 Rev 049" },
      ];
      for (const sp of specs) {
        const slot = entry[sp.man]?.[sp.ac];
        if (!slot || !Array.isArray(slot.pages) || slot.pages.length === 0) continue;
        const badgeCls = sp.man === "wdm" ? "man-badge-wdm" : "man-badge-ssm";
        const chips = slot.pages
          .map(([sh, pp]) => {
            const isHit = hitKeySet.has(`${sp.acShort}|${sp.manShort}|${pp}`);
            const copyVal = `${clean} | ${sp.label} (${sp.doc}) ${slot.pdf} Sh.${sh} (PDF p.${pp})`;
            return `<button type="button" class="page-chip${isHit ? " is-hit" : ""}" data-copy="${escapeHtml(copyVal)}" title="${isHit ? `${escapeHtml(equipCode)} found on this page — ` : ""}Click to copy PDF page reference">${isHit ? "&#9733; " : ""}Sh.${escapeHtml(sh)} &middot; p.${escapeHtml(pp)}</button>`;
          })
          .join("");
        blocks.push(`
          <div class="diag-manual-group">
            <div class="diag-manual-group-head">
              <div class="diag-manual-group-title">
                <span class="man-badge ${badgeCls}">${escapeHtml(sp.man.toUpperCase())}</span>
                <span>${escapeHtml(sp.label)}</span>
              </div>
              <span class="diag-pdf-meta">${escapeHtml(sp.doc)} &bull; ${escapeHtml(slot.pdf)} (${slot.pages.length} sh)</span>
            </div>
            <div class="diag-sheets-grid">${chips}</div>
          </div>`);
      }
    }

    el.diagModalBody.innerHTML = blocks.join("");
    el.diagramModal.classList.remove("hidden");
  }

  window.B737DiagramIndex = {
    get: getDiagramEntry,
    renderBadge: renderDiagramBadge,
    renderBadgesFromText: renderDiagramBadgesFromText,
    openModal: openDiagramModal,
  };

  /* ========================================================================
     SPLIT DATABASE: on-demand connector detail chunks + offline warm-up
     ======================================================================== */
  const chunkPromises = new Map();

  function setDatabase(db) {
    state.db = db;
    if (db?.diagramIndex) setDiagramIndex(db.diagramIndex);
    chunkPromises.clear();
    state.connById = new Map((db.connectors || []).map((c) => [c.id, c]));
  }

  function chunkUrl(bucket) {
    const rel = state.db?.connectorChunks?.[String(bucket)];
    if (!rel || rel.startsWith("supabase:")) return null;
    return `./data/${rel}`;
  }

  function isHydrated(item) {
    return !item || item._hydrated || !state.db?.connectorChunks || item.b === undefined;
  }

  async function fetchSupabaseBucketDetail(bucketNum) {
    const ver = getDbVersionTag(state.db);
    const cacheKey = `b:${state.authUser?.id || "u"}:${ver}:${bucketNum}`;
    const cached = await idbGet("buckets", cacheKey);
    if (cached && typeof cached === "object") return cached;

    const sb = initSupabaseClient();
    const { data, error } = await sb
      .from("connectors")
      .select("id,detail")
      .eq("bucket", Number(bucketNum));
    if (error) throw error;

    const detailMap = {};
    (data || []).forEach((row) => {
      detailMap[row.id] = row.detail || {};
    });
    await idbPut("buckets", cacheKey, detailMap);
    return detailMap;
  }

  function ensureHydrated(item) {
    if (isHydrated(item)) return Promise.resolve(item);
    const b = item.b;
    if (!chunkPromises.has(b)) {
      const isSupabaseMode = state.db?._backend === "supabase";
      const getJson = () => {
        if (isSupabaseMode) return fetchSupabaseBucketDetail(b);
        const url = chunkUrl(b);
        return fetch(url).then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        });
      };
      // One automatic retry: hangar Wi-Fi / mobile links often drop a single request.
      const p = getJson()
        .catch(() => new Promise((r) => setTimeout(r, 800)).then(getJson))
        .then((detail) => {
          for (const [id, fields] of Object.entries(detail)) {
            const rec = state.connById.get(id);
            if (rec) {
              Object.assign(rec, fields);
              rec._hydrated = true;
            }
          }
        })
        .catch((err) => {
          chunkPromises.delete(b);
          throw err;
        });
      chunkPromises.set(b, p);
    }
    return chunkPromises.get(b).then(() => item);
  }

  // When online, quietly cache every detail bucket once so the app works in airplane mode.
  function scheduleOfflineWarmup() {
    const chunks = state.db?.connectorChunks;
    if (!chunks || !navigator.onLine) return;

    if (state.db?._backend === "supabase") {
      const buckets = Object.keys(chunks).map((k) => Number(k));
      const runSupabaseWarmup = async () => {
        let ready = 0;
        for (const b of buckets) {
          if (!navigator.onLine || !state.authUser) break;
          try {
            await fetchSupabaseBucketDetail(b);
            ready++;
          } catch {
            /* retry on next app start */
          }
        }
        state.offlineReady = ready === buckets.length;
        if (state.db) renderSourcesDashboard();
      };
      (window.requestIdleCallback || ((fn) => setTimeout(fn, 2500)))(() => runSupabaseWarmup());
      return;
    }

    if (!("caches" in window) || !("serviceWorker" in navigator)) return;
    const run = async () => {
      const urls = Object.values(chunks).map((rel) => new URL(`./data/${rel}`, location.href).href);
      const wanted = new Set(urls);
      let ready = 0;
      for (const url of urls) {
        if (!navigator.onLine) break;
        try {
          if (!(await caches.match(url))) await fetch(url);
          ready++;
        } catch {
          /* retry on next app start */
        }
      }
      try {
        for (const key of await caches.keys()) {
          const cache = await caches.open(key);
          for (const req of await cache.keys()) {
            if (req.url.includes("/data/conn/") && !wanted.has(req.url)) await cache.delete(req);
          }
        }
      } catch {
        /* cache cleanup is best-effort */
      }
      state.offlineReady = ready === urls.length;
      renderSourcesDashboard();
    };
    const start = () => (window.requestIdleCallback || ((fn) => setTimeout(fn, 2000)))(() => run());
    if (navigator.serviceWorker.controller) start();
    else navigator.serviceWorker.addEventListener("controllerchange", start, { once: true });
  }

  function registerOfflinePwa() {
    if (!("serviceWorker" in navigator)) return;
    const isSecureOrigin =
      location.protocol === "https:" ||
      location.hostname === "localhost" ||
      location.hostname === "127.0.0.1";
    if (!isSecureOrigin) return;
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {
        /* ignore registration failure on restricted local setups */
      });
    });
  }

  loadPersistedState();
  initTheme();
  bindEvents();
  bindAuthEvents();
  bindPinMapEvents();
  if (window.WdmExplorer) {
    window.WdmExplorer.init({
      getSupabase: () => initSupabaseClient(),
      isSupabaseReady: () => Boolean(state.authUser && state.dataSourceMode === "supabase"),
      getAircraftFilter: () => state.aircraftFilter,
      getActiveTab: () => state.activeTab,
      getQuery: () => state.query,
      setHeroQuery: (q) => {
        state.query = q || "";
        el.heroInput.value = state.query;
        el.heroClearBtn.classList.toggle("hidden", state.query.length === 0);
      },
      switchTab,
      escapeHtml,
      copyableCell,
      showToast,
      refreshAutocomplete: () => {
        if (document.activeElement === el.heroInput && state.query.trim()) {
          renderAutocomplete();
        }
      },
      syncVisual: () => {
        if (state.activeTab === "wdm") renderVisualPanel("wdm", null);
      },
      jumpToConnector: (code) => {
        state.query = code || "";
        el.heroInput.value = state.query;
        el.heroClearBtn.classList.toggle("hidden", state.query.length === 0);
        switchTab("connectors");
      },
      lookupSwpmConnector: (code) => {
        const raw = String(code || "").trim().toUpperCase();
        if (!raw || !Array.isArray(state.db?.connectors)) return [];
        const short = raw.replace(/^([A-Z]+)0+(\d)/, "$1$2");
        const hits = state.db.connectors.filter((c) => {
          const ref = String(c.wdmRef || "").trim().toUpperCase();
          if (!ref) return false;
          const refShort = ref.replace(/^([A-Z]+)0+(\d)/, "$1$2");
          return ref === raw || refShort === short;
        });
        return hits.slice(0, 6).map((c) => {
          const profile = getSeriesProfile(c);
          const contacts = Array.isArray(c.contacts) && c.contacts.length > 0
            ? c.contacts
            : (Array.isArray(profile?.contacts) ? profile.contacts : []);
          return {
            id: c.id,
            wdmRef: c.wdmRef,
            connectorPn: c.connectorPn,
            title: c.title,
            aircraft: c.aircraft,
            connectorType: c.connectorType,
            swpmSeriesKey: c.swpmSeriesKey,
            swpmRef: profile?.swpmRef || c.swpmRef || "",
            contacts: contacts.slice(0, 8),
          };
        });
      },
    });
  }
  registerOfflinePwa();
  loadDatabase();
})();
