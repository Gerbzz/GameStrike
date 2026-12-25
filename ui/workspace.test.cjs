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
