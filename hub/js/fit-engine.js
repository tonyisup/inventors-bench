// Fit engine: checks parts made by different shops against each other, before anything is
// ordered. Pure functions: a project and each part's process tolerances in, a list of
// checks out. Every number in a check comes from here; the assistant only explains them.
//
// Units are millimetres. Tolerances are worst case: every error is assumed to go the
// bad way at once.
//
// Coordinates. An enclosure's interior has its origin at the inside of the front-left
// corner on the floor: x to the right, y to the back, z up. A board's origin is its own
// front-left corner. Walls and board edges are named left (x = 0), right (x = max),
// front (y = 0) and back (y = max).

/** ISO metric screws: largest real thread diameter (6g), clearance holes (ISO 273 fine
 *  and medium), plastic pilot holes for thread-forming screws, heat-set insert holes. */
export const SCREWS = {
  M2: { nominal: 2.0, majorMax: 1.98, clearanceFine: 2.2, clearanceMedium: 2.4, pilot: [1.6, 1.8], insert: [3.1, 3.3] },
  "M2.5": { nominal: 2.5, majorMax: 2.48, clearanceFine: 2.7, clearanceMedium: 2.9, pilot: [2.0, 2.3], insert: [3.5, 3.8] },
  M3: { nominal: 3.0, majorMax: 2.98, clearanceFine: 3.2, clearanceMedium: 3.4, pilot: [2.4, 2.8], insert: [4.0, 4.3] },
  M4: { nominal: 4.0, majorMax: 3.98, clearanceFine: 4.3, clearanceMedium: 4.5, pilot: [3.3, 3.7], insert: [5.4, 5.7] },
};

/** Least gap between a screw and a hole it should pass freely, in mm. */
const FREE_PASS_MM = 0.1;

/** Tolerances to assume for a part with no shop yet, by process kind. Shown as "typical". */
export const TYPICAL_TOLERANCES = {
  pcb: { outlineMm: 0.2, holePositionMm: 0.1, drillDiameterMm: 0.1, thicknessPercent: 10 },
  fdm: { xyMm: 0.3, zMm: 0.3, holeUndersizeMm: 0.3 },
  sheet: { cutMm: 0.15, holePositionMm: 0.15, bendLinearMm: 0.3, bendAngleDeg: 1 },
};

/** Which process makes each kind of part. */
export const PART_PROCESS = { pcb: "pcb", enclosure: "fdm", bracket: "sheet" };

/** Below this clearance a check that passes worst case still gets a warning. */
const TIGHT_MM = 0.5;

/**
 * Check every interface in a project.
 *
 * :param project: {parts: [...], mounts: [{board, enclosure, screw, offsetXMm, offsetYMm}]}.
 * :param tolerancesFor: (part) => {values, source}; the part's process tolerances.
 * :return: {checks, summary: {pass, warn, fail}, tolerances}.
 */
export function checkProject(project, tolerancesFor = typicalTolerances) {
  const parts = new Map(project.parts.map((part) => [part.id, part]));
  const checks = [];
  const layouts = [];
  const used = new Map();
  const tol = (part) => {
    if (!used.has(part.id)) {
      used.set(part.id, tolerancesFor(part));
    }
    return used.get(part.id).values;
  };
  for (const mount of project.mounts || []) {
    const board = parts.get(mount.board);
    const box = parts.get(mount.enclosure);
    if (!board || board.kind !== "pcb" || !box || box.kind !== "enclosure") {
      checks.push(check("mount", [mount.board, mount.enclosure], "Board in enclosure", "fail", "This mount must name a PCB part and an enclosure part.", {}));
      continue;
    }
    const result = checkBoardInEnclosure(board, box, mount, tol(board), tol(box));
    checks.push(...result.checks);
    layouts.push({ board: board.id, enclosure: box.id, position: result.position });
  }
  const summary = { pass: 0, warn: 0, fail: 0 };
  for (const item of checks) {
    summary[item.status] += 1;
  }
  return {
    checks,
    summary,
    layouts,
    tolerances: [...used.entries()].map(([id, entry]) => ({ part: id, source: entry.source, values: entry.values })),
  };
}

/** Typical tolerances for a part's process. */
export function typicalTolerances(part) {
  return { values: TYPICAL_TOLERANCES[PART_PROCESS[part.kind]], source: "typical" };
}

/**
 * All checks for one board screwed onto standoffs in one enclosure.
 *
 * The screws decide where the board sits, so the board's position comes from the
 * standoffs: the declared offset only pairs each hole with its standoff.
 *
 * :return: {checks, position}: the checks, and where the screws put the board.
 */
export function checkBoardInEnclosure(board, box, mount, boardTol, boxTol) {
  const parts = [board.id, box.id];
  const out = [];
  const screw = SCREWS[mount.screw];
  if (!screw) {
    return { checks: [check("screw", parts, "Screw size", "fail", `Unknown screw "${mount.screw}". Use ${Object.keys(SCREWS).join(", ")}.`, {})], position: { x: mount.offsetXMm ?? 0, y: mount.offsetYMm ?? 0 } };
  }
  // 1. Holes in the board: the screw must pass through.
  out.push(checkBoardHoles(board, parts, screw, mount.screw, boardTol));
  // 2. Holes in the standoffs: the screw must bite (or the insert must fit).
  out.push(checkStandoffHoles(box, parts, screw, mount.screw, boxTol));
  // 3. Hole pattern: do the holes line up with the standoffs?
  const pattern = checkHolePattern(board, box, mount, screw, boardTol, boxTol);
  out.push(pattern.check);
  const position = pattern.position;
  // 4. The board inside the walls.
  out.push(checkBoardClearsWalls(board, box, position, parts, boardTol, boxTol));
  // 5. Height: standoff + board + tallest part under the lid.
  out.push(checkHeight(board, box, parts, boardTol, boxTol));
  // 6. Each connector against its cut-out.
  for (const connector of board.connectors || []) {
    out.push(checkConnector(board, box, connector, position, parts, boardTol, boxTol));
  }
  return { checks: out, position };
}

function checkBoardHoles(board, parts, screw, screwName, tol) {
  const smallest = Math.min(...board.holes.map((hole) => hole.diameterMm));
  const worst = smallest - tol.drillDiameterMm;
  const numbers = { smallestHoleMm: smallest, worstCaseMm: round(worst), screw: screwName, fineClearanceMm: screw.clearanceFine };
  if (worst >= screw.majorMax + FREE_PASS_MM) {
    return check("board_holes", parts, `${screwName} through the board's holes`, "pass",
      `The smallest hole, ${smallest} mm, is at least ${round(worst)} mm after drilling tolerance: an ${screwName} screw (up to ${screw.majorMax} mm) passes freely.`, numbers);
  }
  if (worst > screw.majorMax) {
    return check("board_holes", parts, `${screwName} through the board's holes`, "warn",
      `The smallest hole, ${smallest} mm, can drill as small as ${round(worst)} mm: an ${screwName} screw fits but may bind. ${screw.clearanceFine + tol.drillDiameterMm} mm holes would always clear.`, numbers,
      `Make the board's mounting holes ${round(screw.clearanceFine + tol.drillDiameterMm)} mm.`);
  }
  return check("board_holes", parts, `${screwName} through the board's holes`, "fail",
    `The smallest hole, ${smallest} mm, can drill as small as ${round(worst)} mm: an ${screwName} screw (up to ${screw.majorMax} mm) will not pass.`, numbers,
    `Make the board's mounting holes ${round(screw.clearanceFine + tol.drillDiameterMm)} mm.`);
}

function checkStandoffHoles(box, parts, screw, screwName, tol) {
  const results = box.standoffs.map((standoff, index) => {
    const type = standoff.hole || "self_tap";
    // A printed hole comes out between its drawn size and holeUndersizeMm smaller.
    const low = standoff.holeDiameterMm - tol.holeUndersizeMm;
    const high = standoff.holeDiameterMm;
    const [min, max] = type === "insert" ? screw.insert : screw.pilot;
    return { index, type, low, high, min, max, drawn: standoff.holeDiameterMm };
  });
  const bad = results.filter((r) => r.high < r.min || r.low > r.max);
  const partly = results.filter((r) => !bad.includes(r) && (r.low < r.min || r.high > r.max));
  const first = results[0];
  const kind = first.type === "insert" ? "heat-set insert" : "thread-forming screw";
  const numbers = { drawnMm: first.drawn, printsAsMm: [round(first.low), round(first.high)], wantedMm: [first.min, first.max], holeUndersizeMm: tol.holeUndersizeMm };
  const middle = round((first.min + first.max) / 2 + tol.holeUndersizeMm / 2);
  if (bad.length) {
    const r = bad[0];
    const way = r.high < r.min ? "too small: the screw will crack the standoff or not go in" : "too big: the screw will strip out";
    return check("standoff_holes", parts, `${screwName} into the standoffs`, "fail",
      `Standoff ${r.index + 1}'s ${r.drawn} mm hole prints as ${round(r.low)}–${round(r.high)} mm, ${way}. A ${kind} needs ${r.min}–${r.max} mm.`, numbers,
      `Draw the standoff holes at ${middle} mm, so they print inside ${r.min}–${r.max} mm.`);
  }
  if (partly.length) {
    const r = partly[0];
    return check("standoff_holes", parts, `${screwName} into the standoffs`, "warn",
      `Standoff ${r.index + 1}'s ${r.drawn} mm hole prints as ${round(r.low)}–${round(r.high)} mm, partly outside the ${r.min}–${r.max} mm a ${kind} needs.`, numbers,
      `Draw the standoff holes at ${middle} mm.`);
  }
  return check("standoff_holes", parts, `${screwName} into the standoffs`, "pass",
    `The ${first.drawn} mm standoff holes print as ${round(first.low)}–${round(first.high)} mm, inside the ${first.min}–${first.max} mm a ${kind} needs.`, numbers);
}

/**
 * Pair each board hole with a standoff, find where the screws pull the board, and check
 * what is left over against the float the clearance holes allow.
 */
function checkHolePattern(board, box, mount, screw, boardTol, boxTol) {
  const parts = [board.id, box.id];
  const declared = { x: mount.offsetXMm ?? 0, y: mount.offsetYMm ?? 0 };
  if (board.holes.length !== box.standoffs.length) {
    return {
      position: declared,
      check: check("hole_pattern", parts, "Holes line up with standoffs", "fail",
        `The board has ${board.holes.length} mounting holes but the enclosure has ${box.standoffs.length} standoffs.`, { holes: board.holes.length, standoffs: box.standoffs.length },
        "Give the board and the enclosure the same number of mounting points."),
    };
  }
  // Pair greedily by distance, from the declared position.
  const free = box.standoffs.map((standoff, index) => ({ ...standoff, index }));
  const pairs = board.holes.map((hole, index) => {
    const at = { x: declared.x + hole.xMm, y: declared.y + hole.yMm };
    free.sort((a, b) => dist(a.xMm - at.x, a.yMm - at.y) - dist(b.xMm - at.x, b.yMm - at.y));
    return { hole, holeIndex: index, standoff: free.shift() };
  });
  // The screws pull the board to the best-fit position.
  const shift = {
    x: mean(pairs.map((p) => p.standoff.xMm - (declared.x + p.hole.xMm))),
    y: mean(pairs.map((p) => p.standoff.yMm - (declared.y + p.hole.yMm))),
  };
  const position = { x: declared.x + shift.x, y: declared.y + shift.y };
  // How far a screw can move in its board hole, and how far the two shops' hole
  // positions can wander. Worst case is reported; the warning uses the root sum of
  // squares, because both errors rarely go the bad way at once.
  const smallestHole = Math.min(...board.holes.map((hole) => hole.diameterMm));
  const float = (smallestHole - screw.majorMax) / 2;
  const worstTolerance = boardTol.holePositionMm + boxTol.xyMm;
  const likelyTolerance = Math.hypot(boardTol.holePositionMm, boxTol.xyMm);
  const residuals = pairs.map((p) => {
    const dx = p.standoff.xMm - (position.x + p.hole.xMm);
    const dy = p.standoff.yMm - (position.y + p.hole.yMm);
    return { ...p, dx, dy, error: dist(dx, dy) };
  });
  const worst = residuals.reduce((a, b) => (b.error > a.error ? b : a));
  const numbers = {
    worstHole: worst.holeIndex + 1,
    worstStandoff: worst.standoff.index + 1,
    nominalErrorMm: round(worst.error),
    likelyErrorMm: round(worst.error + likelyTolerance),
    worstCaseErrorMm: round(worst.error + worstTolerance),
    floatMm: round(float),
    boardShiftMm: { x: round(shift.x), y: round(shift.y) },
  };
  if (worst.error > float) {
    return {
      position,
      check: check("hole_pattern", parts, "Holes line up with standoffs", "fail",
        `Hole ${worst.holeIndex + 1} misses standoff ${worst.standoff.index + 1} by ${round(worst.error)} mm, but the clearance only lets the screw move ${round(float)} mm: that screw will not go in.`, numbers, outlierFix(pairs, worst, declared)),
    };
  }
  if (worst.error + likelyTolerance > float) {
    const bigger = round(screw.majorMax + 2 * (worst.error + likelyTolerance) + 0.05);
    return {
      position,
      check: check("hole_pattern", parts, "Holes line up with standoffs", "warn",
        `Hole ${worst.holeIndex + 1} is ${round(worst.error)} mm off standoff ${worst.standoff.index + 1}. With both shops' position tolerances it is likely to be up to ${round(worst.error + likelyTolerance)} mm off (${round(worst.error + worstTolerance)} mm worst case), more than the ${round(float)} mm the ${smallestHole} mm holes allow: some screws will go in at an angle or not at all.`, numbers,
        worst.error > 0.05 ? outlierFix(pairs, worst, declared) : `Make the board's mounting holes ${Math.max(bigger, screw.clearanceMedium)} mm, or ask for tighter hole positions.`),
    };
  }
  return {
    position,
    check: check("hole_pattern", parts, "Holes line up with standoffs", "pass",
      `Every hole is likely within ${round(worst.error + likelyTolerance)} mm of its standoff (${round(worst.error + worstTolerance)} mm worst case), and the ${smallestHole} mm holes let each screw move ${round(float)} mm.`, numbers),
  };
}

/** Where the worst standoff should be, if the other standoffs place the board. */
function outlierFix(pairs, worst, declared) {
  const others = pairs.filter((p) => p.holeIndex !== worst.holeIndex);
  if (!others.length) {
    return `Move standoff ${worst.standoff.index + 1} under hole ${worst.holeIndex + 1}.`;
  }
  const x = declared.x + mean(others.map((p) => p.standoff.xMm - (declared.x + p.hole.xMm))) + worst.hole.xMm;
  const y = declared.y + mean(others.map((p) => p.standoff.yMm - (declared.y + p.hole.yMm))) + worst.hole.yMm;
  return `Move standoff ${worst.standoff.index + 1} from (${round(worst.standoff.xMm)}, ${round(worst.standoff.yMm)}) to (${round(x)}, ${round(y)}), under hole ${worst.holeIndex + 1}.`;
}

function checkBoardClearsWalls(board, box, position, parts, boardTol, boxTol) {
  const tolerance = boardTol.outlineMm + boxTol.xyMm;
  const gaps = {
    left: position.x,
    right: box.interiorMm.x - (position.x + board.widthMm),
    front: position.y,
    back: box.interiorMm.y - (position.y + board.heightMm),
  };
  const [wall, gap] = Object.entries(gaps).reduce((a, b) => (b[1] < a[1] ? b : a));
  const numbers = { gapsMm: mapValues(gaps, round), tightestWall: wall, worstCaseGapMm: round(gap - tolerance) };
  if (gap < 0) {
    return check("board_walls", parts, "Board inside the walls", "fail",
      `Where the standoffs hold it, the board runs ${round(-gap)} mm into the ${wall} wall.`, numbers,
      `Move the standoffs ${round(-gap + tolerance + TIGHT_MM)} mm away from the ${wall} wall, or make the enclosure larger.`);
  }
  if (gap - tolerance < 0) {
    return check("board_walls", parts, "Board inside the walls", "warn",
      `The board clears the ${wall} wall by ${round(gap)} mm, but with both shops' tolerances (${round(tolerance)} mm) it can touch it.`, numbers,
      `Leave at least ${round(tolerance + TIGHT_MM)} mm between the board and the ${wall} wall.`);
  }
  return check("board_walls", parts, "Board inside the walls", gap - tolerance < TIGHT_MM ? "warn" : "pass",
    `The tightest wall is the ${wall} one: ${round(gap)} mm, or ${round(gap - tolerance)} mm worst case.`, numbers);
}

function checkHeight(board, box, parts, boardTol, boxTol) {
  const standoff = Math.min(...box.standoffs.map((s) => s.heightMm));
  const thickness = board.thicknessMm * (1 + boardTol.thicknessPercent / 100);
  const top = standoff + thickness + (board.tallestComponentMm || 0);
  const room = box.interiorMm.z - top - boxTol.zMm;
  const numbers = { standoffMm: standoff, boardWorstMm: round(thickness), tallestComponentMm: board.tallestComponentMm || 0, interiorMm: box.interiorMm.z, worstCaseRoomMm: round(room) };
  if (room < 0) {
    return check("height", parts, "Parts under the lid", "fail",
      `Standoffs (${standoff} mm) + board (up to ${round(thickness)} mm) + tallest part (${board.tallestComponentMm} mm) reach ${round(top)} mm, but the inside is ${box.interiorMm.z} mm tall (${round(box.interiorMm.z - boxTol.zMm)} mm worst case): the lid will not close.`, numbers,
      `Make the enclosure at least ${round(top + boxTol.zMm + TIGHT_MM)} mm tall inside, or lower the standoffs.`);
  }
  return check("height", parts, "Parts under the lid", room < TIGHT_MM ? "warn" : "pass",
    `${round(room)} mm left under the lid, worst case (standoffs ${standoff} mm + board ${round(thickness)} mm + tallest part ${board.tallestComponentMm || 0} mm).`, numbers);
}

function checkConnector(board, box, connector, position, parts, boardTol, boxTol) {
  const title = `${connector.name} through its cut-out`;
  const cutout = (box.cutouts || []).find((c) => c.name === connector.name) || (box.cutouts || []).find((c) => c.wall === connector.edge);
  if (!cutout) {
    return check("connector", parts, title, "fail", `The enclosure has no cut-out on the ${connector.edge} wall for ${connector.name}.`, {},
      `Add a cut-out to the ${connector.edge} wall for ${connector.name}.`);
  }
  if (cutout.wall !== connector.edge) {
    return check("connector", parts, title, "fail", `${connector.name} is on the board's ${connector.edge} edge, but its cut-out is in the ${cutout.wall} wall.`, {});
  }
  const alongX = connector.edge === "front" || connector.edge === "back";
  // Along the wall: board position + connector offset, against the cut-out's centre.
  const centre = (alongX ? position.x : position.y) + connector.offsetMm;
  const lateralError = centre - cutout.offsetMm;
  const lateralRoom = (cutout.widthMm - connector.widthMm) / 2;
  // Up the wall: the connector sits on top of the board.
  const standoff = Math.min(...box.standoffs.map((s) => s.heightMm));
  const z = standoff + board.thicknessMm + connector.heightMm / 2;
  const verticalError = z - cutout.zMm;
  const verticalRoom = (cutout.heightMm - connector.heightMm) / 2;
  const lateralTol = boardTol.outlineMm + boxTol.xyMm;
  const verticalTol = (board.thicknessMm * boardTol.thicknessPercent) / 100 + boxTol.zMm;
  // Reach: how far the connector's face sits behind the outside of the wall.
  const edgeGap = { left: position.x, right: box.interiorMm.x - position.x - board.widthMm, front: position.y, back: box.interiorMm.y - position.y - board.heightMm }[connector.edge];
  const recess = edgeGap + box.wallMm - (connector.overhangMm || 0);
  const maxRecess = connector.maxRecessMm ?? 2;
  const numbers = {
    lateralErrorMm: round(lateralError), lateralRoomMm: round(lateralRoom),
    verticalErrorMm: round(verticalError), verticalRoomMm: round(verticalRoom),
    recessMm: round(recess), maxRecessMm: maxRecess,
  };
  const moveCutout = `Move the ${connector.name} cut-out to ${round(cutout.offsetMm + lateralError)} mm along the ${cutout.wall} wall and ${round(z)} mm above the floor.`;
  if (Math.abs(lateralError) > lateralRoom || Math.abs(verticalError) > verticalRoom) {
    const how = Math.abs(lateralError) > lateralRoom
      ? `${round(Math.abs(lateralError))} mm off sideways, with ${round(lateralRoom)} mm of room`
      : `${round(Math.abs(verticalError))} mm off in height, with ${round(verticalRoom)} mm of room`;
    return check("connector", parts, title, "fail", `${connector.name} is ${how}: it hits the edge of its cut-out.`, numbers, moveCutout);
  }
  if (recess > maxRecess) {
    return check("connector", parts, title, "fail",
      `${connector.name}'s face sits ${round(recess)} mm behind the outside of the wall (gap ${round(edgeGap)} mm + wall ${box.wallMm} mm − overhang ${connector.overhangMm || 0} mm). A plug reaches about ${maxRecess} mm in: it will not seat.`, numbers,
      `Move the board ${round(recess - maxRecess + TIGHT_MM)} mm toward the ${connector.edge} wall, thin the wall around the cut-out, or use a connector that overhangs the board edge more.`);
  }
  if (Math.abs(lateralError) + lateralTol > lateralRoom || Math.abs(verticalError) + verticalTol > verticalRoom) {
    return check("connector", parts, title, "warn",
      `${connector.name} lines up (${round(lateralError)} mm sideways, ${round(verticalError)} mm in height), but with both shops' tolerances it can touch the edge of the cut-out.`, numbers, moveCutout);
  }
  return check("connector", parts, title, "pass",
    `${connector.name} sits ${round(lateralError)} mm sideways and ${round(verticalError)} mm in height from the cut-out's centre, inside its room with tolerances, and ${round(recess)} mm behind the wall's face.`, numbers);
}

function check(id, parts, title, status, detail, numbers, fix) {
  return fix && status !== "pass" ? { id, parts, title, status, detail, numbers, fix } : { id, parts, title, status, detail, numbers };
}

function dist(dx, dy) {
  return Math.hypot(dx, dy);
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function round(value) {
  return Math.round(value * 100) / 100;
}

function mapValues(object, fn) {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, fn(value)]));
}
