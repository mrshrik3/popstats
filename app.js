// PopDEX Analytics: one spec per Dune card (same 7 sections, same order), rendered from data/data.json.
const data = await (await fetch('data/data.json', { cache: 'no-cache' })).json();
const D = data.datasets;
const $ = id => document.getElementById(id);
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

// ---------- formats ----------
const usd = (v, dp) => {
  if (v == null || Number.isNaN(v)) return 'n/a';
  const a = Math.abs(v), s = v < 0 ? '-' : '';
  const [d, u] = a >= 1e9 ? [a / 1e9, 'B'] : a >= 1e6 ? [a / 1e6, 'M'] : a >= 1e3 ? [a / 1e3, 'K'] : [a, ''];
  return `${s}$${d.toFixed(dp ?? (u ? (d >= 100 ? 1 : 2) : d >= 100 ? 0 : 2))}${u}`;
};
const usdAxis = v => usd(v, 1).replace('.0', ''); // 1.5B and 2B never collapse into two "$2B" ticks
const int = v => Math.round(v).toLocaleString('en-US');
const pct = dp => v => v.toFixed(dp) + '%';
const spct = dp => v => (v > 0 ? '+' : '') + v.toFixed(dp) + '%';
const dp = n => v => v.toFixed(n);
const price = v => v.toLocaleString('en-US', { maximumSignificantDigits: 6 });
const sym = s => String(s).replace(/USDT$/, '');
const utc = iso => new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayF = t => { const d = new Date(t); return `${d.getUTCDate()} ${M[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
const hourF = t => { const d = new Date(t); return `${d.getUTCDate()} ${M[d.getUTCMonth()]} ${String(d.getUTCHours()).padStart(2, '0')}:00 UTC`; };
const timeF = t => new Date(t).toISOString().slice(11, 19) + ' UTC';
const xFmt = { day: dayF, hour: hourF, filled_at: timeF };

// ---------- the board ----------
// counter: [label, dataset, column, format, qualifier, row]   (row -1 = last row)
// chart:   { t, d, ds, kind, x, y: [[col, label, colourVar, format, type]], fmt, full, range, rows (transform), pick (chart-only subset), cols (table) }
const top = (key, n = 20) => rows => [...rows].sort((a, b) => Math.abs(b[key]) - Math.abs(a[key])).slice(0, n);
const S = [
  { id: 'growth', h: 'Growth', lede: "From one market on 3 Jul to every market listed today. One bar per PopDEX daily candle (16:00 to 16:00 UTC). The newest bar is the day still in progress.",
    bands: [[['All-time volume', 'Protocol history', 'volume_alltime_usd', usd, 'since 3 Jul', -1], ['Exchange TVL', 'Bridge custody', 'tvl_usd', usd, 'USDT held by the two bridges'], ['Open interest', 'Market summary', 'oi_usd', usd, 'all markets']],
      [['24h volume', 'Market summary', 'volume_24h_usd', usd], ['7d volume', 'Protocol volume', 'volume_7d_usd', usd, 'rolling'], ['30d volume', 'Protocol volume', 'volume_30d_usd', usd, 'rolling'],
        ['BTC share', 'Market summary', 'btc_volume_share_pct', pct(1), 'of 24h volume'], ['Funding (hourly)', 'Market summary', 'avg_funding_hourly_pct', pct(4), r => `OI-weighted, ${r.avg_funding_apr_pct.toFixed(1)}% APR`]]],
    cards: [
      { t: 'Daily volume by asset', ds: 'Protocol history', kind: 'bar', stack: 1, x: 'day', full: 1, range: 1, fmt: usd,
        y: [['btc', 'BTC', '--c2'], ['eth', 'ETH', '--c1'], ['sol', 'SOL', '--c3'], ['other', 'Other markets', '--other']] },
      { t: 'Cumulative volume since launch', ds: 'Protocol history', kind: 'area', x: 'day', fmt: usd, y: [['cumulative_volume', 'Cumulative volume']] },
      { t: 'Daily volume vs 7d average', ds: 'Protocol history', kind: 'mix', x: 'day', range: 1, fmt: usd,
        y: [['total_volume', 'Daily volume', '--c1', , 'bar'], ['avg_7d_volume', '7d average', '--c2', , 'line']] },
      { t: 'Markets live over time', ds: 'Protocol history', kind: 'step', x: 'day', fmt: int, y: [['live_markets', 'Markets live']] },
      { t: 'Volume share', d: 'Share of 24h volume, top 8 markets', ds: 'Volume share', kind: 'hbar', x: 'market', fmt: pct(1),
        rows: rows => { const s = rows.reduce((a, r) => a + r.volume_24h_usd, 0); return rows.map(r => ({ ...r, share_pct: r.volume_24h_usd / s * 100 })); },
        y: [['share_pct', 'Share of 24h volume']], cols: [['market', 'Market', sym], ['volume_24h_usd', '24h volume', usd], ['share_pct', 'Share', pct(1)]] },
      { t: 'Depositor accounts', d: 'Wallets that deposited through the PopDEX bridges. Not the same as traders.', ds: 'Bridge depositors', kind: 'panels', x: 'day', full: 1, range: 1, fmt: int,
        y: [['accounts_total', 'Accounts, running total', '--c1', , 'line'], ['new_accounts', 'New accounts per day', '--c2', , 'bar']] },
    ] },
  { id: 'markets', h: 'Markets', lede: 'Volume, open interest, 24h movers and spreads across the listed futures.',
    cards: [
      { t: 'Compare markets', d: 'Pick up to 4 markets. Daily candles, 16:00 to 16:00 UTC.', ds: 'Market daily', kind: 'line', x: 'day', full: 1, range: 1, compare: 1, fmt: usd, y: [] },
      { t: 'Volume by market', d: '24h volume, top 20 of all markets', ds: 'Markets', kind: 'hbar', x: 'symbol', fmt: usd, pick: top('volume_24h_usd'), y: [['volume_24h_usd', '24h volume']] },
      { t: 'Open interest by market', d: 'Top 20 of all markets', ds: 'Markets', kind: 'hbar', x: 'symbol', fmt: usd, pick: top('oi_usd'), y: [['oi_usd', 'Open interest']] },
      { t: '24h movers', d: '10 biggest gainers and 10 biggest losers, % change', ds: '24h movers', kind: 'hbar', sign: 1, x: 'symbol', fmt: spct(2), ax: v => (v > 0 ? '+' : '') + v + '%',
        pick: rows => { const s = [...rows].sort((a, b) => b.change_24h_pct - a.change_24h_pct); return [...s.slice(0, 10), ...s.slice(-10)]; }, y: [['change_24h_pct', '24h change']] },
      { t: 'Spread by market', d: 'Best bid to best ask in basis points, 20 widest', ds: 'Order book', kind: 'hbar', x: 'symbol', fmt: dp(1), pick: top('spread_bps'), y: [['spread_bps', 'Spread (bps)']],
        cols: [['symbol', 'Market', sym], ['spread_bps', 'Spread (bps)', dp(1)], ['bid', 'Bid', price], ['ask', 'Ask', price], ['bid_size', 'Bid size', price], ['ask_size', 'Ask size', price]] },
      { t: 'Markets table', ds: 'Markets', kind: 'table', full: 1, search: 1,
        cols: [['symbol', 'Market', sym], ['last_price', 'Price', price], ['change_24h', '24h', v => spct(2)(v * 100), v => v >= 0 ? 'up' : 'dn'], ['volume_24h_usd', '24h volume', usd],
          ['oi_usd', 'Open interest', usd], ['funding_rate', 'Funding (bps/h)', v => (v * 1e4).toFixed(3)], ['status', 'Status']] },
      { t: 'Open interest, recorded daily', d: `PopDEX publishes no OI history. One snapshot per market each UTC day, recorded since ${D['Recorded OI'].recordedSince ? dayF(D['Recorded OI'].recordedSince) : 'the first run'}, never backfilled.`,
        ds: 'Recorded OI', kind: 'line', x: 'day', full: 1, range: 1, dots: 1, scale: false, fmt: usd, y: [['oi_usd', 'Open interest, all markets']],
        rows: rows => { const m = new Map(); for (const r of rows) { const d = m.get(r.day) || m.set(r.day, { day: r.day, oi_usd: 0, markets: 0 }).get(r.day); d.oi_usd += r.oi_usd; d.markets++; } return [...m.values()]; },
        tableRows: rows => [...rows].sort((a, b) => b.day.localeCompare(a.day) || b.oi_usd - a.oi_usd), search: 1,
        cols: [['symbol', 'Market', sym], ['day', 'Day', dayF], ['oi_usd', 'Open interest', usd], ['funding_rate', 'Funding (bps/h)', v => (v * 1e4).toFixed(3)], ['volume_24h_usd', '24h volume', usd], ['mark_price', 'Mark', price]] },
    ] },
  { id: 'quality', tab: 'Quality', h: 'Market quality', lede: 'Book depth, headroom to the OI caps, funding and the published fee schedule.',
    cards: [
      { t: 'BTC book depth', d: 'Bid and ask notional by distance from mid price (bps)', ds: 'Book depth', kind: 'cbar', x: 'bps_from_mid', xl: v => v + ' bps', fmt: usd,
        y: [['bid_notional', 'Bids', '--up'], ['ask_notional', 'Asks', '--dn']] },
      { t: 'OI vs per-account cap', d: 'Open interest as % of the per-account OI cap, top 20', ds: 'OI vs cap', kind: 'hbar', x: 'market', fmt: pct(1), pick: top('pct_of_account_cap'), y: [['pct_of_account_cap', '% of per-account cap']],
        cols: [['market', 'Market', sym], ['oi_usd', 'Open interest', usd], ['per_account_cap', 'Per-account cap', usd], ['pct_of_account_cap', '% of account cap', pct(1)], ['platform_cap', 'Platform cap', usd], ['pct_of_platform_cap', '% of platform cap', pct(2)]] },
      { t: 'Funding by market (bps/hr)', d: '20 largest rates by size', ds: 'Funding', kind: 'hbar', x: 'symbol', fmt: dp(3), pick: top('funding_bps'), y: [['funding_bps', 'Funding (bps/hr)']] },
      { t: 'BTC funding rate (bps/hr)', d: 'Hourly, last 30 days', ds: 'BTC funding', kind: 'line', x: 'hour', fmt: dp(3), tall: 1, y: [['funding_bps', 'BTC funding (bps/hr)']] },
      { t: 'Funding table', ds: 'Funding', kind: 'table', full: 1, search: 1,
        cols: [['symbol', 'Market', sym], ['funding_bps', 'Funding (bps/hr)', dp(3)], ['interval_hours', 'Interval (h)', int], ['next_funding', 'Next funding', hourF], ['min_rate_bps', 'Min (bps)', dp(0)], ['max_rate_bps', 'Max (bps)', dp(0)]] },
      { t: 'Fee schedule by VIP tier', d: 'Published schedule in bps, not collected revenue', ds: 'Fee schedule', kind: 'cbar', x: 'vip', xl: v => 'VIP ' + v, full: 1, fmt: v => v.toFixed(2) + ' bps',
        y: [['maker_bps', 'Maker', '--c1'], ['taker_bps', 'Taker', '--c2']] },
    ] },
  { id: 'fees', tab: 'Fees', h: 'Fees and liquidations', lede: 'What traders paid in fees, what PopDEX paid back as maker, referral and builder rebates and trader rewards, what is left as net revenue, and positions liquidated. Daily since launch on 3 Jul.',
    bands: [[['Fees collected', 'Fee totals', 'fees_alltime', usd, 'since 3 Jul'], ['Rebates paid', 'Fee totals', 'rebates_alltime', usd, 'since 3 Jul'],
      ['Net fee revenue', 'Fee totals', 'net_fee_revenue_alltime', usd, 'fees minus rebates, since 3 Jul'], ['Liquidated', 'Fee totals', 'liquidations_alltime', usd, 'since 3 Jul']],
      [['Fees 7d', 'Fee totals', 'fees_7d', usd, 'full UTC days'], ['Fees 30d', 'Fee totals', 'fees_30d', usd, 'full UTC days'], ['Rebates 7d', 'Fee totals', 'rebates_7d', usd, 'full UTC days'],
        ['Rebates 30d', 'Fee totals', 'rebates_30d', usd, 'full UTC days'], ['Liquidated 7d', 'Fee totals', 'liquidations_7d', usd, 'full UTC days'], ['Liquidated 30d', 'Fee totals', 'liquidations_30d', usd, 'full UTC days']]],
    cards: [
      { t: 'Daily fees and rebates', d: 'Rebates are drawn below zero', ds: 'Fees and liquidations', kind: 'bar', stack: 1, x: 'day', full: 1, range: 1, fmt: usd,
        y: [['fees', 'Fees', '--c1'], ['rebates_paid', 'Rebates paid', '--c2']] },
      { t: 'Daily liquidations', ds: 'Fees and liquidations', kind: 'bar', x: 'day', range: 1, fmt: usd, y: [['liquidation_volume', 'Liquidated', '--c4']] },
      { t: 'Cumulative fees and rebates', ds: 'Fees and liquidations', kind: 'line', x: 'day', fmt: usd,
        y: [['cumulative_fees', 'Fees', '--c1'], ['cumulative_rebates', 'Rebates', '--c2'], ['cumulative_net_fee_revenue', 'Net revenue', '--c3']] },
      { t: 'Where rebates go', ds: 'Fees and liquidations', kind: 'bar', stack: 1, x: 'day', range: 1, fmt: usd,
        y: [['maker_rebates', 'Maker rebates', '--c1'], ['referral_rebates', 'Referral rebates', '--c2'], ['builder_fees', 'Builder fees', '--c3'], ['trader_rewards', 'Trader rewards', '--c4']] },
      { t: 'Net fee revenue', d: 'Fees minus rebates, per day', ds: 'Fees and liquidations', kind: 'bar', stack: 1, x: 'day', range: 1, fmt: usd,
        y: [['net_gain', 'Net gain', '--up'], ['net_loss', 'Net loss', '--dn']] },
    ] },
  { id: 'vault', tab: 'Vault', h: 'Liquidity vault', lede: "The protocol's own market-making capital. The margin buffer and structure come first; the ratios underneath explain them.",
    bands: [[['Margin buffer', 'Vault health', 'buffer_pct', pct(1), 'above maintenance margin'], ['Vault TVL', 'Liquidity vault', 'tvl_usd', usd], ['Vault NAV', 'Liquidity vault', 'nav', dp(4), 'per share'],
      ['Vault APR', 'Liquidity vault', 'apr_pct', pct(2), 'annualised'], ['Vault PnL', 'Liquidity vault', 'all_time_pnl_usd', usd, 'all-time']],
      [['Insurance', 'Protocol balances', 'insurance_usd', usd, 'inside LP vault'], ['Insurance vs OI', 'Protocol balances', 'insurance_vs_oi_pct', pct(1), 'of open interest'],
        ['Vault cap used', 'Protocol balances', 'cap_used_pct', pct(2), 'of $1B cap'], ['7d max drawdown', 'Vault risk', 'max_dd_pct', pct(3), 'NAV peak to trough'],
        ['Top LP share', 'LP concentration', 'top1_share_pct', pct(2), 'of vault equity'], ['Vault depositors', 'Vault depositors', 'depositors', int, 'addresses']]],
    cards: [
      { t: 'Vault margin structure', d: 'Vault equity split by how much margin is used', ds: 'Vault health', kind: 'stack1', x: 'layer', fmt: usd,
        y: [['maintenance_margin', 'Maintenance margin', '--c4'], ['committed_above_floor', 'Committed above floor', '--c2'], ['available_margin', 'Available', '--c3']] },
      { t: 'Vault AUM', ds: 'Vault AUM', kind: 'area', x: 'day', fmt: usd, y: [['vault_aum', 'Vault AUM']] },
      { t: 'Vault NAV per share (% above 1.00)', ds: 'Vault NAV', kind: 'line', x: 'day', fmt: pct(2), y: [['nav_above_par_pct', 'NAV above 1.00']],
        cols: [['day', 'Day', dayF], ['nav_per_share', 'NAV per share', dp(6)], ['nav_above_par_pct', '% above 1.00', pct(3)]] },
      { t: 'Vault 7d PnL', d: 'PnL per point, last 7 days', ds: 'Vault PnL', kind: 'bar', sign: 1, x: 'hour', fmt: usd, y: [['pnl_usd', 'PnL']] },
      { t: 'LP deposits and withdrawals', d: 'Completed transfers, withdrawals drawn below zero', ds: 'LP flows', kind: 'bar', stack: 1, x: 'day', full: 1, range: 1, fmt: usd,
        y: [['deposits_usdt', 'Deposits', '--up'], ['withdrawals_usdt', 'Withdrawals', '--dn']] },
      { t: 'Vault position size by market', d: 'Notional, top 20 of all positions', ds: 'Vault positions', kind: 'hbar', x: 'symbol', full: 1, fmt: usd, pick: top('notional'), y: [['notional', 'Notional']],
        cols: [['symbol', 'Market', sym], ['side', 'Side', v => v, v => v === 'Long' ? 'up' : 'dn'], ['qty', 'Quantity', price], ['mark', 'Mark', price], ['notional', 'Notional', usd],
          ['unpnl', 'Unrealised PnL', usd, v => v >= 0 ? 'up' : 'dn'], ['im', 'Initial margin', usd], ['funding', 'Funding', usd]] },
    ] },
  { id: 'btc', tab: 'BTC', h: 'BTC and majors', lede: 'BTC is the largest single market. BTC share in Growth has the live figure.',
    cards: [
      { t: 'BTC volume and price', d: 'Daily candles, two panels on one time axis', ds: 'BTC', kind: 'panels', x: 'day', full: 1, range: 1, fmt: usd,
        y: [['close', 'Close price', '--c2', v => '$' + price(v), 'line'], ['volume_usd', 'Volume', '--c1', usd, 'bar']] },
      { t: 'ETH daily volume', ds: 'ETH', kind: 'bar', x: 'day', range: 1, fmt: usd, y: [['volume_usd', 'Volume', '--c1']], cols: [['day', 'Day', dayF], ['close', 'Close', price], ['volume_usd', 'Volume', usd]] },
      { t: 'SOL daily volume', ds: 'SOL', kind: 'bar', x: 'day', range: 1, fmt: usd, y: [['volume_usd', 'Volume', '--c3']], cols: [['day', 'Day', dayF], ['close', 'Close', price], ['volume_usd', 'Volume', usd]] },
      { t: 'BTC hourly volume', d: 'Last 200 hours', ds: 'BTC hourly', kind: 'bar', x: 'hour', fmt: usd, y: [['volume_usd', 'Volume', '--c2']], cols: [['hour', 'Hour', hourF], ['close', 'Close', price], ['volume_usd', 'Volume', usd]] },
      { t: 'BTC fill tape price', d: 'Last 100 fills', ds: 'BTC tape', kind: 'line', x: 'filled_at', fmt: v => '$' + price(v), y: [['price', 'Fill price', '--c2']] },
      { t: 'BTC fills', ds: 'BTC tape', kind: 'table', full: 1,
        cols: [['filled_at', 'Time', timeF], ['side', 'Side', v => v, v => v === 'Buy' ? 'up' : 'dn'], ['price', 'Price', price], ['size_btc', 'Size (BTC)', v => v.toFixed(4)], ['notional_usd', 'Notional', v => '$' + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })], ['exec_id', 'Exec id', v => v, () => 'mono']] },
    ] },
  { id: 'reference', h: 'Reference', lede: 'Contract specs for every listed market. Fee rates in Market quality are the published schedule, not collected revenue.',
    cards: [
      { t: 'Market specs', ds: 'Market specs', kind: 'table', full: 1, search: 1,
        cols: [['market', 'Market', sym], ['status', 'Status'], ['settles_in', 'Settles in'], ['tick_size', 'Tick size', price], ['lot_size', 'Lot size', price],
          ['min_notional', 'Min notional', v => '$' + int(v)], ['max_notional', 'Max notional', usd], ['funding_hrs', 'Funding interval (h)', int]] },
    ] },
];

// ---------- method notes (how each dataset is built; mirrors engine/fetch.mjs) ----------
const METHOD = {
  'Market summary': 'Sums over every market in /public/market/tickers. OI = openInterest × markPrice. BTC share = BTC turnover24h ÷ all turnover24h. Funding = each market\'s rate from /market/funding-rate weighted by its OI; APR = that × 24 × 365.',
  'Markets': 'One row per market from /public/market/tickers: lastPrice, price24hPcnt, turnover24h, openInterest × markPrice, fundingRate, status.',
  'Order book': 'Best bid and best ask from /public/market/tickers. Spread (bps) = (ask − bid) ÷ mark price × 10,000.',
  'Volume share': 'The 8 markets with the most turnover24h; every other market summed as Other.',
  '24h movers': 'price24hPcnt × 100 for every market.',
  'OI vs cap': 'Each market\'s OI divided by totalNotionalValue (platform cap) and by notionalValue (per-account cap) from /public/market/oi-limit.',
  'Protocol balances': 'Insurance = equity of the /public/insurance-fund wallets; wallets that are vault subvaults are not counted twice. Cap used = vault totalEquity ÷ vaultCap. Insurance vs OI = insurance ÷ total OI.',
  'Funding': '/market/funding-rate for every market. Rates × 10,000 = bps.',
  'Protocol history': 'Daily candles (16:00 to 16:00 UTC) for every trading market, turnover summed per day. Closed days are cached and a delisted market\'s past volume stays in. 7d average = mean of the last 7 daily totals. All-time = sum of every daily total.',
  'BTC': 'BTCUSDT daily candles: close and turnover.', 'ETH': 'ETHUSDT daily candles: close and turnover.', 'SOL': 'SOLUSDT daily candles: close and turnover.',
  'Protocol volume': 'Hourly candles for every trading market, turnover summed over the last 7 × 24 and 30 × 24 hours (rolling).',
  'BTC hourly': 'The last 200 hourly BTCUSDT candles.',
  'BTC tape': 'The last 100 BTCUSDT fills. Notional = price × size.',
  'BTC funding': 'BTCUSDT funding history with startTime set 30 days back (the endpoint returns 7 days by default). Rate × 10,000 = bps.',
  'Book depth': 'BTCUSDT order book, 200 levels a side. Each level\'s price × size is grouped by its distance from mid, rounded to whole bps, up to 60 bps.',
  'Fee schedule': 'BTCUSDT maker and taker rates per VIP level from /public/fee-rate. Rate × 10,000 = bps. A schedule, not income.',
  'Market specs': 'Every listed market in /config/symbols.',
  'Liquidity vault': 'The PopDEX Liquidity Vault in /vaults: totalEquity, nav, apr, allTimePnl, vaultCap.',
  'Vault PnL': 'The vault\'s weekPnl series in /vaults.',
  'Vault depositors': 'Every address in /vault/…/depositors and its equity.',
  'LP concentration': 'Largest depositor\'s equity ÷ total depositor equity, from /vault/…/depositors.',
  'Vault risk': '7d max drawdown = largest fall from a running peak of NAV (account value ÷ shares) in the Week series of /vault/…/history/portfolio.',
  'Vault NAV': 'NAV = account value ÷ shares, Month series of /vault/…/history/portfolio. % above 1.00 = (NAV − 1) × 100.',
  'Vault AUM': 'Account value, Alltime series of /vault/…/history/portfolio.',
  'Vault health': 'From /vault/…/overview. Maintenance margin = mmr × equity. Committed above floor = initialMargin − maintenance margin. Available = availableMargin. Margin buffer = (1 − mmr) × 100.',
  'Vault positions': '/vault/…/positions. Notional = holdQty × markPrice.',
  'LP flows': '/vault/…/history/funds-transfer read in 30-day windows since the vault was created; a window that returns 100 rows is split. Completed transfers only, grouped by UTC day.',
  'Fees and liquidations': 'One /public/perps-metrics call per day (16:00 to 16:00 UTC). Fees = fees; rebates = supplySideRevenue; net = revenue; liquidated = liquidationVolume. The rebate split is makerRebate, referralRebate, builderFee and traderRewards.',
  'Fee totals': 'All-time = sum of the daily rows. 7d and 30d = one /public/perps-metrics call over the last 7 or 30 complete UTC days, as DefiLlama counts them.',
  'Bridge custody': 'USDT.balanceOf(bridge) read on Arbitrum and Morph L2 through public RPC, times PopDEX\'s USDT rate from /public/market/exchange-rates.',
  'Bridge depositors': 'Deposit events of both bridge contracts (eth_getLogs over public RPC). An account counts once, on the UTC day of its first deposit on either chain.',
  'Recorded OI': 'A snapshot of every market\'s OI (openInterest × markPrice), funding, 24h turnover and mark price, taken on the first refresh of each UTC day. Starts on the first recording; never backfilled.',
  'Market daily': 'Daily candles of every market (close and turnover), the same cached candles behind Protocol history. Index = close ÷ the first close in the chosen range × 100.',
};

// ---------- page ----------
$('logo').innerHTML = await (await fetch('assets/logo.svg')).text();
$('asof').textContent = utc(data.generatedAt);
$('toc').innerHTML = S.map(s => `<a href="#${s.id}" title="${s.h}">${s.tab || s.h}</a>`).join('');
const slug = t => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const srcHtml = d => `<span class="src">Source ${[].concat(d.source).map(s => `<code title="${s}">${s.replace(/0x([0-9a-f]{4})[0-9a-f]{32}([0-9a-f]{4})/i, '0x$1…$2').replace(/\s*\(.*\)$/, '')}</code>`).join('')}</span><span>As of ${utc(d.asOf)}</span>`;
const staleHtml = d => d?.stale ? `<span class="stale" title="${d.error || ''}">Stale</span>` : '';

const counter = ([l, ds, col, f, q, at]) => {
  const rows = D[ds]?.rows || [], r = at === -1 ? rows.at(-1) : rows[0];
  const v = r?.[col];
  return `<div><div class="l">${l}${staleHtml(D[ds])}</div><div class="v" title="${ds}: ${col}">${v == null ? 'n/a' : f(v)}</div>${q ? `<div class="q">${typeof q === 'function' ? q(r) : q}</div>` : ''}</div>`;
};

$('sections').innerHTML = S.map(s => `<section id="${s.id}"><h2>${s.h}</h2><p class="lede">${s.lede}</p>
  ${(s.bands || []).map((b, i) => `<div class="band${i ? ' sm' : ''}${b.length > 4 ? ' many' : ''}" style="grid-template-columns:repeat(${b.length},1fr)">${b.map(counter).join('')}</div>`).join('')}
  <div class="grid">${s.cards.map(c => {
    const id = slug(c.t), tbl = c.kind === 'table';
    return `<article class="card${c.full ? ' full' : ''}${tbl ? ' tbl' : ''}" id="${id}">
      <h3>${c.t}${staleHtml(D[c.ds])}</h3>${c.d ? `<div class="d">${c.d}</div>` : ''}
      <div class="bar">${tbl ? '' : '<div class="seg" data-v><button class="on">Chart</button><button>Table</button></div>'}
        ${c.compare ? '<div class="dd" data-pick><button class="ddb"><span></span><i class="car d"></i></button><div class="ddp"><input class="search" placeholder="Search market"><div class="ddl"></div></div></div><div class="seg" data-metric><button class="on" data-m="volume">Volume</button><button data-m="index">Price, indexed to 100</button></div>' : ''}<span class="sp"></span>
        ${c.search ? '<input class="search" placeholder="Search market" data-q>' : ''}
        ${c.range ? '<div class="seg" data-r><button data-d="30">30D</button><button data-d="90">90D</button><button data-d="0" class="on">All</button></div>' : ''}</div>
      ${tbl ? '' : `<div class="chart${c.tall || c.kind === 'hbar' ? ' tall' : ''}"></div>`}<div class="tv"></div>${c.compare ? '<div class="cmp"></div>' : ''}
      <div class="ft">${srcHtml(D[c.ds])}<span class="sp"></span><a data-m>Method</a><a data-csv>CSV</a><a data-json>JSON</a>${tbl ? '' : '<a data-png>PNG</a>'}<a data-link>Link</a></div>
      <div class="method" hidden>${METHOD[c.ds] || ''}<br><span>Fields: <code>${Object.keys(D[c.ds].rows?.[0] || {}).concat(D[c.ds].columns || []).join(', ')}</code></span></div></article>`;
  }).join('')}</div></section>`).join('');

// ---------- charts ----------
const isTime = x => x in xFmt;
const valOf = p => Array.isArray(p.value) ? p.value[1] : p.value;
const axisStyle = () => ({ axisLine: { show: false }, axisTick: { show: false }, axisLabel: { color: css('--muted'), fontFamily: 'PopdexSans', fontSize: 12, hideOverlap: true }, splitLine: { lineStyle: { color: css('--grid') } } });
const tip = (c, head) => ({
  trigger: 'axis', axisPointer: { type: c.kind === 'hbar' || c.kind === 'cbar' ? 'shadow' : 'line', lineStyle: { color: css('--muted') }, shadowStyle: { color: css('--grid'), opacity: .6 } },
  backgroundColor: css('--card'), borderColor: css('--line'), textStyle: { color: css('--ink'), fontFamily: 'PopdexSans', fontSize: 13 }, confine: true,
  formatter: ps => { ps = [].concat(ps).filter(p => valOf(p) != null); if (!ps.length) return '';
    return `<b>${head(ps[0])}</b><br>` + ps.map(p => `${p.marker}${p.seriesName}<b style="float:right;margin-left:18px">${(c.y[p.seriesIndex]?.[3] || c.fmt)(valOf(p))}</b>`).join('<br>'); },
});
const legend = c => c.y.length > 1 ? { top: 0, left: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: css('--ink'), fontFamily: 'PopdexSans', fontSize: 13 } } : undefined;
const colour = (c, i) => css(c.y[i][2] || '--c1');
const signColour = p => valOf(p) >= 0 ? css('--up') : css('--dn');
const yAxisFor = (f, extra = {}) => ({ type: 'value', ...axisStyle(), axisLabel: { ...axisStyle().axisLabel, formatter: f === usd ? usdAxis : f }, ...extra });

function option(c, rows) {
  const base = { animationDuration: 250, useUTC: true, legend: legend(c), textStyle: { fontFamily: 'PopdexSans' } };
  const top = c.y.length > 1 ? 36 : 10;
  if (c.kind === 'hbar') {
    return { ...base, grid: { left: 4, right: c.sign ? 24 : 64, top, bottom: 4, containLabel: true }, tooltip: tip(c, p => p.name),
      xAxis: yAxisFor(c.ax || c.fmt), yAxis: { type: 'category', inverse: true, data: rows.map(r => sym(r[c.x])), ...axisStyle(), splitLine: { show: false }, axisLabel: { ...axisStyle().axisLabel, color: css('--ink'), interval: 0 } },
      series: c.y.map(([k, l], i) => ({ name: l, type: 'bar', data: rows.map(r => r[k]), barMaxWidth: 16, itemStyle: { color: c.sign ? signColour : colour(c, i), borderRadius: 3 },
        label: c.sign ? undefined : { show: true, position: 'right', color: css('--muted'), fontFamily: 'PopdexSans', fontSize: 12, formatter: p => c.fmt(p.value) } })) };
  }
  if (c.kind === 'cbar' || c.kind === 'stack1') {
    const horiz = c.kind === 'stack1', cat = { type: 'category', data: rows.map(r => c.xl ? c.xl(r[c.x]) : r[c.x]), ...axisStyle(), splitLine: { show: false } };
    return { ...base, grid: { left: 12, right: 24, top, bottom: 4, containLabel: true }, tooltip: tip(c, p => p.name),
      xAxis: horiz ? yAxisFor(c.fmt) : cat, yAxis: horiz ? { ...cat, axisLabel: { show: false } } : yAxisFor(c.fmt),
      series: c.y.map(([k, l], i) => ({ name: l, type: 'bar', stack: horiz ? 's' : undefined, data: rows.map(r => r[k]), barMaxWidth: horiz ? 90 : 28,
        itemStyle: { color: colour(c, i), borderColor: css('--card'), borderWidth: horiz ? 2 : 0, borderRadius: horiz ? 0 : [3, 3, 0, 0] },
        label: horiz ? { show: true, color: '#fff', fontFamily: 'PopdexSans', fontWeight: 700, formatter: p => p.value / c.y.reduce((a, [k]) => a + rows[0][k], 0) > .1 ? c.fmt(p.value) : '' } : undefined })) };
  }
  const head = p => xFmt[c.x](p.value[0]);
  const xAx = (gi = 0, show = true) => ({ type: 'time', gridIndex: gi, minInterval: c.x === 'day' ? 864e5 : undefined, ...axisStyle(), splitLine: { show: false }, axisLabel: { ...axisStyle().axisLabel, show } });
  const series = (k, l, i, type, extra = {}) => {
    const s = { name: l, type, data: rows.map(r => [Date.parse(r[c.x]), r[k]]), ...extra };
    if (type === 'bar') Object.assign(s, { stack: c.stack ? 's' : undefined, barMaxWidth: 18, itemStyle: { color: c.sign ? signColour : colour(c, i), borderRadius: c.stack ? 0 : 2 } });
    else Object.assign(s, { showSymbol: !!c.dots || rows.length < 3, symbolSize: 8, step: c.kind === 'step' ? 'end' : undefined, lineStyle: { width: 2, color: colour(c, i) }, itemStyle: { color: colour(c, i) },
      areaStyle: c.kind === 'area' ? { color: colour(c, i), opacity: .12 } : undefined });
    return s;
  };
  if (c.kind === 'panels') {
    return { ...base, axisPointer: { link: [{ xAxisIndex: 'all' }] }, tooltip: tip(c, head),
      grid: [{ left: 8, right: 16, top: 40, height: '42%', containLabel: true }, { left: 8, right: 16, bottom: 4, height: '32%', containLabel: true }],
      xAxis: [xAx(0, false), xAx(1)], yAxis: c.y.map((y, i) => yAxisFor(y[3] === undefined ? c.fmt : (y[3] === usd ? usd : y[3]), { gridIndex: i, scale: y[4] === 'line', splitNumber: 3 })),
      series: c.y.map(([k, l, , , t], i) => series(k, l, i, t, { xAxisIndex: i, yAxisIndex: i })) };
  }
  const type = c.kind === 'bar' ? 'bar' : 'line';
  return { ...base, grid: { left: 8, right: 16, top, bottom: 4, containLabel: true }, tooltip: tip(c, head), xAxis: xAx(),
    yAxis: yAxisFor(c.fmt, { scale: c.scale ?? (type === 'line' && c.kind !== 'area' && c.kind !== 'step' && !/cumulative|fees/i.test(c.t)) }),
    series: c.y.map(([k, l, , , t], i) => series(k, l, i, c.kind === 'mix' ? t : type)) };
}

// ---------- tables ----------
function table(el, cols, rows, st, q = '') {
  const shown = rows.filter(r => !q || String(r[cols[0][0]]).toLowerCase().includes(q.toLowerCase()));
  if (st.k) shown.sort((a, b) => (a[st.k] > b[st.k] ? 1 : a[st.k] < b[st.k] ? -1 : 0) * st.dir);
  el.innerHTML = `<table><thead><tr>${cols.map(([k, l], i) => `<th data-k="${k}" class="${i ? 'n' : ''}">${l}${st.k === k ? `<i class="car ${st.dir < 0 ? 'd' : 'u'}"></i>` : ''}</th>`).join('')}</tr></thead>
    <tbody>${shown.map(r => `<tr>${cols.map(([k, , f = v => v, cl], i) => `<td class="${i ? 'n' : 'b'} ${cl && r[k] != null ? cl(r[k]) : ''}">${r[k] == null ? '' : f(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  el.querySelectorAll('th').forEach(th => th.onclick = () => { st.dir = st.k === th.dataset.k ? -st.dir : -1; st.k = th.dataset.k; table(el, cols, rows, st, q); });
}

const download = (name, body, type) => Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([body], { type })), download: name }).click();
const toCsv = rows => { const cols = Object.keys(rows[0] || {}); return [cols.join(','), ...rows.map(r => cols.map(c => JSON.stringify(r[c] ?? '')).join(','))].join('\n'); };

// ---------- wire every card ----------
const drawn = new Set();
const markets = new Map(D['Markets'].rows.map(r => [r.symbol, r]));
const flash = (a, t) => { const o = a.textContent; a.textContent = t; setTimeout(() => a.textContent = o, 1400); };

function compare(c, card) {   // dynamic series: picked markets, volume or price indexed to 100
  const picks = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']; let metric = 'volume';
  const bySym = D['Market daily'].bySymbol;
  const list = [...markets.keys()].filter(s => bySym[s]?.length);
  const dd = card.querySelector('[data-pick]'), lbl = dd.querySelector('.ddb span'), q = dd.querySelector('input'), ul = dd.querySelector('.ddl');
  const drawList = () => {
    lbl.textContent = picks.map(sym).join(', ') || 'Pick markets';
    ul.innerHTML = list.filter(s => s.toLowerCase().includes(q.value.toLowerCase())).map(s => `<div class="ddi${picks.includes(s) ? ' on' : ''}${!picks.includes(s) && picks.length >= 4 ? ' off' : ''}" data-s="${s}"><i></i><b>${sym(s)}</b><span>${usd(markets.get(s).volume_24h_usd)}</span></div>`).join('');
  };
  dd.querySelector('.ddb').onclick = e => { e.stopPropagation(); dd.classList.toggle('open'); if (dd.classList.contains('open')) q.focus(); };
  dd.querySelector('.ddp').onclick = e => e.stopPropagation();
  document.addEventListener('click', () => dd.classList.remove('open'));
  q.oninput = drawList;
  ul.onclick = e => { const it = e.target.closest('.ddi'); if (!it || it.classList.contains('off')) return; const s = it.dataset.s, i = picks.indexOf(s);
    if (i >= 0) { if (picks.length > 1) picks.splice(i, 1); } else picks.push(s); drawList(); c.draw(); };
  card.querySelector('[data-metric]').onclick = e => { const b = e.target.closest('button'); if (!b) return; metric = b.dataset.m;
    b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); c.draw(); };
  c.dyn = () => {
    const fixed = { BTCUSDT: '--c2', ETHUSDT: '--c1', SOLUSDT: '--c3' }, free = ['--c1', '--c2', '--c3', '--c4'].filter(v => !picks.some(p => fixed[p] === v));
    c.y = picks.map(s => [s, sym(s), fixed[s] || free.shift()]); c.fmt = metric === 'volume' ? usd : dp(1); c.scale = metric === 'index';
    const m = new Map();
    for (const s of picks) for (const [t, close, vol] of bySym[s] || []) (m.get(t) || m.set(t, { day: new Date(t).toISOString() }).get(t))[s] = metric === 'volume' ? vol : close;
    return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
  };
  c.post = rows => { if (metric !== 'index') return rows; const base = {};
    return rows.map(r => { const o = { day: r.day }; for (const s of picks) if (r[s] != null) o[s] = r[s] / (base[s] ??= r[s]) * 100; return o; }); };
  c.after = () => card.querySelector('.cmp').innerHTML = picks.map((s, i) => { const r = markets.get(s);
    return `<div><div class="l"><i style="background:var(${c.y[i][2]})"></i>${sym(s)}</div><b>$${price(r.last_price)}</b><span class="${r.change_24h >= 0 ? 'up' : 'dn'}">${spct(2)(r.change_24h * 100)}</span>
      <dl><dt>24h volume</dt><dd>${usd(r.volume_24h_usd)}</dd><dt>Open interest</dt><dd>${usd(r.oi_usd)}</dd><dt>Funding</dt><dd>${(r.funding_rate * 1e4).toFixed(3)} bps/h</dd></dl></div>`; }).join('');
  drawList();
}

S.flatMap(s => s.cards).forEach(c => {
  const card = $(slug(c.t)), el = card.querySelector('.chart'), tv = card.querySelector('.tv'), d = D[c.ds];
  if (c.compare) compare(c, card);
  const src = () => c.dyn ? c.dyn() : c.rows ? c.rows(d.rows) : d.rows;
  c.win = { days: 0, from: null, to: null };
  const rows = () => { const all = src(); if (!isTime(c.x) || !all.length) return all; const w = c.win, t = r => Date.parse(r[c.x]);
    if (w.from != null || w.to != null) return all.filter(r => (w.from == null || t(r) >= w.from) && (w.to == null || t(r) < w.to + 864e5));
    if (!w.days) return all; const end = t(all.at(-1)); return all.filter(r => t(r) > end - w.days * 864e5); };
  const view = () => c.post ? c.post(rows()) : rows();
  const cols = () => c.cols || [[c.x, isTime(c.x) ? (c.x === 'day' ? 'Day' : 'Time') : 'Market', isTime(c.x) ? xFmt[c.x] : (c.xl || sym)], ...c.y.map(([k, l, , f]) => [k, l, f || c.fmt])];
  const st = {};
  const tableRows = () => c.tableRows ? c.tableRows(d.rows) : isTime(c.x) ? [...view()].reverse() : src();
  const drawTable = () => table(tv, cols(), tableRows(), st, card.querySelector('[data-q]')?.value);
  c.opt = () => option(c, c.pick ? c.pick(view()) : view());
  c.draw = () => { if (el) (echarts.getInstanceByDom(el) || echarts.init(el, null, { renderer: 'svg' })).setOption(c.opt(), true); drawTable(); c.after?.(); };
  c.pills = days => card.querySelectorAll('[data-r] button').forEach(x => x.classList.toggle('on', days != null && +x.dataset.d === days));
  if (el) new ResizeObserver(() => echarts.getInstanceByDom(el)?.resize()).observe(el);
  card.querySelector('[data-v]')?.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return;
    b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); card.classList.toggle('t', b.textContent === 'Table'); });
  card.querySelector('[data-r]')?.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return;
    c.win = { days: +b.dataset.d, from: null, to: null }; c.pills(+b.dataset.d); c.draw(); });
  card.querySelector('[data-q]')?.addEventListener('input', drawTable);
  const rowsForFile = () => d.rows || view();
  card.querySelector('[data-csv]').onclick = () => download(`popdex-${slug(c.t)}.csv`, toCsv(rowsForFile()), 'text/csv');
  card.querySelector('[data-json]').onclick = () => download(`popdex-${slug(c.t)}.json`, JSON.stringify(d.rows ? d : { asOf: d.asOf, source: d.source, rows: view() }, null, 1), 'application/json');
  card.querySelector('[data-m]').onclick = () => { const m = card.querySelector('.method'); m.hidden = !m.hidden; };
  card.querySelector('[data-link]').onclick = e => { const u = location.origin + location.pathname + '#' + card.id;
    navigator.clipboard.writeText(u).then(() => flash(e.target, 'Copied'), () => { location.hash = card.id; }); };
  card.querySelector('[data-png]')?.addEventListener('click', () => png(c, card));
  card._c = c;
});

// PNG for posts: a 1200 x 675 canvas copy of the chart with its title, source and time.
function png(c, card) {
  const box = Object.assign(document.createElement('div'), { style: 'position:fixed;left:-9999px;top:0;width:1200px;height:675px' });
  document.body.append(box);
  const ch = echarts.init(box, null, { renderer: 'canvas', devicePixelRatio: 2 }), o = c.opt(), shift = 78;
  for (const g of [].concat(o.grid)) if (g.top != null) g.top = (typeof g.top === 'number' ? g.top : 0) + shift;
  if (!Array.isArray(o.grid)) o.grid.bottom = 40; else o.grid[1].bottom = 40;
  if (o.legend) o.legend = { ...o.legend, top: 64, left: 24 };
  o.grid = [].concat(o.grid).map(g => ({ ...g, left: 24, right: 32 })); if (o.grid.length === 1) o.grid = o.grid[0];
  o.animation = false;
  o.title = { text: c.t, left: 24, top: 18, textStyle: { color: css('--ink'), fontFamily: 'PopdexSans', fontSize: 26, fontWeight: 800 } };
  o.graphic = [{ type: 'text', right: 32, bottom: 12, style: { text: `PopDEX Analytics · ${[].concat(D[c.ds].source)[0].replace(/\s*\(.*\)$/, '')} · ${utc(D[c.ds].asOf)}`, fill: css('--muted'), font: '13px PopdexSans' } }];
  ch.setOption(o);
  const url = ch.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: css('--card') });
  ch.dispose(); box.remove();
  Object.assign(document.createElement('a'), { href: url, download: `popdex-${slug(c.t)}.png` }).click();
}

// Global date range: sets every daily card at once; a card's own pills still override it.
const dayCards = S.flatMap(s => s.cards).filter(c => c.range);
const applyRange = win => { dayCards.forEach(c => { c.win = { ...win }; c.pills(win.from == null && win.to == null ? win.days : null); }); drawn.forEach(el => el._c.range && el._c.draw()); };
const gr = $('grange'), gf = $('gfrom'), gt = $('gto');
const days0 = D['Protocol history'].rows[0].day.slice(0, 10), days1 = D['Protocol history'].rows.at(-1).day.slice(0, 10);
gf.min = gt.min = days0; gf.max = gt.max = days1;
gr.onclick = e => { const b = e.target.closest('button'); if (!b) return; gr.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); gf.value = gt.value = ''; applyRange({ days: +b.dataset.d, from: null, to: null }); };
const onDates = () => { gr.querySelectorAll('button').forEach(x => x.classList.remove('on'));
  applyRange({ days: 0, from: gf.value ? Date.parse(gf.value) : null, to: gt.value ? Date.parse(gt.value) : null }); };
gf.onchange = gt.onchange = onDates;

// Draw a card only when it comes near the screen; redraw drawn cards on theme change.
const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting && !drawn.has(e.target)) { drawn.add(e.target); e.target._c.draw(); } }), { rootMargin: '600px' });
document.querySelectorAll('.card').forEach(c => io.observe(c));

const setThemeLabel = () => $('theme').textContent = document.documentElement.dataset.theme === 'dark' ? 'Light' : 'Dark';
setThemeLabel();
$('theme').onclick = () => { const r = document.documentElement; r.dataset.theme = localStorage.theme = r.dataset.theme === 'dark' ? 'light' : 'dark'; setThemeLabel(); drawn.forEach(c => c._c.draw()); };

// Section tabs follow the scroll.
const links = [...document.querySelectorAll('.toc a')];
const spy = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) links.forEach(a => a.classList.toggle('on', a.hash === '#' + e.target.id)); }), { rootMargin: '-45% 0px -50% 0px' });
document.querySelectorAll('section').forEach(s => spy.observe(s));

// Refresh: asks the site's /api/refresh to start the data run (shared 10-minute cooldown), then waits for new data.
const fresh = $('fresh'), btn = $('refresh');
const say = html => { fresh.innerHTML = html; fresh.classList.add('msg'); };
async function waitForNewData() {
  for (let i = 0; i < 40; i++) {           // up to 20 minutes
    await new Promise(r => setTimeout(r, 30000));
    const g = (await (await fetch('data/data.json', { cache: 'no-store' })).json()).generatedAt;
    if (g !== data.generatedAt) { say(`New data from ${utc(g)}. <a href="" onclick="location.reload();return false">Reload</a>`); return; }
  }
  say('The refresh is taking longer than usual. Try reloading in a few minutes.');
}
btn.onclick = async () => {
  btn.disabled = true;
  try {
    const r = await fetch('api/refresh', { method: 'POST' });
    const j = r.headers.get('content-type')?.includes('json') ? await r.json() : {};
    if (r.status === 202) { say('Refresh started. New data in about 3 minutes; this page will tell you.'); return waitForNewData(); }
    if (r.status === 409) { say('A refresh is already running. This page will tell you when the data is new.'); return waitForNewData(); }
    if (r.status === 429) say(`Refreshed less than 10 minutes ago. Next refresh possible in ${Math.ceil(j.retryInSeconds / 60)} min.`);
    else if (r.status === 404 || r.status === 501) say('Refresh works on the live site only.');
    else say('Refresh is unavailable right now. Data still refreshes daily at 08:00 UTC.');
  } catch { say('Refresh is unavailable right now. Data still refreshes daily at 08:00 UTC.'); }
  btn.disabled = false;
};
