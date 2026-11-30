// Fit engine checks against numbers worked out by hand for the demo project.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkProject } from "../hub/js/fit-engine.js";
import { DEMO_PROJECT } from "../hub/js/demo-project.js";

const shop = (id) => JSON.parse(readFileSync(new URL(`../shops/${id}.json`, import.meta.url))).processes[0].tolerances;
const SHOP_TOLERANCES = { kestrel_board_house: shop("kestrel_board_house"), kestrel_print_loft: shop("kestrel_print_loft") };
const fromShops = (part) => ({ values: SHOP_TOLERANCES[part.shop], source: part.shop });
const clone = (value) => structuredClone(value);
const byId = (report, id) => report.checks.find((item) => item.id === id);

/** The demo with both mistakes fixed. */
function fixedDemo() {
  const project = clone(DEMO_PROJECT);
  const box = project.parts.find((part) => part.id === "case");
  box.standoffs[3].xMm = 76.8;
  box.cutouts[0].zMm = 9.25;
  return project;
}

test("demo: standoff 4 is caught, with where to move it", () => {
  const report = checkProject(DEMO_PROJECT, fromShops);
  const pattern = byId(report, "hole_pattern");
  // Best fit shifts the board +0.3 mm in x; standoff 4 is then 0.9 mm off, and a 3.2 mm
  // hole lets an M3 (up to 2.98 mm) move only 0.11 mm.
  assert.equal(pattern.status, "fail");
  assert.equal(pattern.numbers.worstStandoff, 4);
  assert.equal(pattern.numbers.nominalErrorMm, 0.9);
  assert.equal(pattern.numbers.floatMm, 0.11);
  assert.deepEqual(pattern.numbers.boardShiftMm, { x: 0.3, y: 0 });
  assert.match(pattern.fix, /Move standoff 4 from \(78, 51\) to \(76\.8, 51\)/);
});

test("demo: the USB-C cut-out is too low for the raised standoffs", () => {
  const report = checkProject(DEMO_PROJECT, fromShops);
  const usb = byId(report, "connector");
  // Connector centre: 6 standoff + 1.6 board + 3.3 / 2 = 9.25 mm; cut-out at 6.5 mm;
  // room (5 - 3.3) / 2 = 0.85 mm.
  assert.equal(usb.status, "fail");
  assert.equal(usb.numbers.verticalErrorMm, 2.75);
  assert.equal(usb.numbers.verticalRoomMm, 0.85);
  assert.match(usb.fix, /9\.25 mm above the floor/);
});

test("demo: the parts that are right pass, with hand-worked numbers", () => {
  const report = checkProject(DEMO_PROJECT, fromShops);
  // 3.2 - 0.08 drill tolerance = 3.12 mm >= 2.98 + 0.1.
  assert.equal(byId(report, "board_holes").status, "pass");
  // 2.6 mm drawn, prints 2.4-2.6 mm (0.2 undersize), pilot wants 2.4-2.8.
  assert.equal(byId(report, "standoff_holes").status, "pass");
  // 22 - (6 + 1.6 x 1.1 + 11) - 0.25 = 2.99 mm.
  const height = byId(report, "height");
  assert.equal(height.status, "pass");
  assert.equal(height.numbers.worstCaseRoomMm, 2.99);
  assert.deepEqual(report.summary, { pass: 4, warn: 0, fail: 2 });
  assert.deepEqual(report.tolerances.map((entry) => entry.source), ["kestrel_board_house", "kestrel_print_loft"]);
});

test("fixed demo: 3.2 mm holes are flagged as likely to bind, and 3.4 mm pass", () => {
  const project = fixedDemo();
  let report = checkProject(project, fromShops);
  const pattern = byId(report, "hole_pattern");
  // Likely error hypot(0.08, 0.15) = 0.17 mm > 0.11 mm float.
  assert.equal(pattern.status, "warn");
  assert.equal(pattern.numbers.likelyErrorMm, 0.17);
  assert.match(pattern.fix, /3\.4 mm/);
  // Board now at x = 0.8: left gap 0.8 - (0.2 + 0.15) = 0.45 mm worst case, under 0.5.
  assert.equal(byId(report, "board_walls").status, "warn");
  // USB-C: face 0.8 gap + 2 wall - 0.8 overhang = 2 mm behind the wall's face: seats.
  assert.equal(byId(report, "connector").status, "pass");
  assert.equal(byId(report, "connector").numbers.recessMm, 2);
  project.parts[0].holes.forEach((hole) => { hole.diameterMm = 3.4; });
  report = checkProject(project, fromShops);
  assert.equal(byId(report, "hole_pattern").status, "pass");
});

test("typical tolerances (no shop chosen) are more cautious than the shops' own", () => {
  const report = checkProject(fixedDemo());
  // Typical FDM holes print up to 0.3 mm small: 2.3-2.6 mm, partly under 2.4.
  assert.equal(byId(report, "standoff_holes").status, "warn");
  assert.ok(report.tolerances.every((entry) => entry.source === "typical"));
});

test("a recessed connector fails even when it lines up", () => {
  const project = fixedDemo();
  project.mounts[0].offsetXMm = 2;
  project.parts.find((part) => part.id === "case").standoffs.forEach((standoff) => { standoff.xMm += 1.2; });
  const usb = byId(checkProject(project, fromShops), "connector");
  // 2 gap + 2 wall - 0.8 overhang = 3.2 mm > 2 mm.
  assert.equal(usb.status, "fail");
  assert.equal(usb.numbers.recessMm, 3.2);
});

test("mismatched counts, a board through a wall, and a lid that will not close", () => {
  let project = fixedDemo();
  project.parts[1].standoffs.pop();
  assert.equal(byId(checkProject(project, fromShops), "hole_pattern").status, "fail");
  project = fixedDemo();
  project.parts[1].interiorMm.x = 80;
  assert.equal(byId(checkProject(project, fromShops), "board_walls").status, "fail");
  project = fixedDemo();
  project.parts[0].tallestComponentMm = 15;
  // 6 + 1.76 + 15 = 22.76 > 22 - 0.25.
  assert.equal(byId(checkProject(project, fromShops), "height").status, "fail");
});

test("standoff holes too small for the screw fail", () => {
  const project = fixedDemo();
  project.parts[1].standoffs.forEach((standoff) => { standoff.holeDiameterMm = 2.2; });
  const result = byId(checkProject(project, fromShops), "standoff_holes");
  assert.equal(result.status, "fail");
  // Middle of 2.4-2.8 plus half the 0.2 undersize.
  assert.match(result.fix, /2\.7 mm/);
});
