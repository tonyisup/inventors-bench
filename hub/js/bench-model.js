// The bench's project and its rules, with no page. The page (bench-page.js) and the
// assistant's actions (site-actions.js) both use this class.
import { checkProject, typicalTolerances, PART_PROCESS } from "./fit-engine.js";
import { DEMO_PROJECT } from "./demo-project.js";

/** What each part kind is called, and which changes it takes. */
const EDITABLE = {
  pcb: ["quantity", "widthMm", "heightMm", "thicknessMm", "holeDiameterMm", "tallestComponentMm"],
  enclosure: [
    "quantity", "interiorXMm", "interiorYMm", "interiorZMm", "wallMm",
    "standoffIndex", "standoffXMm", "standoffYMm", "standoffHeightMm", "standoffHoleDiameterMm",
    "cutoutName", "cutoutOffsetMm", "cutoutZMm", "cutoutWidthMm", "cutoutHeightMm",
  ],
  bracket: ["quantity", "flatWidthMm", "flatHeightMm", "pierces", "bends"],
};

export const KIND_LABELS = { pcb: "Printed circuit board", enclosure: "3D printed enclosure", bracket: "Sheet metal bracket" };

/**
 * What a shop's quote_part action needs to price a part: only sizes and counts, never
 * anything about the visitor.
 *
 * :param part: A project part.
 * :return: The quote_part arguments for the part's shop.
 */
export function quoteSpecFor(part) {
  if (part.kind === "pcb") {
    return { kind: "pcb", quantity: part.quantity, widthMm: part.widthMm, heightMm: part.heightMm, layers: part.layers, thicknessMm: part.thicknessMm };
  }
  if (part.kind === "enclosure") {
    // An open-top case: the outside is the inside plus a wall on each side and the floor.
    const wall = part.wallMm;
    return {
      kind: "fdm",
      quantity: part.quantity,
      material: part.material,
      sizeXMm: round(part.interiorMm.x + 2 * wall),
      sizeYMm: round(part.interiorMm.y + 2 * wall),
      sizeZMm: round(part.interiorMm.z + (part.floorMm ?? wall)),
      volumeCm3: part.volumeCm3,
    };
  }
  return { kind: "sheet", quantity: part.quantity, stock: part.stock, flatWidthMm: part.flatWidthMm, flatHeightMm: part.flatHeightMm, pierces: part.pierces, bends: part.bends };
}

function round(value) {
  return Math.round(value * 100) / 100;
}

export class BenchModel {
  /**
   * :param shops: The shops this bench knows: [{id, name, origin, network}].
   * :param storage: Where the project is kept between visits, such as localStorage, or null.
   */
  constructor(shops, storage = null) {
    this.shops = shops;
    this.storage = storage;
    this.profiles = new Map();
    this.project = this.load();
    this.version = 0;
  }

  get storageKey() {
    return "inventors-bench:project";
  }

  load() {
    try {
      const saved = this.storage && JSON.parse(this.storage.getItem(this.storageKey));
      if (saved && Array.isArray(saved.parts)) {
        return saved;
      }
    } catch {
      // A damaged save falls back to the demo.
    }
    return structuredClone(DEMO_PROJECT);
  }

  save() {
    this.version += 1;
    this.storage?.setItem(this.storageKey, JSON.stringify(this.project));
  }

  /**
   * Keep a shop's answer to a quote request for one part.
   *
   * :param partId: The part.
   * :param spec: What was sent, from quoteSpecFor.
   * :param result: The shop's quote_part result, or {ok: false, reason}.
   */
  recordQuote(partId, spec, result) {
    this.project.quotes = { ...(this.project.quotes || {}), [partId]: { spec, result, at: new Date().toISOString() } };
    this.save();
  }

  /**
   * The last quote for a part, and whether the part has changed since.
   *
   * :return: {ok, total, perPart, readyBy, quantity, current, reason} or null.
   */
  quoteFor(part) {
    const saved = this.project.quotes?.[part.id];
    if (!saved) {
      return null;
    }
    const current = JSON.stringify(saved.spec) === JSON.stringify(quoteSpecFor(part));
    const { result } = saved;
    if (!result?.ok) {
      return { ok: false, reason: result?.reason || "The shop gave no quote.", current };
    }
    return {
      ok: true,
      quantity: result.quantity,
      total: result.total,
      perPart: result.perPart,
      readyBy: result.leadTime?.readyByLabel,
      summary: result.summary,
      current,
    };
  }

  /** Put the demo project back. */
  resetDemo() {
    this.project = structuredClone(DEMO_PROJECT);
    this.save();
    return { ok: true, version: this.version };
  }

  /**
   * Record a shop's published fab profile (from its agent-manifest.json), so its parts
   * are checked with its own tolerances.
   */
  setShopProfile(id, profile) {
    this.profiles.set(id, profile);
  }

  /** A part's tolerances: its shop's published ones, or typical ones for its process. */
  tolerancesFor(part) {
    const profile = this.profiles.get(part.shop);
    const process = profile?.processes?.find((p) => p.kind === PART_PROCESS[part.kind]);
    if (process?.tolerances) {
      return { values: process.tolerances, source: `${profile.name} (published)` };
    }
    return { ...typicalTolerances(part), source: "typical for the process (shop's own not loaded)" };
  }

  shop(id) {
    return this.shops.find((shop) => shop.id === id);
  }

  /** The project with each part's shop: its name, page and the partner tool to ask. */
  getProject() {
    return {
      name: this.project.name,
      description: this.project.description,
      version: this.version,
      parts: this.project.parts.map((part) => {
        const shop = this.shop(part.shop);
        return {
          ...structuredClone(part),
          quote: this.quoteFor(part),
          kindLabel: KIND_LABELS[part.kind],
          shopName: shop?.name,
          shopPage: shop ? `${shop.origin}/` : undefined,
          askShopTool: shop?.network,
          fitChecked: this.project.mounts.some((mount) => mount.board === part.id || mount.enclosure === part.id),
        };
      }),
      mounts: structuredClone(this.project.mounts),
      quotesNote: "A part's quote, if any, came from its shop's own quote engine when the visitor pressed Get quotes on this page. current false means the part changed since.",
      shops: this.shops.map((shop) => ({ name: shop.name, page: `${shop.origin}/`, tool: shop.network, tolerancesLoaded: this.profiles.has(shop.id) })),
      unitsAndAxes: "Millimetres. Enclosure interior: origin at the inside front-left corner on the floor, x right, y back, z up. Board: origin at its front-left corner. Standoffs are numbered from 1.",
    };
  }

  /** Run every fit check. Changes nothing. */
  checkFit() {
    return checkProject(this.project, (part) => this.tolerancesFor(part));
  }

  /**
   * Change numbers of one part. Checks every change before making any.
   *
   * :param request: {partId, ...changes}.
   * :return: The changed part and the new fit summary, or {ok: false, reason, field}.
   */
  editPart(request) {
    const { partId, ...changes } = request || {};
    const part = this.project.parts.find((p) => p.id === partId);
    if (!part) {
      return { ok: false, reason: `There is no part "${partId}".`, field: "partId" };
    }
    const keys = Object.keys(changes);
    if (!keys.length) {
      return { ok: false, reason: "Say what to change.", field: "partId" };
    }
    const allowed = EDITABLE[part.kind];
    const wrong = keys.find((key) => !allowed.includes(key));
    if (wrong) {
      return { ok: false, reason: `${wrong} does not apply to a ${KIND_LABELS[part.kind].toLowerCase()}. It takes: ${allowed.join(", ")}.`, field: wrong };
    }
    for (const key of keys) {
      if (key === "cutoutName" || key === "standoffIndex") {
        continue;
      }
      const value = changes[key];
      const integer = key === "quantity" || key === "pierces" || key === "bends";
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || (integer && !Number.isInteger(value))) {
        return { ok: false, reason: `${key} must be ${integer ? "a whole number" : "a number of mm"}, 0 or more.`, field: key };
      }
    }
    const next = structuredClone(part);
    if (part.kind === "pcb") {
      copy(changes, next, ["quantity", "widthMm", "heightMm", "thicknessMm", "tallestComponentMm"]);
      if (changes.holeDiameterMm !== undefined) {
        next.holes.forEach((hole) => { hole.diameterMm = changes.holeDiameterMm; });
      }
    } else if (part.kind === "enclosure") {
      const problem = editEnclosure(next, changes);
      if (problem) {
        return problem;
      }
    } else {
      copy(changes, next, ["quantity", "flatWidthMm", "flatHeightMm", "pierces", "bends"]);
    }
    Object.assign(part, next);
    this.save();
    const fit = this.checkFit();
    return { ok: true, version: this.version, part: structuredClone(part), fitSummary: fit.summary };
  }
}

function editEnclosure(next, changes) {
  copy(changes, next, ["quantity", "wallMm"]);
  for (const [key, axis] of [["interiorXMm", "x"], ["interiorYMm", "y"], ["interiorZMm", "z"]]) {
    if (changes[key] !== undefined) {
      next.interiorMm[axis] = changes[key];
    }
  }
  const standoffKeys = ["standoffXMm", "standoffYMm"];
  if (standoffKeys.some((key) => changes[key] !== undefined) && changes.standoffIndex === undefined) {
    return { ok: false, reason: "Say which standoff to move, numbered from 1.", field: "standoffIndex" };
  }
  if (changes.standoffIndex !== undefined) {
    const standoff = next.standoffs[changes.standoffIndex - 1];
    if (!Number.isInteger(changes.standoffIndex) || !standoff) {
      return { ok: false, reason: `Standoffs are numbered 1 to ${next.standoffs.length}.`, field: "standoffIndex" };
    }
    if (changes.standoffXMm !== undefined) standoff.xMm = changes.standoffXMm;
    if (changes.standoffYMm !== undefined) standoff.yMm = changes.standoffYMm;
  }
  // Height and hole size: one standoff if a number is given, otherwise all of them.
  const targets = changes.standoffIndex !== undefined ? [next.standoffs[changes.standoffIndex - 1]] : next.standoffs;
  for (const standoff of targets) {
    if (changes.standoffHeightMm !== undefined) standoff.heightMm = changes.standoffHeightMm;
    if (changes.standoffHoleDiameterMm !== undefined) standoff.holeDiameterMm = changes.standoffHoleDiameterMm;
  }
  const cutoutKeys = ["cutoutOffsetMm", "cutoutZMm", "cutoutWidthMm", "cutoutHeightMm"];
  if (cutoutKeys.some((key) => changes[key] !== undefined)) {
    const cutouts = next.cutouts || [];
    const cutout = changes.cutoutName ? cutouts.find((c) => c.name === changes.cutoutName) : cutouts.length === 1 ? cutouts[0] : null;
    if (!cutout) {
      return { ok: false, reason: `Name the cut-out: ${cutouts.map((c) => c.name).join(", ")}.`, field: "cutoutName" };
    }
    if (changes.cutoutOffsetMm !== undefined) cutout.offsetMm = changes.cutoutOffsetMm;
    if (changes.cutoutZMm !== undefined) cutout.zMm = changes.cutoutZMm;
    if (changes.cutoutWidthMm !== undefined) cutout.widthMm = changes.cutoutWidthMm;
    if (changes.cutoutHeightMm !== undefined) cutout.heightMm = changes.cutoutHeightMm;
  }
  return null;
}

function copy(from, to, keys) {
  for (const key of keys) {
    if (from[key] !== undefined) {
      to[key] = from[key];
    }
  }
}
