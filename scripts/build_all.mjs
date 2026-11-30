#!/usr/bin/env node
// Build every shop and the hub for one environment.
//
//   node scripts/build_all.mjs [--env local]
import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT } from "./lib/site-build.mjs";

const extra = process.argv.slice(2);
for (const script of [["make_shop.mjs", "--all"], ["make_hub.mjs"]]) {
  const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", script[0]), ...script.slice(1), ...extra], { stdio: "inherit" });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}
