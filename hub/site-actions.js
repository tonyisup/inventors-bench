// Registers the bench's operations with the agent runtime. Only the names in the
// manifest's "actions.agentTools" become model tools, called website_<name>. Each action
// wraps a method of the page object, the same method the page uses.
import { App } from "./js/bench-page.js";

const mm = (description) => ({ type: "number", minimum: 0, maximum: 2000, description });

class SiteActions {
  static registerActions(actions) {
    const page = App.page;
    actions.register({
      name: "get_project",
      description: "Read the visitor's project: every part with all its numbers, which shop makes it and the partner tool that asks that shop (askShopTool), the shops' pages, and how the axes are measured. Changes nothing. Call it before answering about the parts, and again in each turn that needs it: the visitor can also change the page.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => page.getProject(),
    });
    actions.register({
      name: "check_fit",
      description: "Check whether the parts fit together: holes against standoffs, screws in holes, the board inside the walls, height under the lid, each connector against its cut-out. Uses each shop's published tolerances. Changes nothing. Returns each check's status (pass, warn, fail), what it found, its numbers and a suggested fix. Call it for every question about fit; never judge fit yourself.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => page.checkFit(),
    });
    actions.register({
      name: "edit_part",
      description: "Call it only when the visitor asks to change the design. Changes numbers of one part on the page; the visitor can change them back. Give only what changes. Returns the changed part and the new fit summary, or ok false with a reason.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["partId"],
        properties: {
          partId: { type: "string", enum: page.model.project.parts.map((part) => part.id), description: "The part's id from website_get_project." },
          quantity: { type: "integer", minimum: 1, maximum: 10000, description: "Any part: how many." },
          widthMm: mm("Board: width."),
          heightMm: mm("Board: height."),
          thicknessMm: mm("Board: thickness."),
          holeDiameterMm: mm("Board: diameter of every mounting hole."),
          tallestComponentMm: mm("Board: tallest component above the board."),
          interiorXMm: mm("Enclosure: inside width (x)."),
          interiorYMm: mm("Enclosure: inside depth (y)."),
          interiorZMm: mm("Enclosure: inside height (z), floor to lid."),
          wallMm: mm("Enclosure: wall thickness."),
          standoffIndex: { type: "integer", minimum: 1, maximum: 20, description: "Enclosure: which standoff, numbered from 1. Needed to move one; without it, height and hole size change on all." },
          standoffXMm: mm("Enclosure: the standoff's new x."),
          standoffYMm: mm("Enclosure: the standoff's new y."),
          standoffHeightMm: mm("Enclosure: standoff height."),
          standoffHoleDiameterMm: mm("Enclosure: standoff hole diameter as drawn."),
          cutoutName: { type: "string", maxLength: 40, description: "Enclosure: which cut-out, by name, such as USB-C." },
          cutoutOffsetMm: mm("Enclosure: the cut-out's centre along its wall."),
          cutoutZMm: mm("Enclosure: the cut-out's centre height above the floor."),
          cutoutWidthMm: mm("Enclosure: cut-out width."),
          cutoutHeightMm: mm("Enclosure: cut-out height."),
          flatWidthMm: mm("Bracket: flat blank width."),
          flatHeightMm: mm("Bracket: flat blank height."),
          pierces: { type: "integer", minimum: 0, maximum: 500, description: "Bracket: holes and cut-outs." },
          bends: { type: "integer", minimum: 0, maximum: 20, description: "Bracket: bends." },
        },
      },
      execute: (args) => page.editPart(args),
    });
  }
}

export const registerActions = SiteActions.registerActions;
