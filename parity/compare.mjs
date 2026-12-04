// Phase 2 parity: our datasets vs the frozen Dune board (last run 26 Nov 2026, values in dune-frozen.json,
// read from the public dashboard page on 2026-12-04). Closed history must match exactly.
//   node parity/compare.mjs        (2 PopDEX calls, weight 20)
import { readFile } from 'node:fs/promises';
const J = async p => JSON.parse(await readFile(new URL(p, import.meta.url)));
const F = await J('./dune-frozen.json'), D = (await J('../data/data.json')).datasets;
let pass = 0, fail = 0;
const eq = (label, ours, dune, tol = 1e-6) => {
  const ok = ours !== undefined && Math.abs(ours - dune) <= tol; ok ? pass++ : fail++;
  if (!ok) console.log(`FAIL ${label}: ours ${ours} dune ${dune}`);
};
const by = (name, key, col, cut = 13) => new Map(D[name].rows.map(r => [r[key].slice(0, cut), r[col]]));

const cum = by('Protocol history', 'day', 'cumulative_volume');
for (const [d, v] of Object.entries(F.protocol_history_cumulative)) eq(`cumulative volume ${d}`, cum.get(d), v, 0.01);
for (const d of ['2026-09-20T16', '2026-07-06T16']) for (const k of ['btc', 'eth', 'sol', 'other'])
  eq(`${k} volume ${d}`, D['Protocol history'].rows.find(r => r.day.startsWith(d))[k], F[`protocol_history_day_${d}`][k], 0.01);
const live = by('Protocol history', 'day', 'live_markets');
for (const [d, v] of Object.entries(F.live_markets_change_points)) eq(`live markets ${d}`, live.get(d), v, 0);
const acc = by('Bridge depositors', 'day', 'accounts_total', 10);
for (const [d, v] of Object.entries(F.bridge_depositors_accounts_total)) eq(`depositor accounts ${d}`, acc.get(d), v, 0);
const aum = by('Vault AUM', 'day', 'vault_aum', 10);
for (const [d, v] of Object.entries(F.vault_aum_weekly)) eq(`vault AUM ${d}`, aum.get(d), v, 0.005);
const nav = by('Vault NAV', 'day', 'nav_above_par_pct', 19);
for (const [d, v] of Object.entries(F.vault_nav_above_par_pct)) eq(`vault NAV ${d}`, nav.get(d + 'T00:00:00'), v, 1e-9);
const fund = by('BTC funding', 'hour', 'funding_bps');
for (const [h, v] of Object.entries(F.btc_funding_bps)) eq(`BTC funding ${h}`, fund.get(h), v, 1e-9);
const lp = new Map(D['LP flows'].rows.map(r => [r.day.slice(0, 10), r]));
for (const [d, [dep, wd]] of Object.entries(F.lp_flows_days)) { eq(`LP deposits ${d}`, lp.get(d)?.deposits_usdt, dep); eq(`LP withdrawals ${d}`, lp.get(d)?.withdrawals_usdt, wd); }
eq('LP flow days to 25 Nov', D['LP flows'].rows.filter(r => r.day < '2026-11-26').length, F.lp_flows_day_count_to_2026_11_25, 0);

// Fee counters of the 08:51 run = our cached days to 25 Nov 16:00 + PopDEX for 25 Nov 16:00 -> 26 Nov 08:00.
const pm = async (a, b) => (await (await fetch(`https://api.popdex.xyz/api/v1/public/perps-metrics?startTime=${a}&endTime=${b}`)).json()).data;
const fr = D['Fees and liquidations'].rows.filter(r => r.day < '2026-11-25T16'), s = k => fr.reduce((a, r) => a + r[k], 0);
const tail = await pm(Date.UTC(2026, 10, 25, 16), Date.UTC(2026, 10, 26, 8)), t = F.fee_totals_2026_11_26_0800;
eq('fees collected (whole $)', Math.round(s('fees') + +tail.fees), t.fees, 0);
eq('rebates paid (whole $)', Math.round(-s('rebates_paid') + +tail.supplySideRevenue), t.rebates, 0);
eq('liquidated (whole $)', Math.round(s('liquidation_volume') + +tail.liquidationVolume), t.liquidated, 0);
eq('fees 7d (whole $)', Math.round(+(await pm(Date.UTC(2026, 10, 19), Date.UTC(2026, 10, 26))).fees), t.fees_7d, 0);

console.log(`${pass} values equal Dune, ${fail} differ`);
process.exitCode = fail ? 1 : 0;
