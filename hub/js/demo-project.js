// The project the bench opens with: a garden sensor node with three parts from three
// shops. It has two mistakes that are easy to make and expensive to find after ordering:
// standoff 4 was placed from the edge of the board's hole instead of its centre (1.2 mm
// off), and the standoffs were raised after the USB-C cut-out was drawn.
export const DEMO_PROJECT = {
  name: "Garden sensor node",
  description: "A soil-moisture logger for a fence post: a custom board in a printed case, held by a bent aluminium bracket.",
  parts: [
    {
      id: "board",
      kind: "pcb",
      name: "Sensor board",
      shop: "kestrel_board_house",
      quantity: 10,
      widthMm: 80,
      heightMm: 50,
      thicknessMm: 1.6,
      layers: 2,
      holes: [
        { xMm: 4, yMm: 4, diameterMm: 3.2 },
        { xMm: 76, yMm: 4, diameterMm: 3.2 },
        { xMm: 4, yMm: 46, diameterMm: 3.2 },
        { xMm: 76, yMm: 46, diameterMm: 3.2 },
      ],
      tallestComponentMm: 11,
      connectors: [
        { name: "USB-C", edge: "left", offsetMm: 25, widthMm: 9, heightMm: 3.3, overhangMm: 0.8 },
      ],
    },
    {
      id: "case",
      kind: "enclosure",
      name: "Case",
      shop: "kestrel_print_loft",
      quantity: 10,
      material: "petg",
      volumeCm3: 38,
      interiorMm: { x: 90, y: 60, z: 22 },
      wallMm: 2,
      floorMm: 2,
      standoffs: [
        { xMm: 4.8, yMm: 9, heightMm: 6, holeDiameterMm: 2.6 },
        { xMm: 76.8, yMm: 9, heightMm: 6, holeDiameterMm: 2.6 },
        { xMm: 4.8, yMm: 51, heightMm: 6, holeDiameterMm: 2.6 },
        { xMm: 78, yMm: 51, heightMm: 6, holeDiameterMm: 2.6 },
      ],
      cutouts: [
        { name: "USB-C", wall: "left", offsetMm: 30, zMm: 6.5, widthMm: 10, heightMm: 5 },
      ],
    },
    {
      id: "bracket",
      kind: "bracket",
      name: "Post bracket",
      shop: "kestrel_sheetworks",
      quantity: 10,
      stock: "al5052-1.5",
      flatWidthMm: 120,
      flatHeightMm: 80,
      pierces: 4,
      bends: 2,
    },
  ],
  mounts: [
    { board: "board", enclosure: "case", screw: "M3", offsetXMm: 0.8, offsetYMm: 5 },
  ],
};
