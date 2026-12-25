const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");

test("2026 PWDS Strike dark-studio palette, approved branding, and resizable workspace tokens are wired", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "styles.css"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");

  // Palette tokens from PWDS Strike spec
  assert.match(css, /--bg-canvas:\s*#111318/i);
  assert.match(css, /--bg-panel:\s*#181b22/i);
  assert.match(css, /--accent:\s*#f97316/i);

  // Approved GameStrike icon & PWDS publisher branding
  assert.match(html, /src="\/icon\.svg"/);
  assert.match(html, /src="\/pwds\.svg"/);

  // Resizable 3-pane workspace splitters + live inspector + grid/list toggle
  assert.match(html, /id="left-splitter"[^>]*role="separator"/);
  assert.match(html, /id="right-splitter"[^>]*role="separator"/);
  assert.match(html, /id="inspector"/);
  assert.match(html, /id="view-grid-btn"/);
  assert.match(html, /id="view-list-btn"/);

  // No placeholder / lorem ipsum copy
  assert.doesNotMatch(html, /lorem ipsum/i);
  assert.doesNotMatch(app, /lorem ipsum/i);

  // Resizable panel bounds & keyboard shortcut handlers
  assert.match(app, /function bindSplitter\(/);
  assert.match(app, /function updateInspector\(/);
  assert.match(app, /function setLayout\(/);
});

test("Dark-Studio tokens meet WCAG AA contrast and poster badges do not overlap card footer text", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(__dirname, "styles.css"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
  const scene = fs.readFileSync(path.join(__dirname, "scene.js"), "utf8");

  const token = (name) => {
    const match = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(match, `missing hex token ${name}`);
    return match[1];
  };
  const luminance = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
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

  const bgCanvas = token("--bg-canvas");
  const bgPanel = token("--bg-panel");
  const bgSurface = token("--bg-surface");
  const accent = token("--accent");
  const accentInk = token("--accent-ink");
  const text = token("--text");
  const textSecondary = token("--text-secondary");
  const textMuted = token("--text-muted");

  assert.ok(contrast(accentInk, accent) >= 4.5, `primary button ink contrast ${contrast(accentInk, accent).toFixed(2)} < 4.5`);
  assert.ok(contrast(text, bgCanvas) >= 7, "primary text on canvas must meet WCAG AAA");
  assert.ok(contrast(textSecondary, bgPanel) >= 4.5, "secondary text on panel must meet WCAG AA");
  assert.ok(contrast(textMuted, bgPanel) >= 4.5, "muted text on panel must meet WCAG AA");
  assert.ok(contrast(textMuted, bgSurface) >= 4.5, "muted text on surface must meet WCAG AA");

  // Poster grid badges sit over top-right cover art rather than bottom-right card title/meta footer
  const tileBadgesBlock = css.match(/\.tile-badges\s*\{[^}]+\}/);
  assert.ok(tileBadgesBlock, "missing .tile-badges rule");
  assert.match(tileBadgesBlock[0], /\btop:\s*8px\b/);
  assert.doesNotMatch(tileBadgesBlock[0], /\bbottom:\s*8px\b/);

  // Every DOM ID referenced by app.js or scene.js exists in index.html
  const htmlIds = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const referencedIds = [
    ...[...app.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]),
    ...[...app.matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]),
    ...[...scene.matchAll(/getElementById\("([^"]+)"\)/g)].map((m) => m[1]),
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
