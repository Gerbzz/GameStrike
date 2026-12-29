const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const core = require("./core.js");
const gate = fs.readFileSync(path.join(__dirname, "style-gate.js"), "utf8");

function boot(saved, blocked = false) {
  const values = new Map([["gamestrike-style", saved], ["gamestrike-sounds", "off"], ["gamestrike-sort", "title-asc"]]);
  vm.runInNewContext(gate, {
    window: {
      localStorage: {
        getItem(key) { if (blocked) throw Error("unavailable"); return values.get(key) ?? null; },
        setItem(key, value) { if (blocked) throw Error("unavailable"); values.set(key, value); },
      },
    },
  });
  return { values };
}

test("PWDS Collection is the only selectable dashboard; all former choices resolve to it", () => {
  assert.deepEqual(core.STYLES.map((style) => style.key), ["collection-orange"]);
  for (const old of [null, "", "collection-green", "blades", "original", "pwds", "unknown"]) {
    assert.equal(core.styleFor(old).key, "collection-orange");
    assert.equal(core.nextStyle(old).key, "collection-orange");
  }
});

test("stale theme preferences migrate without changing sound or library preferences", () => {
  for (const old of ["collection-green", "blades", "original", "pwds", "unknown"]) {
    const result = boot(old);
    assert.equal(result.values.get("gamestrike-style"), "collection-orange");
    assert.equal(result.values.get("gamestrike-sounds"), "off");
    assert.equal(result.values.get("gamestrike-sort"), "title-asc");
  }
  // Safe when optional localStorage throws
  assert.doesNotThrow(() => boot("blades", true));
});

test("legacy classic dashboard files are removed and never referenced", () => {
  const html = fs.readFileSync(path.join(__dirname, "index.html"), "utf8");
  const app = fs.readFileSync(path.join(__dirname, "app.js"), "utf8");
  assert.doesNotMatch(html, /id="settings-style"/);
  assert.doesNotMatch(app, /\$\("settings-style"\)|classic\.html/);
  assert.equal(fs.existsSync(path.join(__dirname, "classic.html")), false);
  assert.equal(fs.existsSync(path.join(__dirname, "classic.js")), false);
  assert.equal(fs.existsSync(path.join(__dirname, "classic.css")), false);
  assert.equal(fs.existsSync(path.join(__dirname, "scene.js")), false);
  assert.equal(fs.existsSync(path.join(__dirname, "vendor")), false);
});
