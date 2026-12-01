#!/usr/bin/env node
// Put the four sites on Cloudflare Pages, one Pages project per site, so each gets its
// own origin (https://<project>.pages.dev).
//
//   node scripts/cloudflare.mjs setup    # create missing projects, write their origins as "prod"
//   node scripts/cloudflare.mjs deploy   # build dist/prod/ and upload every site
//   node scripts/cloudflare.mjs check    # fetch each live site's public files
//
// Log in first with `npx wrangler login`. The project names are in sites.config.json
// under "cloudflare". A name another account already has gets a different pages.dev
// address; setup reads the real one, so the sites always name each other correctly.
import { spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./lib/site-build.mjs";

const CONFIG = path.join(ROOT, "sites.config.json");
const WRANGLER = path.join(ROOT, "node_modules/.bin/wrangler");
const ENV = "prod";

async function readConfig() {
  return JSON.parse(await readFile(CONFIG, "utf8"));
}

/** Run wrangler. Prints its output unless capture is set; fails loudly. */
function wrangler(args, { capture = false } = {}) {
  const result = spawnSync(WRANGLER, args, { cwd: ROOT, encoding: "utf8", stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit" });
  if (result.error) {
    throw new Error(`Could not run wrangler (${result.error.message}). Run npm install first.`);
  }
  if (result.status !== 0) {
    throw new Error(`wrangler ${args.slice(0, 3).join(" ")} failed (exit ${result.status}).`);
  }
  return result.stdout;
}

/** The account's Pages projects: Map of name → pages.dev domain. */
function listProjects() {
  const rows = JSON.parse(wrangler(["pages", "project", "list", "--json"], { capture: true }));
  const projects = new Map();
  for (const row of rows) {
    const keys = Object.keys(row);
    const name = row[keys.find((key) => /name/i.test(key))];
    const domains = String(row[keys.find((key) => /domain/i.test(key))] || "").split(/[,\s]+/).filter(Boolean);
    projects.set(name, domains.find((domain) => domain.endsWith(".pages.dev")) || domains[0]);
  }
  return projects;
}

async function setup() {
  const config = await readConfig();
  const names = config.cloudflare.projects;
  let projects = listProjects();
  for (const [id, name] of Object.entries(names)) {
    if (!projects.has(name)) {
      console.log(`Creating Pages project ${name} for ${id}…`);
      // --force: a classic Pages project (<name>.pages.dev). Without it, newer wrangler
      // hands the command to Workers ("Pages, now part of Workers"), which fails here.
      wrangler(["pages", "project", "create", name, "--production-branch", "main", "--force"]);
    }
  }
  projects = listProjects();
  const prod = {};
  for (const [id, name] of Object.entries(names)) {
    const domain = projects.get(name);
    if (!domain) {
      throw new Error(`Pages project ${name} has no domain yet. Run setup again in a minute.`);
    }
    prod[id] = `https://${domain}`;
  }
  config.environments[ENV] = prod;
  await writeFile(CONFIG, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`\nWrote the "${ENV}" origins to sites.config.json:`);
  for (const [id, origin] of Object.entries(prod)) {
    console.log(`  ${id.padEnd(22)} ${origin}`);
  }
}

async function deploy() {
  const config = await readConfig();
  if (!config.environments[ENV]) {
    throw new Error(`No "${ENV}" origins yet. Run: node scripts/cloudflare.mjs setup`);
  }
  const build = spawnSync(process.execPath, [path.join(ROOT, "scripts/build_all.mjs"), "--env", ENV], { cwd: ROOT, stdio: "inherit" });
  if (build.status !== 0) {
    throw new Error("The build failed; nothing was uploaded.");
  }
  for (const [id, name] of Object.entries(config.cloudflare.projects)) {
    console.log(`\nUploading ${id} to ${name}…`);
    wrangler(["pages", "deploy", path.join("dist", ENV, id), "--project-name", name, "--branch", "main", "--commit-dirty=true"]);
  }
  await check();
}

/** Fetch each live site's public files and say what is wrong, if anything. */
async function check() {
  const config = await readConfig();
  const sites = config.environments[ENV];
  let problems = 0;
  for (const [id, origin] of Object.entries(sites || {})) {
    const manifestResponse = await fetch(`${origin}/agent-manifest.json`, { cache: "no-store" });
    const manifest = manifestResponse.ok ? await manifestResponse.json() : null;
    const network = manifest?.networks?.[0]?.name;
    const wants = [
      ["agent-manifest.json", manifestResponse, true],
      [`${network}.network.json`, await fetch(`${origin}/${network}.network.json`), true],
      ["links.json", await fetch(`${origin}/links.json`), true],
      [".well-known/nsdeploy.json", await fetch(`${origin}/.well-known/nsdeploy.json`), true],
      ["bridge/action-bridge.html", await fetch(`${origin}/bridge/action-bridge.html`), false],
      ["runtime/index.js", await fetch(`${origin}/runtime/index.js`), false],
    ];
    const bad = [];
    for (const [file, response, cors] of wants) {
      if (!response.ok) {
        bad.push(`${file}: HTTP ${response.status}`);
      } else if (cors && response.headers.get("access-control-allow-origin") !== "*") {
        bad.push(`${file}: no Access-Control-Allow-Origin: *`);
      }
    }
    const worker = await fetch(`${origin}/runtime/sandbox-worker.js`);
    if (!(worker.headers.get("content-security-policy") || "").includes("connect-src 'none'")) {
      bad.push("runtime/sandbox-worker.js: missing its Content-Security-Policy");
    }
    problems += bad.length;
    console.log(`${bad.length ? "✗" : "✓"} ${id.padEnd(22)} ${origin}/${network}`);
    for (const line of bad) {
      console.log(`    ${line}`);
    }
  }
  if (problems) {
    throw new Error(`${problems} problem${problems === 1 ? "" : "s"} on the live sites.`);
  }
}

const commands = { setup, deploy, check };
const command = commands[process.argv[2]];
if (!command) {
  console.error("Usage: node scripts/cloudflare.mjs setup|deploy|check");
  process.exit(2);
}
command().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
