// The shop's business logic, with no page. The page (shop-page.js), the page's actions
// (site-actions.js) and the bridge other sites call (bridge/bridge-actions.js) all use
// this class, so every path follows the same rules.
import { quote, describeDate, money, stockIds } from "./quote-engine.js";

/** Longest name, email and notes a job request takes. The page's form uses the same. */
export const LIMITS = { name: 80, email: 120, notes: 500 };

export class ShopModel {
  /**
   * :param profile: The shop profile (js/shop-profile.js).
   * :param storage: Where this visitor's job requests are kept, such as localStorage, or
   *   null for a model that only reads (the bridge).
   * :param clock: Returns the current Date. Tests pass a fixed one.
   */
  constructor(profile, storage = null, clock = () => new Date()) {
    this.profile = profile;
    this.storage = storage;
    this.clock = clock;
  }

  /** The storage key for this shop's job requests in this browser. */
  get storageKey() {
    return `fab-shop:${this.profile.id}:jobs`;
  }

  /**
   * The shop's public facts: what it makes, its options, limits, tolerances, lead
   * times, what it cannot do, contact details and today's date. The same facts the page
   * shows; nothing about any visitor.
   */
  info() {
    const profile = this.profile;
    const today = describeDate(this.clock());
    return {
      shop: profile.name,
      tagline: profile.tagline,
      about: profile.about,
      demo: profile.demo ? "Demo shop in a fictional town: no parts are made and nothing is charged." : undefined,
      today: today.iso,
      todayLabel: today.label,
      contact: { ...profile.contact },
      cannot: [...profile.cannot],
      processes: profile.processes.map((process) => describeProcess(process, profile.currency)),
    };
  }

  /**
   * Quote one part with today's date. Changes nothing.
   *
   * :param spec: {kind, quantity, ...kind fields}.
   */
  quote(spec) {
    return quote(this.profile, spec, this.clock());
  }

  /**
   * Check a job request without sending it: the part must quote, the total must match the
   * one the visitor saw, and the contact details must be usable.
   *
   * :param request: The part spec plus name, email, notes and expectedTotalCents.
   * :return: {ok: true, quote, name, email, notes} or {ok: false, reason, field}.
   */
  checkJobRequest(request) {
    const { name: rawName, email: rawEmail, notes: rawNotes, expectedTotalCents, ...spec } = request || {};
    const priced = this.quote(spec);
    if (!priced.ok) {
      return priced;
    }
    if (expectedTotalCents !== priced.totalCents) {
      return {
        ok: false,
        reason: `The total is now ${priced.total}, not ${money(expectedTotalCents ?? 0, this.profile.currency)}. Check the new quote first.`,
        field: "expectedTotalCents",
        quote: priced,
      };
    }
    const name = String(rawName ?? "").trim();
    if (!name) {
      return { ok: false, reason: "Give a name for the job request.", field: "name" };
    }
    if (name.length > LIMITS.name) {
      return { ok: false, reason: `Keep the name to ${LIMITS.name} characters.`, field: "name" };
    }
    const email = String(rawEmail ?? "").trim();
    if (email.length > LIMITS.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, reason: "Give an email address the shop can reply to, such as ada@example.com.", field: "email" };
    }
    const notes = String(rawNotes ?? "").trim();
    if (notes.length > LIMITS.notes) {
      return { ok: false, reason: `Keep the notes to ${LIMITS.notes} characters.`, field: "notes" };
    }
    return { ok: true, quote: priced, name, email, notes };
  }

  /**
   * Send a job request. In this demo it is kept in this browser only.
   *
   * :return: A receipt with the reference, or the check's refusal.
   */
  submitJobRequest(request) {
    const check = this.checkJobRequest(request);
    if (!check.ok) {
      return check;
    }
    if (!this.storage) {
      throw new Error("This model cannot store job requests.");
    }
    const sent = describeDate(this.clock());
    const job = {
      reference: this.newReference(),
      sent: sent.iso,
      sentLabel: sent.label,
      status: "Received (demo: nothing is made)",
      process: check.quote.process,
      quantity: check.quote.quantity,
      summary: check.quote.summary,
      total: check.quote.total,
      totalCents: check.quote.totalCents,
      readyBy: check.quote.leadTime.readyBy,
      readyByLabel: check.quote.leadTime.readyByLabel,
      name: check.name,
      email: check.email,
      notes: check.notes,
    };
    const jobs = this.jobs();
    jobs.unshift(job);
    this.storage.setItem(this.storageKey, JSON.stringify(jobs));
    return { ok: true, ...job };
  }

  /** This visitor's job requests, newest first. */
  jobs() {
    if (!this.storage) {
      return [];
    }
    try {
      const jobs = JSON.parse(this.storage.getItem(this.storageKey) || "[]");
      return Array.isArray(jobs) ? jobs : [];
    } catch {
      return [];
    }
  }

  /** A short reference such as "KBH-7Q4M": the shop's initials and 4 random characters. */
  newReference() {
    const initials = this.profile.name.split(/\s+/).map((word) => word[0]).join("").toUpperCase();
    const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
    const bytes = new Uint8Array(4);
    globalThis.crypto.getRandomValues(bytes);
    const suffix = [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
    return `${initials}-${suffix}`;
  }
}

/** A process's public options, limits and tolerances, in readable form. */
function describeProcess(process, currency) {
  const common = {
    kind: process.kind,
    name: process.name,
    quantity: `${process.quantity.min} to ${process.quantity.max} parts`,
    leadTime: `${process.leadTimeBusinessDays} business days`,
    quantityBreaks: (process.quantityBreaks || []).map((tier) => `${tier.discountPercent}% off parts from ${tier.minQuantity}`),
    tolerances: { ...process.tolerances },
  };
  if (process.kind === "pcb") {
    return {
      ...common,
      maxSize: `${process.maxSizeMm.x} x ${process.maxSizeMm.y} mm`,
      minSize: `${process.minSizeMm.x} x ${process.minSizeMm.y} mm`,
      layers: process.layers.map((layer) => ({ layers: layer.count, setup: money(layer.setupCents, currency), perCm2: money(layer.perCm2Cents, currency) })),
      thicknessesMm: [...process.thicknessesMm],
      defaultThicknessMm: process.defaultThicknessMm,
      finishes: process.finishes.map((finish) => ({ id: finish.id, name: finish.name })),
      minTraceMm: process.minTraceMm,
      minDrillMm: process.minDrillMm,
    };
  }
  if (process.kind === "fdm") {
    return {
      ...common,
      buildVolume: `${process.buildVolumeMm.x} x ${process.buildVolumeMm.y} x ${process.buildVolumeMm.z} mm`,
      materials: process.materials.map((material) => ({
        id: material.id,
        name: material.name,
        perCm3: money(material.perCm3Cents, currency),
        minWallMm: material.minWallMm,
        maxServiceTempC: material.maxServiceTempC,
      })),
      infillPercents: [...process.infillPercents],
      defaultInfillPercent: process.defaultInfillPercent,
      layerHeightsMm: process.layerHeights.map((layer) => layer.mm),
      defaultLayerHeightMm: process.defaultLayerHeightMm,
    };
  }
  return {
    ...common,
    bed: `${process.bedMm.x} x ${process.bedMm.y} mm`,
    stocks: stockIds(process),
    materials: process.materials.map((material) => ({
      id: material.id,
      name: material.name,
      bendable: material.bendable,
      thicknessesMm: material.thicknesses.map((thickness) => thickness.mm),
    })),
    maxBends: process.maxBends,
    minHole: `${process.minHoleToThickness} x the stock thickness`,
    minFlange: `${process.minFlangeToThickness} x the stock thickness`,
  };
}
