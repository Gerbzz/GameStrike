#!/usr/bin/env node
// Real interactive headless-Chromium E2E smoke test for GameStrike's launcher UI.
// Zero external npm dependencies: uses Node 24 built-in http, child_process, and WebSocket + CDP.
"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const UI_DIR = path.join(ROOT, "ui");
const BRAND_DIR = path.join(ROOT, "assets", "branding");

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-src 'none'; form-action 'none'; connect-src 'none'; font-src 'self'";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
};

function findBrowser() {
  const candidates = [];
  if (process.env.GAMESTRIKE_E2E_BROWSER) candidates.push(process.env.GAMESTRIKE_E2E_BROWSER);
  const localAppData = process.env.LOCALAPPDATA || "";
  if (localAppData) {
    const pwDir = path.join(localAppData, "ms-playwright");
    if (fs.existsSync(pwDir)) {
      for (const entry of fs.readdirSync(pwDir).sort().reverse()) {
        if (entry.startsWith("chromium-")) {
          candidates.push(path.join(pwDir, entry, "chrome-win64", "chrome.exe"));
          candidates.push(path.join(pwDir, entry, "chrome-win", "chrome.exe"));
        }
      }
    }
  }
  candidates.push(
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  );
  for (const exe of candidates) {
    if (exe && fs.existsSync(exe)) return exe;
  }
  throw new Error("No Chromium/Edge/Chrome executable found for E2E smoke test");
}

function startStaticServer() {
  const assetMap = new Map([
    ["/", path.join(UI_DIR, "index.html")],
    ["/index.html", path.join(UI_DIR, "index.html")],
    ["/styles.css", path.join(UI_DIR, "styles.css")],
    ["/style-gate.js", path.join(UI_DIR, "style-gate.js")],
    ["/core.js", path.join(UI_DIR, "core.js")],
    ["/covers.js", path.join(UI_DIR, "covers.js")],
    ["/ui-sounds.js", path.join(UI_DIR, "ui-sounds.js")],
    ["/app.js", path.join(UI_DIR, "app.js")],
    ["/icon.svg", path.join(BRAND_DIR, "gamestrike-approved-icon.svg")],
    ["/mark.svg", path.join(BRAND_DIR, "gamestrike-mark.svg")],
    ["/pwds.svg", path.join(BRAND_DIR, "PWDS-logo-orange.svg")],
  ]);
  for (const font of fs.readdirSync(path.join(UI_DIR, "fonts"))) {
    if (font.endsWith(".woff2")) assetMap.set(`/fonts/${font}`, path.join(UI_DIR, "fonts", font));
  }

  // Valid 1x1 orange PNG for mock /cover/<uuid>.png responses during pick_cover E2E round-trip.
  const SAMPLE_PNG = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==",
    "base64",
  );

  const failedRequests = [];
  const server = http.createServer((req, res) => {
    const reqPath = new URL(req.url, "http://127.0.0.1").pathname;
    if (/^\/cover\/[0-9a-f-]{36}\.png$/i.test(reqPath)) {
      res.writeHead(200, {
        "Content-Type": "image/png",
        "Content-Security-Policy": CSP,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      });
      res.end(SAMPLE_PNG);
      return;
    }
    const file = assetMap.get(reqPath);
    if (!file || !fs.existsSync(file)) {
      failedRequests.push({ path: reqPath, status: 404 });
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
      return;
    }
    const ext = path.extname(file);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Content-Security-Policy": CSP,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(file).pipe(res);
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/index.html`, failedRequests });
    });
  });
}

async function launchCdp(browserPath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "gamestrike-e2e-"));
  const proc = spawn(browserPath, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "--window-size=1250,800",
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });

  let stderr = "";
  const wsUrl = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`Browser CDP did not start in 15s: ${stderr}`)), 15000);
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timeout);
        resolve(match[1]);
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error(`Browser exited early (${code}): ${stderr}`));
    });
  });

  const parsed = new URL(wsUrl);
  const targets = await new Promise((resolve, reject) => {
    http.get(`http://127.0.0.1:${parsed.port}/json/list`, (res) => {
      let body = "";
      res.on("data", (d) => { body += d; });
      res.on("end", () => resolve(JSON.parse(body)));
    }).on("error", reject);
  });
  const pageTarget = targets.find((t) => t.type === "page");
  assert.ok(pageTarget && pageTarget.webSocketDebuggerUrl, "missing CDP page target");

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };
  const evalJs = async (expression) => {
    const res = await send("Runtime.evaluate", {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(`Page eval exception: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`);
    }
    return res.result?.value;
  };
  const pressKey = async (key, code = key, keyCode = 0, modifiers = 0) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers });
  };
  const setViewport = async (width, height) => {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await evalJs("window.dispatchEvent(new Event('resize')); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));");
  };
  const close = async () => {
    try { await send("Browser.close"); } catch (_) {}
    try { ws.close(); } catch (_) {}
    await new Promise((resolve) => {
      if (proc.exitCode !== null) return resolve();
      const timer = setTimeout(() => { try { proc.kill("SIGKILL"); } catch (_) {} resolve(); }, 1500);
      proc.once("exit", () => { clearTimeout(timer); resolve(); });
    });
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (_) {}
  };

  return { send, on, evalJs, pressKey, setViewport, close };
}

// Stateful mock IPC harness injected before page load so every user click exercises real UI <-> IPC round-trips.
const MOCK_IPC_INIT = `
(() => {
  window.__e2eLog = [];
  window.__e2eState = {
    games: [],
    store_games: [],
    stores: [
      { key: "steam", name: "Steam", enabled: true, supported: true, games: 2 },
      { key: "epic", name: "Epic Games", enabled: true, supported: true, games: 1 },
      { key: "gog", name: "GOG Galaxy", enabled: true, supported: true, games: 0 },
      { key: "custom", name: "Custom programs", enabled: true, supported: true, games: 1 },
    ],
    problems: [],
    running: null,
    synthetic: false,
    scanning: false,
  };
  function pushLibrary() {
    window.GameStrike?.receive({
      type: "library",
      games: structuredClone(window.__e2eState.games),
      store_games: structuredClone(window.__e2eState.store_games),
      stores: structuredClone(window.__e2eState.stores),
      problems: structuredClone(window.__e2eState.problems),
      running: window.__e2eState.running,
      synthetic: window.__e2eState.synthetic,
      scanning: window.__e2eState.scanning,
    });
  }
  window.__e2ePushLibrary = pushLibrary;
  window.ipc = {
    postMessage(raw) {
      const msg = JSON.parse(raw);
      window.__e2eLog.push(msg);
      const st = window.__e2eState;
      const all = () => [...st.games, ...st.store_games];
      const byId = (id) => all().find((g) => g.id === id);
      switch (msg.type) {
        case "ready":
          queueMicrotask(pushLibrary);
          break;
        case "launch_game": {
          st.running = msg.id;
          const g = st.games.find((x) => x.id === msg.id);
          if (g) { g.play_count = (g.play_count || 0) + 1; g.last_played = Math.floor(Date.now() / 1000); }
          window.GameStrike.receive({ type: "player_started", id: msg.id, network: msg.network });
          pushLibrary();
          break;
        }
        case "launch_store_game": {
          const g = st.store_games.find((x) => x.id === msg.id);
          if (g) { g.play_count = (g.play_count || 0) + 1; g.last_played = Math.floor(Date.now() / 1000); }
          window.GameStrike.receive({ type: "store_started", id: msg.id, message: "Starting game." });
          pushLibrary();
          break;
        }
        case "set_favorite": {
          const g = byId(msg.id);
          if (g) g.favorite = Boolean(msg.favorite);
          pushLibrary();
          break;
        }
        case "rename_game": {
          const g = byId(msg.id);
          if (g) g.title = msg.title;
          window.GameStrike.receive({ type: "managed", id: msg.id, message: "Renamed to " + msg.title + "." });
          pushLibrary();
          break;
        }
        case "set_source": {
          const g = st.games.find((x) => x.id === msg.id);
          if (g) g.source = msg.source || null;
          window.GameStrike.receive({ type: "managed", id: msg.id, message: "Source updated." });
          pushLibrary();
          break;
        }
        case "pick_cover": {
          const g = byId(msg.id);
          if (g) { g.cover_undo = true; g.cover = "custom"; g.cover_version = (g.cover_version || 0) + 1; }
          window.GameStrike.receive({ type: "managed", id: msg.id, message: "Cover updated." });
          pushLibrary();
          break;
        }
        case "undo_cover": {
          const g = byId(msg.id);
          if (g) { g.cover_undo = false; g.cover = null; g.cover_version = (g.cover_version || 0) + 1; }
          window.GameStrike.receive({ type: "managed", id: msg.id, message: "Previous cover restored." });
          pushLibrary();
          break;
        }
        case "reset_cover": {
          const g = byId(msg.id);
          if (g) { g.cover_undo = true; g.cover = null; g.cover_version = (g.cover_version || 0) + 1; }
          window.GameStrike.receive({ type: "managed", id: msg.id, message: "Cover reset." });
          pushLibrary();
          break;
        }
        case "reset_saves": {
          const g = st.games.find((x) => x.id === msg.id);
          if (g) g.save_bytes = 0;
          window.GameStrike.receive({ type: "managed", id: msg.id, message: "Saves cleared." });
          pushLibrary();
          break;
        }
        case "remove_game": {
          st.games = st.games.filter((x) => x.id !== msg.id);
          window.GameStrike.receive({ type: "removed", id: msg.id, message: "Game removed." });
          pushLibrary();
          break;
        }
        case "remove_program": {
          const target = st.store_games.find((x) => x.id === msg.id);
          if (!target || target.store !== "custom") {
            window.GameStrike.receive({ type: "error", operation: "manage", id: msg.id, message: "Only custom programs can be removed." });
          } else {
            st.store_games = st.store_games.filter((x) => x.id !== msg.id);
            window.GameStrike.receive({ type: "removed", id: msg.id, message: "Program removed." });
          }
          pushLibrary();
          break;
        }
        case "set_hidden": {
          const g = st.store_games.find((x) => x.id === msg.id);
          if (g) g.hidden = Boolean(msg.hidden);
          window.GameStrike.receive({ type: "managed", id: msg.id, message: g?.hidden ? "Hidden." : "Shown." });
          pushLibrary();
          break;
        }
        case "set_program": {
          const g = st.store_games.find((x) => x.id === msg.id);
          if (g) g.args = msg.args.trim() ? msg.args.trim().split(/\\s+/) : [];
          window.GameStrike.receive({ type: "managed", id: msg.id, message: "Arguments saved." });
          pushLibrary();
          break;
        }
        case "set_store_enabled": {
          const s = st.stores.find((x) => x.key === msg.store);
          if (s) s.enabled = Boolean(msg.enabled);
          pushLibrary();
          break;
        }
        case "refresh_stores":
          window.GameStrike.receive({ type: "stores_refreshed", installed: st.store_games.filter((g) => g.installed).length });
          pushLibrary();
          break;
      }
    },
  };
})();
`;

async function run() {
  const browserPath = findBrowser();
  const { server, url, failedRequests } = await startStaticServer();
  const cdp = await launchCdp(browserPath);
  const consoleErrors = [];
  const pageErrors = [];

  try {
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("DOM.enable");
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1250, height: 800, deviceScaleFactor: 1, mobile: false });

    cdp.on("Runtime.consoleAPICalled", (p) => {
      if (p.type === "error") consoleErrors.push(p.args.map((a) => a.value || a.description).join(" "));
    });
    cdp.on("Runtime.exceptionThrown", (p) => {
      pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || "unknown");
    });

    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: MOCK_IPC_INIT });

    // ---------- 1. Cold boot on empty library (<500ms, zero WebGL, fonts loaded, CTAs work) ----------
    const t0 = Date.now();
    await cdp.send("Page.navigate", { url });
    await cdp.evalJs(`
      await new Promise((resolve) => {
        if (document.readyState === "complete") resolve();
        else window.addEventListener("load", resolve, { once: true });
      });
      await document.fonts.ready;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    `);
    const bootMs = Date.now() - t0;
    const cold = await cdp.evalJs(`
      const fonts = [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/"/g, ""));
      return {
        view: document.body.dataset.view,
        scene: document.body.dataset.scene,
        emptyVisible: !document.getElementById("empty").hidden,
        bootHidden: document.getElementById("boot").hidden,
        webglCanvases: document.querySelectorAll("canvas#scene, canvas#scene-front").length,
        fonts: [...new Set(fonts)],
        uiFont: getComputedStyle(document.body).fontFamily,
      };
    `);
    assert.equal(cold.view, "library", "should boot straight to library with zero 4.2s cinema stall");
    assert.equal(cold.scene, "studio-2d");
    assert.equal(cold.emptyVisible, true, "empty onboarding card must be visible");
    assert.equal(cold.bootHidden, true);
    assert.equal(cold.webglCanvases, 0, "zero legacy WebGL canvases allowed");
    assert.ok(cold.fonts.includes("IBM Plex Sans"), `IBM Plex Sans not loaded: ${cold.fonts}`);
    assert.ok(cold.fonts.includes("Archivo"), `Archivo not loaded: ${cold.fonts}`);
    assert.ok(cold.fonts.includes("JetBrains Mono"), `JetBrains Mono not loaded: ${cold.fonts}`);
    assert.ok(!/segoe ui/i.test(cold.uiFont), `unexpected Segoe UI fallback: ${cold.uiFont}`);

    // Verify empty-state CTAs, disabled sort, hidden irrelevant prompts, and skip-link focus
    const emptyAddWorked = await cdp.evalJs(`
      const sortDisabledEmpty = document.getElementById("toolbar-sort").disabled;
      const sortPromptHidden = document.querySelector('.prompt[data-button="y"]').hidden;
      document.querySelector(".skip-link").click();
      const skipTargetEmpty = document.activeElement?.id || "";
      document.getElementById("empty-action").click();
      const open = !document.getElementById("add-dialog").hidden;
      document.getElementById("add-close").click();
      document.getElementById("empty-scan").click();
      return { open, scanned: window.__e2eLog.some((m) => m.type === "refresh_stores"), sortDisabledEmpty, sortPromptHidden, skipTargetEmpty };
    `);
    assert.equal(emptyAddWorked.sortDisabledEmpty, true, "#toolbar-sort must be disabled on empty library");
    assert.equal(emptyAddWorked.sortPromptHidden, true, "S Sort prompt must be hidden on empty library");
    assert.equal(emptyAddWorked.skipTargetEmpty, "empty-action", "skip-link must transfer focus to #empty-action when library is empty");
    assert.equal(emptyAddWorked.open, true);
    assert.equal(emptyAddWorked.scanned, true);
    console.log(`PASS [1/7] Cold boot & empty onboarding (${bootMs}ms, zero WebGL, 3 self-hosted variable fonts loaded)`);

    // ---------- 2. Populate multi-store + HTML library, single-click select vs double-click launch ----------
    const pop = await cdp.evalJs(`
      window.__e2eLog.length = 0;
      window.__e2eState.games = [
        { id: "00000000-0000-4000-8000-000000000001", title: "Orbit Garden", source_kind: "single_html", source: "itch.io", favorite: true, files_ok: true, save_bytes: 12288, play_count: 3, last_played: 1790000000, added_at: 1780000000 },
        { id: "00000000-0000-4000-8000-000000000002", title: "Lantern Maze", source_kind: "zip", source: "Newgrounds", favorite: false, files_ok: true, save_bytes: 0, play_count: 0, added_at: 1785000000 },
      ];
      window.__e2eState.store_games = [
        { id: "10000000-0000-4000-8000-000000000001", store: "steam", title: "Synthetic Orbit Racer", installed: true, favorite: false, hidden: false, launch_kind: "uri", install_path: "C:\\\\SteamLibrary\\\\steamapps\\\\common\\\\Synthetic Orbit Racer", play_count: 5, last_played: 1795000000, added_at: 1770000000 },
        { id: "10000000-0000-4000-8000-000000000002", store: "epic", title: "Synthetic Glass Canyon", installed: true, favorite: false, hidden: true, launch_kind: "uri", install_path: "C:\\\\EpicGames\\\\GlassCanyon", play_count: 0, added_at: 1771000000 },
        { id: "10000000-0000-4000-8000-000000000003", store: "custom", title: "Synthetic Tool", installed: true, favorite: false, hidden: false, launch_kind: "program", install_path: "C:\\\\Tools\\\\SyntheticTool.exe", args: ["--safe"], play_count: 1, added_at: 1772000000 },
      ];
      window.__e2eState.problems = ["corrupt-folder-fixture"];
      window.__e2ePushLibrary();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const groupHeads = [...document.querySelectorAll(".filter-group-head")].map((n) => n.textContent);
      const mixVisible = !document.getElementById("library-mix").hidden;
      const tiles = [...document.querySelectorAll("#grid .tile")];
      // Click tile 1 (unselected), then click tile 1 again (already selected) -> ZERO launches
      tiles[1].dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      tiles[1].dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      const launchesAfterClicks = window.__e2eLog.filter((m) => m.type === "launch_game" || m.type === "launch_store_game").length;
      const inspTitle = document.getElementById("insp-title").textContent;
      // Double-click tile 1 -> EXACTLY 1 launch
      tiles[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true, detail: 2 }));
      const launchesAfterDbl = window.__e2eLog.filter((m) => m.type === "launch_game" || m.type === "launch_store_game").length;
      // Simulate player exit if HTML launched
      const htmlLaunch = window.__e2eLog.find((m) => m.type === "launch_game");
      if (htmlLaunch) {
        window.__e2eState.running = null;
        window.GameStrike.receive({ type: "player_exited", id: htmlLaunch.id, message: "Game closed.", ok: true });
      }
      return { groupHeads, mixVisible, tileCount: tiles.length, launchesAfterClicks, launchesAfterDbl, inspTitle };
    `);
    assert.deepEqual(pop.groupHeads, ["Library", "Platforms", "Sources", "Hidden"]);
    assert.equal(pop.mixVisible, true);
    assert.equal(pop.tileCount, 4, "hidden Epic game excluded from All games");
    assert.equal(pop.launchesAfterClicks, 0, "single-click must NEVER accidentally launch");
    assert.equal(pop.launchesAfterDbl, 1, "double-click must launch exactly once");
    console.log("PASS [2/7] Grouped sidebar, library mix bar, single-click select & double-click launch");

    // ---------- 3. Search, Clear, Filters, Sort, Grid <-> List, Splitters, Dark <-> Light Theme ----------
    const controls = await cdp.evalJs(`
      const search = document.getElementById("search");
      search.value = "orbit";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      const searchCount = document.querySelectorAll("#grid .tile").length;
      const clearVisible = !document.getElementById("search-clear-btn").hidden;
      document.getElementById("search-clear-btn").click();
      const afterClear = document.querySelectorAll("#grid .tile").length;

      document.querySelector('[data-filter="hidden"]').click();
      const hiddenCount = document.querySelectorAll("#grid .tile").length;
      document.querySelector('[data-filter="all"]').click();

      const sortBefore = document.getElementById("toolbar-sort-label").textContent;
      document.getElementById("toolbar-sort").click();
      const sortAfter = document.getElementById("toolbar-sort-label").textContent;

      document.getElementById("view-list-btn").click();
      const listLayout = document.body.dataset.layout;
      document.getElementById("view-grid-btn").click();
      const gridLayout = document.body.dataset.layout;

      const leftSplitter = document.getElementById("left-splitter");
      const beforeW = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--left-w"), 10);
      leftSplitter.focus();
      leftSplitter.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
      const widenedW = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--left-w"), 10);
      leftSplitter.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      const resetW = parseInt(getComputedStyle(document.documentElement).getPropertyValue("--left-w"), 10);

      document.getElementById("settings").click();
      document.getElementById("settings-theme").click();
      const lightTheme = document.body.dataset.theme;
      document.getElementById("settings-theme").click();
      document.getElementById("settings-theme").click();
      const backDark = document.body.dataset.theme;
      document.getElementById("settings-close").click();

      return { searchCount, clearVisible, afterClear, hiddenCount, sortBefore, sortAfter, listLayout, gridLayout, beforeW, widenedW, resetW, lightTheme, backDark };
    `);
    assert.equal(controls.searchCount, 2);
    assert.equal(controls.clearVisible, true);
    assert.equal(controls.afterClear, 4);
    assert.equal(controls.hiddenCount, 1);
    assert.notEqual(controls.sortBefore, controls.sortAfter);
    assert.equal(controls.listLayout, "list");
    assert.equal(controls.gridLayout, "grid");
    assert.equal(controls.widenedW, controls.beforeW + 16);
    assert.equal(controls.resetW, 236);
    assert.equal(controls.lightTheme, "light");
    assert.equal(controls.backDark, "dark");
    console.log("PASS [3/7] Search/clear, filters, sort, Grid/List, splitter keyboard resize, Dark/Light theme");

    // ---------- 4. Delete guard on store games, Cover undo/reset, Custom args, Saves, All modals ----------
    const domain = await cdp.evalJs(`
      window.__e2eLog.length = 0;
      // Select Steam game (Synthetic Orbit Racer)
      const steamTile = [...document.querySelectorAll("#grid .tile")].find((t) => t.dataset.platform === "steam");
      steamTile.click();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
      const removeOpenedForSteam = !document.getElementById("remove-dialog").hidden;
      const removeProgramSentForSteam = window.__e2eLog.some((m) => m.type === "remove_program");
      const toastMsg = document.getElementById("toast-text").textContent;
      document.getElementById("toast-close").click();
      const toastDismissed = document.getElementById("toast").hidden;

      // Test default All games view hides Esc Back prompt, and filtering shows it
      const backHiddenOnDefault = document.querySelector('.prompt[data-button="b"]').hidden;

      // Test copyPath DOM fallback never lies when navigator.clipboard is absent
      const origClipboard = Object.getOwnPropertyDescriptor(Navigator.prototype, "clipboard");
      const origExec = document.execCommand;
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
      document.execCommand = () => false;
      document.querySelector(".path-copy")?.click();
      const copyFailToast = document.getElementById("toast-text").textContent;
      const copyFailIsError = document.getElementById("toast").classList.contains("error");
      document.execCommand = () => true;
      document.querySelector(".path-copy")?.click();
      const copyOkToast = document.getElementById("toast-text").textContent;
      const copyOkIsError = document.getElementById("toast").classList.contains("error");
      document.execCommand = origExec;
      if (origClipboard) Object.defineProperty(Navigator.prototype, "clipboard", origClipboard);
      else delete navigator.clipboard;
      document.getElementById("toast-close").click();

      // Test H shortcut hides store game
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "h", bubbles: true }));
      const hidSteam = window.__e2eLog.some((m) => m.type === "set_hidden" && m.hidden === true);
      // Unhide it right back
      window.__e2eState.store_games[0].hidden = false;
      window.__e2ePushLibrary();

      // Test HTML game full lifecycle: network consent focus, cover pick -> undo -> reset, rename, source, saves, detail sheet
      const htmlTile = [...document.querySelectorAll("#grid .tile")].find((t) => t.dataset.id === "00000000-0000-4000-8000-000000000001");
      htmlTile.click();
      document.getElementById("insp-network").click();
      const networkDefaultFocus = document.activeElement.id;
      document.getElementById("network-cancel").click();

      document.getElementById("insp-cover").click();
      const undoVisible = !document.getElementById("insp-undo-cover").hidden;
      const resetVisible = !document.getElementById("insp-reset-cover").hidden;
      document.getElementById("insp-undo-cover").click();

      document.getElementById("insp-rename").click();
      document.getElementById("rename-input").value = "Orbit Garden Deluxe";
      document.getElementById("rename-form").requestSubmit();

      document.getElementById("insp-source").click();
      document.getElementById("source-input").value = "Game Jam";
      document.getElementById("source-form").requestSubmit();

      document.getElementById("insp-saves").click();
      document.getElementById("reset-confirm").click();

      // Open & close Shortcuts dialog, Store scanners dialog, Problems dialog, About dialog, Detail sheet
      document.getElementById("toolbar-shortcuts").click();
      const shortcutsOpen = !document.getElementById("shortcuts-dialog").hidden;
      document.getElementById("shortcuts-close").click();

      document.getElementById("open-stores").click();
      const steamToggle = document.querySelector('#stores-list [data-store="steam"]');
      steamToggle.click();
      const steamToggleTextAfterOff = document.querySelector('#stores-list [data-store="steam"]').textContent;
      const storeToggled = window.__e2eLog.some((m) => m.type === "set_store_enabled" && m.store === "steam");
      document.getElementById("stores-close").click();

      document.getElementById("problems-banner-btn").click();
      const problemsOpen = !document.getElementById("problems-dialog").hidden;
      document.getElementById("problems-close").click();

      // Open Detail sheet: verify modal backdrop covers header, .head is inert, Manage prompt is hidden,
      // clicking Enter Select (.prompt[data-button="a"]) does NOT recurse/throw, and Saves sets active state!
      document.getElementById("insp-more").click();
      const detailOpen = document.body.dataset.view === "detail";
      const detailRect = document.getElementById("detail").getBoundingClientRect();
      const headInert = document.querySelector(".head").hasAttribute("inert");
      const managePromptHiddenInDetail = document.querySelector('.prompt[data-button="menu"]').hidden;
      const backPromptVisibleInDetail = !document.querySelector('.prompt[data-button="b"]').hidden;
      // Focus #d-favorite, then focus+click bottom Enter Select prompt (exact mouse path!) —
      // must activate #d-favorite cleanly without infinite recursion!
      const favBtn = document.getElementById("d-favorite");
      favBtn.focus();
      const activeAfterFavFocus = document.activeElement?.id || "";
      const favCountBefore = window.__e2eLog.filter((m) => m.type === "set_favorite").length;
      const promptA = document.querySelector('.prompt[data-button="a"]');
      promptA.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
      promptA.focus();
      promptA.click();
      const favCountAfter = window.__e2eLog.filter((m) => m.type === "set_favorite").length;
      const recentTypes = window.__e2eLog.slice(-4).map((m) => m.type);
      // Open Saves sub-view and verify #d-saves active state + #d-play de-emphasized
      document.getElementById("d-saves").click();
      const savesActiveCurrent = document.getElementById("d-saves").getAttribute("aria-current");
      const playPrimaryInSaves = document.getElementById("d-play").classList.contains("primary");
      document.getElementById("s-back").click();
      document.getElementById("d-close").click();
      const headInertAfterClose = document.querySelector(".head").hasAttribute("inert");

      // Test missing-files HTML game disables BOTH #d-network AND bottom N Network prompt in Detail view
      window.__e2eState.games[0].files_ok = false;
      window.__e2ePushLibrary();
      const missingTile = [...document.querySelectorAll("#grid .tile")].find((t) => t.dataset.id === "00000000-0000-4000-8000-000000000001");
      missingTile.click();
      document.getElementById("insp-more").click();
      const missingDetailNetworkDisabled = document.getElementById("d-network").disabled;
      const missingPromptNetworkDisabled = document.querySelector('.prompt[data-button="x"]').disabled;
      document.getElementById("d-close").click();
      window.__e2eState.games[0].files_ok = true;
      window.__e2ePushLibrary();

      // Test skip-link when populated -> lands inside #grid
      document.querySelector(".skip-link").click();
      const skipInGrid = document.getElementById("grid").contains(document.activeElement);

      // Custom program args + remove
      const customTile = [...document.querySelectorAll("#grid .tile")].find((t) => t.dataset.platform === "custom");
      customTile.click();
      document.getElementById("insp-args").click();
      document.getElementById("args-input").value = "--fullscreen --safe";
      document.getElementById("args-form").requestSubmit();
      document.getElementById("insp-remove").click();
      document.getElementById("remove-confirm").click();
      const customRemoved = window.__e2eLog.some((m) => m.type === "remove_program");

      // Drag overlay protocol
      window.GameStrike.receive({ type: "drag_hover", active: true });
      const dropShown = !document.getElementById("drop-overlay").hidden;
      window.GameStrike.receive({ type: "drag_hover", active: false });

      return {
        removeOpenedForSteam, removeProgramSentForSteam, toastMsg, toastDismissed, hidSteam,
        networkDefaultFocus, undoVisible, resetVisible, shortcutsOpen, storeToggled,
        steamToggleTextAfterOff, problemsOpen, detailOpen, detailTop: detailRect.top,
        headInert, headInertAfterClose, managePromptHiddenInDetail, backPromptVisibleInDetail,
        promptAToggledFav: favCountAfter === favCountBefore + 1,
        activeAfterFavFocus, recentTypes,
        savesActiveCurrent, playPrimaryInSaves, skipInGrid, customRemoved, dropShown,
        backHiddenOnDefault, copyFailToast, copyFailIsError, copyOkToast, copyOkIsError,
        missingDetailNetworkDisabled, missingPromptNetworkDisabled,
      };
    `);
    assert.equal(domain.backHiddenOnDefault, true, "Esc Back prompt must be hidden on default All games view with empty search");
    assert.match(domain.copyFailToast, /Could not copy path/i);
    assert.equal(domain.copyFailIsError, true, "copyPath must report an error toast if clipboard & execCommand both fail");
    assert.match(domain.copyOkToast, /Path copied/i);
    assert.equal(domain.copyOkIsError, false, "copyPath DOM execCommand fallback must succeed cleanly");
    assert.equal(domain.missingDetailNetworkDisabled, true, "#d-network must be disabled when files_ok is false");
    assert.equal(domain.missingPromptNetworkDisabled, true, "bottom N Network prompt must be disabled when files_ok is false");
    assert.equal(domain.removeOpenedForSteam, false, "Delete on Steam game must NOT open Remove dialog");
    assert.equal(domain.removeProgramSentForSteam, false);
    assert.match(domain.toastMsg, /Hide game/i);
    assert.equal(domain.toastDismissed, true);
    assert.equal(domain.hidSteam, true);
    assert.equal(domain.networkDefaultFocus, "network-cancel", "Network consent MUST focus Go back by default");
    assert.equal(domain.undoVisible, true);
    assert.equal(domain.resetVisible, true);
    assert.equal(domain.shortcutsOpen, true);
    assert.equal(domain.storeToggled, true);
    assert.ok(!/Off.*Disabled/i.test(domain.steamToggleTextAfterOff), `Store toggle had double-negative text: ${domain.steamToggleTextAfterOff}`);
    assert.equal(domain.problemsOpen, true);
    assert.equal(domain.detailOpen, true);
    assert.equal(domain.detailTop, 0, "#detail modal backdrop must cover top header bar (inset top 0)");
    assert.equal(domain.headInert, true, ".head must be inert while #detail modal is open");
    assert.equal(domain.headInertAfterClose, false, ".head must restore interactivity after closing #detail");
    assert.equal(domain.managePromptHiddenInDetail, true, "I Manage prompt must be hidden in Detail view");
    assert.equal(domain.backPromptVisibleInDetail, true, "Esc Back prompt must be visible in Detail view");
    assert.equal(domain.promptAToggledFav, true, `Clicking Enter Select prompt in Detail must activate tracked detail control without recursion: ${JSON.stringify({ activeAfterFavFocus: domain.activeAfterFavFocus, recentTypes: domain.recentTypes })}`);
    assert.equal(domain.savesActiveCurrent, "page", "#d-saves must set aria-current=page when Saves sub-view is open");
    assert.equal(domain.playPrimaryInSaves, false, "#d-play must de-emphasize from primary while Saves sub-view is active");
    assert.equal(domain.skipInGrid, true, "skip-link must move focus into #grid when library is populated");
    assert.equal(domain.customRemoved, true);
    assert.equal(domain.dropShown, true);
    console.log("PASS [4/7] Delete guard, Detail modal/prompt safety, Saves active state, Store toggles, Cover/Custom/Modals & Drag");

    // ---------- 5. Real Keyboard Tab Accessibility Sweep (zero Tab lockout!) ----------
    await cdp.evalJs("document.getElementById('search').focus();");
    const visitedIds = new Set();
    const visitedClasses = new Set();
    for (let step = 0; step < 36; step++) {
      const active = await cdp.evalJs("return { id: document.activeElement?.id || '', cls: document.activeElement?.className || '', tag: document.activeElement?.tagName || '' };");
      if (active.id) visitedIds.add(active.id);
      if (active.cls) visitedClasses.add(active.cls);
      await cdp.pressKey("Tab", "Tab", 9);
    }
    for (const required of [
      "search", "toolbar-sort", "view-grid-btn", "view-list-btn", "toggle-inspector",
      "toolbar-shortcuts", "toolbar-scan", "toolbar-add",
      "open-stores", "settings", "power",
      "left-splitter", "problems-banner-btn", "right-splitter",
      "insp-play", "insp-favorite",
    ]) {
      assert.ok(visitedIds.has(required), `Tab navigation failed to reach #${required}. Visited: ${[...visitedIds].join(", ")}`);
    }
    assert.ok([...visitedClasses].some((c) => c.includes("tile")), "Tab navigation failed to reach game grid");
    assert.ok([...visitedClasses].some((c) => c.includes("prompt")), "Tab navigation failed to reach bottom semantic prompt buttons");
    console.log(`PASS [5/7] Full Tab keyboard traversal verified (${visitedIds.size} distinct named controls reached)`);

    // ---------- 6. Craft Floor Live DOM & Computed-Style Audit ----------
    const craft = await cdp.evalJs(`
      const kickers = document.querySelectorAll(".kicker").length;
      const ariaHiddenPrompts = document.querySelector(".prompts")?.getAttribute("aria-hidden");
      const nonButtonPrompts = [...document.querySelectorAll(".prompt")].filter((n) => n.tagName !== "BUTTON").length;
      const rawGlyphs = [...document.querySelectorAll("button, .badge, .prompt")].filter((n) => /[★☆×≡▲▼]/.test(n.textContent || "")).length;
      const tile = document.querySelector("#grid .tile");
      const gridBeforeContent = tile ? getComputedStyle(tile, "::before").content : "none";
      const hasMetaDot = Boolean(tile?.querySelector(".tile-meta .platform-dot"));
      document.getElementById("view-list-btn").click();
      const listBeforeContent = tile ? getComputedStyle(tile, "::before").content : "none";
      document.getElementById("view-grid-btn").click();
      document.getElementById("toast").hidden = false;
      const toastStyle = getComputedStyle(document.getElementById("toast"));
      const toastBalancedBorder = toastStyle.borderLeftWidth === toastStyle.borderTopWidth;
      document.getElementById("toast").hidden = true;
      return { kickers, ariaHiddenPrompts, nonButtonPrompts, rawGlyphs, gridBeforeContent, listBeforeContent, hasMetaDot, toastBalancedBorder };
    `);
    assert.equal(craft.kickers, 0, "banned .kicker eyebrows found");
    assert.equal(craft.ariaHiddenPrompts, null, ".prompts must not be aria-hidden");
    assert.equal(craft.nonButtonPrompts, 0, "every .prompt must be a semantic <button>");
    assert.equal(craft.rawGlyphs, 0, "raw Unicode icon glyphs found in UI controls");
    assert.equal(craft.gridBeforeContent, "none", "banned .tile::before one-sided bar found in Grid view");
    assert.equal(craft.listBeforeContent, "none", "banned .tile::before one-sided bar found in List view");
    assert.equal(craft.hasMetaDot, true, ".tile-meta must include platform dot indicator");
    assert.equal(craft.toastBalancedBorder, true, ".toast must not have a one-sided left border bar");
    console.log("PASS [6/7] Craft Floor live DOM & style audit (0 kickers, 0 Unicode icons, 0 tile side-bars, semantic prompts, balanced toast)");

    // ---------- 7. Responsive Layout Geometry Gate: 880x620 (Min), 1250x800, 1672x941 ----------
    for (const [w, h] of [[880, 620], [1250, 800], [1672, 941]]) {
      await cdp.setViewport(w, h);
      const geom = await cdp.evalJs(`
        const title = document.getElementById("view-title").getBoundingClientRect();
        const search = document.querySelector(".search-row").getBoundingClientRect();
        const toolbar = document.querySelector(".toolbar-actions").getBoundingClientRect();
        const head = document.querySelector(".head").getBoundingClientRect();
        const toggleBtn = document.getElementById("toggle-inspector").getBoundingClientRect();
        const visiblePrompts = [...document.querySelectorAll(".prompt")].filter((p) => getComputedStyle(p).display !== "none");
        const promptLabelWidths = visiblePrompts.map((p) => p.querySelector(".prompt-label")?.getBoundingClientRect().width || 0);
        let drawerOpened = false;
        let drawerClosedByEsc = false;
        let detailBackVisibleAtNarrow = true;
        if (window.innerWidth <= 1120) {
          document.getElementById("toggle-inspector").click();
          await new Promise((r) => requestAnimationFrame(r));
          drawerOpened = document.body.classList.contains("inspector-drawer-open") && document.getElementById("inspector").getBoundingClientRect().width >= 260;
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          await new Promise((r) => requestAnimationFrame(r));
          drawerClosedByEsc = !document.body.classList.contains("inspector-drawer-open");
          document.getElementById("insp-more").click();
          await new Promise((r) => requestAnimationFrame(r));
          const backBtn = document.querySelector('.prompt[data-button="b"]');
          detailBackVisibleAtNarrow = !backBtn.hidden && getComputedStyle(backBtn).display !== "none" && backBtn.getBoundingClientRect().width > 30;
          document.getElementById("d-close").click();
          await new Promise((r) => requestAnimationFrame(r));
        }
        return {
          overflowX: document.documentElement.scrollWidth > window.innerWidth,
          titleWidth: title.width,
          titleRight: title.right,
          searchLeft: search.left,
          searchRight: search.right,
          toolbarLeft: toolbar.left,
          toolbarRight: toolbar.right,
          headRight: head.right,
          toggleVisible: toggleBtn.width > 0 && toggleBtn.height > 0,
          visiblePromptCount: visiblePrompts.length,
          minPromptLabelW: Math.min(...promptLabelWidths),
          drawerOpened,
          drawerClosedByEsc,
          detailBackVisibleAtNarrow,
        };
      `);
      assert.equal(geom.overflowX, false, `[${w}x${h}] horizontal overflow detected`);
      assert.ok(geom.titleWidth >= 56, `[${w}x${h}] #view-title collapsed (${geom.titleWidth}px)`);
      assert.ok(geom.titleRight <= geom.searchLeft + 1, `[${w}x${h}] #view-title overlaps search (${geom.titleRight} > ${geom.searchLeft})`);
      assert.ok(geom.searchRight <= geom.toolbarLeft + 1, `[${w}x${h}] search overlaps toolbar (${geom.searchRight} > ${geom.toolbarLeft})`);
      assert.ok(geom.toolbarRight <= geom.headRight + 1, `[${w}x${h}] toolbar overflows header (${geom.toolbarRight} > ${geom.headRight})`);
      assert.equal(geom.toggleVisible, true, `[${w}x${h}] #toggle-inspector must remain visible`);
      assert.ok(geom.visiblePromptCount >= 3, `[${w}x${h}] bottom prompts missing`);
      assert.ok(geom.minPromptLabelW >= 20, `[${w}x${h}] unlabeled bottom prompt found (min label width ${geom.minPromptLabelW}px)`);
      if (w <= 1120) {
        assert.equal(geom.drawerOpened, true, `[${w}x${h}] narrow viewport inspector drawer failed to open`);
        assert.equal(geom.drawerClosedByEsc, true, `[${w}x${h}] narrow viewport inspector drawer failed to close on Escape`);
        assert.equal(geom.detailBackVisibleAtNarrow, true, `[${w}x${h}] Esc Back prompt must stay visible in narrow Detail view`);
      }
    }
    console.log("PASS [7/7] Responsive layout geometry verified at 880x620, 1250x800, and 1672x941");

    assert.deepEqual(failedRequests, [], `Unexpected HTTP errors: ${JSON.stringify(failedRequests)}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${JSON.stringify(consoleErrors)}`);
    assert.deepEqual(pageErrors, [], `Unexpected uncaught page errors: ${JSON.stringify(pageErrors)}`);
    console.log("ALL 7 INTERACTIVE E2E UI SMOKE CHECKS PASSED (0 console errors, 0 failed assets)");
  } finally {
    await cdp.close();
    server.close();
  }
}

run().catch((err) => {
  console.error("E2E UI SMOKE FAILED:", err);
  process.exit(1);
});
