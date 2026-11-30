// Checks a generated shop site: its actions register with the runtime's own registry,
// arguments validate against their schemas, the bridge shares only reads, and the job
// request follows the site's rules. Run `node scripts/make_shop.mjs --all` first.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const SITES = ["kestrel_board_house", "kestrel_print_loft", "kestrel_sheetworks"];
const dist = (id, file) => new URL(`../dist/local/${id}/${file}`, import.meta.url);
const FRIDAY = new Date(2026, 11, 4);

class MemoryStorage {
  constructor() { this.data = new Map(); }
  getItem(key) { return this.data.has(key) ? this.data.get(key) : null; }
  setItem(key, value) { this.data.set(key, String(value)); }
}

/** Register a module's actions in the runtime's real registry. */
async function registerWith(id, register) {
  const { ActionRegistry, validateData } = await import(dist(id, "runtime/actions.js"));
  const registry = new ActionRegistry();
  const scope = { base: "http://localhost:8081/", network: id };
  register({ register: (definition) => registry.register(scope, definition) });
  return { registry, validateData };
}

/** The shop's page object, with no document, a fixed clock and memory storage. */
async function shopPage(id) {
  const { PROFILE } = await import(dist(id, "js/shop-profile.js"));
  const { ShopModel } = await import(dist(id, "js/shop-model.js"));
  const { App, ShopPage } = await import(dist(id, "js/shop-page.js"));
  App.page = new ShopPage(new ShopModel(PROFILE, new MemoryStorage(), () => FRIDAY), null);
  return { App, PROFILE };
}

for (const id of SITES) {
  test(`${id}: built files exist`, () => {
    for (const file of ["index.html", `${id}.network.json`, "agent-manifest.json", "bridge/action-bridge.html", "bridge/agent-manifest.json", "_headers"]) {
      assert.ok(existsSync(dist(id, file)), `${file} is missing; run node scripts/make_shop.mjs --all`);
    }
    const html = readFileSync(dist(id, "index.html"), "utf8");
    assert.doesNotMatch(html, /\{\{\w+\}\}/);
  });

  test(`${id}: page actions register, are local-only and match the manifest`, async () => {
    const { App } = await shopPage(id);
    const { registerActions } = await import(dist(id, "site-actions.js"));
    const { registry } = await registerWith(id, registerActions);
    const entries = [...registry.entries.values()];
    const manifest = JSON.parse(readFileSync(dist(id, "agent-manifest.json"), "utf8"));
    assert.deepEqual(entries.map((entry) => entry.name).sort(), [...manifest.actions.agentTools].sort());
    for (const entry of entries) {
      assert.equal(entry.availability, "local-only");
    }
    assert.equal(entries.find((entry) => entry.name === "submit_job_request").effect, "irreversible");
    assert.ok(App.page);
  });

  test(`${id}: bridge shares only the two reads, with every site`, async () => {
    const { registerActions } = await import(dist(id, "bridge/bridge-actions.js"));
    const { registry } = await registerWith(id, registerActions);
    const entries = [...registry.entries.values()];
    assert.deepEqual(entries.map((entry) => entry.name).sort(), ["get_shop_info", "quote_part"]);
    for (const entry of entries) {
      assert.equal(entry.effect, "read");
      assert.equal(entry.availability, "bridge");
      assert.deepEqual(entry.callerOrigins, ["*"]);
    }
    const info = await entries.find((entry) => entry.name === "get_shop_info").execute({});
    assert.equal(info.yourJobRequests, undefined, "the bridge must not read any visitor's jobs");
  });

  test(`${id}: the manifest publishes the fab profile`, () => {
    const manifest = JSON.parse(readFileSync(dist(id, "agent-manifest.json"), "utf8"));
    assert.equal(manifest.fab_profile.format, "inventors-bench/fab-profile/v1");
    assert.equal(manifest.fab_profile.id, id);
    assert.ok(manifest.fab_profile.processes[0].tolerances);
    assert.equal(manifest.fab_profile.theme, undefined);
  });
}

test("Board House: a sample quote validates against the schema and prices correctly", async () => {
  const id = "kestrel_board_house";
  await shopPage(id);
  const { registerActions } = await import(dist(id, "site-actions.js"));
  const { registry, validateData } = await registerWith(id, registerActions);
  const quotePart = [...registry.entries.values()].find((entry) => entry.name === "quote_part");
  const args = { kind: "pcb", widthMm: 80, heightMm: 50, layers: 2, quantity: 10 };
  validateData(quotePart.inputSchema, args);
  assert.throws(() => validateData(quotePart.inputSchema, { ...args, layers: 6 }));
  assert.throws(() => validateData(quotePart.inputSchema, { ...args, material: "pla" }), "fields of processes the shop lacks are rejected");
  const result = await quotePart.execute(args);
  assert.equal(result.totalCents, 3100);
  assert.equal(result.leadTime.readyByLabel, "Mon, Dec 14, 2026");
});

test("Board House: job request checks, then stores, and refuses a changed total", async () => {
  const { App } = await shopPage("kestrel_board_house");
  const part = { kind: "pcb", widthMm: 80, heightMm: 50, layers: 2, quantity: 10 };
  assert.equal(App.page.checkJobRequest({ ...part, name: "Ada", email: "ada@example.com", expectedTotalCents: 3000 }).field, "expectedTotalCents");
  assert.equal(App.page.checkJobRequest({ ...part, name: "  ", email: "ada@example.com", expectedTotalCents: 3100 }).field, "name");
  assert.equal(App.page.checkJobRequest({ ...part, name: "Ada", email: "ada@example", expectedTotalCents: 3100 }).field, "email");
  assert.equal(App.page.checkJobRequest({ ...part, name: "Ada", email: "ada@example.com", notes: "x".repeat(501), expectedTotalCents: 3100 }).field, "notes");
  assert.equal(App.page.getState().yourJobRequests.length, 0);
  const receipt = App.page.submitJobRequest({ ...part, name: " Ada Lovelace ", email: "ada@example.com", notes: "Green mask please", expectedTotalCents: 3100 });
  assert.equal(receipt.ok, true);
  assert.match(receipt.reference, /^KBH-[2-9A-HJ-NP-Z]{4}$/);
  assert.equal(receipt.name, "Ada Lovelace");
  assert.equal(receipt.total, "$31.00");
  const jobs = App.page.getState().yourJobRequests;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].reference, receipt.reference);
});

test("Board House: the dialog shows the real details and refuses what the shop would", async () => {
  await shopPage("kestrel_board_house");
  const { AssistantMount } = await import(dist("kestrel_board_house", "site.js"));
  const args = { kind: "pcb", widthMm: 80, heightMm: 50, layers: 2, quantity: 10, name: "Ada", email: "ada@example.com", expectedTotalCents: 3100 };
  const details = AssistantMount.reviewDetails("submit_job_request", args);
  assert.equal(details.Total, "$31.00");
  assert.equal(details["Ready by"], "Mon, Dec 14, 2026");
  assert.match(details.Part, /10 x Rigid FR-4 boards: 80 x 50 mm, 2 layers, 1.6 mm, Lead-free HASL/);
  assert.equal(details.Email, "ada@example.com");
  const refused = AssistantMount.reviewDetails("submit_job_request", { ...args, expectedTotalCents: 1 });
  assert.match(refused.refusal, /The total is now \$31\.00/);
  assert.ok(AssistantMount.DIALOGS.submit_job_request.confirm);
});
