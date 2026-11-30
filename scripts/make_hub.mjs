#!/usr/bin/env node
// Build the Inventor's Bench hub site for one environment.
//
//   node scripts/make_hub.mjs [--env local]
//
// Writes dist/<env>/bench/: the hub's files, the runtime, the shops' origins for the
// page, the network with each shop as a partner, the manifest and the hosting headers.
// Then runs the agentify-website build, which checks everything.
import { readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  ROOT, MODEL, parseArgs, origins, sharedRules, groundingFor, writeHocon, manifestBase,
  startSite, writeHeaders, buildNetwork,
} from "./lib/site-build.mjs";

export const NETWORK = "inventors_bench";
const FRONT_MAN = "bench_assistant";

export const SAMPLE_QUERIES = [
  "Will my sensor board fit in the case?",
  "Why won't the USB-C plug go in, and how do I fix it?",
  "Move standoff 4 to x 76.8 mm and check the fit again.",
  "How much would 10 of the sensor boards cost from the board shop, and when would they be ready?",
  "Can you order all three parts and pay for them?",
];

/** The shops in this environment, from their profiles and sites.config.json. */
async function shopsFor(env) {
  const sites = await origins(env);
  const files = (await readdir(path.join(ROOT, "shops"))).filter((name) => name.endsWith(".json")).sort();
  const shops = [];
  for (const file of files) {
    const profile = JSON.parse(await readFile(path.join(ROOT, "shops", file), "utf8"));
    if (!sites[profile.id]) {
      throw new Error(`sites.config.json has no ${env} origin for ${profile.id}.`);
    }
    shops.push({ id: profile.id, name: profile.name, origin: sites[profile.id], network: profile.id, kinds: profile.processes.map((p) => p.kind) });
  }
  return shops;
}

/** The hub's network, with one partner tool per shop. */
export function hubNetwork(shops, rules) {
  const partnerUrls = shops.map((shop) => `${shop.origin}/${shop.network}`);
  const cannotLine = "This bench cannot: place orders, pay shops or send job requests (each shop takes those on its own page); fit-check brackets yet (they are quoted only); read CAD, STL or Gerber files; or check electrical design.";
  return {
    metadata: {
      description: "Check that a circuit board, a 3D printed enclosure and other parts from different shops fit together, fix what won't, and get each shop's quote.",
      sample_queries: SAMPLE_QUERIES,
    },
    llm_config: { model_name: MODEL },
    max_steps: 12,
    cruse: { version: 1 },
    link_labels: Object.fromEntries(shops.map((shop, index) => [partnerUrls[index], shop.name])),
    commondefs: {
      replacement_strings: {
        site_name: "Inventor's Bench",
        grounding_rules: groundingFor(rules.grounding_rules, cannotLine, "get_project"),
        partner_rules: rules.partner_rules.replaceAll("website_<read_action>", "website_get_project"),
        cruse_rules: rules.cruse_rules,
      },
    },
    tools: [{
      name: FRONT_MAN,
      function: {
        description: "Checks whether an inventor's parts from different shops (circuit boards, 3D printed enclosures, sheet metal) fit together, explains and fixes what won't, and asks the shops for quotes.",
        parameters: {
          type: "object",
          properties: { request: { type: "string", description: "The request in plain language." } },
          required: ["request"],
        },
      },
      instructions: [
        "You are the assistant on the {site_name} website. You help inventors check that parts made by different fabrication shops (printed circuit boards, 3D printed enclosures, sheet metal brackets) fit together before they order, fix what won't, and get quotes from the shops.",
        "{grounding_rules}",
        "How to work:",
        "- Fit comes only from the fit check; never judge fit yourself. For each failed or warned check, say what goes wrong when the parts meet, with its numbers and its fix.",
        "- After any design change, run the fit check again and say what changed.",
        `- Name shops (${shops.map((shop) => shop.name).join(", ")}), never tool names. Shops give only a total, per-part price and ready-by date.`,
        "- Price or ready-by date: if the part's quote in the project has current true, give it as the shop's own quote from the page's Get quotes button; do not ask again.",
        `- Otherwise call the part's askShopTool (${shops.map((shop) => `${shop.network}: ${shop.kinds.join(", ")}`).join("; ")}) with its numbers, such as "Quote 10 PCBs: 80 x 50 mm, 2 layers, 1.6 mm thick." Give the total, per-part price and ready-by date as the shop's estimate. If the call fails or is skipped, say so, and that Get quotes on the page asks every shop without AI, or they can ask again in a new message.`,
        "{partner_rules}",
        "{cruse_rules}",
        "",
      ].join("\n"),
      tools: partnerUrls,
    }],
  };
}

export async function makeHub(env) {
  const sites = await origins(env);
  const shops = await shopsFor(env);
  const outDir = path.join(ROOT, "dist", env, "bench");
  await startSite(path.join(ROOT, "hub"), outDir);
  await writeFile(
    path.join(outDir, "js/bench-config.js"),
    `// Generated by scripts/make_hub.mjs for the "${env}" environment. Do not edit.\nexport const BENCH_CONFIG = ${JSON.stringify({ env, origin: sites.bench, shops }, null, 2)};\n`,
  );
  const network = hubNetwork(shops, await sharedRules());
  await writeHocon(path.join(outDir, `${NETWORK}.hocon`), "scripts/make_hub.mjs", network);
  const manifest = manifestBase({
    brand: "Inventor's Bench Assistant",
    network: NETWORK,
    frontMan: FRONT_MAN,
    description: network.metadata.description,
    sampleQueries: SAMPLE_QUERIES,
    primary: "#1b2a41",
    allowedPeers: shops.map((shop) => shop.origin),
    peerNote: "Calls only the fabrication shops in allowed_peers, after the visitor agrees, plus page-local actions.",
    agentTools: ["get_project", "check_fit", "edit_part"],
  });
  await writeFile(path.join(outDir, "agent-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  await writeFile(path.join(outDir, "links.json"), `${JSON.stringify({ version: 1, networks: { [NETWORK]: {} } }, null, 2)}\n`);
  await writeHeaders(outDir, NETWORK);
  const output = await buildNetwork(outDir, NETWORK);
  return { outDir, output, origin: sites.bench };
}

async function main() {
  const { env } = parseArgs(process.argv.slice(2));
  const built = await makeHub(env);
  console.log(`Built ${path.relative(ROOT, built.outDir)}  →  ${built.origin}/${NETWORK}`);
  for (const line of built.output.split("\n").filter((l) => l.startsWith("WARNING") || l.startsWith("ERROR"))) {
    console.log(`  ${line}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
