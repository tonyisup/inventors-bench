// Quote engine checks against amounts worked out by hand from the shop profiles.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { quote, addBusinessDays, describeDate, money } from "../fab-shop/js/quote-engine.js";

const load = (id) => JSON.parse(readFileSync(new URL(`../shops/${id}.json`, import.meta.url)));
const BOARD = load("kestrel_board_house");
const PRINT = load("kestrel_print_loft");
const SHEET = load("kestrel_sheetworks");
// A Friday, so lead times cross a weekend.
const FRIDAY = new Date(2026, 11, 4);

test("money formats cents", () => {
  assert.equal(money(3100), "$31.00");
  assert.equal(money(5), "$0.05");
  assert.equal(money(-640), "-$6.40");
});

test("business days skip the weekend", () => {
  assert.equal(describeDate(addBusinessDays(FRIDAY, 1)).iso, "2026-12-07");
  assert.equal(describeDate(addBusinessDays(FRIDAY, 6)).iso, "2026-12-14");
  assert.equal(describeDate(addBusinessDays(FRIDAY, 0)).iso, "2026-12-04");
  assert.equal(describeDate(addBusinessDays(FRIDAY, 6)).label, "Mon, Dec 14, 2026");
});

test("PCB: 2-layer HASL, 10 boards", () => {
  // 80 x 50 mm = 40 cm² x 4 c = 160 c per board; 1500 setup + 1600 boards.
  const result = quote(BOARD, { kind: "pcb", widthMm: 80, heightMm: 50, layers: 2, quantity: 10 }, FRIDAY);
  assert.equal(result.ok, true);
  assert.equal(result.totalCents, 3100);
  assert.equal(result.total, "$31.00");
  assert.equal(result.perPart, "$3.10");
  assert.equal(result.leadTime.readyBy, "2026-12-14");
  assert.equal(result.summary.thickness, "1.6 mm");
  assert.equal(result.tolerances.outlineMm, 0.2);
});

test("PCB: quantity break applies at 50 and not at 49", () => {
  const at50 = quote(BOARD, { kind: "pcb", widthMm: 80, heightMm: 50, layers: 2, quantity: 50 }, FRIDAY);
  // 1500 + 8000 - 8% of 8000 (640)
  assert.equal(at50.totalCents, 8860);
  const at49 = quote(BOARD, { kind: "pcb", widthMm: 80, heightMm: 50, layers: 2, quantity: 49 }, FRIDAY);
  assert.equal(at49.totalCents, 1500 + 49 * 160);
});

test("PCB: 4-layer ENIG adds both setups and both area rates", () => {
  // 100 cm² x (11 + 3) = 1400 c per board x 5; setups 4500 + 1200.
  const result = quote(BOARD, { kind: "pcb", widthMm: 100, heightMm: 100, layers: 4, finish: "enig", quantity: 5 }, FRIDAY);
  assert.equal(result.totalCents, 12700);
});

test("PCB: refusals", () => {
  const base = { kind: "pcb", widthMm: 80, heightMm: 50, layers: 2, quantity: 10 };
  assert.equal(quote(BOARD, { ...base, widthMm: 310 }, FRIDAY).field, "widthMm");
  // Turned 90°, 250 x 190 fits a 300 x 200 panel.
  assert.equal(quote(BOARD, { ...base, widthMm: 190, heightMm: 250 }, FRIDAY).ok, true);
  assert.equal(quote(BOARD, { ...base, layers: 6 }, FRIDAY).field, "layers");
  assert.equal(quote(BOARD, { ...base, quantity: 4 }, FRIDAY).field, "quantity");
  assert.equal(quote(BOARD, { ...base, minDrillMm: 0.25 }, FRIDAY).field, "minDrillMm");
  assert.equal(quote(BOARD, { ...base, minDrillMm: 0.3 }, FRIDAY).ok, true);
  assert.equal(quote(BOARD, { ...base, kind: "fdm" }, FRIDAY).field, "kind");
});

test("FDM: PETG, 25% infill, 2 parts, then a quantity break at 10", () => {
  // 40 cm³ x (0.35 + 0.65 x 0.25) x 15 c = 307.5 -> 308, + 150 handling = 458 per part.
  const spec = { kind: "fdm", material: "petg", sizeXMm: 100, sizeYMm: 60, sizeZMm: 30, volumeCm3: 40, quantity: 2 };
  assert.equal(quote(PRINT, spec, FRIDAY).totalCents, 500 + 2 * 458);
  // 500 + 4580 - 10% of 4580
  assert.equal(quote(PRINT, { ...spec, quantity: 10 }, FRIDAY).totalCents, 4622);
});

test("FDM: a part that fits only when turned is accepted; a too-large one is refused", () => {
  const spec = { kind: "fdm", material: "pla", sizeXMm: 200, sizeYMm: 240, sizeZMm: 100, volumeCm3: 50, quantity: 1 };
  assert.equal(quote(PRINT, spec, FRIDAY).ok, true);
  assert.equal(quote(PRINT, { ...spec, sizeZMm: 215 }, FRIDAY).ok, false);
  assert.equal(quote(PRINT, { ...spec, volumeCm3: 5000 }, FRIDAY).field, "volumeCm3");
  assert.equal(quote(PRINT, { ...spec, material: "asa", minWallMm: 1.0 }, FRIDAY).field, "minWallMm");
});

test("Sheet: aluminium bracket with holes and bends", () => {
  // 0.0096 m² x 3300 = 31.68; 0.4 m x 95 = 38; 4 x 6 = 24; 2 x 75 = 150 -> 243.68 -> 244.
  const result = quote(SHEET, { kind: "sheet", stock: "al5052-1.5", flatWidthMm: 120, flatHeightMm: 80, pierces: 4, bends: 2, quantity: 10 }, FRIDAY);
  assert.equal(result.totalCents, 2000 + 2440);
  assert.equal(result.leadTime.readyBy, "2026-12-11");
});

test("Sheet: refusals", () => {
  const base = { kind: "sheet", stock: "al5052-1.5", flatWidthMm: 120, flatHeightMm: 80, quantity: 1 };
  assert.equal(quote(SHEET, { ...base, smallestHoleMm: 1.2 }, FRIDAY).field, "smallestHoleMm");
  assert.equal(quote(SHEET, { ...base, smallestHoleMm: 1.5 }, FRIDAY).ok, true);
  assert.equal(quote(SHEET, { ...base, cutLengthMm: 300 }, FRIDAY).field, "cutLengthMm");
  assert.equal(quote(SHEET, { ...base, bends: 9 }, FRIDAY).field, "bends");
  assert.equal(quote(SHEET, { ...base, stock: "al5052-3" }, FRIDAY).field, "stock");
  assert.equal(quote(SHEET, { ...base, flatWidthMm: 1300 }, FRIDAY).field, "flatWidthMm");
});
