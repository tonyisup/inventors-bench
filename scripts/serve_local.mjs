#!/usr/bin/env node
// Serve every built local site at once, each on the origin sites.config.json gives it.
//
//   node scripts/build_all.mjs && node scripts/serve_local.mjs
//
// Uses the agentify-website skill's server, which sends the CORS header on the public
// agent files. Stop with Ctrl+C.
import { spawn } from "node:child_process";
import path from "node:path";
import { ROOT, SKILL, origins } from "./lib/site-build.mjs";

const sites = await origins("local");
const children = [];
for (const [id, origin] of Object.entries(sites)) {
  const url = new URL(origin);
  const host = url.hostname === "[::1]" ? "::1" : "127.0.0.1";
  const openAs = url.hostname === "[::1]" ? [] : ["--open-as", url.hostname];
  const args = [path.join(SKILL, "scripts/serve_site.mjs"), path.join(ROOT, "dist/local", id), "--host", host, "--port", url.port, ...openAs];
  const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
  const tag = `[${id}]`.padEnd(24);
  child.stdout.on("data", (data) => process.stdout.write(`${tag} ${data}`));
  child.stderr.on("data", (data) => process.stderr.write(`${tag} ${data}`));
  children.push(child);
}
const stop = () => {
  children.forEach((child) => child.kill());
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
