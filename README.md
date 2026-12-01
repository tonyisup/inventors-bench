# Inventor's Bench

Check that parts from different fabrication shops fit together **before** you order them.

An entry for the [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/).
Four open agentic websites on four origins:

| Site | What it is | Local URL |
| --- | --- | --- |
| **Inventor's Bench** (`hub/`) | Holds a project (a board, an enclosure, a bracket), checks the parts against each other with each shop's published tolerances, and asks each shop's assistant for quotes. | http://127.0.0.1:8080/ |
| **Kestrel Board House** | PCB shop (demo) | http://localhost:8081/ |
| **Kestrel Sheetworks** | Laser cutting and bending (demo) | http://localhost:8082/ |
| **Kestrel Print Loft** | FDM 3D printing (demo) | http://[::1]:8083/ |

The three shops are stamped from one reusable **fab-shop template** (`fab-shop/`) and a JSON
profile each (`shops/*.json`): machines, materials, published rates, limits and tolerances.
Kestrel Ford is a fictional town; nothing is made or charged.

## How it fits together

- **The fit engine** (`hub/js/fit-engine.js`) decides every pass, warning and fix: board holes
  against standoffs (best-fit position, screw float, both shops' position tolerances),
  screw against hole sizes, board against walls, height under the lid, and each connector
  against its cut-out, including whether a plug can reach it. The assistant only explains.
- **Shops publish tolerances** in their `agent-manifest.json` under `fab_profile`
  (`inventors-bench/fab-profile/v1`). The bench reads them across origins; without them it
  falls back to typical tolerances and says so.
- **Quotes** come from each shop's quote engine (`fab-shop/js/quote-engine.js`). The shop's
  page, its assistant, and other sites' assistants (through the shop's action bridge) all
  call the same function. The bench's **Get quotes** button calls each shop's shared
  `quote_part` directly through its bridge (`ActionBridgeClient` from the runtime), with
  only the part's sizes and counts: no AI and no key, so it works even when the visitor's
  LLM provider is rate-limited. The assistant reuses those quotes while they are current.
- **Agent networks** run in the visitor's browser on the visitor's own LLM key, with the
  browser runtime from the [agentify-website skill](https://github.com/cognizant-ai-labs/agentic-web/tree/main/skills/agentify-website),
  vendored unchanged in `vendor/agentify-website/`. The bench calls each shop's network
  only after the visitor agrees on a consent card.

## Run it

Needs Node.js 22 or newer.

```shell
npm test          # build all four sites into dist/local/, then run the tests
npm run serve     # serve all four; open http://127.0.0.1:8080/
```

To chat, open **⚙ AI model settings** in a site's assistant and add a key for your provider.
Your messages and the page data the assistant reads go to that provider. Locally, the
runtime keeps the key in a cookie other local pages can read, so use a key with a low
spending limit, then delete the saved setup and close the tab when you are done.

## Put it online (Cloudflare Pages)

Each site is its own Cloudflare Pages project, so each gets its own origin
(`https://<project>.pages.dev`). The project names are in `sites.config.json` under
`cloudflare`. The free plan is enough.

```shell
npm install          # installs wrangler, Cloudflare's CLI
npx wrangler login   # once: opens the browser to sign in to Cloudflare
npm run cf:setup     # once: creates the four projects, writes their origins as "prod"
npm run deploy       # builds dist/prod/ and uploads all four sites, then checks them
npm run cf:check     # checks the live sites' public files, headers included
```

The sites name each other by origin (partner URLs, `allowed_peers`, the shop list), so
`cf:setup` reads each project's real `pages.dev` address, which can differ from its name
when another account already has that name. Each site's `_headers` file gives the
manifest and network files `Access-Control-Allow-Origin: *` and the sandbox worker its
Content-Security-Policy.

## Layout

| Path | What |
| --- | --- |
| `hub/` | The bench's source: page, fit engine, demo project, actions |
| `fab-shop/` | The shop template: page, quote engine, actions, bridge |
| `shops/*.json` | One profile per shop |
| `sites.config.json` | Each site's origin per environment (`local`, and `prod` from `cf:setup`), and the Pages project names |
| `scripts/` | `build_all.mjs`, `make_shop.mjs`, `make_hub.mjs`, `serve_local.mjs`, `cloudflare.mjs` |
| `tests/` | Quote engine, fit engine, shop sites and hub tests |
| `vendor/agentify-website/` | Upstream skill: runtime, build and check scripts (Apache 2.0) |
| `dist/<env>/` | Built sites (not committed); each folder is one static site to host |

Generated files (`*.hocon`, `*.network.json`, manifests, `bridge/`, `_headers`) are written by
the scripts; change the sources and rebuild instead of editing them.

## Licence

Apache License 2.0: see [LICENSE](LICENSE) and [NOTICE](NOTICE). The vendored
`vendor/agentify-website/` keeps its upstream Apache 2.0 licence.
