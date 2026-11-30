// The shop's page: renders the profile, the instant-quote form, the job-request form
// and this visitor's job requests. App.page is the one page object; the page's forms
// and the assistant's actions (site-actions.js) call the same methods on it.
import { PROFILE } from "./shop-profile.js";
import { ShopModel, LIMITS } from "./shop-model.js";
import { partProperties, KIND_NAMES } from "./part-schema.js";

/** Readable names for tolerance keys. */
export const TOLERANCE_LABELS = {
  outlineMm: ["Board outline", "± mm"],
  holePositionMm: ["Hole position", "± mm"],
  drillDiameterMm: ["Drilled hole diameter", "± mm"],
  thicknessPercent: ["Board thickness", "± %"],
  xyMm: ["X / Y dimensions", "± mm"],
  zMm: ["Z (height)", "± mm"],
  holeUndersizeMm: ["Holes print undersize by up to", "mm"],
  cutMm: ["Cut edges", "± mm"],
  bendLinearMm: ["Dimensions across bends", "± mm"],
  bendAngleDeg: ["Bend angle", "± °"],
};

/** Fields each kind needs; the rest of its fields go under "More details". */
const REQUIRED = {
  pcb: ["widthMm", "heightMm", "layers"],
  fdm: ["material", "sizeXMm", "sizeYMm", "sizeZMm", "volumeCm3"],
  sheet: ["stock", "flatWidthMm", "flatHeightMm"],
};

/** Field ids of each kind, in form order. */
const KIND_FIELDS = {
  pcb: ["widthMm", "heightMm", "layers", "thicknessMm", "finish", "minTraceMm", "minDrillMm"],
  fdm: ["material", "sizeXMm", "sizeYMm", "sizeZMm", "volumeCm3", "infillPercent", "layerHeightMm", "minWallMm"],
  sheet: ["stock", "flatWidthMm", "flatHeightMm", "pierces", "bends", "cutLengthMm", "smallestHoleMm"],
};

export class ShopPage {
  constructor(model, doc) {
    this.model = model;
    this.profile = model.profile;
    this.doc = doc;
    this.properties = partProperties(this.profile);
    this.lastQuote = null;
    this.lastSpec = null;
  }

  // ----- Operations: the page's forms and the assistant both call these. -----

  /** The shop's facts plus this visitor's job requests. */
  getState() {
    return { ...this.model.info(), yourJobRequests: this.model.jobs() };
  }

  /** Price a part. Changes nothing on the page. */
  quote(spec) {
    return this.model.quote(spec);
  }

  /** The read-only check the job request makes first; the confirmation dialog uses it. */
  checkJobRequest(request) {
    return this.model.checkJobRequest(request);
  }

  /** Send a job request and show it in "Your job requests". */
  submitJobRequest(request) {
    const receipt = this.model.submitJobRequest(request);
    if (receipt.ok && this.doc) {
      this.renderJobs();
      this.clearMessage("#job-message");
    }
    return receipt;
  }

  // ----- Rendering -----

  render() {
    const doc = this.doc;
    const profile = this.profile;
    const root = doc.documentElement;
    for (const [key, value] of Object.entries(profile.theme)) {
      root.style.setProperty(`--shop-${key}`, value);
    }
    text(doc, "#shop-name", profile.name);
    text(doc, "#shop-town", `${profile.town} · ${profile.processes.map((process) => process.name).join(" · ")}`);
    text(doc, "#shop-tagline", profile.tagline);
    text(doc, "#shop-about", profile.about);
    const banner = doc.querySelector("#demo-banner");
    if (profile.demo) {
      banner.textContent = `Demo shop in the fictional town of ${profile.town}. Prices follow its published rates, but no parts are made and nothing is charged.`;
    } else {
      banner.remove();
    }
    this.renderCapabilities();
    this.renderQuoteForm();
    this.renderJobForm();
    this.renderJobs();
    this.renderFooter();
  }

  renderCapabilities() {
    const doc = this.doc;
    const list = doc.querySelector("#capability-list");
    list.replaceChildren();
    for (const process of this.model.info().processes) {
      const card = el(doc, "article", { className: "card" });
      card.append(el(doc, "h3", { textContent: process.name }));
      const facts = el(doc, "dl", { className: "facts" });
      for (const [label, value] of capabilityFacts(process)) {
        facts.append(el(doc, "dt", { textContent: label }), el(doc, "dd", { textContent: value }));
      }
      card.append(facts);
      card.append(el(doc, "h4", { textContent: "Tolerances we hold" }));
      const table = el(doc, "table", { className: "tolerances" });
      const body = el(doc, "tbody");
      for (const [key, value] of Object.entries(process.tolerances)) {
        const [label, unit] = TOLERANCE_LABELS[key] || [key, ""];
        const row = el(doc, "tr");
        row.append(el(doc, "th", { textContent: label, scope: "row" }), el(doc, "td", { textContent: `${unit.startsWith("±") ? "± " : ""}${value} ${unit.replace("± ", "")}` }));
        body.append(row);
      }
      table.append(body);
      card.append(table);
      list.append(card);
    }
  }

  renderQuoteForm() {
    const doc = this.doc;
    const form = doc.querySelector("#quote-form");
    form.replaceChildren();
    const kinds = this.profile.processes.map((process) => process.kind);
    const kindSelect = kinds.length > 1 ? this.selectField("kind", "Process", kinds, kinds.map((kind) => KIND_NAMES[kind])) : null;
    if (kindSelect) {
      form.append(kindSelect.wrap);
    }
    for (const kind of kinds) {
      const group = el(doc, "fieldset", { className: "kind-fields" });
      group.dataset.kind = kind;
      group.append(el(doc, "legend", { textContent: capitalise(KIND_NAMES[kind]) }));
      const grid = el(doc, "div", { className: "field-grid" });
      const more = el(doc, "details", { className: "more" });
      more.append(el(doc, "summary", { textContent: "More details (optional)" }));
      const moreGrid = el(doc, "div", { className: "field-grid" });
      for (const id of KIND_FIELDS[kind]) {
        const field = this.field(id, REQUIRED[kind].includes(id));
        (REQUIRED[kind].includes(id) ? grid : moreGrid).append(field.wrap);
      }
      more.append(moreGrid);
      group.append(grid, more);
      form.append(group);
    }
    const quantity = this.field("quantity", true);
    quantity.input.value = String(this.profile.processes[0].quantity.min);
    form.append(quantity.wrap);
    form.append(el(doc, "button", { type: "submit", className: "primary", textContent: "Get instant quote" }));
    form.append(el(doc, "p", { id: "quote-message", className: "form-message", role: "alert" }));
    const showKind = () => {
      const active = kindSelect ? kindSelect.input.value : kinds[0];
      for (const group of form.querySelectorAll(".kind-fields")) {
        const on = group.dataset.kind === active;
        group.hidden = !on;
        group.disabled = !on;
      }
    };
    kindSelect?.input.addEventListener("change", showKind);
    showKind();
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.onQuoteSubmit(form, kindSelect ? kindSelect.input.value : kinds[0]);
    });
  }

  onQuoteSubmit(form, kind) {
    const spec = { kind };
    for (const id of [...KIND_FIELDS[kind], "quantity"]) {
      const input = form.querySelector(`[name="${id}"]`);
      const value = readValue(input, this.properties[id]);
      if (value !== undefined) {
        spec[id] = value;
      }
    }
    const result = this.quote(spec);
    const message = this.doc.querySelector("#quote-message");
    if (!result.ok) {
      message.textContent = result.reason;
      this.lastQuote = null;
      this.lastSpec = null;
      this.renderQuoteResult(null);
      form.querySelector(`[name="${result.field}"]`)?.focus();
      return;
    }
    message.textContent = "";
    this.lastQuote = result;
    this.lastSpec = spec;
    this.renderQuoteResult(result);
  }

  renderQuoteResult(result) {
    const doc = this.doc;
    const box = doc.querySelector("#quote-result");
    const jobForm = doc.querySelector("#job-form");
    box.replaceChildren();
    jobForm.hidden = !result;
    if (!result) {
      return;
    }
    const head = el(doc, "div", { className: "quote-head" });
    head.append(
      el(doc, "p", { className: "quote-total", textContent: result.total }),
      el(doc, "p", { className: "quote-sub", textContent: `${result.perPart} per part · ${result.quantity} parts · ready by ${result.leadTime.readyByLabel}` }),
    );
    box.append(head);
    const table = el(doc, "table", { className: "lines" });
    const body = el(doc, "tbody");
    for (const line of result.lines) {
      const row = el(doc, "tr");
      row.append(el(doc, "th", { textContent: line.label, scope: "row" }), el(doc, "td", { textContent: line.amount }));
      body.append(row);
    }
    table.append(body);
    box.append(table);
    if (result.checks.length) {
      const checks = el(doc, "ul", { className: "checks" });
      for (const check of result.checks) {
        checks.append(el(doc, "li", { textContent: check.detail }));
      }
      box.append(checks);
    }
    box.append(el(doc, "p", { className: "fine", textContent: result.note }));
  }

  renderJobForm() {
    const doc = this.doc;
    const form = doc.querySelector("#job-form");
    form.replaceChildren();
    form.append(el(doc, "h3", { textContent: "Request this job" }));
    const grid = el(doc, "div", { className: "field-grid" });
    grid.append(
      inputField(doc, "job-name", "name", "Your name", "text", LIMITS.name, true).wrap,
      inputField(doc, "job-email", "email", "Email", "email", LIMITS.email, true).wrap,
    );
    form.append(grid);
    const notes = el(doc, "label", { className: "field wide" });
    notes.append(el(doc, "span", { textContent: "Notes for the shop (optional)" }));
    notes.append(el(doc, "textarea", { name: "notes", maxLength: LIMITS.notes, rows: 3 }));
    form.append(notes);
    form.append(el(doc, "button", { type: "submit", className: "primary", textContent: "Send job request" }));
    form.append(el(doc, "p", { id: "job-message", className: "form-message", role: "alert" }));
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!this.lastSpec) {
        return;
      }
      const receipt = this.submitJobRequest({
        ...this.lastSpec,
        name: form.querySelector('[name="name"]').value,
        email: form.querySelector('[name="email"]').value,
        notes: form.querySelector('[name="notes"]').value,
        expectedTotalCents: this.lastQuote.totalCents,
      });
      const message = doc.querySelector("#job-message");
      if (!receipt.ok) {
        message.textContent = receipt.reason;
        form.querySelector(`[name="${receipt.field}"]`)?.focus();
        return;
      }
      form.reset();
      doc.querySelector("#jobs h2").focus();
    });
  }

  renderJobs() {
    const doc = this.doc;
    const list = doc.querySelector("#job-list");
    list.replaceChildren();
    const jobs = this.model.jobs();
    if (!jobs.length) {
      list.append(el(doc, "li", { className: "empty", textContent: "No job requests from this browser yet." }));
      return;
    }
    for (const job of jobs) {
      const item = el(doc, "li", { className: "job" });
      item.append(
        el(doc, "p", { className: "job-ref", textContent: `${job.reference} · ${job.status}` }),
        el(doc, "p", { textContent: `${job.quantity} x ${job.process}: ${Object.values(job.summary).join(", ")}` }),
        el(doc, "p", { className: "fine", textContent: `${job.total} · sent ${job.sentLabel} · ready by ${job.readyByLabel}` }),
      );
      list.append(item);
    }
  }

  renderFooter() {
    const doc = this.doc;
    const { contact, cannot } = this.profile;
    text(doc, "#contact-address", contact.address);
    text(doc, "#contact-hours", contact.hours);
    const email = doc.querySelector("#contact-email");
    email.textContent = contact.email;
    email.href = `mailto:${contact.email}`;
    const list = doc.querySelector("#cannot-list");
    list.replaceChildren(...cannot.map((item) => el(doc, "li", { textContent: item })));
  }

  clearMessage(selector) {
    const message = this.doc.querySelector(selector);
    if (message) {
      message.textContent = "";
    }
  }

  field(id, required) {
    const property = this.properties[id];
    const label = fieldLabel(id);
    if (property.enum) {
      return this.selectField(id, label, property.enum, property.enum.map(String), required);
    }
    const field = inputField(this.doc, `f-${id}`, id, label, "number", null, required);
    field.input.min = String(property.minimum ?? 0);
    if (property.maximum !== undefined) {
      field.input.max = String(property.maximum);
    }
    field.input.step = property.type === "integer" ? "1" : "any";
    field.input.inputMode = property.type === "integer" ? "numeric" : "decimal";
    return field;
  }

  selectField(id, label, values, labels, required = true) {
    const doc = this.doc;
    const wrap = el(doc, "label", { className: "field" });
    wrap.append(el(doc, "span", { textContent: label }));
    const input = el(doc, "select", { name: id, required });
    if (!required) {
      input.append(el(doc, "option", { value: "", textContent: "Shop default" }));
    }
    values.forEach((value, index) => input.append(el(doc, "option", { value: String(value), textContent: labels[index] })));
    wrap.append(input);
    return { wrap, input };
  }
}

/** Labels for the quote form's fields. */
const LABELS = {
  quantity: "Quantity",
  widthMm: "Width (mm)", heightMm: "Height (mm)", layers: "Layers", thicknessMm: "Thickness (mm)",
  finish: "Finish", minTraceMm: "Smallest trace (mm)", minDrillMm: "Smallest hole (mm)",
  material: "Material", sizeXMm: "Size X (mm)", sizeYMm: "Size Y (mm)", sizeZMm: "Size Z (mm)",
  volumeCm3: "Solid volume (cm³)", infillPercent: "Infill (%)", layerHeightMm: "Layer height (mm)", minWallMm: "Thinnest wall (mm)",
  stock: "Stock (material-thickness)", flatWidthMm: "Flat width (mm)", flatHeightMm: "Flat height (mm)",
  pierces: "Holes and cut-outs", bends: "Bends", cutLengthMm: "Total cut length (mm)", smallestHoleMm: "Smallest hole (mm)",
};

function fieldLabel(id) {
  return LABELS[id] || id;
}

function capabilityFacts(process) {
  const facts = [["Quantity", process.quantity], ["Lead time", process.leadTime]];
  if (process.kind === "pcb") {
    facts.push(
      ["Board size", `${process.minSize} up to ${process.maxSize}`],
      ["Layers", process.layers.map((layer) => `${layer.layers} (setup ${layer.setup}, ${layer.perCm2}/cm²)`).join("; ")],
      ["Thickness", `${process.thicknessesMm.join(", ")} mm`],
      ["Finishes", process.finishes.map((finish) => finish.name).join(", ")],
      ["Smallest trace / hole", `${process.minTraceMm} mm / ${process.minDrillMm} mm`],
    );
  } else if (process.kind === "fdm") {
    facts.push(
      ["Build volume", process.buildVolume],
      ["Materials", process.materials.map((material) => `${material.name} (${material.perCm3}/cm³, to ${material.maxServiceTempC} °C)`).join("; ")],
      ["Infill", `${process.infillPercents.join(", ")} %`],
      ["Layer heights", `${process.layerHeightsMm.join(", ")} mm`],
    );
  } else {
    facts.push(
      ["Bed", process.bed],
      ["Stock", process.materials.map((material) => `${material.name}: ${material.thicknessesMm.join(", ")} mm`).join("; ")],
      ["Bends", `up to ${process.maxBends} per part`],
      ["Smallest hole", process.minHole],
    );
  }
  if (process.quantityBreaks.length) {
    facts.push(["Quantity breaks", process.quantityBreaks.join("; ")]);
  }
  return facts;
}

function readValue(input, property) {
  if (!input || input.value === "") {
    return undefined;
  }
  if (property.type === "integer" || property.type === "number") {
    const value = Number(input.value);
    return Number.isFinite(value) ? value : undefined;
  }
  return input.value;
}

function inputField(doc, htmlId, name, label, type, maxLength, required) {
  const wrap = el(doc, "label", { className: "field" });
  wrap.append(el(doc, "span", { textContent: label }));
  const input = el(doc, "input", { id: htmlId, name, type, required });
  if (maxLength) {
    input.maxLength = maxLength;
  }
  wrap.append(input);
  return { wrap, input };
}

function el(doc, tag, props = {}) {
  const node = doc.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "scope" || key === "role") {
      node.setAttribute(key, value);
    } else {
      node[key] = value;
    }
  }
  return node;
}

function text(doc, selector, value) {
  const node = doc.querySelector(selector);
  if (node) {
    node.textContent = value;
  }
}

function capitalise(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** The one page object. Created only in a browser; Node tests build their own. */
export class App {
  static page = null;
}

if (typeof document !== "undefined") {
  App.page = new ShopPage(new ShopModel(PROFILE, globalThis.localStorage), document);
  App.page.render();
}
