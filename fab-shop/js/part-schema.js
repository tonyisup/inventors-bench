// Input schemas for the shop's actions, built from its profile. Only the fields of the
// processes this shop offers are included, with enums from its real options, so the
// model cannot pick an option the shop does not have. The quote engine checks
// everything again: these schemas only keep calls well formed.
import { stockIds } from "./quote-engine.js";

const length = (description) => ({ type: "number", minimum: 0.1, maximum: 5000, description });

/** Fields by process kind. Each takes the process, for its enums. */
const FIELDS = {
  pcb: (process) => ({
    widthMm: length("PCB: board width in mm."),
    heightMm: length("PCB: board height in mm."),
    layers: { type: "integer", enum: process.layers.map((layer) => layer.count), description: "PCB: copper layers." },
    thicknessMm: { type: "number", enum: [...process.thicknessesMm], description: `PCB: board thickness in mm. Default ${process.defaultThicknessMm}.` },
    finish: { type: "string", enum: process.finishes.map((finish) => finish.id), description: `PCB: surface finish. Default ${process.finishes[0].id}.` },
    minTraceMm: { type: "number", minimum: 0.01, maximum: 10, description: "PCB, optional: the design's smallest trace width in mm, to check against the shop's limit." },
    minDrillMm: { type: "number", minimum: 0.01, maximum: 10, description: "PCB, optional: the design's smallest drilled hole in mm." },
  }),
  fdm: (process) => ({
    material: { type: "string", enum: process.materials.map((material) => material.id), description: "3D print: material." },
    sizeXMm: length("3D print: bounding box X in mm."),
    sizeYMm: length("3D print: bounding box Y in mm."),
    sizeZMm: length("3D print: bounding box Z in mm."),
    volumeCm3: { type: "number", minimum: 0.01, maximum: 100000, description: "3D print: the part's solid volume in cm³ (from CAD or the slicer), not the box volume." },
    infillPercent: { type: "integer", enum: [...process.infillPercents], description: `3D print: infill percent. Default ${process.defaultInfillPercent}.` },
    layerHeightMm: { type: "number", enum: process.layerHeights.map((layer) => layer.mm), description: `3D print: layer height in mm. Default ${process.defaultLayerHeightMm}.` },
    minWallMm: { type: "number", minimum: 0.01, maximum: 100, description: "3D print, optional: the thinnest wall in mm." },
  }),
  sheet: (process) => ({
    stock: { type: "string", enum: stockIds(process), description: "Sheet metal: stock as <material>-<thickness mm>." },
    flatWidthMm: length("Sheet metal: flat (unbent) blank width in mm."),
    flatHeightMm: length("Sheet metal: flat blank height in mm."),
    cutLengthMm: { type: "number", minimum: 1, maximum: 100000, description: "Sheet metal, optional: total cut length in mm, outline included. Default: the blank's perimeter." },
    pierces: { type: "integer", minimum: 0, maximum: 2000, description: "Sheet metal: number of holes and inner cut-outs. Default 0." },
    bends: { type: "integer", minimum: 0, maximum: 50, description: "Sheet metal: number of bends. Default 0." },
    smallestHoleMm: { type: "number", minimum: 0.01, maximum: 1000, description: "Sheet metal, optional: the smallest hole diameter in mm." },
  }),
};

/** Human names for each kind, for the kind field's description. */
export const KIND_NAMES = { pcb: "printed circuit board", fdm: "3D printed part", sheet: "sheet metal part" };

/**
 * The properties of a part spec for this shop.
 *
 * :param profile: The shop profile.
 * :return: JSON-schema properties: kind, quantity and each offered process's fields.
 */
export function partProperties(profile) {
  const kinds = profile.processes.map((process) => process.kind);
  const min = Math.min(...profile.processes.map((process) => process.quantity.min));
  const max = Math.max(...profile.processes.map((process) => process.quantity.max));
  const properties = {
    kind: {
      type: "string",
      enum: kinds,
      description: `Process: ${kinds.map((kind) => `${kind} = ${KIND_NAMES[kind]}`).join(", ")}.`,
    },
    quantity: { type: "integer", minimum: 1, maximum: 100000, description: `How many identical parts. This shop takes ${min} to ${max}.` },
  };
  for (const process of profile.processes) {
    Object.assign(properties, FIELDS[process.kind](process));
  }
  return properties;
}
