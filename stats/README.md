# Play statistics

A Cloudflare Worker with a D1 database. The website reports each page and room visit to it, and it
shows them at <https://stats.fishfillets.net/> (any user name, and the password below).

| File | What it is |
| --- | --- |
| `worker.ts` | `POST /event`, the password, and the daily deletion of entries over two years old |
| `dashboard.ts` | The queries and the page |
| `migrations/` | The database's tables |
| `../src/core/statsEvents.ts` | What a message may contain, shared with the game |
| `../src/core/roomVisit.ts` | What counts as time, a move and an outcome |
| `../src/platform/stats.ts` | The sender, and when it is switched on |
| `../src/platform/analytics.ts` | The room visits |

What is collected is stated in `public/privacy.html`. Change that first.

Wrangler needs Node 22.19 or later, newer than the rest of the repo does.

## Set up (once)

    npx wrangler@4.175.0 login                     # a new account also needs a workers.dev name, or the daily job fails
    npx wrangler@4.175.0 d1 create ff4e-stats      # put its id in wrangler.jsonc
    npm run stats:deploy
    npx wrangler@4.175.0 secret put STATS_PASSWORD --config stats/wrangler.jsonc

The `fishfillets.net` zone has to be in the same Cloudflare account: the deploy creates the
`stats` host name itself. Deploy the Worker before releasing a website build that reports to it.

## Change it

`npm run stats:deploy` applies new migrations and publishes the Worker. It is not part of the
website's release.

To try it locally, with its own empty database:

    npx wrangler@4.175.0 d1 migrations apply ff4e-stats --local --config stats/wrangler.jsonc
    npm run stats:dev -- --var STATS_PASSWORD:test --var EXTRA_ORIGIN:http://127.0.0.1:4173
    VITE_STATS_URL=http://127.0.0.1:8787 npm run build && npm run preview -- --host 127.0.0.1 --port 4173
