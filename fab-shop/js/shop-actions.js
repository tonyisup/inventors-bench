// Action definitions shared by the page (site-actions.js) and the bridge other sites
// load (bridge/bridge-actions.js). Same names, same input, so the network's
// instructions fit both.
import { partProperties } from "./part-schema.js";
import { LIMITS } from "./shop-model.js";

/** Which fields each process needs before it can be quoted, for the descriptions. */
const NEEDS = {
  pcb: "PCB: width, height and layers",
  fdm: "3D print: material, X/Y/Z size and solid volume",
  sheet: "sheet metal: stock and flat width and height",
};

/**
 * The read of the shop's public facts.
 *
 * :param execute: Returns the facts.
 * :param withJobs: True on the page, where the visitor's own job requests are included.
 */
export function shopInfoAction(execute, withJobs) {
  return {
    name: "get_shop_info",
    description: `Read this shop's processes, options, size limits, tolerances, lead times, quantity breaks, what it cannot do, contact details and today's date${withJobs ? ", and this visitor's job requests" : ""}. Changes nothing. Call it before answering about what the shop makes or how precise it is, and again in each turn that needs it.`,
    effect: "read",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute,
  };
}

/**
 * The read that prices one part.
 *
 * :param profile: The shop profile, for the schema's enums.
 * :param execute: Prices a spec.
 */
export function quotePartAction(profile, execute) {
  const needs = profile.processes.map((process) => NEEDS[process.kind]).join("; ");
  return {
    name: "quote_part",
    description: `Price one part with this shop's own rates and design checks. Changes nothing. Call it for every price or ready-by date; never work one out yourself. Needs ${needs}; if one is missing, ask for it (or, when another assistant asks, say which numbers are missing). Leave out options the visitor did not give: the shop uses its defaults. Returns the total, per-part price, ready-by date, checks and the shop's tolerances, or ok false with the shop's reason.`,
    effect: "read",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["kind", "quantity"],
      properties: partProperties(profile),
    },
    execute,
  };
}

/**
 * The irreversible job request, on the shop's own page only.
 *
 * :param profile: The shop profile.
 * :param execute: Sends the request.
 */
export function submitJobAction(profile, execute) {
  return {
    name: "submit_job_request",
    description: "Send this shop a job request for one part. First ask for the visitor's name and email. In the turn you call it, first call website_quote_part with the same part and wait for its result: pass its totalCents as expectedTotalCents, because results from earlier turns are not kept. The browser asks the visitor to confirm. The shop refuses a total that changed. Returns the request's reference and ready-by date.",
    effect: "irreversible",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["kind", "quantity", "name", "email", "expectedTotalCents"],
      properties: {
        ...partProperties(profile),
        name: { type: "string", minLength: 1, maxLength: LIMITS.name + 20, description: "The visitor's name, as they gave it." },
        email: { type: "string", minLength: 3, maxLength: LIMITS.email + 20, description: "The visitor's email, as they gave it." },
        notes: { type: "string", maxLength: LIMITS.notes + 20, description: "Optional notes for the shop, such as colour or deadline, from the visitor." },
        expectedTotalCents: { type: "integer", minimum: 0, description: "totalCents from website_quote_part for this part, in this turn." },
      },
    },
    execute,
  };
}
