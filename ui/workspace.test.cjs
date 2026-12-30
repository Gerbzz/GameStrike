const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

test("PWDS Strike Dark-Studio & Light-Studio tokens, self-hosted fonts, branding, and resizable workspace are wired", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "styles.css"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

  // Palette tokens from PWDS Strike Spotify Neutral Dark + Strike Orange spec
  assert.match(css, /--bg-canvas:\s*#121212/i);
  assert.match(css, /--bg-panel:\s*#181818/i);
  assert.match(css, /--accent:\s*#f97316/i);

  // Self-hosted fonts actively bound to --ui, --display, --mono (no Segoe UI fallback)
  assert.match(css, /font-family:\s*"IBM Plex Sans"/);
  assert.match(css, /font-family:\s*"Archivo"/);
  assert.match(css, /font-family:\s*"JetBrains Mono"/);
  assert.match(css, /--ui:\s*"IBM Plex Sans"/);
  assert.match(css, /--display:\s*"Archivo"/);
  assert.match(css, /--mono:\s*"JetBrains Mono"/);
  assert.doesNotMatch(css, /Segoe UI/i);

  // Approved GameStrike icon & PWDS publisher branding
  assert.match(html, /src="\/icon\.svg"/);
  assert.match(html, /src="\/pwds\.svg"/);

  // Resizable 3-pane workspace splitters + live inspector + grid/list toggle + shortcuts
  assert.match(html, /id="left-splitter"[^>]*role="separator"/);
  assert.match(html, /id="right-splitter"[^>]*role="separator"/);
  assert.match(html, /id="inspector"/);
  assert.match(html, /id="view-grid-btn"/);
  assert.match(html, /id="view-list-btn"/);
  assert.match(html, /id="toolbar-shortcuts"/);
  assert.match(html, /id="shortcuts-dialog"/);

  // Craft floor hard bans: zero kickers above h2, zero raw Unicode icons, zero WebGL canvases, zero toast left-border bar
  assert.doesNotMatch(html, /class="kicker"/);
  assert.doesNotMatch(html, /id="scene"|id="scene-front"|id="frame-art"/);
  assert.doesNotMatch(html, /class="side-scroll"/);
  assert.doesNotMatch(html, /[★☆×≡▲▼]/);
  assert.doesNotMatch(app, /[★☆×≡▲▼]/);
  assert.doesNotMatch(css, /border-left:\s*3px/);
  assert.doesNotMatch(html, /<div class="prompts"[^>]*aria-hidden="true"/);

  // No placeholder / lorem ipsum copy
  assert.doesNotMatch(html, /lorem ipsum/i);
  assert.doesNotMatch(app, /lorem ipsum/i);

  // Resizable panel bounds & keyboard shortcut handlers
  assert.match(app, /function bindSplitter\(/);
  assert.match(app, /function updateInspector\(/);
  assert.match(app, /function setLayout\(/);
  assert.match(app, /function applyTheme\(/);
});

test("Both Dark-Studio and Light-Studio tokens meet WCAG AA contrast and every referenced DOM ID exists", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "styles.css"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

  const parseRgb = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgbToHex = ([r, g, b]) => "#" + [r, g, b].map((c) => Math.round(c).toString(16).padStart(2, "0")).join("");
  const composite = (rgbAlpha, bgHex) => {
    const m = rgbAlpha.match(/rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*(\d+(?:\.\d+)?)%\s*\)/i);
    assert.ok(m, `unexpected rgb alpha token: ${rgbAlpha}`);
    const a = Number(m[4]) / 100;
    const fg = [Number(m[1]), Number(m[2]), Number(m[3])];
    const bg = parseRgb(bgHex);
    return rgbToHex([0, 1, 2].map((i) => fg[i] * a + bg[i] * (1 - a)));
  };
  const luminance = (hex) => {
    const [r, g, b] = parseRgb(hex).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (fg, bg) => {
    const l1 = luminance(fg);
    const l2 = luminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const darkBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)[1];
  const lightBlock = css.match(/body\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/)[1];

  for (const [themeName, block] of [["dark", darkBlock], ["light", lightBlock]]) {
    const token = (name) => {
      const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
      assert.ok(match, `[${themeName}] missing hex token ${name}`);
      return match[1];
    };
    const alphaToken = (name) => {
      const match = block.match(new RegExp(`${name}:\\s*(rgb\\([^)]+\\))`));
      assert.ok(match, `[${themeName}] missing rgb alpha token ${name}`);
      return match[1];
    };
    const bgCanvas = token("--bg-canvas");
    const bgPanel = token("--bg-panel");
    const bgSurface = token("--bg-surface");
    const bgDisabled = token("--bg-disabled");
    const accent = token("--accent");
    const accentInk = token("--accent-ink");
    const accentText = token("--accent-text");
    const accentSoft = alphaToken("--accent-soft");
    const okText = token("--ok-text");
    const okSoft = alphaToken("--ok-soft");
    const dangerBg = token("--danger-bg");
    const dangerInk = token("--danger-ink");
    const text = token("--text");
    const textSecondary = token("--text-secondary");
    const textMuted = token("--text-muted");
    const textDisabled = token("--text-disabled");

    assert.ok(contrast(accentInk, accent) >= 4.5, `[${themeName}] primary button ink contrast ${contrast(accentInk, accent).toFixed(2)} < 4.5`);
    assert.ok(contrast(dangerInk, dangerBg) >= 4.5, `[${themeName}] danger button ink contrast ${contrast(dangerInk, dangerBg).toFixed(2)} < 4.5`);
    assert.ok(contrast(text, bgCanvas) >= 7, `[${themeName}] primary text on canvas must meet WCAG AAA`);
    assert.ok(contrast(textSecondary, bgPanel) >= 4.5, `[${themeName}] secondary text on panel must meet WCAG AA`);
    assert.ok(contrast(textMuted, bgPanel) >= 4.5, `[${themeName}] muted text on panel must meet WCAG AA`);
    assert.ok(contrast(textMuted, bgSurface) >= 4.5, `[${themeName}] muted text on surface must meet WCAG AA`);
    assert.ok(contrast(textDisabled, bgDisabled) >= 4.5, `[${themeName}] disabled text must meet WCAG AA (${contrast(textDisabled, bgDisabled).toFixed(2)})`);
    assert.ok(contrast(okText, composite(okSoft, bgPanel)) >= 4.5, `[${themeName}] ok pill text on panel must meet WCAG AA (${contrast(okText, composite(okSoft, bgPanel)).toFixed(2)})`);
    assert.ok(contrast(accentText, composite(accentSoft, bgPanel)) >= 4.5, `[${themeName}] accent pill text on panel must meet WCAG AA (${contrast(accentText, composite(accentSoft, bgPanel)).toFixed(2)})`);
    assert.ok(contrast(accentText, composite(accentSoft, bgSurface)) >= 4.5, `[${themeName}] accent pill text on surface must meet WCAG AA (${contrast(accentText, composite(accentSoft, bgSurface)).toFixed(2)})`);
  }

  // Zero stray raw hex literals outside the :root and light theme token blocks
  const afterThemes = css.slice(css.indexOf("body[data-theme=\"light\"]") + lightBlock.length + 30);
  const strayHex = afterThemes.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  assert.deepEqual(strayHex, [], `hardcoded hex colors found outside theme token blocks: ${strayHex.join(", ")}`);

  // Poster grid badges sit over top-right cover art rather than bottom-right card title/meta footer
  const tileBadgesBlock = css.match(/\.tile-badges\s*\{[^}]+\}/);
  assert.ok(tileBadgesBlock, "missing .tile-badges rule");
  assert.match(tileBadgesBlock[0], /\btop:\s*8px\b/);
  assert.doesNotMatch(tileBadgesBlock[0], /\bbottom:\s*8px\b/);

  // Every DOM ID referenced by app.js exists in index.html
  const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const referencedIds = [
    ...[...app.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]),
    ...[...app.matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]),
  ];
  for (const id of referencedIds) {
    assert.ok(htmlIds.has(id), `missing DOM element #${id} in index.html`);
  }
});

test("strike-app.json and release-windows.yml satisfy PWDS Strike packaging contracts", () => {
  const root = path.join(__dirname, "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "strike-app.json"), "utf8"));
  for (const field of [
    "id",
    "name",
    "repo",
    "category",
    "lane",
    "upstream",
    "upstream_commit",
    "stack",
    "binary_name",
    "portable_zip_pattern",
    "appdata_dir",
    "ui_theme",
    "release_workflow",
  ]) {
    assert.equal(typeof manifest[field], "string", `strike-app.json ${field} must be a string`);
    assert.ok(manifest[field].trim().length > 0, `strike-app.json ${field} must be non-empty`);
  }
  assert.equal(manifest.id, "gamestrike");
  assert.equal(manifest.repo, "Gerbzz/GameStrike");
  assert.equal(manifest.lane, "bucket_b");
  assert.equal(manifest.binary_name, "gamestrike-launcher.exe");
  assert.equal(manifest.portable_zip_pattern, "GameStrike-windows-x64.zip");
  assert.equal(manifest.ui_theme, "pwds-dark-studio");

  const workflow = fs.readFileSync(path.join(root, manifest.release_workflow), "utf8");
  assert.doesNotMatch(workflow, /\t/, "release workflow must not contain tabs");
  assert.match(workflow, /runs-on:\s*windows-latest/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /GameStrike-windows-x64\.zip/);
  assert.match(workflow, /build-manifest\.json/);
  assert.match(workflow, /gamestrike-launcher\.exe/);
  assert.match(workflow, /gamestrike-player\.exe/);
});
