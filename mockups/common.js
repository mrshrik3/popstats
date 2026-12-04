// Shared by both mockups: real data from ../data/data.json, formatting, the two charts, the markets table.
export const data = await (await fetch('../data/data.json')).json();
export const D = data.datasets;

export const usd = (v, dp) => {
  if (v == null || Number.isNaN(v)) return 'n/a';
  const a = Math.abs(v), s = v < 0 ? '-' : '';
  const [d, u] = a >= 1e9 ? [a / 1e9, 'B'] : a >= 1e6 ? [a / 1e6, 'M'] : a >= 1e3 ? [a / 1e3, 'K'] : [a, ''];
  return `${s}$${d.toFixed(dp ?? (d >= 100 ? 1 : 2))}${u}`;
};
// Axis ticks: one decimal, trailing .0 dropped, so $1.5B and $2B never collapse into two "$2B" ticks.
export const usdAxis = v => usd(v, 1).replace('.0', '');
export const num = v => v.toLocaleString('en-US');
export const pct = (v, dp = 2) => `${v >= 0 ? '+' : ''}${v.toFixed(dp)}%`;
export const utc = iso => new Date(iso).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
export const day = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('Sept', 'Sep');

// The headline figures, each from one dataset (no derived guesses).
const ms = D['Market summary'].rows[0], pv = D['Protocol volume'].rows[0], ph = D['Protocol history'].rows;
const ft = D['Fee totals'].rows[0], bc = D['Bridge custody'].rows[0], lv = D['Liquidity vault'].rows[0];
const dep = D['Bridge depositors'].rows;
export const K = {
  alltime: ph.at(-1).volume_alltime_usd, v24: ms.volume_24h_usd, v7: pv.volume_7d_usd, v30: pv.volume_30d_usd,
  tvl: bc.tvl_usd, oi: ms.oi_usd, btcShare: ms.btc_volume_share_pct, fundingApr: ms.avg_funding_apr_pct,
  markets: ms.markets, vaultTvl: lv.tvl_usd, vaultApr: lv.apr_pct, fees: ft.fees_alltime, net: ft.net_fee_revenue_alltime,
  liq: ft.liquidations_alltime, accounts: dep.at(-1).accounts_total, accounts7d: dep.filter(r => r.day >= new Date(Date.parse(dep.at(-1).day) - 6 * 864e5).toISOString()).reduce((a, r) => a + r.new_accounts, 0),
};

export const theme = () => document.documentElement.dataset.theme;
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

const axis = () => ({
  axisLine: { show: false }, axisTick: { show: false },
  axisLabel: { color: css('--muted'), fontFamily: 'PopdexSans', fontSize: 12 },
  splitLine: { lineStyle: { color: css('--grid') } },
});
const tooltip = fmt => ({
  trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: css('--muted') } },
  backgroundColor: css('--card'), borderColor: css('--line'), textStyle: { color: css('--ink'), fontFamily: 'PopdexSans' },
  valueFormatter: fmt,
});

// Daily volume stacked by asset. Bars are PopDEX daily candles (16:00 to 16:00 UTC), labelled by open date.
export function volumeChart(el, days) {
  const rows = days ? ph.slice(-days) : ph;
  const c = echarts.getInstanceByDom(el) || echarts.init(el, null, { renderer: 'svg' });
  const s = (name, key, color) => ({ name, type: 'bar', stack: 'v', data: rows.map(r => r[key]), itemStyle: { color, borderColor: css('--card'), borderWidth: rows.length > 60 ? 0 : 1 }, barCategoryGap: '18%' });
  c.setOption({
    animationDuration: 200, grid: { left: 8, right: 8, top: 36, bottom: 4, containLabel: true },
    legend: { top: 0, left: 0, icon: 'roundRect', itemWidth: 10, itemHeight: 10, textStyle: { color: css('--ink'), fontFamily: 'PopdexSans', fontSize: 13 } },
    tooltip: tooltip(v => usd(v)),
    xAxis: { type: 'category', data: rows.map(r => day(r.day)), ...axis(), splitLine: { show: false } },
    yAxis: { type: 'value', ...axis(), axisLabel: { ...axis().axisLabel, formatter: usdAxis } },
    series: [s('BTC', 'btc', css('--btc')), s('ETH', 'eth', css('--eth')), s('SOL', 'sol', css('--sol')), s('Other', 'other', css('--other'))],
  }, true);
  return c;
}

export function lineChart(el, rows, key, label, fmt = usd) {
  const c = echarts.getInstanceByDom(el) || echarts.init(el, null, { renderer: 'svg' });
  c.setOption({
    animationDuration: 200, grid: { left: 8, right: 26, top: 12, bottom: 4, containLabel: true },
    tooltip: tooltip(v => fmt(v)),
    xAxis: { type: 'category', data: rows.map(r => day(r.day)), ...axis(), splitLine: { show: false }, boundaryGap: false },
    yAxis: { type: 'value', scale: true, ...axis(), axisLabel: { ...axis().axisLabel, formatter: fmt === usd ? usdAxis : fmt } },
    series: [{ name: label, type: 'line', data: rows.map(r => r[key]), showSymbol: false, lineStyle: { width: 2, color: css('--eth') }, itemStyle: { color: css('--eth') } }],
  }, true);
  return c;
}

export function csv(name, rows) {
  const cols = Object.keys(rows[0]);
  const body = [cols.join(','), ...rows.map(r => cols.map(c => JSON.stringify(r[c] ?? '')).join(','))].join('\n');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([body], { type: 'text/csv' })), download: name + '.csv' });
  a.click();
}

// Markets table: sortable headers, search. Tabular numerals; numbers right-aligned.
export function marketsTable(el, { limit = 12, search = '' } = {}) {
  const cols = [['symbol', 'Market', v => v.replace(/USDT$/, '')], ['last_price', 'Price', v => v.toLocaleString('en-US', { maximumSignificantDigits: 6 })],
    ['change_24h', '24h', v => pct(v * 100)], ['volume_24h_usd', '24h volume', v => usd(v)], ['oi_usd', 'Open interest', v => usd(v)],
    ['funding_rate', 'Funding (bps/h)', v => (v * 1e4).toFixed(3)]];
  const st = el._st ||= { key: 'volume_24h_usd', dir: -1 };
  const rows = D['Markets'].rows.filter(r => r.symbol.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => (a[st.key] > b[st.key] ? 1 : -1) * st.dir).slice(0, limit);
  el.innerHTML = `<thead><tr>${cols.map(([k, l], i) => `<th data-k="${k}" class="${i ? 'n' : ''}">${l}${st.key === k ? `<i class="car ${st.dir < 0 ? 'd' : 'u'}"></i>` : ''}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${cols.map(([k, , f], i) => `<td class="${i ? 'n' : 'sym'} ${k === 'change_24h' ? (r[k] >= 0 ? 'up' : 'dn') : ''}">${f(r[k])}</td>`).join('')}</tr>`).join('')}</tbody>`;
  el.querySelectorAll('th').forEach(th => th.onclick = () => { st.dir = st.key === th.dataset.k ? -st.dir : -1; st.key = th.dataset.k; marketsTable(el, { limit, search }); });
}
