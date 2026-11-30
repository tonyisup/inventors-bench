// Quote engine for the fab-shop template.
//
// Pure functions: a shop profile and a part spec in, a quote or a refusal out. The page's
// quote form, the page's assistant and other sites' assistants (through the bridge) all
// call quote(), so they all get the same price from the same rules. Nothing here reads
// the page, the clock or the network: callers pass `today`.
//
// Money is kept in integer cents. Lengths are millimetres, volumes cubic centimetres.

/** Process kinds this engine can quote. */
export const KINDS = ["pcb", "fdm", "sheet"];

/**
 * Format cents as the page shows money, such as "$12.30".
 *
 * :param cents: An integer amount in cents.
 * :param currency: An ISO currency code; only USD is shown with a symbol.
 * :return: The formatted amount.
 */
export function money(cents, currency = "USD") {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(Math.round(cents));
  const text = `${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
  return currency === "USD" ? `${sign}$${text}` : `${sign}${text} ${currency}`;
}

/**
 * Describe a calendar date in both forms the assistant needs.
 *
 * :param date: A Date, read in local time.
 * :return: {iso: "2026-12-07", label: "Mon, Dec 7, 2026"}.
 */
export function describeDate(date) {
  const iso = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
  const label = date.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  return { iso, label };
}

/**
 * Add business days (Monday to Friday) to a date. Day 0 is today; counting starts
 * tomorrow, so a job taken on Friday with 1 business day is ready on Monday.
 *
 * :param today: The starting Date.
 * :param days: Whole business days to add, 0 or more.
 * :return: A new Date.
 */
export function addBusinessDays(today, days) {
  const date = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  let left = days;
  while (left > 0) {
    date.setDate(date.getDate() + 1);
    const weekday = date.getDay();
    if (weekday !== 0 && weekday !== 6) {
      left -= 1;
    }
  }
  return date;
}

/**
 * Find a process of one kind in a profile.
 *
 * :param profile: The shop profile.
 * :param kind: One of KINDS.
 * :return: The process, or undefined.
 */
export function processOf(profile, kind) {
  return profile.processes.find((process) => process.kind === kind);
}

/**
 * Quote one part.
 *
 * :param profile: The shop profile (see shops/*.json).
 * :param spec: The part spec: {kind, quantity, ...kind fields}.
 * :param today: The Date to count lead time from.
 * :return: A quote ({ok: true, ...}) or a refusal ({ok: false, reason, field}).
 */
export function quote(profile, spec, today) {
  if (!spec || typeof spec !== "object") {
    return refuse("Give the part details.", "kind");
  }
  const process = processOf(profile, spec.kind);
  if (!process) {
    const offered = profile.processes.map((p) => p.name).join(", ");
    return refuse(`${profile.name} does not offer that process. It offers: ${offered}.`, "kind");
  }
  const quantityProblem = checkQuantity(process, spec.quantity);
  if (quantityProblem) {
    return quantityProblem;
  }
  const priced = QUOTERS[spec.kind](process, spec);
  if (!priced.ok) {
    return priced;
  }
  return finish(profile, process, spec, priced, today);
}

/** The per-kind quoting functions. Each returns {ok, lines, perPartCents, checks, summary}. */
const QUOTERS = {
  pcb: quotePcb,
  fdm: quoteFdm,
  sheet: quoteSheet,
};

/**
 * Price a rigid PCB order. Price = layer setup + finish setup + area x (layer rate +
 * finish rate) x quantity, then quantity breaks.
 */
function quotePcb(process, spec) {
  const width = number(spec.widthMm);
  const height = number(spec.heightMm);
  if (!(width > 0) || !(height > 0)) {
    return refuse("Give the board's width and height in mm.", "widthMm");
  }
  const [longSide, shortSide] = [Math.max(width, height), Math.min(width, height)];
  const [maxLong, maxShort] = sortedPair(process.maxSizeMm);
  const [minLong, minShort] = sortedPair(process.minSizeMm);
  if (longSide > maxLong || shortSide > maxShort) {
    return refuse(`A ${fmt(width)} x ${fmt(height)} mm board is larger than this shop's largest panel, ${maxLong} x ${maxShort} mm.`, "widthMm");
  }
  if (longSide < minLong || shortSide < minShort) {
    return refuse(`A ${fmt(width)} x ${fmt(height)} mm board is smaller than this shop's smallest board, ${minLong} x ${minShort} mm.`, "widthMm");
  }
  const layer = process.layers.find((option) => option.count === spec.layers);
  if (!layer) {
    return refuse(`Choose ${listOr(process.layers.map((option) => `${option.count} layers`))}.`, "layers");
  }
  const thickness = spec.thicknessMm ?? process.defaultThicknessMm;
  if (!process.thicknessesMm.includes(thickness)) {
    return refuse(`Choose a board thickness of ${listOr(process.thicknessesMm.map((mm) => `${mm} mm`))}.`, "thicknessMm");
  }
  const finish = process.finishes.find((option) => option.id === (spec.finish ?? process.finishes[0].id));
  if (!finish) {
    return refuse(`Choose a finish: ${listOr(process.finishes.map((option) => option.id))}.`, "finish");
  }
  const checks = [];
  if (spec.minTraceMm !== undefined) {
    if (spec.minTraceMm < process.minTraceMm) {
      return refuse(`Traces of ${spec.minTraceMm} mm are finer than this shop's smallest, ${process.minTraceMm} mm.`, "minTraceMm");
    }
    checks.push(pass("min_trace", `Smallest trace ${spec.minTraceMm} mm is at or above the shop's ${process.minTraceMm} mm.`));
  }
  if (spec.minDrillMm !== undefined) {
    if (spec.minDrillMm < process.minDrillMm) {
      return refuse(`Holes of ${spec.minDrillMm} mm are smaller than this shop's smallest drill, ${process.minDrillMm} mm.`, "minDrillMm");
    }
    checks.push(pass("min_drill", `Smallest hole ${spec.minDrillMm} mm is at or above the shop's ${process.minDrillMm} mm drill.`));
  }
  const areaCm2 = (width * height) / 100;
  const perPart = Math.round(areaCm2 * (layer.perCm2Cents + (finish.perCm2Cents || 0)));
  const lines = [
    { label: `${layer.count}-layer setup`, cents: layer.setupCents },
  ];
  if (finish.setupCents) {
    lines.push({ label: `${finish.name} setup`, cents: finish.setupCents });
  }
  return {
    ok: true,
    perPartCents: perPart,
    perPartLabel: `Board, ${fmt(areaCm2)} cm²`,
    lines,
    checks,
    summary: {
      size: `${fmt(width)} x ${fmt(height)} mm`,
      layers: `${layer.count} layers`,
      thickness: `${thickness} mm`,
      finish: finish.name,
    },
  };
}

/**
 * Price FDM printed parts. Material = volume x (shell + infill share) x material rate x
 * layer-height time factor, per part, plus per-part handling and a job setup fee.
 */
function quoteFdm(process, spec) {
  const material = process.materials.find((option) => option.id === spec.material);
  if (!material) {
    return refuse(`Choose a material: ${listOr(process.materials.map((option) => option.id))}.`, "material");
  }
  const box = [number(spec.sizeXMm), number(spec.sizeYMm), number(spec.sizeZMm)];
  if (!box.every((side) => side > 0)) {
    return refuse("Give the part's bounding box (X, Y and Z) in mm.", "sizeXMm");
  }
  const volume = number(spec.volumeCm3);
  if (!(volume > 0)) {
    return refuse("Give the part's solid volume in cm³.", "volumeCm3");
  }
  const boxVolumeCm3 = (box[0] * box[1] * box[2]) / 1000;
  if (volume > boxVolumeCm3 * 1.0001) {
    return refuse(`A volume of ${fmt(volume)} cm³ cannot fit in a ${box.map(fmt).join(" x ")} mm box (${fmt(boxVolumeCm3)} cm³). Check the numbers.`, "volumeCm3");
  }
  // The part may be turned to fit, so compare sorted sides.
  const sortedBox = [...box].sort((a, b) => b - a);
  const build = process.buildVolumeMm;
  const sortedBuild = [build.x, build.y, build.z].sort((a, b) => b - a);
  if (sortedBox.some((side, index) => side > sortedBuild[index])) {
    return refuse(`A ${box.map(fmt).join(" x ")} mm part does not fit this shop's build volume, ${build.x} x ${build.y} x ${build.z} mm, in any orientation. Split it into pieces.`, "sizeXMm");
  }
  const infill = spec.infillPercent ?? process.defaultInfillPercent;
  if (!process.infillPercents.includes(infill)) {
    return refuse(`Choose an infill of ${listOr(process.infillPercents.map((value) => `${value}%`))}.`, "infillPercent");
  }
  const layer = process.layerHeights.find((option) => option.mm === (spec.layerHeightMm ?? process.defaultLayerHeightMm));
  if (!layer) {
    return refuse(`Choose a layer height of ${listOr(process.layerHeights.map((option) => `${option.mm} mm`))}.`, "layerHeightMm");
  }
  const checks = [];
  if (spec.minWallMm !== undefined) {
    if (spec.minWallMm < material.minWallMm) {
      return refuse(`Walls of ${spec.minWallMm} mm are thinner than ${material.name}'s smallest printable wall here, ${material.minWallMm} mm.`, "minWallMm");
    }
    checks.push(pass("min_wall", `Thinnest wall ${spec.minWallMm} mm is at or above ${material.minWallMm} mm for ${material.name}.`));
  }
  checks.push(pass("build_volume", `Fits the ${build.x} x ${build.y} x ${build.z} mm build volume.`));
  const share = process.shellShare + (1 - process.shellShare) * (infill / 100);
  const perPart = Math.round(volume * share * material.perCm3Cents * layer.timeFactor) + process.perPartHandlingCents;
  return {
    ok: true,
    perPartCents: perPart,
    perPartLabel: `Part, ${fmt(volume)} cm³ in ${material.name}`,
    lines: [{ label: "Print setup", cents: process.setupCents }],
    checks,
    summary: {
      size: `${box.map(fmt).join(" x ")} mm`,
      volume: `${fmt(volume)} cm³`,
      material: material.name,
      infill: `${infill}%`,
      layerHeight: `${layer.mm} mm`,
      maxServiceTemp: `${material.maxServiceTempC} °C`,
    },
  };
}

/**
 * Price laser-cut, optionally bent sheet parts. Per part = flat area x sheet rate + cut
 * length x cut rate + pierces x pierce rate + bends x bend rate; plus a job setup fee.
 */
function quoteSheet(process, spec) {
  const stock = findStock(process, spec.stock);
  if (!stock) {
    return refuse(`Choose a stock: ${listOr(stockIds(process))}.`, "stock");
  }
  const width = number(spec.flatWidthMm);
  const height = number(spec.flatHeightMm);
  if (!(width > 0) || !(height > 0)) {
    return refuse("Give the flat (unbent) blank's width and height in mm.", "flatWidthMm");
  }
  const [maxLong, maxShort] = sortedPair(process.bedMm);
  if (Math.max(width, height) > maxLong || Math.min(width, height) > maxShort) {
    return refuse(`A ${fmt(width)} x ${fmt(height)} mm blank does not fit this shop's ${maxLong} x ${maxShort} mm bed.`, "flatWidthMm");
  }
  const perimeter = 2 * (width + height);
  const cutLength = spec.cutLengthMm ?? perimeter;
  if (!(cutLength >= perimeter * 0.999)) {
    return refuse(`The cut length must include the outline, at least ${fmt(perimeter)} mm for this blank.`, "cutLengthMm");
  }
  const pierces = spec.pierces ?? 0;
  const bends = spec.bends ?? 0;
  if (bends > 0 && !stock.material.bendable) {
    return refuse(`${stock.material.name} is cut only here, not bent.`, "bends");
  }
  if (bends > process.maxBends) {
    return refuse(`This shop bends at most ${process.maxBends} times per part.`, "bends");
  }
  const checks = [];
  const minHole = stock.thickness.mm * process.minHoleToThickness;
  if (spec.smallestHoleMm !== undefined) {
    if (spec.smallestHoleMm < minHole) {
      return refuse(`Holes of ${spec.smallestHoleMm} mm are smaller than this shop's smallest hole in ${stock.thickness.mm} mm stock, ${fmt(minHole)} mm.`, "smallestHoleMm");
    }
    checks.push(pass("min_hole", `Smallest hole ${spec.smallestHoleMm} mm is at or above ${fmt(minHole)} mm for ${stock.thickness.mm} mm stock.`));
  }
  if (bends > 0) {
    checks.push(pass("min_flange", `Keep each bent flange at least ${fmt(stock.thickness.mm * process.minFlangeToThickness)} mm long; this shop cannot check it from these numbers.`));
  }
  const areaM2 = (width * height) / 1e6;
  const perPart = Math.round(
    areaM2 * stock.thickness.perM2Cents
    + (cutLength / 1000) * stock.thickness.perMCutCents
    + pierces * process.perPierceCents
    + bends * process.perBendCents,
  );
  return {
    ok: true,
    perPartCents: perPart,
    perPartLabel: `Part, ${fmt(width)} x ${fmt(height)} mm blank`,
    lines: [{ label: "Cutting setup", cents: process.setupCents }],
    checks,
    summary: {
      stock: `${stock.material.name}, ${stock.thickness.mm} mm`,
      blank: `${fmt(width)} x ${fmt(height)} mm`,
      cutLength: `${fmt(cutLength)} mm`,
      pierces,
      bends,
    },
  };
}

/**
 * List the sheet stocks a process offers, as "<material>-<thickness>" ids.
 *
 * :param process: A sheet process.
 * :return: The ids, such as "al5052-1.5".
 */
export function stockIds(process) {
  return process.materials.flatMap((material) => material.thicknesses.map((thickness) => `${material.id}-${thickness.mm}`));
}

function findStock(process, id) {
  for (const material of process.materials) {
    for (const thickness of material.thicknesses) {
      if (`${material.id}-${thickness.mm}` === id) {
        return { material, thickness };
      }
    }
  }
  return null;
}

/** Turn per-kind pricing into the shared quote shape. */
function finish(profile, process, spec, priced, today) {
  const quantity = spec.quantity;
  const lines = priced.lines.map((line) => ({ ...line }));
  const partsCents = priced.perPartCents * quantity;
  lines.push({ label: `${priced.perPartLabel} x ${quantity}`, cents: partsCents });
  const discount = (process.quantityBreaks || [])
    .filter((tier) => quantity >= tier.minQuantity)
    .reduce((best, tier) => (tier.discountPercent > best.discountPercent ? tier : best), { discountPercent: 0 });
  if (discount.discountPercent > 0) {
    lines.push({
      label: `Quantity break, ${discount.discountPercent}% off parts (${discount.minQuantity}+)`,
      cents: -Math.round((partsCents * discount.discountPercent) / 100),
    });
  }
  const totalCents = lines.reduce((sum, line) => sum + line.cents, 0);
  const ready = describeDate(addBusinessDays(today, process.leadTimeBusinessDays));
  return {
    ok: true,
    shop: profile.name,
    process: process.name,
    kind: process.kind,
    quantity,
    summary: priced.summary,
    lines: lines.map((line) => ({ label: line.label, amount: money(line.cents, profile.currency), cents: line.cents })),
    total: money(totalCents, profile.currency),
    totalCents,
    perPart: money(Math.round(totalCents / quantity), profile.currency),
    leadTime: {
      businessDays: process.leadTimeBusinessDays,
      readyBy: ready.iso,
      readyByLabel: ready.label,
    },
    checks: priced.checks,
    tolerances: process.tolerances,
    note: "Estimate from the shop's published rates. No job is booked until you send a job request.",
  };
}

function checkQuantity(process, quantity) {
  if (!Number.isInteger(quantity)) {
    return refuse("Give a whole number of parts.", "quantity");
  }
  if (quantity < process.quantity.min || quantity > process.quantity.max) {
    return refuse(`${process.name}: order between ${process.quantity.min} and ${process.quantity.max} parts.`, "quantity");
  }
  return null;
}

function refuse(reason, field) {
  return { ok: false, reason, field };
}

function pass(id, detail) {
  return { id, ok: true, detail };
}

function number(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : NaN;
}

function sortedPair(size) {
  return [Math.max(size.x, size.y), Math.min(size.x, size.y)];
}

function fmt(value) {
  return String(Math.round(value * 100) / 100);
}

function listOr(items) {
  if (items.length <= 1) {
    return items.join("");
  }
  return `${items.slice(0, -1).join(", ")} or ${items[items.length - 1]}`;
}
