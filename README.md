# PopDEX Analytics

Every card of the PopDEX Dune board (dune.com/ilhanedu/popdex-overview), rebuilt as a static page with
researcher tools. Data comes from PopDEX's public API (`api.popdex.xyz`) and public chain RPC; nothing is invented.

- `engine/fetch.mjs`: builds `data/data.json` (33 datasets). Paces itself to half of PopDEX's 1,200 weight per
  IP per minute and caches closed history in `data/state.json`. Run: `node engine/fetch.mjs`.
- `index.html` + `app.js`: the page. Serve the folder with any static server.
- `.github/workflows/refresh.yml`: daily at 08:00 UTC and on demand; runs the engine, deploys to Cloudflare Pages.
- `functions/api/refresh.js`: the site's Refresh button. Starts the workflow, at most once per 10 minutes for everyone.
  Check: `node engine/check-refresh.mjs`.
- `parity/`: proof that the data equals the frozen Dune board (92 of 92 values).

Raw data for your own analysis: `/data/data.json` on the live site.

## Secrets (GitHub repo secrets; the workflow passes what the site needs to Cloudflare)
- `CLOUDFLARE_API_TOKEN`: Cloudflare token with Account > Cloudflare Pages > Edit.
- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account id.
- `GH_DISPATCH_TOKEN`: fine-grained GitHub token, this repo only, Actions: read and write. Used by the Refresh button.

## Rollback
Cloudflare dashboard > Workers & Pages > popstats > Deployments > pick an older one > Rollback.
