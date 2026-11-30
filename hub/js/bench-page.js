// The bench's page: the project's parts, the fit report and a top view of the board in
// its enclosure. App.page is the one page object; the page's buttons and the assistant's
// actions call the same methods on it.
import { BENCH_CONFIG } from "./bench-config.js";
import { BenchModel, quoteSpecFor } from "./bench-model.js";

const SVG = "http://www.w3.org/2000/svg";
const STATUS_TEXT = { pass: "Fits", warn: "Check", fail: "Won't fit" };

export class BenchPage {
  constructor(model, doc) {
    this.model = model;
    this.doc = doc;
  }

  // ----- Operations -----

  getProject() {
    return this.model.getProject();
  }

  checkFit() {
    return this.model.checkFit();
  }

  editPart(request) {
    const result = this.model.editPart(request);
    if (result.ok && this.doc) {
      this.render();
    }
    return result;
  }

  resetDemo() {
    const result = this.model.resetDemo();
    if (this.doc) {
      this.render();
    }
    return result;
  }

  /**
   * Ask each part's shop for a price, through the quote action its bridge shares. The
   * shop's own code prices the part on the shop's origin: no assistant and no AI key are
   * involved. Only the part's sizes and counts are sent. Runs when the visitor presses
   * Get quotes, never for the assistant.
   *
   * :return: {asked, priced, failed}.
   */
  async getQuotes() {
    const { ActionBridgeClient } = await import("../runtime/action-transport.js");
    const parts = this.model.project.parts.filter((part) => this.model.shop(part.shop));
    const results = await Promise.all(parts.map(async (part) => {
      const shop = this.model.shop(part.shop);
      const spec = quoteSpecFor(part);
      const client = new ActionBridgeClient(`${shop.origin}/bridge/action-bridge.html`, shop.name);
      let result;
      try {
        await client.connect(false);
        result = await client.request("execute", { name: "quote_part", args: spec, requestId: crypto.randomUUID() });
      } catch (error) {
        result = { ok: false, reason: `Couldn't reach ${shop.name}: ${error.message}` };
      } finally {
        client.dispose();
      }
      this.model.recordQuote(part.id, spec, result);
      return result;
    }));
    if (this.doc) {
      this.render();
    }
    const priced = results.filter((result) => result?.ok).length;
    return { asked: parts.length, priced, failed: parts.length - priced };
  }

  /** Load each shop's published tolerances; parts keep typical ones until then. */
  async loadShopProfiles() {
    await Promise.all(this.model.shops.map(async (shop) => {
      try {
        const response = await fetch(`${shop.origin}/agent-manifest.json`, { credentials: "omit" });
        const manifest = await response.json();
        if (manifest.fab_profile?.format === "inventors-bench/fab-profile/v1") {
          this.model.setShopProfile(shop.id, manifest.fab_profile);
        }
      } catch (error) {
        console.warn(`Could not read ${shop.name}'s profile`, error);
      }
    }));
    if (this.doc) {
      this.render();
    }
  }

  // ----- Rendering -----

  render() {
    const project = this.model.getProject();
    const report = this.model.checkFit();
    this.renderSummary(project, report);
    this.renderParts(project, report);
    this.renderReport(report);
    this.renderView(project, report);
  }

  renderSummary(project, report) {
    const doc = this.doc;
    doc.querySelector("#project-name").textContent = project.name;
    doc.querySelector("#project-description").textContent = project.description;
    const { pass, warn, fail } = report.summary;
    const verdict = doc.querySelector("#verdict");
    verdict.className = `verdict ${fail ? "fail" : warn ? "warn" : "pass"}`;
    verdict.textContent = fail
      ? `${fail} problem${fail === 1 ? "" : "s"} to fix before you order`
      : warn
        ? `Fits, with ${warn} thing${warn === 1 ? "" : "s"} to check`
        : "Everything fits";
    doc.querySelector("#verdict-counts").textContent = `${pass} pass · ${warn} to check · ${fail} fail`;
  }

  renderParts(project, report) {
    const doc = this.doc;
    const list = doc.querySelector("#part-list");
    list.replaceChildren();
    for (const part of project.parts) {
      const failing = report.checks.filter((item) => item.parts.includes(part.id) && item.status !== "pass");
      const card = el(doc, "article", { className: "part" });
      const head = el(doc, "div", { className: "part-head" });
      head.append(
        el(doc, "span", { className: `kind kind-${part.kind}`, textContent: part.kindLabel }),
        el(doc, "h3", { textContent: part.name }),
      );
      card.append(head);
      const facts = el(doc, "dl", { className: "part-facts" });
      for (const [label, value] of partFacts(part)) {
        facts.append(el(doc, "dt", { textContent: label }), el(doc, "dd", { textContent: value }));
      }
      card.append(facts);
      const foot = el(doc, "p", { className: "part-shop" });
      const link = el(doc, "a", { href: part.shopPage, textContent: part.shopName, target: "_blank", rel: "noopener" });
      foot.append("Made by ", link);
      const tol = this.model.tolerancesFor(this.model.project.parts.find((p) => p.id === part.id));
      foot.append(el(doc, "span", { className: "tol-source", textContent: tol.source.startsWith("typical") ? " · typical tolerances" : " · shop's published tolerances" }));
      card.append(foot);
      card.append(quoteLine(doc, part));
      if (!part.fitChecked) {
        card.append(el(doc, "p", { className: "part-note", textContent: "Quoted only: bracket fit checks are coming." }));
      } else if (failing.length) {
        card.append(el(doc, "p", { className: "part-note bad", textContent: `${failing.length} check${failing.length === 1 ? "" : "s"} to look at` }));
      }
      list.append(card);
    }
  }

  renderReport(report) {
    const doc = this.doc;
    const list = doc.querySelector("#check-list");
    list.replaceChildren();
    const order = { fail: 0, warn: 1, pass: 2 };
    for (const item of [...report.checks].sort((a, b) => order[a.status] - order[b.status])) {
      const row = el(doc, "li", { className: `check ${item.status}` });
      const head = el(doc, "div", { className: "check-head" });
      head.append(
        el(doc, "span", { className: "badge", textContent: STATUS_TEXT[item.status] }),
        el(doc, "h3", { textContent: item.title }),
      );
      row.append(head, el(doc, "p", { textContent: item.detail }));
      if (item.fix) {
        row.append(el(doc, "p", { className: "fix", textContent: `Fix: ${item.fix}` }));
      }
      list.append(row);
    }
    const sources = doc.querySelector("#tolerance-sources");
    sources.textContent = `Tolerances: ${report.tolerances.map((entry) => `${entry.part}: ${entry.source}`).join(" · ")}`;
  }

  /** Top view of the first board in its enclosure, with failing features in red. */
  renderView(project, report) {
    const doc = this.doc;
    const holder = doc.querySelector("#view");
    holder.replaceChildren();
    const layout = report.layouts[0];
    if (!layout) {
      return;
    }
    const board = project.parts.find((part) => part.id === layout.board);
    const box = project.parts.find((part) => part.id === layout.enclosure);
    const pos = layout.position;
    const wall = box.wallMm;
    const pad = 14;
    const W = box.interiorMm.x + 2 * wall;
    const H = box.interiorMm.y + 2 * wall;
    const svg = doc.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", `${-wall - pad} ${-wall - pad} ${W + 2 * pad} ${H + 2 * pad}`);
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `Top view: ${board.name} on ${box.standoffs.length} standoffs in ${box.name}. Failing features are red.`);
    // Enclosure y grows toward the back; draw the front at the bottom.
    const Y = (y) => box.interiorMm.y - y;
    const failing = new Set(report.checks.filter((c) => c.status === "fail").map((c) => c.id));
    const pattern = report.checks.find((c) => c.id === "hole_pattern");
    const badStandoff = pattern && pattern.status !== "pass" ? pattern.numbers.worstStandoff - 1 : -1;
    add(svg, "rect", { x: -wall, y: -wall, width: W, height: H, rx: 3, class: "v-wall" });
    add(svg, "rect", { x: 0, y: 0, width: box.interiorMm.x, height: box.interiorMm.y, class: "v-floor" });
    for (const cutout of box.cutouts || []) {
      const c = cutoutRect(cutout, box, wall, Y);
      add(svg, "rect", { ...c, class: failing.has("connector") ? "v-cutout bad" : "v-cutout" });
    }
    add(svg, "rect", { x: pos.x, y: Y(pos.y + board.heightMm), width: board.widthMm, height: board.heightMm, rx: 1.5, class: failing.has("board_walls") ? "v-board bad" : "v-board" });
    for (const connector of board.connectors || []) {
      add(svg, "rect", { ...connectorRect(connector, board, pos, Y), class: "v-connector" });
    }
    box.standoffs.forEach((standoff, index) => {
      add(svg, "circle", { cx: standoff.xMm, cy: Y(standoff.yMm), r: 3, class: index === badStandoff && pattern.status === "fail" ? "v-standoff bad" : "v-standoff" });
      const label = add(svg, "text", { x: standoff.xMm + 4, y: Y(standoff.yMm) - 3.5, class: "v-label" });
      label.textContent = String(index + 1);
    });
    for (const hole of board.holes) {
      add(svg, "circle", { cx: pos.x + hole.xMm, cy: Y(pos.y + hole.yMm), r: hole.diameterMm / 2, class: "v-hole" });
    }
    const caption = add(svg, "text", { x: box.interiorMm.x / 2, y: H - wall + pad - 3, class: "v-caption" });
    caption.textContent = `Front · inside ${box.interiorMm.x} x ${box.interiorMm.y} x ${box.interiorMm.z} mm`;
    holder.append(svg);
  }
}

function quoteLine(doc, part) {
  const quote = part.quote;
  const line = el(doc, "p", { className: "part-quote" });
  if (!quote) {
    line.textContent = "No quote yet.";
    line.classList.add("muted");
  } else if (!quote.ok) {
    line.textContent = `No quote: ${quote.reason}`;
    line.classList.add("bad");
  } else {
    line.append(
      el(doc, "strong", { textContent: quote.total }),
      ` for ${quote.quantity} (${quote.perPart} each), ready ${quote.readyBy}`,
    );
  }
  if (quote && !quote.current) {
    line.append(el(doc, "span", { className: "stale", textContent: " · the part changed since: get quotes again" }));
  }
  return line;
}

function partFacts(part) {
  if (part.kind === "pcb") {
    return [
      ["Size", `${part.widthMm} x ${part.heightMm} x ${part.thicknessMm} mm, ${part.layers} layers`],
      ["Mounting holes", `${part.holes.length} x ⌀${part.holes[0].diameterMm} mm`],
      ["Tallest part", `${part.tallestComponentMm} mm`],
      ["Connectors", (part.connectors || []).map((c) => `${c.name} on the ${c.edge} edge`).join(", ") || "None"],
      ["Quantity", String(part.quantity)],
    ];
  }
  if (part.kind === "enclosure") {
    return [
      ["Inside", `${part.interiorMm.x} x ${part.interiorMm.y} x ${part.interiorMm.z} mm, ${part.wallMm} mm walls`],
      ["Standoffs", `${part.standoffs.length}, ${part.standoffs[0].heightMm} mm tall, ⌀${part.standoffs[0].holeDiameterMm} mm holes`],
      ["Cut-outs", (part.cutouts || []).map((c) => `${c.name} in the ${c.wall} wall`).join(", ") || "None"],
      ["Material", part.material.toUpperCase()],
      ["Quantity", String(part.quantity)],
    ];
  }
  return [
    ["Stock", part.stock],
    ["Flat blank", `${part.flatWidthMm} x ${part.flatHeightMm} mm`],
    ["Holes / bends", `${part.pierces} / ${part.bends}`],
    ["Quantity", String(part.quantity)],
  ];
}

function cutoutRect(cutout, box, wall, Y) {
  const half = cutout.widthMm / 2;
  switch (cutout.wall) {
    case "left": return { x: -wall - 0.5, y: Y(cutout.offsetMm + half), width: wall + 1, height: cutout.widthMm };
    case "right": return { x: box.interiorMm.x - 0.5, y: Y(cutout.offsetMm + half), width: wall + 1, height: cutout.widthMm };
    case "front": return { x: cutout.offsetMm - half, y: Y(0) - 0.5, width: cutout.widthMm, height: wall + 1 };
    default: return { x: cutout.offsetMm - half, y: -wall - 0.5, width: cutout.widthMm, height: wall + 1 };
  }
}

function connectorRect(connector, board, pos, Y) {
  const depth = 7;
  const half = connector.widthMm / 2;
  const over = connector.overhangMm || 0;
  switch (connector.edge) {
    case "left": return { x: pos.x - over, y: Y(pos.y + connector.offsetMm + half), width: depth, height: connector.widthMm };
    case "right": return { x: pos.x + board.widthMm - depth + over, y: Y(pos.y + connector.offsetMm + half), width: depth, height: connector.widthMm };
    case "front": return { x: pos.x + connector.offsetMm - half, y: Y(pos.y - over) - depth, width: connector.widthMm, height: depth };
    default: return { x: pos.x + connector.offsetMm - half, y: Y(pos.y + board.heightMm + over), width: connector.widthMm, height: depth };
  }
}

function add(parent, tag, attrs) {
  const node = parent.ownerDocument.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) {
    node.setAttribute(key, String(value));
  }
  parent.append(node);
  return node;
}

function el(doc, tag, props = {}) {
  const node = doc.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    node[key] = value;
  }
  return node;
}

/** The one page object. Created only in a browser; Node tests build their own. */
export class App {
  static page = null;
}

if (typeof document !== "undefined") {
  App.page = new BenchPage(new BenchModel(BENCH_CONFIG.shops, globalThis.localStorage), document);
  App.page.render();
  document.querySelector("#reset-demo").addEventListener("click", () => App.page.resetDemo());
  const quoteButton = document.querySelector("#get-quotes");
  const quoteStatus = document.querySelector("#quote-status");
  quoteButton.addEventListener("click", async () => {
    quoteButton.disabled = true;
    quoteStatus.textContent = "Asking the shops…";
    try {
      const { asked, priced } = await App.page.getQuotes();
      quoteStatus.textContent = priced === asked ? `${priced} shops quoted.` : `${priced} of ${asked} shops quoted. See each part.`;
    } catch (error) {
      quoteStatus.textContent = `Couldn't ask the shops: ${error.message}`;
    } finally {
      quoteButton.disabled = false;
    }
  });
  App.page.loadShopProfiles();
}
