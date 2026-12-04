// Checks data/data.json against figures already verified on the Dune board (CLAUDE.md, saved runs)
// and against DefiLlama. Run after fetch.mjs:  node engine/check.mjs
import { readFile } from 'node:fs/promises';
const D = JSON.parse(await readFile(new URL('../data/data.json', import.meta.url))).datasets;
let bad = 0;
const ok = (name, ours, ref, tol) => {
  const pass = Math.abs(ours - ref) <= tol; if (!pass) bad++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}: ours ${ours.toLocaleString('en-US', { maximumFractionDigits: 6 })} vs ${ref.toLocaleString('en-US', { maximumFractionDigits: 6 })} (tol ${tol})`);
};

// 1. Fees: "launch to 10 Oct" (CLAUDE.md): fees $324k, maker rebates $604k, net -$374k, liquidations $9.66M.
// That note was read partway through 10 Oct, so each figure must sit between our totals at the end of the
// day before (to 9 Oct 16:00 UTC) and the end of that day (to 10 Oct 16:00 UTC).
const F = D['Fees and liquidations'].rows;
const upTo = (cut, k) => F.filter(r => r.day < cut).reduce((a, r) => a + r[k], 0);
for (const [name, k, ref, scale] of [['fees ($k)', 'fees', 324, 1e3], ['maker rebates ($k)', 'maker_rebates', 604, 1e3],
  ['net revenue ($k)', 'net_fee_revenue', -374, 1e3], ['liquidations ($M)', 'liquidation_volume', 9.66, 1e6]]) {
  const lo = upTo('2026-10-09T16', k) / scale, hi = upTo('2026-10-10T16', k) / scale, r = 10 ** -(String(ref).split('.')[1]?.length || 0) / 2;
  const pass = ref >= Math.min(lo, hi) - r && ref <= Math.max(lo, hi) + r; if (!pass) bad++;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name} to 10 Oct: note ${ref} within ours ${lo.toFixed(2)} .. ${hi.toFixed(2)}`);
}
// 2. Lowest cumulative net: -$465,566 on 28 Sep (Dune, 2026-11-13).
const low = F.reduce((m, r) => (r.cumulative_net_fee_revenue < m.cumulative_net_fee_revenue ? r : m));
ok('lowest cumulative net ($)', low.cumulative_net_fee_revenue, -465566, 1);
console.log(`      lowest on ${low.day}`);
// 3. Cumulative net first turned positive on 12-13 Nov.
const firstPos = F.find(r => r.day > '2026-10-01' && r.cumulative_net_fee_revenue > 0);
console.log(`${firstPos && firstPos.day.slice(0, 10) >= '2026-11-12' && firstPos.day.slice(0, 10) <= '2026-11-13' ? 'PASS' : 'FAIL'}  net first positive on ${firstPos?.day} (Dune: 12-13 Nov)`);
// 4. Vault NAV per share vs the Dune run of 2026-11-21 (q8547110), on shared timestamps.
const saved = JSON.parse(await readFile(new URL('../../popdex-api-reference/new-queries/live_run.json', import.meta.url))).result.rows;
const navByDay = new Map(D['Vault NAV'].rows.map(r => [r.day.slice(0, 19), r.nav_per_share]));
let n = 0;
for (const r of saved) { const k = r.day.slice(0, 19).replace(' ', 'T'); if (navByDay.has(k)) { n++; ok(`NAV ${k.slice(0, 10)}`, navByDay.get(k), r.nav_per_share, 1e-9); } }
console.log(`      ${n} NAV days overlapped with the saved Dune run`);
// 5. Internal: counters equal the sums of their charts.
const PH = D['Protocol history'].rows;
ok('all-time volume = sum of daily', PH.at(-1).volume_alltime_usd, PH.reduce((a, r) => a + r.total_volume, 0), 0.01);
ok('fee totals = last cumulative', D['Fee totals'].rows[0].fees_alltime, F.at(-1).cumulative_fees, 0.01);
// 6. Exchange TVL vs DefiLlama's current popdex-bridge TVL (same method; timing differs by minutes).
const llama = await (await fetch('https://api.llama.fi/tvl/popdex-bridge')).json();
const tvl = D['Bridge custody'].rows[0].tvl_usd;
ok('exchange TVL vs DefiLlama ($M)', tvl / 1e6, llama / 1e6, llama / 1e6 * 0.01);
// 7. Report only: candle 7d volume vs PopDEX's own perps-metrics 7d (known 2.5-5.5% gap since 24 Sep).
console.log(`INFO  7d volume ${(D['Protocol volume'].rows[0].volume_7d_usd / 1e9).toFixed(3)}B`);
console.log(bad ? `\n${bad} checks failed` : '\nall checks passed');
process.exitCode = bad ? 1 : 0;
