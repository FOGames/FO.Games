# FO.Games launch diagnostics

Generated from `games.json` and `new.json` by `diagnose-games.py`.

## Findings

- **3,149 unique games** were loaded from each feed; IDs, slugs, `gameURL`, embed `src`, and URL schemes are valid in the current feed.
- **3,149 games were affected by the site-code mismatch before the fix**: `script.js` read compact keys (`i`, `t`, `u`) while the feeds provided full keys (`id`, `title`, `images`). The result was one `undefined` game and failed lookup/rendering.
- **0 feed-data errors** were found by the validator; no HTTP/mixed-content URLs were found.
- **16 games use non-Playgama hosts**. They are not proven broken by static HTTP inspection; they remain external runtime/frame risks and are logged by the iframe diagnostics.

## External-provider games requiring runtime validation

| ID | Slug | Provider | URL |
|---:|---|---|---|
| 115326 | `chicken-merge` | `chickenmerge.io` | https://chickenmerge.io/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 115614 | `grow-a-garden-3d` | `growagarden3d.io` | https://growagarden3d.io/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 115751 | `stickman-kombat-2d` | `stickmankombat.io` | https://stickmankombat.io/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 117343 | `99-nights-in-the-forest-horror-multiplayer` | `99nightsinforest.io` | https://99nightsinforest.io/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 118341 | `fun-fishing` | `fishitgame.io` | https://fishitgame.io/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 118490 | `survive-lava-for-brainrots` | `lavabrainrots.io` | https://lavabrainrots.io/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 121647 | `drive-quest` | `drivequest.io` | https://drivequest.io/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 122421 | `penalty-shooter` | `penalty-shooter.hammerplay.com` | https://penalty-shooter.hammerplay.com/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 123153 | `jump-and-run-for-brainrot` | `jump-brainrot.online` | https://jump-brainrot.online/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 123250 | `numicolor` | `numicolor.com` | https://numicolor.com/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 44 | `deadly-descent` | `deadlydescent.net` | https://deadlydescent.net/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 86383 | `snake-2048-64be-1` | `snake-2048.com` | https://snake-2048.com/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 90490 | `mr-racer-car-racing` | `mrracer.online` | https://mrracer.online/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 97550 | `barry-prison-parkour-escape` | `barryprison.io` | https://barryprison.io/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 99566 | `block-blast-master` | `blockblastmaster.io` | https://blockblastmaster.io/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |
| 99664 | `rooftop-run` | `rooftoprun.net` | https://rooftoprun.net/export?clid=p_a383bcc2-0945-44fa-ad7d-bd13a7ad12e1 |

## Code changes

- Normalization now accepts both the full feed schema and the older compact schema, skips malformed records, and falls back to `embed` `src` only when needed.
- `#game=<id>` routing now decodes and validates the exact hash, logs missing IDs, and preserves the existing modal, multilingual UI, and 14-step tour.
- Launch URLs must be HTTPS; iframe `load` and `error` events log the game ID, slug, provider, and URL. No restrictive `sandbox` was added, avoiding new gameplay breakage.
- Service-worker cache was bumped and `games-details.json` was added to precache.

The complete per-game classification is in [`diagnostics-report.csv`](./diagnostics-report.csv).
