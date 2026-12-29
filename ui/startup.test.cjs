const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const core = require("./core.js");

function page() {
  const source = fs.readFileSync(`${__dirname}/app.js`, "utf8");
  const section = (from, to) => {
    const start = source.indexOf(from), end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `missing page section ${from}`);
    return source.slice(start, end);
  };
  const classes = new Set();
  const node = () => ({
    style: { setProperty() {}, removeProperty() {} },
    classList: { add() {}, remove() {} },
    children: [], hidden: false,
    scrollIntoView() {},
  });
  const body = {
    dataset: { view: "library", scene: "studio-2d", theme: "dark" },
    classList: { add: (...names) => names.forEach((name) => classes.add(name)), remove: (...names) => names.forEach((name) => classes.delete(name)), contains: (name) => classes.has(name) },
  };
  const state = { loaded: true, booted: true, metrics: { columns: 6 }, games: [], visible: [], detailId: null, themePref: "dark", layout: "grid" };
  const el = { boot: node(), grid: node(), search: node(), frame: node() };
  el.boot.hidden = true;
  el.frame.stage = { opacity: "1", visibility: "visible", display: "block" };
  el.frame.parentElement = el.frame.stage;
  const context = vm.createContext({
    document: { body, documentElement: node(), querySelectorAll: () => [], getElementById: () => node() },
    state, el, core,
    performance: { now: () => 2600 },
    sound: { stop() {} },
    getComputedStyle: (element) => element,
    render() {}, applyStyle() {}, applyTheme(t) { body.dataset.theme = t; }, setLayout(m) { state.layout = m; },
    layoutFocus() {}, paintCovers() {}, openDetail() {}, openDialog() {}, showSaves() {}, setQuery() {}, sidebarItems: () => [],
  });
  vm.runInContext([
    section("  function setView(", "  // ---------- layout"),
    section("  function capture(view)", "  let readySince ="),
    section("  let readySince =", "  window.GameStrike = Object.freeze"),
    "this.capture = capture; this.drawn = drawn;",
  ].join("\n"), context);
  return { context, body, state, el };
}

test("library capture enters library view immediately without WebGL cinema delay", () => {
  const p = page();
  p.context.capture("library");
  assert.equal(p.body.dataset.view, "library");
  assert.equal(p.el.boot.hidden, true);
  assert.equal(p.context.drawn(), true);
});

test("boot capture reveals the branded splash cleanly and marks drawn", () => {
  const p = page();
  p.context.capture("boot");
  assert.equal(p.body.dataset.view, "boot");
  assert.equal(p.el.boot.hidden, false);
  assert.equal(p.context.drawn(), true);
});

test("light capture switches to Light Studio without mutating saved preferences", () => {
  const p = page();
  p.context.capture("light");
  assert.equal(p.body.dataset.theme, "light");
  assert.equal(p.body.dataset.view, "library");
});

test("a library capture is not ready while the DOM stage is hidden", () => {
  const p = page();
  p.body.dataset.view = "library";
  p.el.frame.stage.opacity = "0";
  assert.equal(p.context.drawn(), false);
  p.el.frame.stage.opacity = "1";
  assert.equal(p.context.drawn(), true);
});

test("the native capture readiness probe fails closed on a missing or throwing page controller", () => {
  const rust = fs.readFileSync(`${__dirname}/../src/launcher.rs`, "utf8");
  const expression = JSON.parse(rust.match(/const CAPTURE_READY: &str = (".*");/)[1]);
  for (const [controller, expected] of [
    [undefined, false],
    [{ ready() { throw new Error("not drawn"); } }, false],
    [{ ready: () => false }, false],
    [{ ready: () => true }, true],
    [{ receive() {}, capture() {} }, true],
  ]) {
    assert.equal(vm.runInNewContext(expression, { window: { GameStrike: controller } }), expected);
  }
});
