// PopDEX data engine: rebuilds every dataset of the Dune board (dune.com/ilhanedu/popdex-overview)
// from api.popdex.xyz and public chain RPC, and writes data/data.json for the web app.
//
//   node engine/fetch.mjs            incremental run (cold backfill on the first run)
//
// Rate limit: PopDEX allows 1,200 weight per IP per rolling 60 s. This engine paces itself to
// BUDGET (half of that) and also obeys the server's own x-ratelimit-weight-used header.
// Closed history (daily candles, closed fee days, closed LP-flow windows, scanned chain blocks)
// is kept in data/state.json and never fetched again, so a daily run costs ~450 weight, not ~2,500.
//
// Dataset names and column names match the Dune queries one to one, so every card can be checked
// against the frozen Dune values. A dataset that fails keeps its last good rows and is marked stale:
// nothing is ever replaced by zeros.
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const DIR = fileURLToPath(new URL('../data/', import.meta.url));
const API = 'https://api.popdex.xyz/api/v1';
const VAULT = '0xffffffffffffffffffffffffffffffffffffffff';
const LAUNCH_MS = 1783094400000;          // 2026-07-03 16:00 UTC, first perps-metrics day
const VAULT_CREATED_MS = 1782970123000;   // /vaults createdAt
const DAY = 86400000, HOUR = 3600000;
const BUDGET = 600;                       // weight per 60 s we allow ourselves (cap is 1,200)
const SERVER_CEILING = 900;               // back off if the server says the IP is past this

// Official weights (popdex.xyz/docs rate-limit page). perps-metrics is undocumented: measured 10.
// Anything not listed counts as 20, the heaviest documented read.
const WEIGHTS = [
  ['/public/market/fills', 10], ['/market/history/funding-rate', 10], ['/public/perps-metrics', 10],
  ['/public/market/', 2], ['/market/funding-rate', 2], ['/public/market/exchange-rates', 1],
  ['/config/', 1], ['/public/fee-rate', 1], ['/public/insurance-fund', 1], ['/vaults', 1],
  ['/depositors', 5],
];
const weightOf = p => (WEIGHTS.find(([k]) => p.startsWith(k) || p.includes(k)) || [0, 20])[1];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const num = x => (x === null || x === undefined || x === '' ? null : Number(x));
const iso = ms => new Date(Number(ms)).toISOString();

// ---------- paced PopDEX client ----------
const spent = [];            // [{t, w}] our own requests in the last 60 s
let serverUsed = 0, weightTotal = 0, calls = 0;
async function pace(w) {
  for (;;) {
    const now = Date.now();
    while (spent.length && now - spent[0].t > 60000) spent.shift();
    const used = spent.reduce((s, x) => s + x.w, 0);
    if (serverUsed > SERVER_CEILING) { serverUsed = 0; await sleep(30000); continue; }
    if (used + w <= BUDGET) { spent.push({ t: now, w }); return; }
    await sleep(Math.max(250, 60000 - (now - spent[0].t) + 50));
  }
}
async function api(path) {
  const w = weightOf(path);
  for (let attempt = 1; ; attempt++) {
    await pace(w);
    calls++; weightTotal += w;
    let res;
    try { res = await fetch(API + path, { signal: AbortSignal.timeout(30000) }); }
    catch (e) { if (attempt < 3) { await sleep(5000 * attempt); continue; } throw new Error(`${path}: ${e.message}`); }
    serverUsed = Number(res.headers.get('x-ratelimit-weight-used')) || 0;
    if (res.status === 429 && attempt < 3) { await sleep(30000 * attempt); continue; }
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    const j = await res.json();
    if (j.code !== '200') throw new Error(`${path}: code ${j.code} ${j.msg || ''}`);
    return j;
  }
}
async function pool(items, n, fn) {   // run fn over items, n at a time, results in order
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

// ---------- chain RPC (does not touch PopDEX's budget) ----------
const CHAINS = {
  arbitrum: { rpc: 'https://arb1.arbitrum.io/rpc', blocksRpc: 'https://arbitrum-one-rpc.publicnode.com', span: 9_000_000, bridge: '0x0B15D6cF5e843C88034f64664D7fE66E5F79C5f2', usdt: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', fromTs: Date.UTC(2026, 5, 1) },
  morph:    { rpc: 'https://rpc.morphl2.io',       span: 99_000,    bridge: '0x71FB3a05d02B48d358E4DEB55D0D461Dcb7cF71d', usdt: '0xe7cd86e13AC4309349F30B3435a9d337750fC82D', fromTs: Date.UTC(2026, 5, 1) },
};
const DEPOSIT_TOPIC = '0x0b6c6cb502d2da9ef6887b17afbeb0034852ce0a2394ac48028d6b0f7810b63c';
const hex = n => '0x' + n.toString(16);
async function rpc(chain, method, params) {
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(CHAINS[chain].rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(60000) });
      const j = await r.json();
      if (j.error) throw new Error(JSON.stringify(j.error).slice(0, 200));
      return j.result;
    } catch (e) { if (attempt >= 4) throw new Error(`${chain} ${method}: ${e.message}`); await sleep(3000 * attempt); }
  }
}
const blockTs = async (chain, b) => parseInt((await rpc(chain, 'eth_getBlockByNumber', [hex(b), false])).timestamp, 16) * 1000;
async function blockAt(chain, ms) {    // first block with timestamp >= ms (binary search, no archive state needed)
  let lo = 0, hi = parseInt(await rpc(chain, 'eth_blockNumber', []), 16);
  while (lo < hi) { const mid = Math.floor((lo + hi) / 2); if (await blockTs(chain, mid) < ms) lo = mid + 1; else hi = mid; }
  return lo;
}

// ---------- state ----------
async function readJson(file, fallback) { try { return JSON.parse(await readFile(DIR + file, 'utf8')); } catch { return fallback; } }
async function writeJson(file, obj) { const tmp = DIR + file + '.tmp'; await writeFile(tmp, JSON.stringify(obj)); await rename(tmp, DIR + file); }

// ---------- builders: one per Dune query ----------
// Each returns rows (array of objects). Columns follow the Dune query of the same name.
function buildFromTickers(T, F, L, vaults, insurance) {
  const t = T.map(x => ({
    symbol: x.symbol, status: x.status,
    last_price: num(x.lastPrice), change_24h: num(x.price24hPcnt),
    volume_24h_usd: num(x.turnover24h), oi_usd: num(x.openInterest) * num(x.markPrice),
    funding_rate: num(x.fundingRate), bid: num(x.bid1Price), ask: num(x.ask1Price),
    bid_size: num(x.bid1Size), ask_size: num(x.ask1Size), mark_price: num(x.markPrice), index_price: num(x.indexPrice),
  }));
  const fund = new Map(F.map(f => [f.symbol, num(f.fundingRate)]));
  const out = {};
  const sum = (a, k) => a.reduce((s, x) => s + (x[k] || 0), 0);
  const vol = sum(t, 'volume_24h_usd'), oi = sum(t, 'oi_usd');
  const withF = t.filter(x => fund.get(x.symbol) != null);
  const owf = withF.reduce((s, x) => s + fund.get(x.symbol) * x.oi_usd, 0) / (sum(withF, 'oi_usd') || NaN);
  const byChg = [...t].sort((a, b) => b.change_24h - a.change_24h);
  const g = byChg[0], l = byChg.at(-1), btc = t.find(x => x.symbol === 'BTCUSDT');
  const fmt = c => (c >= 0 ? '+' : '') + (100 * c).toFixed(2) + '%';
  out['Market summary'] = [{
    markets: t.length, volume_24h_usd: vol, oi_usd: oi, btc_volume_24h: btc?.volume_24h_usd ?? null,
    btc_volume_share_pct: btc ? 100 * btc.volume_24h_usd / vol : null,
    top_gainer_symbol: g.symbol, top_gainer_pct: 100 * g.change_24h,
    top_gainer_label: `${g.symbol}  ${fmt(g.change_24h)}`, top_loser_label: `${l.symbol}  ${fmt(l.change_24h)}`,
    avg_funding_hourly_pct: 100 * owf, avg_funding_apr_pct: 100 * owf * 24 * 365,
  }];
  out['Markets'] = [...t].sort((a, b) => b.volume_24h_usd - a.volume_24h_usd)
    .map(({ symbol, last_price, change_24h, volume_24h_usd, oi_usd, funding_rate, status }) => ({ symbol, last_price, change_24h, volume_24h_usd, oi_usd, funding_rate, status }));
  out['Order book'] = t.filter(x => x.bid > 0 && x.ask > 0).map(x => ({
    symbol: x.symbol, bid: x.bid, ask: x.ask, spread_abs: x.ask - x.bid, spread_bps: (x.ask - x.bid) / x.mark_price * 10000,
    bid_size: x.bid_size, ask_size: x.ask_size, mark_price: x.mark_price, index_price: x.index_price, mark_index_basis: x.mark_price - x.index_price,
  })).sort((a, b) => b.spread_bps - a.spread_bps);
  const ranked = [...t].sort((a, b) => b.volume_24h_usd - a.volume_24h_usd);
  out['Volume share'] = [...ranked.slice(0, 8).map(x => ({ market: x.symbol, volume_24h_usd: x.volume_24h_usd })),
    { market: 'Other', volume_24h_usd: sum(ranked.slice(8), 'volume_24h_usd') }];
  out['24h movers'] = byChg.map(x => ({ symbol: x.symbol, change_24h_pct: 100 * x.change_24h, last_price: x.last_price, volume_24h_usd: x.volume_24h_usd, oi_usd: x.oi_usd }));
  const lim = new Map(L.map(x => [x.symbol, x]));
  out['OI vs cap'] = t.filter(x => lim.has(x.symbol)).sort((a, b) => b.oi_usd - a.oi_usd).map(x => {
    const c = lim.get(x.symbol), pc = num(c.totalNotionalValue), ac = num(c.notionalValue);
    return { market: x.symbol, oi_usd: x.oi_usd, platform_cap: pc, pct_of_platform_cap: x.oi_usd / pc * 100, per_account_cap: ac, pct_of_account_cap: x.oi_usd / ac * 100 };
  });
  // Protocol balances: insurance wallets inside the vault are already in totalEquity (no double count).
  const v = vaults, subs = new Set((v.subvaults || []).map(s => s.toLowerCase()));
  const ins = insurance.map(i => ({ w: i.walletId.toLowerCase(), eq: num(i.accountEquity) }));
  const insUsd = ins.reduce((s, i) => s + i.eq, 0), outside = ins.filter(i => !subs.has(i.w)).reduce((s, i) => s + i.eq, 0);
  out['Protocol balances'] = [{
    protocol_aum: num(v.totalEquity) + outside, vault_tvl: num(v.totalEquity), insurance_usd: insUsd,
    insurance_outside_vault_usd: outside, insurance_wallets_in_vault: ins.filter(i => subs.has(i.w)).length,
    cap_used_pct: num(v.totalEquity) / num(v.vaultCap) * 100, insurance_vs_oi_pct: insUsd / oi * 100, oi_usd: oi, volume_24h: vol,
  }];
  return out;
}

function navSeries(period) {   // NAV = equity / shares, aligned by position (as the Dune query)
  const av = period.accountValueHistory, sh = period.sharesHistory, out = [];
  for (let i = 0; i < Math.min(av.length, sh.length); i++) {
    const shares = num(sh[i][1]); if (shares > 0) out.push({ ts: Number(av[i][0]), nav: num(av[i][1]) / shares });
  }
  return out;
}

// ---------- main ----------
async function main() {
  await mkdir(DIR, { recursive: true });
  const state = await readJson('state.json', { candlesD: {}, candlesH: {}, fees: {}, lpWindows: {}, chain: {}, recorded: {} });
  const prev = await readJson('data.json', { datasets: {} });
  const t0 = Date.now();
  const lastClosedHour = Math.floor((t0 - 900000) / HOUR) * HOUR;   // perps-metrics: hour closed 15+ min ago
  const D = {}; const errors = {};
  const put = (name, rows, source) => { D[name] = { asOf: iso(t0), source, rows }; };
  const step = async (names, source, fn) => {
    try { await fn(); }
    catch (e) {
      for (const n of [].concat(names)) {
        errors[n] = e.message;
        D[n] = prev.datasets[n] ? { ...prev.datasets[n], stale: true, error: e.message } : { asOf: null, source, rows: [], stale: true, error: e.message };
      }
      console.error('FAIL', names, e.message);
    }
  };

  // 1. Snapshots (cheap, every run)
  let T = [], vault = null, tickPages;
  await step(['Market summary', 'Markets', 'Order book', 'Volume share', '24h movers', 'OI vs cap', 'Protocol balances'],
    ['/public/market/tickers', '/market/funding-rate', '/public/market/oi-limit', '/vaults', '/public/insurance-fund'], async () => {
      tickPages = [];
      for (let cur = 0; ; cur += 100) {          // page past 100: one call caps at 100 rows
        const p = await api(`/public/market/tickers?category=Futures&limit=100&cursor=${cur}`);
        tickPages.push(p); if (p.data.length < 100) break;
      }
      const all = tickPages.flatMap(p => p.data);
      T = all.filter(x => x.status !== 'PreTrading');
      const F = (await api('/market/funding-rate?category=Futures&limit=100')).data;    // not 6-dp ticker funding
      const L = (await api('/public/market/oi-limit?limit=100')).data;
      const V = (await api('/vaults')).data;
      vault = V.find(x => x.vaultWalletId.toLowerCase() === VAULT);
      const I = (await api('/public/insurance-fund')).data;
      const b = buildFromTickers(all, F, L, vault, I);
      for (const [k, rows] of Object.entries(b)) put(k, rows, ['/public/market/tickers', ...(k === 'Market summary' ? ['/market/funding-rate'] : k === 'OI vs cap' ? ['/public/market/oi-limit'] : k === 'Protocol balances' ? ['/vaults', '/public/insurance-fund'] : [])]);
      // Record what PopDEX keeps no history of: one snapshot per market per UTC day (first run of the day).
      const today = iso(t0).slice(0, 10);
      if (!state.recorded[today]) state.recorded[today] = { at: iso(t0), markets: Object.fromEntries(all.map(x => [x.symbol, {
        oi_usd: num(x.openInterest) * num(x.markPrice), funding_rate: num(F.find(f => f.symbol === x.symbol)?.fundingRate ?? x.fundingRate),
        volume_24h_usd: num(x.turnover24h), mark_price: num(x.markPrice) }])) };
    });

  await step(['Funding'], ['/market/funding-rate'], async () => {
    const F = (await api('/market/funding-rate?category=Futures&limit=100')).data;
    put('Funding', F.map(r => ({ symbol: r.symbol, funding_bps: num(r.fundingRate) * 10000, interval_hours: num(r.fundingRateInterval),
      next_funding: iso(r.nextUpdate), min_rate_bps: num(r.minFundingRate) * 10000, max_rate_bps: num(r.maxFundingRate) * 10000 }))
      .sort((a, b) => b.funding_bps - a.funding_bps), ['/market/funding-rate']);
  });

  // 2. Candle fan-outs over every trading market. Closed bars are cached; each run fetches only the newest few.
  await step(['Protocol history', 'BTC', 'ETH', 'SOL'], ['/public/market/candles?interval=1D'], async () => {
    if (!T.length) throw new Error('tickers unavailable');
    let failed = 0;
    await pool(T.map(x => x.symbol), 4, async s => {
      const have = state.candlesD[s] || [];
      const lim = have.length ? Math.min(1000, Math.ceil((t0 - have.at(-1)[0]) / DAY) + 2) : 1000;
      try {
        const rows = (await api(`/public/market/candles?category=Futures&interval=1D&type=Market&limit=${lim}&symbol=${s}`)).data
          .map(c => [Number(c[0]), num(c[4]), num(c[6])]);   // [open ts, close, turnover USD]
        const m = new Map(have.map(r => [r[0], r])); rows.forEach(r => m.set(r[0], r));
        state.candlesD[s] = [...m.values()].sort((a, b) => a[0] - b[0]);
      } catch (e) { failed++; console.error('candles 1D', s, e.message); }
    });
    if (failed) throw new Error(`${failed} markets failed daily candles; totals would be short`);
    // Protocol history: every market ever seen stays in (a delisted market's volume still happened).
    const byDay = new Map();
    for (const [s, rows] of Object.entries(state.candlesD)) for (const [ts, , vol] of rows) {
      const d = byDay.get(ts) || { total_volume: 0, btc: 0, eth: 0, sol: 0, other: 0, live_markets: 0 };
      d.total_volume += vol; d.live_markets++;
      if (s === 'BTCUSDT') d.btc += vol; else if (s === 'ETHUSDT') d.eth += vol; else if (s === 'SOLUSDT') d.sol += vol; else d.other += vol;
      byDay.set(ts, d);
    }
    const days = [...byDay.entries()].sort((a, b) => a[0] - b[0]);
    const all = days.reduce((s, [, d]) => s + d.total_volume, 0);
    const reported = Math.max(...tickPages.map(p => Number(p.total) || 0));
    let cum = 0;
    put('Protocol history', days.map(([ts, d], i) => {
      cum += d.total_volume;
      const w = days.slice(Math.max(0, i - 6), i + 1);
      return { day: iso(ts), ...d, cumulative_volume: cum, avg_7d_volume: w.reduce((s, [, x]) => s + x.total_volume, 0) / w.length,
        markets_swept: T.length, markets_reported: reported, markets_missing: reported - tickPages.flatMap(p => p.data).length,
        volume_alltime_usd: all, markets_pretrading: tickPages.flatMap(p => p.data).filter(x => x.status === 'PreTrading').length };
    }), ['/public/market/tickers', '/public/market/candles?interval=1D (every trading market)']);
    for (const [name, s] of [['BTC', 'BTCUSDT'], ['ETH', 'ETHUSDT'], ['SOL', 'SOLUSDT']])
      put(name, (state.candlesD[s] || []).map(([ts, close, vol]) => ({ day: iso(ts), close, volume_usd: vol })), [`/public/market/candles?symbol=${s}&interval=1D`]);
  });

  await step(['Protocol volume', 'BTC hourly'], ['/public/market/candles?interval=1H'], async () => {
    if (!T.length) throw new Error('tickers unavailable');
    let failed = 0; const keepFrom = t0 - 31 * DAY;
    await pool(T.map(x => x.symbol), 4, async s => {
      const have = (state.candlesH[s] || []).filter(r => r[0] >= keepFrom);
      const lim = have.length ? Math.min(744, Math.ceil((t0 - have.at(-1)[0]) / HOUR) + 2) : 744;
      try {
        const rows = (await api(`/public/market/candles?category=Futures&interval=1H&type=Market&limit=${lim}&symbol=${s}`)).data
          .map(c => [Number(c[0]), num(c[4]), num(c[6])]);
        const m = new Map(have.map(r => [r[0], r])); rows.forEach(r => m.set(r[0], r));
        state.candlesH[s] = [...m.values()].filter(r => r[0] >= keepFrom).sort((a, b) => a[0] - b[0]);
      } catch (e) { failed++; console.error('candles 1H', s, e.message); }
    });
    if (failed) throw new Error(`${failed} markets failed hourly candles; 7d/30d would be short`);
    let v7 = 0, v30 = 0;
    for (const s of T.map(x => x.symbol)) for (const [ts, , vol] of state.candlesH[s] || []) {
      if (ts + HOUR > t0 - 7 * DAY) v7 += vol;
      if (ts + HOUR > t0 - 30 * DAY) v30 += vol;
    }
    const reported = Math.max(...tickPages.map(p => Number(p.total) || 0));
    put('Protocol volume', [{ volume_7d_usd: v7, volume_30d_usd: v30, markets_covered: T.length, markets_reported: reported,
      markets_missing: reported - tickPages.flatMap(p => p.data).length }], ['/public/market/candles?interval=1H (every trading market)']);
    put('BTC hourly', (state.candlesH.BTCUSDT || []).slice(-200).map(([ts, close, vol]) => ({ hour: iso(ts), close, volume_usd: vol })), ['/public/market/candles?symbol=BTCUSDT&interval=1H']);
  });

  // 3. BTC market detail
  await step(['BTC tape'], ['/public/market/fills'], async () => {
    const f = (await api('/public/market/fills?category=Futures&symbol=BTCUSDT&limit=100')).data;
    put('BTC tape', f.map(x => ({ filled_at: iso(x.createdAt), side: x.side, price: num(x.price), size_btc: num(x.size),
      notional_usd: num(x.price) * num(x.size), exec_id: x.execId })).sort((a, b) => b.filled_at.localeCompare(a.filled_at)), ['/public/market/fills?symbol=BTCUSDT']);
  });
  await step(['BTC funding'], ['/market/history/funding-rate'], async () => {
    // The endpoint defaults to a 7-day window (changelog 2026-10-12): ask for 30 days explicitly.
    const f = (await api(`/market/history/funding-rate?category=Futures&symbol=BTCUSDT&limit=720&startTime=${t0 - 30 * DAY}&endTime=${t0}`)).data;
    put('BTC funding', f.map(r => ({ hour: iso(r.fundingRateTimestamp), funding_bps: num(r.fundingRate) * 10000 })).sort((a, b) => a.hour.localeCompare(b.hour)), ['/market/history/funding-rate?symbol=BTCUSDT']);
  });
  await step(['Book depth'], ['/public/market/orderbook'], async () => {
    const ob = (await api('/public/market/orderbook?category=Futures&symbol=BTCUSDT&limit=200')).data;
    const lv = [...ob.asks.map(l => ['Ask', num(l[0]), num(l[1])]), ...ob.bids.map(l => ['Bid', num(l[0]), num(l[1])])];
    const mid = (Math.min(...lv.filter(l => l[0] === 'Ask').map(l => l[1])) + Math.max(...lv.filter(l => l[0] === 'Bid').map(l => l[1]))) / 2;
    const g = new Map();
    for (const [side, p, q] of lv) {
      const b = Math.round(Math.abs(p - mid) / mid * 10000); if (b > 60) continue;
      const r = g.get(b) || { bps_from_mid: b, bid_notional: null, ask_notional: null };
      const k = side === 'Bid' ? 'bid_notional' : 'ask_notional'; r[k] = (r[k] || 0) + p * q; g.set(b, r);
    }
    put('Book depth', [...g.values()].sort((a, b) => a.bps_from_mid - b.bps_from_mid), ['/public/market/orderbook?symbol=BTCUSDT']);
  });
  await step(['Fee schedule'], ['/public/fee-rate'], async () => {
    const s = (await api('/public/fee-rate?limit=100')).data.find(x => x.symbol === 'BTCUSDT');
    put('Fee schedule', s.feeRates.map(f => ({ vip: Number(f.vipLevel), maker_bps: num(f.makerFeeRate) * 10000, taker_bps: num(f.takerFeeRate) * 10000 })).sort((a, b) => a.vip - b.vip), ['/public/fee-rate']);
  });
  await step(['Market specs'], ['/config/symbols'], async () => {
    put('Market specs', (await api('/config/symbols')).data.map(t => ({ market: t.symbol, status: t.status, settles_in: t.settlementToken,
      tick_size: num(t.tickSize), lot_size: num(t.lotSize), min_notional: num(t.minNotional), max_notional: num(t.maxNotional), funding_hrs: num(t.fundingInterval) }))
      .sort((a, b) => a.market.localeCompare(b.market)), ['/config/symbols']);
  });

  // 4. Liquidity vault
  await step(['Liquidity vault', 'Vault PnL'], ['/vaults'], async () => {
    if (!vault) throw new Error('vault list unavailable');
    const v = vault;
    put('Liquidity vault', [{ vault_name: v.name, vault_type: v.vaultType, status: v.status, base_token: v.baseToken, tvl_usd: num(v.totalEquity),
      total_shares: num(v.totalShares), nav: num(v.nav), apr_pct: num(v.apr) * 100, all_time_pnl_usd: num(v.allTimePnl),
      vault_cap_usd: num(v.vaultCap), cap_used_pct: num(v.totalEquity) / num(v.vaultCap) * 100 }], ['/vaults']);
    put('Vault PnL', (v.weekPnl || []).map(p => ({ hour: iso(p[0]), pnl_usd: num(p[1]) })).sort((a, b) => a.hour.localeCompare(b.hour)), ['/vaults (weekPnl)']);
  });
  await step(['Vault depositors', 'LP concentration'], [`/vault/${VAULT}/depositors`], async () => {
    const j = await api(`/vault/${VAULT}/depositors?limit=500`);
    const eq = j.data.map(d => num(d.equity)).sort((a, b) => b - a), tot = eq.reduce((s, x) => s + x, 0);
    put('Vault depositors', [{ depositors: eq.length, depositors_reported_total: num(j.total), lps_over_1k: eq.filter(x => x >= 1000).length,
      lps_over_10k: eq.filter(x => x >= 10000).length, total_equity_usd: tot, dust_equity_usd: eq.filter(x => x < 1000).reduce((s, x) => s + x, 0) || null }], [`/vault/${VAULT}/depositors`]);
    put('LP concentration', [{ lp_count: eq.length, total_equity_usd: tot, top1_share_pct: eq[0] / tot * 100,
      top5_share_pct: eq.slice(0, 5).reduce((s, x) => s + x, 0) / tot * 100, non_top1_equity_usd: eq.slice(1).reduce((s, x) => s + x, 0) }], [`/vault/${VAULT}/depositors`]);
  });
  // One /history/portfolio call serves Vault risk (Week), Vault NAV (Month) and Vault AUM (Alltime).
  await step(['Vault risk', 'Vault NAV', 'Vault AUM', 'Vault health'], [`/vault/${VAULT}/history/portfolio`, `/vault/${VAULT}/portfolio`, `/vault/${VAULT}/overview`], async () => {
    const H = (await api(`/vault/${VAULT}/history/portfolio?limit=200`)).data;
    const per = k => H.find(p => p.period === k);
    const P = (await api(`/vault/${VAULT}/portfolio?window=7D`)).data;
    const O = (await api(`/vault/${VAULT}/overview`)).data;
    let peak = -Infinity, dd = 0; const wk = navSeries(per('Week'));
    for (const { nav } of wk) { peak = Math.max(peak, nav); dd = Math.max(dd, (peak - nav) / peak); }
    put('Vault risk', [{ pnl_7d: num(P.intervalPnl), return_7d_pct: num(P.intervalReturn) * 100, max_dd_pct: dd * 100, nav_points: wk.length,
      deposits_7d: num(P.depositsInPeriod), withdrawals_7d: num(P.withdrawalsInPeriod), net_flow_7d: num(P.depositsInPeriod) - num(P.withdrawalsInPeriod),
      vault_volume_7d: num(P.futuresVolume), imr_pct: num(O.imr) * 100, mmr_pct: num(O.mmr) * 100 }], [`/vault/${VAULT}/history/portfolio (Week)`, `/vault/${VAULT}/portfolio?window=7D`, `/vault/${VAULT}/overview`]);
    put('Vault NAV', navSeries(per('Month')).map(({ ts, nav }) => ({ day: iso(ts), nav_per_share: nav, nav_above_par_pct: (nav - 1) * 100 })), [`/vault/${VAULT}/history/portfolio (Month)`]);
    put('Vault AUM', per('Alltime').accountValueHistory.map(x => ({ day: iso(x[0]), vault_aum: num(x[1]) })).sort((a, b) => a.day.localeCompare(b.day)), [`/vault/${VAULT}/history/portfolio (Alltime)`]);
    const eq = num(O.accountEquity), mmr = num(O.mmr), imr = num(O.imr);
    put('Vault health', [{ layer: 'Vault equity', maintenance_margin: mmr * eq, committed_above_floor: Math.max(num(O.initialMargin) - mmr * eq, 0),
      available_margin: num(O.availableMargin), equity: eq, buffer_pct: (1 - mmr) * 100, imr_pct: imr * 100, mmr_pct: mmr * 100, equity_to_floor_x: eq / (mmr * eq) }], [`/vault/${VAULT}/overview`]);
  });
  await step(['Vault positions'], [`/vault/${VAULT}/positions`], async () => {
    const p = (await api(`/vault/${VAULT}/positions?limit=100`)).data;
    put('Vault positions', p.map(t => ({ symbol: t.symbol, side: t.positionSide, qty: num(t.holdQty), mark: num(t.markPrice), notional: num(t.holdQty) * num(t.markPrice),
      unpnl: num(t.unPnl), im: num(t.initialMargin), funding: num(t.fundingFee) })).sort((a, b) => Math.abs(b.notional) - Math.abs(a.notional)), [`/vault/${VAULT}/positions`]);
  });
  await step(['LP flows'], [`/vault/${VAULT}/history/funds-transfer`], async () => {
    // 30-day windows from vault creation. A window closed 2+ days ago is cached. `total` was removed from this
    // endpoint (changelog 2026-10-12), so a window returning the full 100 rows is split until it does not.
    async function pull(a, b) {
      const rows = (await api(`/vault/${VAULT}/history/funds-transfer?limit=100&startTime=${a}&endTime=${b}`)).data;
      if (rows.length < 100 || b - a < HOUR) return rows;
      const m = Math.floor((a + b) / 2); return [...await pull(a, m), ...await pull(m, b)];
    }
    for (let a = VAULT_CREATED_MS; a < t0; a += 30 * DAY) {
      const b = Math.min(a + 30 * DAY, t0);
      if (state.lpWindows[a]) continue;
      const rows = await pull(a, b);
      if (b === a + 30 * DAY && b < t0 - 2 * DAY) state.lpWindows[a] = rows; else state.lpWindowsOpen = { ...(state.lpWindowsOpen || {}), [a]: rows };
    }
    const rows = [...Object.values(state.lpWindows), ...Object.entries(state.lpWindowsOpen || {}).filter(([a]) => !state.lpWindows[a]).map(([, r]) => r)].flat();
    const seen = new Set(), byDay = new Map();
    for (const t of rows) {
      if (t.status !== 'Completed') continue;   // Failed rows moved no money
      const key = [t.createdAt, t.userWalletId, t.type, t.amount].join('|'); if (seen.has(key)) continue; seen.add(key);
      const day = iso(Math.floor(Number(t.createdAt) / DAY) * DAY), type = t.type.toLowerCase(), amt = num(t.amount);
      const d = byDay.get(day) || { day, deposits_usdt: 0, withdrawals_usdt: 0, net_usdt: 0 };
      if (type.includes('deposit')) { d.deposits_usdt += amt; d.net_usdt += amt; } else if (type.includes('withdraw')) { d.withdrawals_usdt -= amt; d.net_usdt -= amt; }
      byDay.set(day, d);
    }
    state.lpWindowsOpen = {};
    put('LP flows', [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)), [`/vault/${VAULT}/history/funds-transfer`]);
  });

  // 5. Fees and liquidations (perps-metrics). Closed days cached; the last 2 closed days are re-read every run.
  await step(['Fees and liquidations', 'Fee totals'], ['/public/perps-metrics'], async () => {
    const pm = async (a, b) => (await api(`/public/perps-metrics?startTime=${a}&endTime=${b}`)).data;
    const daysList = [];
    for (let a = LAUNCH_MS; a < lastClosedHour; a += DAY) daysList.push(a);
    const recheckFrom = lastClosedHour - 3 * DAY;
    await pool(daysList, 2, async a => {
      const b = Math.min(a + DAY, lastClosedHour), closed = b === a + DAY;
      if (closed && state.fees[a] && a < recheckFrom) return;
      const d = await pm(a, b);
      if (closed) state.fees[a] = d; else state.feesOpen = { a, d };
    });
    const rows = daysList.map(a => ({ a, d: state.fees[a] || (state.feesOpen?.a === a ? state.feesOpen.d : null) }));
    if (rows.some(r => !r.d)) throw new Error('a fee day is missing');
    let cf = 0, cr = 0, cn = 0, cl = 0;
    put('Fees and liquidations', rows.map(({ a, d }) => {
      const fees = num(d.fees), reb = num(d.supplySideRevenue), net = num(d.revenue), liq = num(d.liquidationVolume);
      cf += fees; cr += reb; cn += net; cl += liq;
      return { day: iso(a), fees, rebates_paid: -reb, net_fee_revenue: net, liquidation_volume: liq, cumulative_fees: cf, cumulative_rebates: cr,
        cumulative_net_fee_revenue: cn, cumulative_liquidations: cl, in_progress: !state.fees[a], failed_days: 0,
        maker_rebates: num(d.makerRebate), referral_rebates: num(d.referralRebate), builder_fees: num(d.builderFee), trader_rewards: num(d.traderRewards),
        net_gain: net >= 0 ? net : 0, net_loss: net < 0 ? net : 0 };
    }), ['/public/perps-metrics (one call per day, days 16:00-16:00 UTC)']);
    // 24h = last 24 closed hours; 7d / 30d = last complete UTC days (DefiLlama's convention).
    const dayEnd = Math.floor((t0 - 900000) / DAY) * DAY;
    const [h24, d7, d30] = await Promise.all([pm(lastClosedHour - DAY, lastClosedHour), pm(dayEnd - 7 * DAY, dayEnd), pm(dayEnd - 30 * DAY, dayEnd)]);
    put('Fee totals', [{ fees_alltime: cf, rebates_alltime: cr, net_fee_revenue_alltime: cn, liquidations_alltime: cl,
      fees_24h: num(h24.fees), liquidations_24h: num(h24.liquidationVolume), fees_7d: num(d7.fees), fees_30d: num(d30.fees),
      rebates_7d: num(d7.supplySideRevenue), rebates_30d: num(d30.supplySideRevenue), liquidations_7d: num(d7.liquidationVolume),
      liquidations_30d: num(d30.liquidationVolume), failed_windows: 0 }], ['/public/perps-metrics']);
  });

  // 6. On-chain: bridge custody (Exchange TVL) and depositing accounts, from public chain RPC.
  await step(['Bridge custody'], ['eth_call balanceOf (Arbitrum, Morph)', '/public/market/exchange-rates'], async () => {
    const bal = {};
    for (const [c, k] of Object.entries(CHAINS)) {
      const data = '0x70a08231' + k.bridge.slice(2).toLowerCase().padStart(64, '0');
      const dec = parseInt(await rpc(c, 'eth_call', [{ to: k.usdt, data: '0x313ce567' }, 'latest']), 16);   // decimals(), read live
      bal[c] = Number(BigInt(await rpc(c, 'eth_call', [{ to: k.usdt, data }, 'latest']))) / 10 ** dec;
    }
    const rate = num((await api('/public/market/exchange-rates')).data[0].rate);
    const custody = bal.arbitrum + bal.morph;
    put('Bridge custody', [{ day: iso(t0).slice(0, 10), arbitrum_usdt: bal.arbitrum, morph_usdt: bal.morph, custody_usdt: custody, usdt_usd: rate, tvl_usd: custody * rate }],
      ['USDT.balanceOf(bridge) on Arbitrum and Morph L2', '/public/market/exchange-rates']);
  });
  await step(['Bridge depositors'], ['eth_getLogs Deposit (Arbitrum, Morph)'], async () => {
    for (const [c, k] of Object.entries(CHAINS)) {
      const st = state.chain[c] ||= { next: null, first: {} };       // first[account] = first deposit ms
      const head = parseInt(await rpc(c, 'eth_blockNumber', []), 16) - 5;   // stay a few blocks behind the tip
      if (st.next === null) st.next = await blockAt(c, k.fromTs);
      const ranges = [];
      for (let a = st.next; a <= head; a += k.span) ranges.push([a, Math.min(a + k.span - 1, head)]);
      const logs = (await pool(ranges, 4, ([a, b]) => rpc(c, 'eth_getLogs', [{ fromBlock: hex(a), toBlock: hex(b), address: k.bridge, topics: [DEPOSIT_TOPIC] }]))).flat();
      // First new deposit block per account not seen before (an account already seen deposited earlier).
      const firstBlock = new Map();
      for (const l of logs) {
        const acct = '0x' + l.data.slice(2 + 64 + 24, 2 + 128);   // data = (amount, receiver): receiver = last 20 bytes of word 2
        const bn = parseInt(l.blockNumber, 16);
        if (!(acct in st.first) && !(firstBlock.get(acct) <= bn)) firstBlock.set(acct, bn);
      }
      // Arbitrum's official node returns blockTimestamp 0x0 as a placeholder and rate-limits block reads, so real
      // block times come from blocksRpc (publicnode), 20 per batch.
      const blocks = [...new Set(firstBlock.values())], ts = new Map();
      for (let i = 0; i < blocks.length; i += 20) {
        const batch = blocks.slice(i, i + 20).map((b, k) => ({ jsonrpc: '2.0', id: k, method: 'eth_getBlockByNumber', params: [hex(b), false] }));
        for (let attempt = 1; ; attempt++) {
          try {
            const r = await (await fetch(k.blocksRpc || k.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(batch), signal: AbortSignal.timeout(60000) })).json();
            for (const x of r) { const t = parseInt(x.result.timestamp, 16) * 1000; if (!(t > 0)) throw new Error('no timestamp'); ts.set(parseInt(x.result.number, 16), t); }
            break;
          } catch (e) { if (attempt >= 5) throw new Error(`${c} block times: ${e.message}`); await sleep(5000 * attempt); }
        }
        await sleep(300);
      }
      for (const [acct, bn] of firstBlock) st.first[acct] = ts.get(bn);
      st.next = head + 1;
    }
    const first = new Map();   // an account counts once, at its first deposit on either chain
    for (const c of Object.keys(CHAINS)) for (const [a, ts] of Object.entries(state.chain[c].first)) first.set(a, Math.min(ts, first.get(a) ?? Infinity));
    const byDay = new Map();
    for (const ts of first.values()) { const d = iso(Math.floor(ts / DAY) * DAY); byDay.set(d, (byDay.get(d) || 0) + 1); }
    let tot = 0;
    put('Bridge depositors', [...byDay.entries()].sort().map(([day, n]) => ({ day, new_accounts: n, accounts_total: (tot += n) })), ['Deposit events of the Arbitrum and Morph L2 bridge contracts']);
  });

  // 7. Recorded history (starts on the first run; PopDEX publishes no history of OI per market).
  const rec = Object.entries(state.recorded).sort();
  D['Recorded OI'] = { asOf: iso(t0), source: ['/public/market/tickers (snapshot, first run of each UTC day)'], recordedSince: rec[0]?.[0],
    rows: rec.flatMap(([day, r]) => Object.entries(r.markets).map(([symbol, m]) => ({ day, at: r.at, symbol, ...m }))) };
  // Per-market daily history for compare mode (cached candles, no extra calls).
  D['Market daily'] = { asOf: iso(t0), source: ['/public/market/candles?interval=1D'], columns: ['day_ms', 'close', 'volume_usd'], bySymbol: state.candlesD };

  await writeJson('state.json', state);
  await writeJson('data.json', { generatedAt: iso(t0), tookSeconds: Math.round((Date.now() - t0) / 1000), popdexCalls: calls, popdexWeight: weightTotal, errors, datasets: D });
  console.log(`done in ${Math.round((Date.now() - t0) / 1000)} s, ${calls} PopDEX calls, ${weightTotal} weight, ${Object.keys(errors).length} failed datasets`);
  if (Object.keys(errors).length) process.exitCode = 1;
}
main();
