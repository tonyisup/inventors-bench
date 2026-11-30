// Checks the built hub: its actions register with the runtime's registry, editing a part
// follows the site's rules, and fixing the demo's mistakes through the actions clears
// the failures. Run `node scripts/build_all.mjs` first.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dist = (file) => new URL(`../dist/local/bench/${file}`, import.meta.url);

class MemoryStorage {
  constructor() { this.data = new Map(); }
  getItem(key) { return this.data.has(key) ? this.data.get(key) : null; }
  setItem(key, value) { this.data.set(key, String(value)); }
}

async function setUp() {
  const { BENCH_CONFIG } = await import(dist("js/bench-config.js"));
  const { BenchModel } = await import(dist("js/bench-model.js"));
  const { App, BenchPage } = await import(dist("js/bench-page.js"));
  const model = new BenchModel(BENCH_CONFIG.shops, new MemoryStorage());
  for (const shop of BENCH_CONFIG.shops) {
    const manifest = JSON.parse(readFileSync(new URL(`../dist/local/${shop.id}/agent-manifest.json`, import.meta.url)));
    model.setShopProfile(shop.id, manifest.fab_profile);
  }
  App.page = new BenchPage(model, null);
  const { ActionRegistry, validateData } = await import(dist("runtime/actions.js"));
  const registry = new ActionRegistry();
  const { registerActions } = await import(dist("site-actions.js"));
  registerActions({ register: (definition) => registry.register({ base: "http://127.0.0.1:8080/", network: "inventors_bench" }, definition) });
  const action = (name) => [...registry.entries.values()].find((entry) => entry.name === name);
  return { App, model, registry, action, validateData, BENCH_CONFIG };
}

test("bench: actions register and match the manifest", async () => {
  const { registry } = await setUp();
  const manifest = JSON.parse(readFileSync(dist("agent-manifest.json"), "utf8"));
  assert.deepEqual([...registry.entries.values()].map((entry) => entry.name).sort(), [...manifest.actions.agentTools].sort());
  for (const entry of registry.entries.values()) {
    assert.equal(entry.availability, "local-only");
    assert.notEqual(entry.effect, "irreversible");
  }
});

test("bench: the network calls every shop, each allowed and labelled", async () => {
  const { BENCH_CONFIG } = await setUp();
  const network = JSON.parse(readFileSync(dist("inventors_bench.network.json"), "utf8"));
  const manifest = JSON.parse(readFileSync(dist("agent-manifest.json"), "utf8"));
  const urls = BENCH_CONFIG.shops.map((shop) => `${shop.origin}/${shop.network}`);
  assert.deepEqual(network.tools[0].tools, urls);
  assert.deepEqual(Object.keys(network.link_labels), urls);
  assert.deepEqual(manifest.allowed_peers, BENCH_CONFIG.shops.map((shop) => shop.origin));
});

test("bench: get_project names each part's shop tool and page", async () => {
  const { action } = await setUp();
  const project = await action("get_project").execute({});
  const board = project.parts.find((part) => part.id === "board");
  assert.equal(board.askShopTool, "kestrel_board_house");
  assert.equal(board.shopPage, "http://localhost:8081/");
  assert.equal(project.parts.find((part) => part.id === "bracket").fitChecked, false);
  assert.ok(project.shops.every((shop) => shop.tolerancesLoaded));
});

test("bench: fixing both demo mistakes through edit_part clears the failures", async () => {
  const { action, validateData } = await setUp();
  const before = await action("check_fit").execute({});
  assert.equal(before.summary.fail, 2);
  assert.match(before.tolerances[0].source, /published/);
  const move = { partId: "case", standoffIndex: 4, standoffXMm: 76.8 };
  validateData(action("edit_part").inputSchema, move);
  const moved = await action("edit_part").execute(move);
  assert.equal(moved.ok, true);
  assert.equal(moved.fitSummary.fail, 1);
  const raise = { partId: "case", cutoutName: "USB-C", cutoutZMm: 9.25 };
  assert.equal((await action("edit_part").execute(raise)).fitSummary.fail, 0);
  const holes = await action("edit_part").execute({ partId: "board", holeDiameterMm: 3.4 });
  assert.equal(holes.part.holes[0].diameterMm, 3.4);
  const after = await action("check_fit").execute({});
  assert.equal(after.checks.find((item) => item.id === "hole_pattern").status, "pass");
});

test("bench: edit_part refuses changes that do not apply, and changes nothing", async () => {
  const { action, App } = await setUp();
  const before = JSON.stringify(App.page.getProject().parts);
  const cases = [
    [{ partId: "board", interiorXMm: 100 }, "interiorXMm"],
    [{ partId: "case", standoffXMm: 70 }, "standoffIndex"],
    [{ partId: "case", standoffIndex: 9, standoffXMm: 70 }, "standoffIndex"],
    [{ partId: "case", cutoutName: "HDMI", cutoutZMm: 9 }, "cutoutName"],
    [{ partId: "nope", quantity: 2 }, "partId"],
    [{ partId: "board" }, "partId"],
  ];
  for (const [request, field] of cases) {
    const result = await action("edit_part").execute(request);
    assert.equal(result.ok, false, JSON.stringify(request));
    assert.equal(result.field, field, JSON.stringify(request));
  }
  assert.equal(JSON.stringify(App.page.getProject().parts), before);
});

test("bench: without shop profiles, typical tolerances are used and named", async () => {
  const { BENCH_CONFIG } = await setUp();
  const { BenchModel } = await import(dist("js/bench-model.js"));
  const model = new BenchModel(BENCH_CONFIG.shops, null);
  assert.match(model.checkFit().tolerances[0].source, /^typical/);
});

/** Each shop's own quote_part action, as its bridge shares it. */
async function shopQuoteAction(id) {
  const shop = (file) => new URL(`../dist/local/${id}/${file}`, import.meta.url);
  const { PROFILE } = await import(shop("js/shop-profile.js"));
  const { ShopModel } = await import(shop("js/shop-model.js"));
  const { quotePartAction } = await import(shop("js/shop-actions.js"));
  const model = new ShopModel(PROFILE, null);
  return quotePartAction(PROFILE, (args) => model.quote(args));
}

test("bench: Get quotes sends each shop a request its quote action accepts", async () => {
  const { model, validateData } = await setUp();
  const { quoteSpecFor } = await import(dist("js/bench-model.js"));
  const totals = {};
  for (const part of model.project.parts) {
    const spec = quoteSpecFor(part);
    const quotePart = await shopQuoteAction(part.shop);
    validateData(quotePart.inputSchema, spec);
    const result = quotePart.execute(spec);
    assert.equal(result.ok, true, `${part.id}: ${result.reason}`);
    totals[part.id] = result.totalCents;
    assert.deepEqual(Object.keys(spec).filter((key) => /name|email|phone/i.test(key)), []);
  }
  // Worked by hand from the shop profiles (see quote-engine.test.mjs).
  assert.equal(totals.board, 3100);
  assert.equal(totals.bracket, 4440);
  assert.deepEqual(quoteSpecFor(model.project.parts.find((part) => part.id === "case")),
    { kind: "fdm", quantity: 10, material: "petg", sizeXMm: 94, sizeYMm: 64, sizeZMm: 24, volumeCm3: 38 });
});

test("bench: a quote shows in the project and goes stale when its part changes", async () => {
  const { model, action } = await setUp();
  const { quoteSpecFor } = await import(dist("js/bench-model.js"));
  const board = model.project.parts.find((part) => part.id === "board");
  const quotePart = await shopQuoteAction(board.shop);
  model.recordQuote("board", quoteSpecFor(board), quotePart.execute(quoteSpecFor(board)));
  let quote = (await action("get_project").execute({})).parts.find((part) => part.id === "board").quote;
  assert.equal(quote.ok, true);
  assert.equal(quote.total, "$31.00");
  assert.equal(quote.current, true);
  assert.equal((await action("edit_part").execute({ partId: "board", quantity: 50 })).ok, true);
  quote = (await action("get_project").execute({})).parts.find((part) => part.id === "board").quote;
  assert.equal(quote.current, false);
  model.recordQuote("case", {}, { ok: false, reason: "Couldn't reach Kestrel Print Loft: timed out" });
  quote = (await action("get_project").execute({})).parts.find((part) => part.id === "case").quote;
  assert.deepEqual([quote.ok, quote.reason], [false, "Couldn't reach Kestrel Print Loft: timed out"]);
  model.resetDemo();
  assert.equal(model.quoteFor(board), null);
});
