// GameStrike 2026 Dark-Studio Desktop UI controller.
// Talks to the trusted Rust launcher only through window.ipc and window.GameStrike.receive().
(() => {
  "use strict";
  if (document.documentElement.hasAttribute("data-leaving")) return;

  const core = window.GameStrikeCore;
  const $ = (id) => document.getElementById(id);
  const send = (message) => window.ipc.postMessage(JSON.stringify(message));
  const SORTS = [["recent", "Recent"], ["title-asc", "Title A–Z"], ["title-desc", "Title Z–A"], ["added", "Newest"]];
  const BOOT_MS = 650;
  const CINEMA = { assemble: 4200, end: 5500 };
  const PANEL_LIMITS = {
    left: { min: 188, max: 340, def: 236, key: "gamestrike-left-w", css: "--left-w" },
    right: { min: 264, max: 440, def: 320, key: "gamestrike-right-w", css: "--right-w" },
  };
  const reduceMotion = () => Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) || document.body.classList.contains("reduce-motion");

  const stored = (key, fallback) => { try { return localStorage.getItem(key) ?? fallback; } catch (_) { return fallback; } };
  const store = (key, value) => { try { localStorage.setItem(key, value); } catch (_) { /* optional preference */ } };
  const clampWidth = (side, raw) => {
    const spec = PANEL_LIMITS[side];
    const num = Number(raw);
    return Number.isFinite(num) ? Math.round(Math.min(spec.max, Math.max(spec.min, num))) : spec.def;
  };

  const state = {
    loaded: false,
    booted: false,
    games: [],
    problems: [],
    running: null,
    filter: "all",
    query: "",
    sort: stored("gamestrike-sort", "recent"),
    layout: stored("gamestrike-layout", "grid") === "list" ? "list" : "grid",
    inspectorOpen: stored("gamestrike-inspector", "on") !== "off",
    leftWidth: clampWidth("left", stored(PANEL_LIMITS.left.key, PANEL_LIMITS.left.def)),
    rightWidth: clampWidth("right", stored(PANEL_LIMITS.right.key, PANEL_LIMITS.right.def)),
    style: core.styleFor(stored("gamestrike-style", "collection-orange")),
    zone: "grid", // "grid" or "sidebar"
    gridIndex: 0,
    sideIndex: 1,
    detailId: null,
    saves: false,
    visible: [],
    filters: [],
    importing: false,
    launching: false,
    stores: [],
    scanning: false,
    refreshRequested: false,
    dialog: null,
    capturing: false,
    metrics: core.collectionMetrics(innerWidth, innerHeight),
  };
  if (!SORTS.some(([key]) => key === state.sort)) state.sort = "recent";
  document.body.dataset.variant = state.style.variant || "orange";
  document.body.dataset.layout = state.layout;
  document.body.classList.toggle("inspector-collapsed", !state.inspectorOpen);
  document.documentElement.style.setProperty(PANEL_LIMITS.left.css, `${state.leftWidth}px`);
  document.documentElement.style.setProperty(PANEL_LIMITS.right.css, `${state.rightWidth}px`);

  const el = {
    boot: $("boot"), grid: $("grid"), filters: $("filters"), search: $("search"), sidebar: $("sidebar"),
    title: $("view-title"), count: $("view-count"), empty: $("empty"), toast: $("toast"),
    detail: $("detail"), frame: $("frame"), frameArt: $("frame-art"),
    nowTitle: $("now-title"), nowStatus: $("now-status"), nowIcon: $("now-icon"),
  };

  // Short original cues; independent from music, soundboard clips, and voice capture.
  const sound = window.GameStrikeUiSounds.create({
    readPreference: stored, writePreference: store,
    isSuppressed: () => state.capturing,
  });

  // ---------- 3D scene ----------
  const scenePending = (window.GameStrikeScenePending = {});
  function setView(view, instant = false) {
    document.body.dataset.view = view;
    window.dispatchEvent(new CustomEvent("gamestrike:view", { detail: { view, instant } }));
  }
  function pauseScene(paused) {
    sound.hold(paused);
    window.dispatchEvent(new CustomEvent("gamestrike:pause", { detail: { paused } }));
  }
  function cradle(game) {
    if (!game) return;
    const url = core.coverUrl(game);
    const canvas = window.GameStrikeCovers?.canvasFor(game, kickerFor(game), 352, 472);
    scenePending.cradle = { id: game.id, url, canvas };
    window.dispatchEvent(new CustomEvent("gamestrike:cradle", { detail: scenePending.cradle }));
    const card = document.querySelector(".cradle-card");
    if (card) card.replaceChildren(coverNode(game, 352, 472));
  }

  // ---------- layout ----------
  let frameQueued = false;
  function drawFrame() {
    if (frameQueued) return;
    frameQueued = true;
    requestAnimationFrame(() => {
      frameQueued = false;
      window.GameStrikeFrame?.draw(el.frameArt, el.frame);
      window.dispatchEvent(new CustomEvent("gamestrike:layout", { detail: { frame: el.frame.getBoundingClientRect() } }));
    });
  }
  function applyMetrics() {
    state.metrics = core.collectionMetrics(innerWidth, innerHeight);
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty("--u", String(state.metrics.u));
    rootStyle.setProperty("--t", String(state.metrics.t));
    el.grid.style.setProperty("--cols", String(state.metrics.columns));
    drawFrame();
  }

  // Resizable workspace splitters (pointer drag, keyboard arrows, double-click reset).
  function bindSplitter(splitter, side, invertDelta) {
    if (!splitter) return;
    const spec = PANEL_LIMITS[side];
    const applyWidth = (value, persist = true) => {
      const clamped = clampWidth(side, value);
      if (side === "left") state.leftWidth = clamped;
      else state.rightWidth = clamped;
      document.documentElement.style.setProperty(spec.css, `${clamped}px`);
      splitter.setAttribute("aria-valuenow", String(clamped));
      if (persist && !state.capturing) store(spec.key, String(clamped));
    };
    splitter.setAttribute("aria-valuemin", String(spec.min));
    splitter.setAttribute("aria-valuemax", String(spec.max));
    splitter.setAttribute("aria-valuenow", String(side === "left" ? state.leftWidth : state.rightWidth));

    splitter.addEventListener("dblclick", () => {
      applyWidth(spec.def, true);
      requestAnimationFrame(() => { for (const art of el.grid.querySelectorAll(".tile-art")) art.replaceChildren(); paintCovers(); });
    });
    splitter.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      const step = (event.key === "ArrowRight" ? 16 : -16) * (invertDelta ? -1 : 1);
      const current = side === "left" ? state.leftWidth : state.rightWidth;
      applyWidth(current + step, true);
    });
    splitter.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      splitter.setPointerCapture?.(event.pointerId);
      splitter.classList.add("dragging");
      const startX = event.clientX;
      const startWidth = side === "left" ? state.leftWidth : state.rightWidth;
      const onMove = (moveEvent) => {
        const delta = (moveEvent.clientX - startX) * (invertDelta ? -1 : 1);
        applyWidth(startWidth + delta, false);
      };
      const onUp = (upEvent) => {
        splitter.classList.remove("dragging");
        splitter.releasePointerCapture?.(upEvent.pointerId);
        splitter.removeEventListener("pointermove", onMove);
        splitter.removeEventListener("pointerup", onUp);
        splitter.removeEventListener("pointercancel", onUp);
        applyWidth(side === "left" ? state.leftWidth : state.rightWidth, true);
        requestAnimationFrame(() => { for (const art of el.grid.querySelectorAll(".tile-art")) art.replaceChildren(); paintCovers(); });
      };
      splitter.addEventListener("pointermove", onMove);
      splitter.addEventListener("pointerup", onUp);
      splitter.addEventListener("pointercancel", onUp);
    });
  }
  bindSplitter($("left-splitter"), "left", false);
  bindSplitter($("right-splitter"), "right", true);

  function setLayout(mode, persist = true) {
    state.layout = mode === "list" ? "list" : "grid";
    document.body.dataset.layout = state.layout;
    $("view-grid-btn")?.classList.toggle("active", state.layout === "grid");
    $("view-grid-btn")?.setAttribute("aria-pressed", String(state.layout === "grid"));
    $("view-list-btn")?.classList.toggle("active", state.layout === "list");
    $("view-list-btn")?.setAttribute("aria-pressed", String(state.layout === "list"));
    if (persist && !state.capturing) store("gamestrike-layout", state.layout);
    for (const art of el.grid.querySelectorAll(".tile-art")) art.replaceChildren();
    requestAnimationFrame(paintCovers);
  }

  function toggleInspector(force) {
    state.inspectorOpen = typeof force === "boolean" ? force : !state.inspectorOpen;
    document.body.classList.toggle("inspector-collapsed", !state.inspectorOpen);
    $("toggle-inspector")?.classList.toggle("active", state.inspectorOpen);
    $("toggle-inspector")?.setAttribute("aria-pressed", String(state.inspectorOpen));
    if (!state.capturing) store("gamestrike-inspector", state.inspectorOpen ? "on" : "off");
    requestAnimationFrame(() => { for (const art of el.grid.querySelectorAll(".tile-art")) art.replaceChildren(); paintCovers(); });
  }

  // ---------- startup ----------
  let bootTimer = null;
  let assembleTimer = null;
  function signalScene(detail) {
    window.GameStrikeScenePending = Object.assign(window.GameStrikeScenePending || {}, { boot: detail });
    window.dispatchEvent(new CustomEvent("gamestrike:boot", { detail }));
  }
  function stagger() {
    [...document.querySelectorAll(".sidebar .row")].forEach((row, index) => row.style.setProperty("--i", String(index)));
    const columns = state.metrics.columns || 7;
    [...el.grid.children].forEach((node, index) => node.style.setProperty("--row", String(Math.floor(index / columns))));
  }
  function endAssembly() {
    clearTimeout(assembleTimer);
    document.body.classList.remove("assembling");
    delete document.body.dataset.boot;
  }
  function skipBoot() {
    sound.stopBoot();
    signalScene({ action: "skip" });
    if (!state.booted) finishBoot();
    endAssembly();
  }
  function finishBoot({ assemble = false } = {}) {
    if (state.booted) return;
    state.booted = true;
    clearTimeout(bootTimer);
    if (assemble) {
      document.body.classList.add("assembling");
      stagger();
    }
    el.boot.classList.add("done");
    setView(state.detailId ? "detail" : "library", state.capturing);
    drawFrame();
    if (state.loaded) render({ focus: !state.dialog });
  }
  function startBoot() {
    let switched = false;
    try { switched = sessionStorage.getItem("gamestrike-skip-boot") === "1"; sessionStorage.removeItem("gamestrike-skip-boot"); } catch (_) { /* plays the boot */ }
    const cinema = !switched && !reduceMotion() && Boolean(window.WebGL2RenderingContext);
    if (cinema) {
      document.body.dataset.boot = "cinema";
      const start = performance.now();
      signalScene({ action: "play", start });
      sound.bootSounds(start);
      bootTimer = setTimeout(() => finishBoot({ assemble: true }), CINEMA.assemble);
      assembleTimer = setTimeout(endAssembly, CINEMA.end + 200);
    } else {
      signalScene({ action: "skip" });
      bootTimer = setTimeout(finishBoot, switched || reduceMotion() ? 0 : BOOT_MS);
      if (!switched && reduceMotion()) document.getElementById("stage")?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 240, easing: "ease-out" });
    }
    for (const type of ["keydown", "mousedown"]) {
      window.addEventListener(type, (event) => {
        if (state.booted && !document.body.classList.contains("assembling")) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        skipBoot();
      }, { capture: true });
    }
  }

  // ---------- helpers ----------
  const gameById = (id) => state.games.find((game) => game.id === id) || null;
  const isStore = (game) => game?.kind === "store";
  const kindLabel = (game) => (game.source_kind === "zip" ? "ZIP archive" : "HTML file");
  const kickerFor = (game) => (isStore(game) ? core.storeName(game.store) : core.cleanSource(game.source) || kindLabel(game));
  const label = (list, key) => list.find(([k]) => k === key)?.[1] || "";
  const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

  function toast(message, isError = false) {
    el.toast.textContent = message;
    el.toast.classList.toggle("error", isError);
    el.toast.hidden = false;
    if (isError) sound.play("error");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { el.toast.hidden = true; }, isError ? 9000 : 5000);
  }

  const ICONS = {
    all: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.3"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.3"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.3"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.3"/>',
    recent: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
    star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>',
    file: '<path d="M6 3.5h8l4 4V20.5H6z"/><path d="M14 3.5v4h4M9.5 12.5 7.5 14.5l2 2M14.5 12.5l2 2-2 2"/>',
    zip: '<path d="M6 3.5h12v17H6z"/><path d="M12 3.5v2M12 7.5v2M12 11.5v2M10.5 15.5h3v3h-3z"/>',
    globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c3 3 3 14 0 17M12 3.5c-3 3-3 14 0 17"/>',
    tag: '<path d="M3.5 12.5V4.5h8l9 9-8 8z"/><circle cx="8" cy="8.5" r="1.5"/>',
    pad: '<path d="M7 8h10a4 4 0 0 1 4 4.5l-.6 3A2.6 2.6 0 0 1 16 17l-2-2h-4l-2 2a2.6 2.6 0 0 1-4.4-1.5l-.6-3A4 4 0 0 1 7 8z"/><path d="M8 11v3M6.5 12.5h3M15.5 12h.01M17.5 13.5h.01"/>',
    bolt: '<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z"/>',
    "store-steam": '<path d="M7 20c-2-3 2-5 0-8s2-5 0-8M12 20c-2-3 2-5 0-8s2-5 0-8M17 20c-2-3 2-5 0-8s2-5 0-8"/>',
    "store-epic": '<path d="M12 3 19.5 6v6c0 4.4-3.2 7.6-7.5 9-4.3-1.4-7.5-4.6-7.5-9V6z"/><path d="M12 8v8"/>',
    "store-ea": '<path d="M12 3l9 9-9 9-9-9z"/><path d="M12 8l4 4-4 4-4-4z"/>',
    "store-xbox": '<path d="M5 8h14l-1.2 12.5H6.2z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
    "store-gog": '<circle cx="12" cy="12" r="3.5"/><ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(-20 12 12)"/>',
    "store-ubisoft": '<path d="M12 3l7.8 4.5v9L12 21l-7.8-4.5v-9z"/><path d="M12 8.5l3 1.7v3.6l-3 1.7-3-1.7v-3.6z"/>',
    "store-battlenet": '<path d="M5 19 16 8M9 5h10v10"/><path d="M4 15.5l4.5 4.5"/>',
    "store-custom": '<path d="M4 5h16v14H4z"/><path d="M4 9h16M7.5 12.5l2 1.5-2 1.5M12 15.5h4"/>',
    html: '<path d="M8.5 8 4.5 12l4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13"/>',
    hidden: '<path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z"/><circle cx="12" cy="12" r="2.5"/><path d="M4 20 20 4"/>',
  };
  const SOURCE_ICONS = ["globe", "tag", "pad", "bolt"];
  function iconFor(filter) {
    if (filter.icon === "tag") {
      let hash = 0;
      for (const char of filter.label) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
      return ICONS[SOURCE_ICONS[hash % SOURCE_ICONS.length]];
    }
    return ICONS[filter.icon] || ICONS.tag;
  }
  function svgIcon(markup, className = "row-icon") {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", className);
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = markup;
    return svg;
  }

  // ---------- sidebar ----------
  function sidebarItems() {
    return [document.querySelector(".search-row"), ...el.filters.querySelectorAll(".row"), $("add-game"), $("open-stores"), $("settings"), $("power")].filter(Boolean);
  }

  function renderFilters() {
    state.filters = core.buildFilters(state.games);
    if (!state.filters.some((filter) => filter.key === state.filter)) state.filter = "all";
    const nodes = state.filters.map((filter) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "row";
      button.dataset.filter = filter.key;
      button.tabIndex = -1;
      button.setAttribute("aria-current", String(filter.key === state.filter));
      button.setAttribute("aria-label", `${filter.label}, ${plural(filter.count, "game", "games")}`);
      const name = document.createElement("span");
      name.className = "row-label";
      name.textContent = filter.label;
      const count = document.createElement("span");
      count.className = "count";
      count.textContent = String(filter.count);
      button.append(svgIcon(iconFor(filter)), name, count);
      button.addEventListener("click", () => { setFilter(filter.key); state.zone = "grid"; layoutFocus(true); });
      return button;
    });
    el.filters.replaceChildren(...nodes);
    requestAnimationFrame(fitFilters);
  }

  function fitFilters() {
    el.sidebar.classList.toggle("scrolls", el.filters.scrollHeight > el.filters.clientHeight + 2);
    const list = el.filters;
    const current = list.querySelector('[aria-current="true"]');
    if (!current) return;
    const top = current.offsetParent === list ? current.offsetTop : current.offsetTop - list.offsetTop;
    const bottom = top + current.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = Math.max(0, top - 8);
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 8;
  }

  function setFilter(key) {
    if (state.filter === key) return;
    state.filter = key;
    state.gridIndex = 0;
    sound.play("select");
    render();
  }

  function syncToolbar() {
    if ($("toolbar-sort-label")) $("toolbar-sort-label").textContent = label(SORTS, state.sort);
    if ($("toolbar-sort")) $("toolbar-sort").disabled = state.filter === "recent";
    if ($("toolbar-scan")) {
      $("toolbar-scan").classList.toggle("scanning", state.scanning);
      $("toolbar-scan").disabled = state.scanning;
    }
    if ($("toolbar-scan-label")) $("toolbar-scan-label").textContent = state.scanning ? "Scanning…" : "Scan stores";
    if ($("search-clear-btn")) $("search-clear-btn").hidden = !state.query;
    if ($("search-hint")) $("search-hint").hidden = Boolean(state.query);
    if ($("scan-banner")) $("scan-banner").hidden = !state.scanning;
    if ($("problems-banner")) {
      $("problems-banner").hidden = !state.problems.length;
      if (state.problems.length && $("problems-banner-text")) {
        $("problems-banner-text").textContent = `${plural(state.problems.length, "library folder", "library folders")} could not be read and were left untouched.`;
      }
    }
  }

  // ---------- grid ----------
  function renderGrid() {
    state.visible = core.applyFilter(state.games, state.filter, state.query, state.sort);
    const filter = state.filters.find((entry) => entry.key === state.filter);
    el.title.textContent = state.query ? `Search: “${state.query}”` : filter?.label || "All games";
    el.count.textContent = `${plural(state.visible.length, "game", "games")} · ${label(SORTS, state.sort)}`;
    syncToolbar();
    el.grid.replaceChildren(...state.visible.map((game, index) => tile(game, index)));
    if (document.body.classList.contains("assembling")) stagger();
    const empty = !state.visible.length;
    el.empty.hidden = !empty || !state.loaded;
    el.grid.hidden = empty;
    if (empty) {
      const none = !state.games.length;
      $("empty-title").textContent = none ? (state.scanning ? "Scanning local game libraries…" : "Your library is empty") : state.query ? "No matching titles" : "Nothing in this collection";
      $("empty-copy").textContent = none
        ? "Import a local .html or .zip game to run in an isolated offline player, add any desktop executable, or scan installed Steam, Epic, EA, GOG, Ubisoft, Battle.net, and Microsoft Store libraries."
        : state.query ? `No game title matches “${state.query}”.` : state.filter === "favorites" ? "Star any game in the inspector or press F to pin it to Favorites." : "Launch a game and it will appear here.";
      $("empty-action").textContent = none ? "Add a game" : state.query ? "Clear search" : "Show all games";
      $("empty-action").dataset.action = none ? "add" : state.query ? "clear" : "all";
      if ($("empty-scan")) $("empty-scan").hidden = !none || state.scanning;
    }
    state.gridIndex = Math.min(Math.max(state.gridIndex, 0), Math.max(0, state.visible.length - 1));
  }

  function coverNode(game, width, height) {
    const url = core.coverUrl(game);
    if (url) {
      const image = document.createElement("img");
      image.alt = "";
      image.decoding = "async";
      image.src = url;
      image.addEventListener("error", () => image.replaceWith(generated(game, width, height)), { once: true });
      return image;
    }
    return generated(game, width, height);
  }
  function generated(game, width, height) {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (!window.GameStrikeCovers) return document.createElement("canvas");
    return window.GameStrikeCovers.canvasFor(game, kickerFor(game), Math.max(96, width) * ratio, Math.max(128, height) * ratio);
  }
  function tileSize() {
    if (state.layout === "list") return [72, 96];
    const first = el.grid.querySelector(".tile-art");
    if (first?.clientWidth && first?.clientHeight) return [first.clientWidth, first.clientHeight];
    return [180, 240];
  }

  function tile(game, index) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = "tile";
    node.dataset.index = String(index);
    node.dataset.id = game.id;
    node.setAttribute("role", "option");
    node.tabIndex = -1;
    const frame = document.createElement("span");
    frame.className = "tile-frame";
    const art = document.createElement("span");
    art.className = "tile-art";
    const badges = document.createElement("span");
    badges.className = "tile-badges";
    if (game.favorite) badges.append(badge("fav", "★"));
    if (game.id === state.running) badges.append(badge("playing", "Playing"));
    if (isStore(game) && !game.installed) badges.append(badge("missing", "Not installed"));
    else if (!game.files_ok) badges.append(badge("missing", "Missing"));
    const body = document.createElement("span");
    body.className = "tile-body";
    const titleNode = document.createElement("span");
    titleNode.className = "tile-title";
    titleNode.textContent = game.title;
    const metaNode = document.createElement("span");
    metaNode.className = "tile-meta";
    const healthy = isStore(game) ? game.installed !== false : game.files_ok !== false;
    if (game.id === state.running || !healthy || typeof kickerFor !== "function") {
      metaNode.textContent = statusFor(game);
    } else {
      const originLabel = kickerFor(game);
      const activityLabel = game.play_count ? `${game.play_count} ${game.play_count === 1 ? "play" : "plays"}` : (isStore(game) ? "Installed" : "Offline");
      metaNode.textContent = `${originLabel} · ${activityLabel}`;
    }
    body.append(titleNode, metaNode);
    node.append(frame, art, badges, body);
    node.setAttribute("aria-label", `${game.title}. ${statusFor(game)}.${game.favorite ? " Favorite." : ""}`);
    let launchOnDoubleClick = false;
    node.addEventListener("click", (event) => {
      // A double-click also emits two clicks. A selected tile already plays on the first one;
      // an unselected tile selects first and plays once when the double-click completes.
      if (event.detail > 1) return;
      launchOnDoubleClick = !(state.zone === "grid" && Number(node.dataset.index) === state.gridIndex);
      if (!launchOnDoubleClick) launch(game);
      else { state.zone = "grid"; state.gridIndex = Number(node.dataset.index); sound.play("move"); layoutFocus(true); }
    });
    node.addEventListener("dblclick", () => { if (launchOnDoubleClick) launch(game, false); });
    node.addEventListener("contextmenu", (event) => { event.preventDefault(); state.zone = "grid"; state.gridIndex = Number(node.dataset.index); openDetail(); });
    return node;
  }
  // Covers are painted once the tiles have a size, nearest first.
  function paintCovers() {
    const [width, height] = tileSize();
    const tiles = [...el.grid.children];
    tiles.forEach((node, index) => {
      const art = node.querySelector(".tile-art");
      if (!art || art.firstChild) return;
      const game = state.visible[index];
      if (game) art.append(coverNode(game, width, height));
    });
  }

  function badge(kind, text) {
    const node = document.createElement("span");
    node.className = `badge ${kind}`;
    node.textContent = text;
    return node;
  }

  function gridColumns() {
    if (state.layout === "list") return 1;
    const tiles = el.grid.children;
    if (tiles.length < 2) return 1;
    const top = tiles[0].offsetTop;
    let columns = 0;
    for (const node of tiles) { if (node.offsetTop !== top) break; columns += 1; }
    return Math.max(1, columns);
  }

  function statusFor(game) {
    return core.gameStatus(game, state.running);
  }

  // Live right-hand studio inspector synchronization.
  let inspectorGameKey = "";
  function updateInspector() {
    const content = $("inspector-content");
    const empty = $("inspector-empty");
    if (!content || !empty) return;
    const game = state.visible[state.gridIndex] || null;
    if (!game) {
      content.hidden = true;
      empty.hidden = false;
      inspectorGameKey = "";
      return;
    }
    content.hidden = false;
    empty.hidden = true;
    const storeGame = isStore(game);
    const ready = storeGame ? game.installed : game.files_ok;
    const busy = Boolean(state.running) || state.launching;
    const artKey = `${game.id}:${game.cover || ""}:${game.cover_version || 0}:${game.title}`;
    if (inspectorGameKey !== artKey && $("insp-art")) {
      inspectorGameKey = artKey;
      $("insp-art").replaceChildren(coverNode(game, 168, 224));
    }
    $("insp-kicker").textContent = kickerFor(game);
    const pill = $("insp-status-pill");
    pill.className = "insp-status-pill";
    if (game.id === state.running) {
      pill.textContent = "Playing";
      pill.classList.add("running");
    } else if (ready) {
      pill.textContent = storeGame ? "Installed" : "Offline isolated";
      pill.classList.add("ready");
    } else {
      pill.textContent = storeGame ? "Not installed" : "Files missing";
      pill.classList.add("warn");
    }
    $("insp-title").textContent = game.title;
    $("insp-play").textContent = storeGame ? `Launch via ${core.storeName(game.store)}` : "Play offline";
    $("insp-play").disabled = storeGame ? !game.installed : busy || !game.files_ok;
    $("insp-network").hidden = storeGame;
    $("insp-network").disabled = busy || !game.files_ok;
    $("insp-folder").hidden = !storeGame;
    $("insp-folder").disabled = !game.install_path;
    $("insp-favorite").textContent = game.favorite ? "★ Favorited" : "☆ Favorite";
    $("insp-favorite").setAttribute("aria-pressed", String(Boolean(game.favorite)));

    $("insp-facts").replaceChildren(...facts(storeGame ? [
      ["Platform", core.storeName(game.store)],
      ["Launch method", game.launch_kind === "uri" ? `${core.storeName(game.store)} protocol` : "Direct executable"],
      ["Plays", String(game.play_count || 0)],
      ["Last played", core.formatWhen(game.last_played)],
      ...(game.install_path ? [["Location", game.install_path, "path"]] : []),
    ] : [
      ["Format", kindLabel(game)],
      ["Source tag", core.cleanSource(game.source) || "Local import"],
      ["Plays", String(game.play_count || 0)],
      ["Last played", core.formatWhen(game.last_played)],
      ["Save profile", core.formatBytes(game.save_bytes)],
      ["Added", game.added_at ? core.formatWhen(game.added_at) : "Earlier"],
    ]));

    $("insp-saves").hidden = storeGame;
    $("insp-saves").disabled = !game.save_bytes || game.id === state.running;
    $("insp-hide").hidden = !storeGame;
    $("insp-hide").textContent = game.hidden ? "Unhide" : "Hide";
    $("insp-remove").hidden = storeGame && game.store !== "custom";
    $("insp-remove").disabled = game.id === state.running;

    const note = $("insp-note");
    note.classList.toggle("warn", !ready);
    note.textContent = !ready
      ? (storeGame ? `Install ${game.title} in ${core.storeName(game.store)}, then rescan store libraries.` : "Game entry files are missing from the library folder. Remove and re-import the archive.")
      : storeGame
        ? "Launches directly via validated store URI or executable without shell interpolation."
        : "Runs in a separate gamestrike-player process with network blocked by CSP + loopback proxy.";
  }

  function updateNow() {
    const game = focusedGame() || state.visible[state.gridIndex] || null;
    const status = el.nowStatus.parentElement;
    status.classList.remove("warn");
    if (state.zone === "sidebar" && !state.detailId) {
      const node = sidebarItems()[state.sideIndex];
      el.nowTitle.textContent = node?.querySelector(".row-label")?.textContent || (node?.classList.contains("search-row") ? "Search library" : "Navigation");
      el.nowStatus.textContent = node?.dataset.filter ? `${node.querySelector(".count")?.textContent || 0} games` : "Use Up/Down arrows and Enter";
      el.nowIcon.innerHTML = ICONS.all;
      return;
    }
    if (!game) {
      el.nowTitle.textContent = state.games.length ? "No matching games" : "Library empty";
      el.nowStatus.textContent = state.scanning ? "Scanning local stores…" : "Offline HTML isolation ready";
      el.nowIcon.innerHTML = ICONS.all;
      return;
    }
    el.nowTitle.textContent = game.title;
    const plays = game.play_count ? ` · ${plural(game.play_count, "play", "plays")}` : "";
    el.nowStatus.textContent = `${statusFor(game)}${plays}`;
    status.classList.toggle("warn", isStore(game) ? !game.installed : !game.files_ok);
    el.nowIcon.innerHTML = isStore(game) ? ICONS[`store-${game.store}`] : game.source_kind === "zip" ? ICONS.zip : ICONS.file;
  }

  function updatePrompts() {
    const set = (button, text, key, on = true) => {
      $(`label-${button}`).textContent = text;
      if (key) $(`key-${button}`).textContent = key;
      document.querySelector(`.prompt[data-button="${button}"]`).classList.toggle("off", !on);
    };
    const game = focusedGame();
    if (state.detailId) {
      set("a", "Select", "Enter");
      set("b", "Back", "Esc");
      if (isStore(game)) set("x", "Folder", "O", Boolean(game?.install_path));
      else set("x", "Network", "N", !state.running);
      set("y", "Favorite", "F");
      set("menu", "Manage", "I", false);
    } else if (state.zone === "sidebar") {
      set("a", "Select", "Enter");
      set("b", "Back", "Esc");
      set("x", "Games", "Tab", state.visible.length > 0);
      set("y", "Sort", "S", state.filter !== "recent");
      set("menu", "Manage", "I", false);
    } else {
      set("a", "Launch", "Enter", Boolean(game) && (isStore(game) ? game.installed : game.files_ok));
      set("b", "Back", "Esc");
      set("x", "Filter", "Tab");
      set("y", "Sort", "S", state.filter !== "recent");
      set("menu", "Manage", "I", Boolean(game));
    }
  }

  function layoutFocus(focus = true) {
    document.body.dataset.zone = state.zone;
    const tiles = [...el.grid.children];
    const inGrid = state.zone === "grid" && tiles.length > 0;
    el.grid.classList.toggle("has-focus", inGrid);
    tiles.forEach((node, index) => {
      const on = index === state.gridIndex;
      node.classList.toggle("focused", on);
      node.setAttribute("aria-selected", String(on));
      node.tabIndex = on ? 0 : -1;
    });
    const items = sidebarItems();
    state.sideIndex = Math.min(Math.max(state.sideIndex, 0), items.length - 1);
    items.forEach((node, index) => {
      node.classList.toggle("focused", state.zone === "sidebar" && index === state.sideIndex);
      if (node.parentElement === el.filters) node.tabIndex = state.zone === "sidebar" && index === state.sideIndex ? 0 : -1;
    });
    updateNow();
    updatePrompts();
    updateInspector();
    if (!focus || state.dialog || state.detailId || !state.booted) return;
    const target = state.zone === "grid" ? tiles[state.gridIndex] : items[state.sideIndex];
    if (target) {
      const focusTarget = target.classList.contains("search-row") ? el.search : target;
      focusTarget.focus({ preventScroll: true });
      target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reduceMotion() || state.capturing ? "auto" : "smooth" });
    } else if (state.zone === "grid") {
      $("empty-action").focus({ preventScroll: true });
    }
  }

  function focusedGame() {
    if (state.detailId) return gameById(state.detailId);
    return state.zone === "grid" ? state.visible[state.gridIndex] || null : (state.visible[state.gridIndex] || null);
  }

  function render({ focus = true } = {}) {
    const keep = state.visible[state.gridIndex]?.id || null;
    renderFilters();
    renderGrid();
    if (keep) {
      const again = state.visible.findIndex((game) => game.id === keep);
      if (again >= 0) state.gridIndex = again;
    }
    if (state.detailId && !gameById(state.detailId)) closeDetail({ restore: false, silent: true });
    if (state.detailId) renderDetail();
    layoutFocus(focus);
    requestAnimationFrame(paintCovers);
  }

  // ---------- navigation ----------
  function navigate(direction) {
    if (state.detailId) return moveWithin(el.detail, direction);
    if (state.zone === "sidebar") {
      const items = sidebarItems();
      if (direction === "right") { if (state.visible.length) { state.zone = "grid"; sound.play("zone"); } }
      else state.sideIndex = core.listMove(state.sideIndex, items.length, direction);
      if (direction === "up" || direction === "down") sound.play("move");
      return layoutFocus(true);
    }
    const columns = gridColumns();
    if (direction === "left" && state.gridIndex % columns === 0) return toSidebar();
    const next = core.gridMove(state.gridIndex, state.visible.length, columns, direction);
    if (next >= 0 && next !== state.gridIndex) { state.gridIndex = next; sound.play("move"); }
    layoutFocus(true);
  }

  function toSidebar() {
    state.zone = "sidebar";
    state.sideIndex = Math.max(0, sidebarItems().findIndex((node) => node.dataset.filter === state.filter));
    sound.play("zone");
    layoutFocus(true);
  }
  function toggleZone() {
    if (state.zone === "sidebar") { if (state.visible.length) { state.zone = "grid"; sound.play("zone"); layoutFocus(true); } }
    else toSidebar();
  }

  function moveWithin(container, direction) {
    const items = [...container.querySelectorAll("button, input")].filter((node) => !node.disabled && node.offsetParent !== null && !node.closest("[hidden]"));
    if (!items.length) return;
    const index = items.indexOf(document.activeElement);
    const step = direction === "left" || direction === "up" ? -1 : 1;
    items[(index + step + items.length) % items.length].focus();
    sound.play("move");
  }

  function activate() {
    if (state.zone === "sidebar") {
      const node = sidebarItems()[state.sideIndex];
      if (!node) return;
      if (node.classList.contains("search-row")) { el.search.focus(); el.search.select(); return; }
      if (node.dataset.filter) { setFilter(node.dataset.filter); state.zone = "grid"; layoutFocus(true); }
      else node.click();
      return;
    }
    const game = state.visible[state.gridIndex] || null;
    if (game) launch(game);
    else $("empty-action").click();
  }

  function back() {
    if (state.detailId) return state.saves ? showSaves(false) : closeDetail();
    if (state.zone === "sidebar") { if (state.visible.length) { state.zone = "grid"; sound.play("back"); layoutFocus(true); } return; }
    if (state.query) { setQuery(""); sound.play("back"); return; }
    if (state.filter !== "all") { setFilter("all"); sound.play("back"); }
  }

  function setQuery(query) {
    state.query = query.trim().slice(0, 80);
    if (el.search.value.trim() !== state.query) el.search.value = state.query;
    state.gridIndex = 0;
    render({ focus: false });
  }

  // ---------- detail ----------
  function openDetail() {
    const game = state.visible[state.gridIndex] || null;
    if (!game) return;
    state.detailId = game.id;
    state.saves = false;
    renderDetail();
    cradle(game);
    el.detail.removeAttribute("inert");
    el.detail.setAttribute("aria-hidden", "false");
    setView("detail");
    sound.play("open");
    $("d-play").focus({ preventScroll: true });
    updateNow();
    updatePrompts();
  }

  function closeDetail({ restore = true, silent = false } = {}) {
    if (!state.detailId) return;
    state.detailId = null;
    state.saves = false;
    $("saves").hidden = true;
    $("info").hidden = false;
    el.detail.setAttribute("inert", "");
    el.detail.setAttribute("aria-hidden", "true");
    if (!state.dialog) setView("library");
    if (!silent) sound.play("back");
    renderGrid();
    paintCovers();
    if (restore) layoutFocus(true);
  }

  function showSaves(on) {
    state.saves = on;
    $("saves").hidden = !on;
    $("info").hidden = on;
    window.dispatchEvent(new CustomEvent("gamestrike:view", { detail: { view: on ? "saves" : "detail", instant: false } }));
    sound.play(on ? "open" : "back");
    renderDetail();
    (on ? $("s-clear").disabled ? $("s-remove") : $("s-clear") : $("d-saves")).focus({ preventScroll: true });
  }

  function facts(list) {
    return list.map(([name, value, kind]) => {
      const box = document.createElement("div");
      const dt = document.createElement("dt");
      dt.textContent = name;
      const dd = document.createElement("dd");
      dd.textContent = value;
      if (kind === "path") {
        box.className = "wide";
        dd.className = "path";
      }
      box.append(dt, dd);
      return box;
    });
  }

  function renderDetail() {
    const game = gameById(state.detailId);
    if (!game) return;
    el.title.textContent = game.title;
    el.count.textContent = `${state.visible.findIndex((g) => g.id === game.id) + 1} of ${state.visible.length}`;
    $("detail-kicker").textContent = kickerFor(game);
    $("detail-title").textContent = game.title;
    const storeGame = isStore(game);
    const custom = storeGame && game.store === "custom";
    for (const id of ["d-network", "d-source", "d-saves"]) $(id).hidden = storeGame;
    for (const id of ["d-folder", "d-hide"]) $(id).hidden = !storeGame;
    for (const id of ["d-args", "d-workdir", "d-remove-program"]) $(id).hidden = !custom;
    $("detail-facts").replaceChildren(...facts(storeGame ? [
      ["Platform", core.storeName(game.store)],
      [custom ? "Program folder" : "Install folder", game.install_path || "Not found", game.install_path ? "path" : ""],
      ["Plays", String(game.play_count || 0)],
      ["Last played", core.formatWhen(game.last_played)],
      ...(custom ? [["Arguments", (game.args || []).join(" ") || "None", game.args?.length ? "path" : ""], ["Working folder", game.working_dir || "The program's folder", game.working_dir ? "path" : ""]] : [["Starts with", game.launch_kind === "uri" ? core.storeName(game.store) : "Executable"]]),
      ["Discovered", game.added_at ? core.formatWhen(game.added_at) : "Earlier"],
    ] : [
      ["Source", core.cleanSource(game.source) || "Local import"],
      ["Imported as", kindLabel(game)],
      ["Plays", String(game.play_count || 0)],
      ["Last played", core.formatWhen(game.last_played)],
      ["Save profile", core.formatBytes(game.save_bytes)],
      ["Added", game.added_at ? core.formatWhen(game.added_at) : "Earlier"],
    ]));
    const note = $("detail-note");
    note.classList.toggle("warn", storeGame ? !game.installed : !game.files_ok);
    const coverText = game.cover === "custom" ? "custom user image" : game.cover === "auto" ? "bundled game artwork" : game.cover === "store" ? `${core.storeName(game.store)} local cache` : "procedural GameStrike box art";
    note.textContent = storeGame
      ? (game.installed ? `Cover source: ${coverText}. GameStrike records launches locally without store sign-in.` : `Not currently installed. Install via ${core.storeName(game.store)}, then rescan store libraries.`)
      : !game.files_ok ? "This game's files are missing. Remove it, then import the original file again."
      : game.id === state.running ? "Currently running in its own isolated player window."
      : state.running ? "Another HTML game is open. Close it before starting this title."
      : `Cover source: ${coverText}. Runs offline by default in a dedicated per-origin WebView2 profile.`;
    const busy = Boolean(state.running) || state.launching;
    $("d-play").textContent = storeGame ? "Launch game" : "Play offline";
    $("d-play").disabled = storeGame ? !game.installed : busy || !game.files_ok;
    $("d-network").disabled = busy || !game.files_ok;
    $("d-folder").disabled = !game.install_path;
    $("d-hide").textContent = game.hidden ? "Show in library" : "Hide game";
    $("d-favorite").textContent = game.favorite ? "★ Favorited" : "☆ Add to favorites";
    $("d-favorite").setAttribute("aria-pressed", String(Boolean(game.favorite)));
    $("d-undo-cover").disabled = !game.cover_undo;
    $("d-reset-cover").disabled = game.cover !== "custom";
    $("saves-title").textContent = game.title;
    $("saves-facts").replaceChildren(...facts([
      ["Save data", core.formatBytes(game.save_bytes)],
      ["Storage scope", "Isolated localStorage, IndexedDB, cookies"],
      ["Last played", core.formatWhen(game.last_played)],
      ["Plays", String(game.play_count || 0)],
    ]));
    $("s-clear").disabled = !game.save_bytes || game.id === state.running;
    $("s-remove").disabled = game.id === state.running;
  }

  // ---------- actions ----------
  function importGame() {
    if (state.importing) return;
    state.importing = true;
    sound.play("open");
    send({ type: "pick_and_import" });
  }

  function launch(game, network = false) {
    if (!game) return;
    if (isStore(game)) {
      if (!game.installed) { toast(`${game.title} is not installed. Install it with ${core.storeName(game.store)}, then refresh the store libraries.`, true); return; }
      sound.play("launch");
      send({ type: "launch_store_game", id: game.id });
      return;
    }
    if (state.running) { toast(game.id === state.running ? "This game is already open in its own window." : "Another game is open. Close it first.", true); return; }
    if (state.launching) return;
    if (!game.files_ok) { toast("This game's files are missing. Remove it, then add the original file again.", true); return; }
    state.launching = true;
    sound.play("launch");
    send({ type: "launch_game", id: game.id, network });
  }

  function toggleFavorite(game) {
    if (!game) return;
    sound.play("select");
    send({ type: "set_favorite", id: game.id, favorite: !game.favorite });
  }

  function cycleSort() {
    if (state.filter === "recent") return;
    state.sort = SORTS[(SORTS.findIndex(([key]) => key === state.sort) + 1) % SORTS.length][0];
    if (!state.capturing) store("gamestrike-sort", state.sort);
    sound.play("select");
    render({ focus: false });
    toast(`Sorted by ${label(SORTS, state.sort).toLowerCase()}.`);
  }

  function applyStyle(_style, persist) {
    const style = core.styleFor(null);
    state.style = style;
    if (persist && !state.capturing) store("gamestrike-style", style.key);
    document.body.dataset.variant = "orange";
    window.GameStrikeCovers?.clearCache();
    window.dispatchEvent(new CustomEvent("gamestrike:variant", { detail: { variant: "orange" } }));
    drawFrame();
  }

  // ---------- dialogs ----------
  const dialogs = {
    network: { node: $("network-dialog"), first: "network-cancel" },
    rename: { node: $("rename-dialog"), first: "rename-input" },
    source: { node: $("source-dialog"), first: "source-input" },
    reset: { node: $("reset-dialog"), first: "reset-cancel" },
    remove: { node: $("remove-dialog"), first: "remove-cancel" },
    settings: { node: $("settings-dialog"), first: "settings-stores" },
    problems: { node: $("problems-dialog"), first: "problems-close" },
    about: { node: $("about-dialog"), first: "close-about" },
    add: { node: $("add-dialog"), first: "add-program" },
    stores: { node: $("stores-dialog"), first: "stores-refresh" },
    args: { node: $("args-dialog"), first: "args-input" },
  };
  const GAME_DIALOGS = ["network", "rename", "source", "reset", "remove", "args"];
  let dialogGame = null;
  let returnFocus = null;

  function settingsText() {
    $("settings-sound").textContent = `Interface sounds: ${sound.enabled ? "On" : "Off"}`;
    $("settings-sound").setAttribute("aria-pressed", String(sound.enabled));
  }

  function openDialog(name) {
    const game = GAME_DIALOGS.includes(name) ? focusedGame() : null;
    if (GAME_DIALOGS.includes(name) && !game) return;
    if (name === "network" && (state.running || state.launching || !game.files_ok)) { if (state.running) toast("Another game is open. Close it first.", true); return; }
    if ((name === "reset" || name === "remove") && game.id === state.running) return;
    if (name === "reset" && !game.save_bytes) return;
    if (state.dialog) closeDialog({ restore: false, silent: true });
    else returnFocus = document.activeElement;
    dialogGame = game;
    if (name === "network") $("network-title").textContent = `Play ${game.title} with network?`;
    if (name === "rename") { $("rename-input").value = game.title; $("rename-error").hidden = true; }
    if (name === "source") { $("source-input").value = game.source || ""; $("source-error").hidden = true; $("source-title").textContent = `Source tag for ${game.title}`; }
    if (name === "reset") $("reset-title").textContent = `Clear saves for ${game.title}?`;
    if (name === "remove") {
      $("remove-title").textContent = `Remove ${game.title}?`;
      $("remove-keep").checked = true;
      $("remove-keep-row").hidden = isStore(game);
      $("remove-copy").textContent = isStore(game)
        ? "GameStrike removes this custom shortcut entry and its custom cover. The executable on disk is untouched."
        : "GameStrike deletes its library copy of the game files. Your original download is not touched.";
    }
    if (name === "args") { $("args-input").value = (game.args || []).map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(" "); $("args-title").textContent = `Arguments for ${game.title}`; }
    if (name === "stores") renderStoreSettings();
    if (name === "settings") {
      settingsText();
      $("settings-problems").hidden = !state.problems.length;
      $("settings-problems").textContent = `Inspect ${plural(state.problems.length, "unreadable folder", "unreadable folders")}`;
    }
    if (name === "problems") {
      $("problems-list").replaceChildren(...state.problems.map((problem) => {
        const li = document.createElement("li");
        li.textContent = problem;
        return li;
      }));
    }
    state.dialog = name;
    dialogs[name].node.hidden = false;
    window.dispatchEvent(new CustomEvent("gamestrike:view", { detail: { view: { settings: "settings", problems: "settings", about: "about" }[name] || (state.detailId ? "saves" : "settings"), instant: state.capturing } }));
    sound.play("open");
    const first = $(dialogs[name].first);
    first.focus();
    if (name === "rename" || name === "source" || name === "args") first.select();
  }

  function closeDialog({ restore = true, silent = false } = {}) {
    if (!state.dialog) return;
    dialogs[state.dialog].node.hidden = true;
    state.dialog = null;
    window.dispatchEvent(new CustomEvent("gamestrike:view", { detail: { view: state.detailId ? (state.saves ? "saves" : "detail") : "library", instant: false } }));
    if (!silent) sound.play("back");
    if (!restore) return;
    if (state.detailId && returnFocus && el.detail.contains(returnFocus) && !returnFocus.disabled) returnFocus.focus();
    else if (state.detailId) $("d-play").focus();
    else layoutFocus(true);
  }

  function moveDialogFocus(step) {
    if (!state.dialog) return;
    moveWithin(dialogs[state.dialog].node, step < 0 ? "up" : "down");
  }

  $("network-cancel").addEventListener("click", () => closeDialog());
  $("network-confirm").addEventListener("click", () => { const game = dialogGame; closeDialog({ silent: true }); closeDetail({ restore: false, silent: true }); launch(game, true); layoutFocus(true); });
  $("rename-cancel").addEventListener("click", () => closeDialog());
  $("rename-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const game = dialogGame;
    const title = core.cleanTitle($("rename-input").value);
    if (!game || !title) { $("rename-error").hidden = false; $("rename-input").focus(); sound.play("error"); return; }
    closeDialog({ silent: true });
    sound.play("select");
    if (title !== game.title) send({ type: "rename_game", id: game.id, title });
  });
  $("source-cancel").addEventListener("click", () => closeDialog());
  $("source-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const game = dialogGame;
    const raw = $("source-input").value;
    const source = raw.trim() ? core.cleanSource(raw) : "";
    if (!game || source === null) { $("source-error").hidden = false; $("source-input").focus(); sound.play("error"); return; }
    closeDialog({ silent: true });
    sound.play("select");
    if (source !== (game.source || "")) send({ type: "set_source", id: game.id, source });
  });
  $("reset-cancel").addEventListener("click", () => closeDialog());
  $("reset-confirm").addEventListener("click", () => { const game = dialogGame; closeDialog({ silent: true }); if (game) send({ type: "reset_saves", id: game.id }); });
  $("remove-cancel").addEventListener("click", () => closeDialog());
  $("remove-confirm").addEventListener("click", () => {
    const game = dialogGame;
    const keep = $("remove-keep").checked;
    closeDialog({ silent: true });
    closeDetail({ restore: false, silent: true });
    if (game && isStore(game)) send({ type: "remove_program", id: game.id });
    else if (game) send({ type: "remove_game", id: game.id, keep_saves: keep });
    layoutFocus(true);
  });
  $("settings-sound").addEventListener("click", () => { sound.toggle(); settingsText(); });
  $("settings-problems").addEventListener("click", () => openDialog("problems"));
  $("settings-stores").addEventListener("click", () => openDialog("stores"));

  function refreshStores() {
    if (state.scanning) return;
    state.refreshRequested = true;
    sound.play("select");
    send({ type: "refresh_stores" });
  }
  $("add-html").addEventListener("click", () => { closeDialog({ silent: true }); importGame(); });
  $("add-program").addEventListener("click", () => { closeDialog({ silent: true }); sound.play("open"); send({ type: "add_program" }); });
  $("add-refresh").addEventListener("click", () => { closeDialog({ silent: true }); refreshStores(); });
  $("add-close").addEventListener("click", () => closeDialog());
  $("stores-refresh").addEventListener("click", () => { closeDialog({ silent: true }); refreshStores(); });
  $("stores-close").addEventListener("click", () => closeDialog());

  function renderStoreSettings() {
    const list = $("stores-list");
    list.replaceChildren(...state.stores.map((status) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "slab";
      button.disabled = !status.supported;
      const where = status.supported ? (status.enabled ? `${plural(status.games, "game", "games")}` : "Disabled") : "Windows only";
      button.textContent = `${status.name}: ${status.enabled ? "Enabled" : "Off"} · ${where}`;
      button.setAttribute("aria-pressed", String(status.enabled));
      button.addEventListener("click", () => {
        status.enabled = !status.enabled;
        sound.play("select");
        send({ type: "set_store_enabled", store: status.key, enabled: status.enabled });
        renderStoreSettings();
        $("stores-list").querySelector(`[data-store="${status.key}"]`)?.focus();
      });
      button.dataset.store = status.key;
      return button;
    }));
  }
  $("args-cancel").addEventListener("click", () => closeDialog());
  $("args-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const game = dialogGame;
    const value = $("args-input").value;
    if (!game || value.length > 600) { $("args-error").hidden = false; sound.play("error"); return; }
    closeDialog({ silent: true });
    sound.play("select");
    send({ type: "set_program", id: game.id, args: value });
  });
  $("settings-about").addEventListener("click", () => openDialog("about"));
  $("settings-close").addEventListener("click", () => closeDialog());
  $("problems-close").addEventListener("click", () => closeDialog());
  $("close-about").addEventListener("click", () => closeDialog());
  for (const { node } of Object.values(dialogs)) {
    node.addEventListener("mousedown", (event) => { if (event.target === node) closeDialog(); });
  }

  // Full Detail Sheet actions.
  const detailGame = () => gameById(state.detailId);
  $("d-play").addEventListener("click", () => { const game = detailGame(); closeDetail({ restore: false, silent: true }); launch(game, false); layoutFocus(true); });
  $("d-network").addEventListener("click", () => openDialog("network"));
  $("d-favorite").addEventListener("click", () => toggleFavorite(detailGame()));
  $("d-cover").addEventListener("click", () => { const game = detailGame(); if (game) { sound.play("open"); send({ type: "pick_cover", id: game.id }); } });
  $("d-undo-cover").addEventListener("click", () => { const game = detailGame(); if (game) send({ type: "undo_cover", id: game.id }); });
  $("d-reset-cover").addEventListener("click", () => { const game = detailGame(); if (game) send({ type: "reset_cover", id: game.id }); });
  $("d-source").addEventListener("click", () => openDialog("source"));
  $("d-rename").addEventListener("click", () => openDialog("rename"));
  $("d-saves").addEventListener("click", () => showSaves(true));
  $("d-close").addEventListener("click", () => closeDetail());
  $("d-folder").addEventListener("click", () => { const game = detailGame(); if (game) send({ type: "open_install_folder", id: game.id }); });
  $("d-hide").addEventListener("click", () => {
    const game = detailGame();
    if (!game) return;
    sound.play("select");
    send({ type: "set_hidden", id: game.id, hidden: !game.hidden });
    if (!game.hidden) closeDetail();
  });
  $("d-args").addEventListener("click", () => openDialog("args"));
  $("d-workdir").addEventListener("click", () => { const game = detailGame(); if (game) { sound.play("open"); send({ type: "pick_working_folder", id: game.id }); } });
  $("d-remove-program").addEventListener("click", () => openDialog("remove"));
  $("s-clear").addEventListener("click", () => openDialog("reset"));
  $("s-remove").addEventListener("click", () => openDialog("remove"));
  $("s-back").addEventListener("click", () => showSaves(false));

  // Live Inspector actions.
  const inspectedGame = () => state.visible[state.gridIndex] || null;
  $("insp-play")?.addEventListener("click", () => launch(inspectedGame(), false));
  $("insp-network")?.addEventListener("click", () => openDialog("network"));
  $("insp-folder")?.addEventListener("click", () => { const game = inspectedGame(); if (game) send({ type: "open_install_folder", id: game.id }); });
  $("insp-favorite")?.addEventListener("click", () => toggleFavorite(inspectedGame()));
  $("insp-more")?.addEventListener("click", () => openDetail());
  $("insp-cover")?.addEventListener("click", () => { const game = inspectedGame(); if (game) { sound.play("open"); send({ type: "pick_cover", id: game.id }); } });
  $("insp-rename")?.addEventListener("click", () => openDialog("rename"));
  $("insp-saves")?.addEventListener("click", () => openDialog("reset"));
  $("insp-hide")?.addEventListener("click", () => { const game = inspectedGame(); if (game) { sound.play("select"); send({ type: "set_hidden", id: game.id, hidden: !game.hidden }); } });
  $("insp-remove")?.addEventListener("click", () => openDialog("remove"));

  // Command Bar & Sidebar controls.
  $("toolbar-sort")?.addEventListener("click", () => cycleSort());
  $("view-grid-btn")?.addEventListener("click", () => { sound.play("select"); setLayout("grid"); });
  $("view-list-btn")?.addEventListener("click", () => { sound.play("select"); setLayout("list"); });
  $("toggle-inspector")?.addEventListener("click", () => { sound.play("select"); toggleInspector(); });
  $("toolbar-scan")?.addEventListener("click", () => refreshStores());
  $("toolbar-add")?.addEventListener("click", () => openDialog("add"));
  $("add-game").addEventListener("click", () => openDialog("add"));
  $("open-stores")?.addEventListener("click", () => openDialog("stores"));
  $("settings").addEventListener("click", () => openDialog("settings"));
  $("power").addEventListener("click", () => { if (state.running) toast("Close the game first.", true); else send({ type: "quit" }); });
  $("problems-banner-btn")?.addEventListener("click", () => openDialog("problems"));
  $("search-clear-btn")?.addEventListener("click", () => { setQuery(""); el.search.focus(); });
  $("empty-scan")?.addEventListener("click", () => refreshStores());

  el.search.addEventListener("input", () => setQuery(el.search.value));
  el.search.addEventListener("focus", () => { state.zone = "sidebar"; state.sideIndex = 0; document.body.dataset.zone = "sidebar"; });
  el.search.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === "ArrowDown") { event.preventDefault(); event.stopPropagation(); if (event.key === "ArrowDown") { state.sideIndex = 1; layoutFocus(true); } else if (state.visible.length) { state.zone = "grid"; layoutFocus(true); } }
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); if (el.search.value) setQuery(""); else if (state.visible.length) { state.zone = "grid"; layoutFocus(true); } }
  });
  $("empty-action").addEventListener("click", () => {
    const action = $("empty-action").dataset.action;
    if (action === "add") openDialog("add");
    else if (action === "clear") setQuery("");
    else setFilter("all");
  });
  for (const prompt of document.querySelectorAll(".prompt")) prompt.addEventListener("click", () => handleAction(prompt.dataset.button));

  // ---------- keyboard ----------
  document.addEventListener("keydown", (event) => {
    document.body.dataset.input = "keyboard";
    if (state.dialog) {
      if (event.key === "Escape") { event.preventDefault(); closeDialog(); return; }
      if (event.key === "Tab") { event.preventDefault(); moveDialogFocus(event.shiftKey ? -1 : 1); return; }
      const typing = document.activeElement?.tagName === "INPUT" && document.activeElement.type !== "checkbox";
      if (!typing && (event.key === "ArrowLeft" || event.key === "ArrowUp")) { event.preventDefault(); moveDialogFocus(-1); }
      if (!typing && (event.key === "ArrowRight" || event.key === "ArrowDown")) { event.preventDefault(); moveDialogFocus(1); }
      return;
    }
    if (document.activeElement === el.search) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") { event.preventDefault(); focusSearch(); return; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "o") { event.preventDefault(); openDialog("add"); return; }
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (state.detailId) {
      if (event.key === "Escape" || event.key === "Backspace") { event.preventDefault(); back(); return; }
      if (event.key === "Tab") { event.preventDefault(); moveWithin(el.detail, event.shiftKey ? "up" : "down"); return; }
      const arrows = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };
      if (arrows[event.key]) { event.preventDefault(); moveWithin(el.detail, arrows[event.key]); return; }
      if (event.key.toLowerCase() === "f") { event.preventDefault(); toggleFavorite(detailGame()); }
      if (event.key.toLowerCase() === "n" && !isStore(detailGame())) { event.preventDefault(); openDialog("network"); }
      if (event.key.toLowerCase() === "o" && isStore(detailGame())) { event.preventDefault(); $("d-folder").click(); }
      return;
    }
    if (document.activeElement?.classList?.contains("splitter") && (event.key === "ArrowLeft" || event.key === "ArrowRight")) return;
    const arrows = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down", Home: "home", End: "end" };
    if (arrows[event.key]) { event.preventDefault(); navigate(arrows[event.key]); return; }
    switch (event.key) {
      case "Enter": case " ": event.preventDefault(); activate(); break;
      case "Tab": event.preventDefault(); toggleZone(); break;
      case "i": case "I": case "ContextMenu": event.preventDefault(); if (state.zone === "grid") openDetail(); break;
      case "]": event.preventDefault(); toggleInspector(); break;
      case "g": case "G": event.preventDefault(); setLayout(state.layout === "grid" ? "list" : "grid"); break;
      case "r": case "R": event.preventDefault(); refreshStores(); break;
      case "n": case "N": event.preventDefault(); if (state.zone === "grid" && !isStore(focusedGame())) openDialog("network"); break;
      case "f": case "F": event.preventDefault(); if (state.zone === "grid") toggleFavorite(focusedGame()); break;
      case "s": case "S": event.preventDefault(); cycleSort(); break;
      case "F2": event.preventDefault(); if (state.zone === "grid") openDialog("rename"); break;
      case "Delete": event.preventDefault(); if (state.zone === "grid") openDialog("remove"); break;
      case "/": event.preventDefault(); focusSearch(); break;
      case "m": case "M": event.preventDefault(); sound.toggle(); toast(`Sounds ${sound.enabled ? "on" : "off"}.`); break;
      case "Escape": case "Backspace": event.preventDefault(); back(); break;
    }
  });

  function focusSearch() {
    state.zone = "sidebar";
    state.sideIndex = 0;
    layoutFocus(false);
    el.search.focus();
    el.search.select();
  }

  // ---------- controller ----------
  const readPad = core.createPadReader();
  function pollPad(now) {
    const pad = Array.from(navigator.getGamepads?.() || []).find(Boolean) || null;
    const actions = readPad(pad, now);
    if (actions.length && (!state.booted || document.body.classList.contains("assembling"))) { skipBoot(); requestAnimationFrame(pollPad); return; }
    if (actions.length && !state.running && document.hasFocus()) {
      sound.unlock();
      for (const action of actions) { document.body.dataset.input = "pad"; handleAction(action); }
    }
    requestAnimationFrame(pollPad);
  }

  function handleAction(action) {
    if (state.dialog) {
      if (action === "b") closeDialog();
      else if (action === "a") document.activeElement?.click();
      else if (action === "left" || action === "up") moveDialogFocus(-1);
      else if (action === "right" || action === "down") moveDialogFocus(1);
      return;
    }
    if (state.detailId) {
      if (action === "b") back();
      else if (action === "a") document.activeElement?.click();
      else if (action === "x") { if (isStore(detailGame())) $("d-folder").click(); else openDialog("network"); }
      else if (action === "y") toggleFavorite(detailGame());
      else if (["left", "right", "up", "down"].includes(action)) moveWithin(el.detail, action);
      return;
    }
    if (["left", "right", "up", "down"].includes(action)) navigate(action);
    else if (action === "a") activate();
    else if (action === "x") toggleZone();
    else if (action === "y") cycleSort();
    else if (action === "menu") { if (state.zone === "grid") openDetail(); }
    else if (action === "b") back();
  }

  // ---------- messages from the trusted Rust launcher ----------
  function receive(message) {
    switch (message.type) {
      case "library": {
        state.games = core.mergeLibrary(message.games, message.store_games);
        state.stores = Array.isArray(message.stores) ? message.stores : [];
        state.scanning = message.scanning === true;
        state.problems = Array.isArray(message.problems) ? message.problems : [];
        $("synthetic").hidden = message.synthetic !== true;
        state.running = message.running || null;
        pauseScene(Boolean(state.running));
        state.loaded = true;
        render({ focus: !state.dialog && state.booted && !state.detailId && document.activeElement !== el.search });
        if (state.detailId) cradle(gameById(state.detailId));
        if (state.pendingFocus) {
          const index = state.visible.findIndex((game) => game.id === state.pendingFocus);
          state.pendingFocus = null;
          if (index >= 0) { state.zone = "grid"; state.gridIndex = index; layoutFocus(true); }
        }
        if (state.dialog === "stores") renderStoreSettings();
        drawFrame();
        break;
      }
      case "stores_refreshed":
        if (state.refreshRequested) toast(`Store libraries refreshed: ${plural(message.installed, "installed game", "installed games")} found.`);
        state.refreshRequested = false;
        break;
      case "store_started":
        toast(message.message);
        break;
      case "program_added":
        state.query = "";
        el.search.value = "";
        state.filter = "all";
        state.pendingFocus = message.id;
        sound.play("select");
        toast(message.message);
        break;
      case "importing":
        toast(`Adding ${message.name}…`);
        break;
      case "pick_cancelled":
        state.importing = false;
        break;
      case "imported":
        state.importing = false;
        state.query = "";
        el.search.value = "";
        state.filter = "all";
        state.pendingFocus = message.game.id;
        sound.play("select");
        toast(message.already_present
          ? `${message.game.title} is already in your library. Its saves were kept.`
          : message.restored_saves
            ? `${message.game.title} is back, with the saves you kept.`
            : `${message.game.title} was added to your library.`);
        break;
      case "player_started":
        state.launching = false;
        state.running = message.id;
        pauseScene(true);
        toast(message.network ? "Game opened with network access." : "Game opened offline in its own window.");
        render();
        break;
      case "player_exited":
        if (state.running === message.id) state.running = null;
        pauseScene(Boolean(state.running));
        state.launching = false;
        toast(message.message, !message.ok);
        render({ focus: !state.dialog && !state.detailId });
        break;
      case "managed":
      case "removed":
        toast(message.message);
        break;
      case "error":
        if (message.operation === "import") state.importing = false;
        if (message.operation === "launch") state.launching = false;
        toast(message.message, true);
        break;
    }
  }

  // Used only by the launcher's explicit --capture-view option to stage a screenshot. Captures
  // start from the default look and never change saved preferences.
  function capture(view) {
    state.capturing = true;
    sound.stop();
    applyStyle(core.styleFor(null), false);
    const bootSecond = view === "boot" ? 3.5 : /^boot-\d+(\.\d+)?$/.test(view) ? Number(view.slice(5)) : null;
    if (bootSecond !== null) {
      document.body.classList.remove("reduce-motion");
      clearTimeout(bootTimer);
      clearTimeout(assembleTimer);
      sound.stopBoot();
      if (!window.WebGL2RenderingContext || ["static", "none"].includes(document.body.dataset.scene)) {
        delete document.body.dataset.boot;
        el.boot.style.setProperty("--seek", "2.9s");
        el.boot.classList.remove("done");
        el.boot.classList.add("frozen");
        setView("boot", true);
        return;
      }
      state.bootCapture = bootSecond;
      document.body.dataset.boot = "cinema";
      document.body.classList.add("boot-frozen");
      document.documentElement.style.setProperty("--seek", `${bootSecond}s`);
      document.documentElement.style.setProperty("--aseek", `${Math.max(0, bootSecond - CINEMA.assemble / 1000)}s`);
      signalScene({ action: "freeze", t: bootSecond });
      const hold = () => {
        void document.body.offsetWidth;
        for (const animation of document.getAnimations?.() || []) {
          if (!animation.animationName?.startsWith("gs-")) continue;
          animation.pause();
          animation.currentTime = 0;
        }
      };
      hold();
      for (const delay of [0, 40, 120]) setTimeout(hold, delay);
      if (bootSecond >= CINEMA.assemble / 1000) {
        state.booted = false;
        finishBoot({ assemble: true });
        if (bootSecond >= CINEMA.end / 1000) endAssembly();
      } else {
        el.boot.classList.remove("done");
        setView("boot", true);
      }
      return;
    }
    skipBoot();
    document.body.classList.add("reduce-motion");
    document.body.dataset.input = view === "focus" ? "keyboard" : "pad";
    state.filter = view === "favorites" ? "favorites" : view === "stores" ? "store:steam" : "all";
    if (view === "filters") {
      const source = core.buildFilters(state.games).find((filter) => filter.key.startsWith("source:"));
      if (source) state.filter = source.key;
    }
    if (view === "search") { el.search.value = "orbit"; setQuery("orbit"); }
    state.zone = view === "filters" ? "sidebar" : "grid";
    state.gridIndex = 0;
    render({ focus: false });
    if (view === "filters") state.sideIndex = Math.max(0, sidebarItems().findIndex((node) => node.dataset.filter === state.filter));
    if (view === "long") {
      let best = 0;
      state.visible.forEach((game, index) => { if (game.title.length > state.visible[best].title.length) best = index; });
      state.gridIndex = best;
    } else if (view === "store-detail" || view === "stores") {
      const covered = state.visible.findIndex((game) => isStore(game) && game.cover === "store");
      state.gridIndex = Math.max(0, covered);
    } else if (view === "focus" || view === "controller" || view === "detail" || view === "saves" || view === "moving" || view === "launch") {
      const covered = state.visible.findIndex((game) => game.cover === "custom");
      state.gridIndex = covered > 0 ? covered : Math.min(1, state.visible.length - 1);
    }
    layoutFocus(false);
    el.grid.children[state.gridIndex]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    paintCovers();
    if (view === "detail" || view === "saves" || view === "launch" || view === "moving" || view === "store-detail") openDetail();
    if (view === "add-menu") openDialog("add");
    if (view === "store-settings") openDialog("stores");
    if (view === "saves") showSaves(true);
    if (view === "launch") openDialog("network");
    if (view === "settings") openDialog("settings");
    if (view === "about") openDialog("about");
    if (view === "moving") {
      document.body.classList.add("mid-move");
      scenePending.freeze = { from: "library", to: "detail", progress: 0.5 };
      window.dispatchEvent(new CustomEvent("gamestrike:freeze", { detail: scenePending.freeze }));
      return;
    }
    window.dispatchEvent(new CustomEvent("gamestrike:view", { detail: { view: state.saves ? "saves" : document.body.dataset.view, instant: true } }));
    drawFrame();
  }

  // Used only by --capture-view: true once a staged view has drawn.
  let readySince = 0;
  function ready() {
    if (!state.capturing) return true;
    if (!drawn()) { readySince = 0; return false; }
    if (!readySince) readySince = performance.now();
    return performance.now() - readySince >= 200;
  }
  function drawn() {
    if (document.fonts && document.fonts.status !== "loaded") return false;
    if (!document.body.dataset.scene) return false;
    if (document.body.dataset.view !== "boot") {
      const stage = getComputedStyle(el.frame.parentElement);
      if (Number(stage.opacity) < 0.99 || stage.visibility === "hidden" || stage.display === "none") return false;
    }
    if (state.bootCapture !== undefined && document.body.dataset.scene === "webgl") {
      if (document.body.dataset.bootFrame !== String(state.bootCapture)) return false;
      if (state.bootCapture >= 3 && state.bootCapture < 5 && document.body.dataset.bootLogo !== "ready") return false;
    }
    if (state.detailId && document.body.dataset.scene === "webgl" && (!document.body.dataset.cradle || document.body.dataset.cradle === "loading")) return false;
    if (state.booted && !el.grid.hidden) {
      const tiles = [...el.grid.children].slice(0, state.metrics.columns * 4);
      for (const node of tiles) {
        const art = node.querySelector(".tile-art")?.firstChild;
        if (!art || (art.tagName === "IMG" && !(art.complete && art.naturalWidth > 0))) return false;
      }
    }
    return true;
  }

  window.GameStrike = Object.freeze({ receive, capture, ready });
  window.addEventListener("resize", () => { applyMetrics(); requestAnimationFrame(() => { for (const art of el.grid.querySelectorAll(".tile-art")) art.replaceChildren(); paintCovers(); }); });
  if (window.ResizeObserver) new ResizeObserver(fitFilters).observe(el.filters);
  document.fonts?.ready?.then(() => { window.GameStrikeCovers?.clearCache(); for (const art of el.grid.querySelectorAll(".tile-art")) art.replaceChildren(); paintCovers(); drawFrame(); });
  setLayout(state.layout, false);
  applyMetrics();
  startBoot();
  requestAnimationFrame(pollPad);
  send({ type: "ready" });
})();
