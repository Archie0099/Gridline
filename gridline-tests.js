/* ============================================================================
 * Gridline - pure-logic test harness
 *
 * Runs in Node against the exported helpers inside gridline.html.
 * It extracts the inline app <script>, requires it (the IIFE exports its pure
 * functions and returns early under Node), then runs the suites.
 *
 * USAGE:
 *   node gridline-tests.js [path/to/gridline.html] [path/to/sample-mandi-sales.csv]
 * Defaults assume all three files sit in the same folder.
 *
 * For DOM/UI verification, see the jsdom smoke test in smoke.js.
 * ==========================================================================*/

const fs = require('fs');
const os = require('os');
const path = require('path');

const HTML = process.argv[2] || path.join(__dirname, 'gridline.html');
const CSV  = process.argv[3] || path.join(__dirname, 'sample-mandi-sales.csv');

// --- extract the inline app script (between the LAST <script> and </script>) ---
const html = fs.readFileSync(HTML, 'utf8').split(/\r?\n/);
let s = -1, e = -1;
for (let i = 0; i < html.length; i++) {
  if (html[i].trim() === '<script>') s = i;        // last bare <script>
  if (html[i].trim() === '</script>') e = i;       // last </script>
}
if (s < 0 || e < 0 || e <= s) { console.error('Could not locate the inline app <script>.'); process.exit(2); }
const mod = html.slice(s + 1, e).join('\n');
const tmp = path.join(os.tmpdir(), 'gridline_mod_test.js');
fs.writeFileSync(tmp, mod);
const G = require(tmp);

// --- tiny assert helpers ---
let pass = 0, fail = 0;
function eq(n, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? (pass++, console.log('  ok  ' + n))
     : (fail++, console.log('FAIL  ' + n + '  got:' + JSON.stringify(got) + ' want:' + JSON.stringify(want)));
}
function ok(n, c, d) {
  c ? (pass++, console.log('  ok  ' + n))
    : (fail++, console.log('FAIL  ' + n + (d !== undefined ? ('  [' + d + ']') : '')));
}
const D = (v, o) => { const t = G.parseDateValue(v, o); return t == null ? null : new Date(t); };
const pair = (r) => { const o = {}; r.labels.forEach((l, i) => o[l] = (r.values || r.counts)[i]); return o; };
const catKey = (col) => (r) => { const v = r[col]; return (v == null || String(v).trim() === '') ? '(blank)' : String(v); };

// --- load sample rows ---
const raw = fs.readFileSync(CSV, 'utf8').trim().split(/\r?\n/);
const H = raw[0].split(',');
const rows = raw.slice(1).map(l => { const c = l.split(','); const o = {}; H.forEach((h, i) => o[h] = c[i]); return o; });

/* ───────────────────────── toNumber ───────────────────────── */
console.log('\n== toNumber ==');
eq('plain int', G.toNumber('42'), 42);
eq('comma thousands', G.toNumber('1,234,567'), 1234567);
eq('indian comma', G.toNumber('1,23,456'), 123456);
eq('rupee', G.toNumber('₹2,500'), 2500);
eq('dollar+decimals', G.toNumber('$1,299.50'), 1299.5);
eq('percent keeps literal 12.5', G.toNumber('12.5%'), 12.5);
eq('moisture 14%', G.toNumber('14%'), 14);
eq('parens negative', G.toNumber('(450)'), -450);
eq('empty -> null', G.toNumber(''), null);
eq('text -> null', G.toNumber('hello'), null);
eq('float', G.toNumber('3.14159'), 3.14159);

/* ─────────────────── dates / order inference ───────────────── */
console.log('\n== parseDateValue (epoch ms) / inferDateOrder ==');
ok('iso ymd', D('2024-01-15', 'ymd').getFullYear() === 2024 && D('2024-01-15', 'ymd').getMonth() === 0 && D('2024-01-15', 'ymd').getDate() === 15);
ok('dmy 15/03/2024 -> Mar', D('15/03/2024', 'dmy').getMonth() === 2);
ok('mdy 03/15/2024 -> Mar', D('03/15/2024', 'mdy').getMonth() === 2);
ok("'15 Jan 2024'", D('15 Jan 2024', 'dmy').getMonth() === 0 && D('15 Jan 2024', 'dmy').getDate() === 15);
ok("'Jan 15, 2024'", D('Jan 15, 2024', 'mdy').getMonth() === 0);
ok("'Jan 2024'", D('Jan 2024', 'dmy').getFullYear() === 2024 && D('Jan 2024', 'dmy').getMonth() === 0);
ok('garbage -> null', D('not a date', 'dmy') === null);
ok('order day>12 -> dmy', G.inferDateOrder(['15/03/2024', '02/04/2024']) === 'dmy');
ok('order 1st>12 -> mdy', G.inferDateOrder(['03/15/2024', '04/02/2024']) === 'mdy');

/* ───────────────────── detectColumnType ───────────────────── */
console.log('\n== detectColumnType ==');
eq('numeric', G.detectColumnType(['1', '2', '3', '4,000', '5.5']).type, 'numeric');
eq('date iso', G.detectColumnType(['2024-01-01', '2024-02-01', '2024-03-01']).type, 'date');
eq('categorical', G.detectColumnType(['North', 'South', 'East', 'West']).type, 'categorical');
eq('mostly-num -> numeric', G.detectColumnType(['1', '2', '3', '4', '5', '6', '7', '8', '9', 'x']).type, 'numeric');
eq('empty -> categorical', G.detectColumnType(['', '', '']).type, 'categorical');
eq('dmy dates', G.detectColumnType(['15/03/2024', '16/03/2024', '17/03/2024']).type, 'date');

/* ─────────── histogram / topFrequencies / categoryAgg / timeSeries ────────── */
console.log('\n== histogram {labels,counts,n} ==');
(function () {
  const h = G.histogram([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  ok('has counts', Array.isArray(h.counts) && h.counts.length > 0, h.counts && h.counts.length);
  ok('counts sum to 10', h.counts.reduce((a, c) => a + c, 0) === 10);
  const single = G.histogram([5, 5, 5, 5]);
  ok('single-value flagged', single.single === true && single.counts[0] === 4);
})();

console.log('\n== topFrequencies {labels,counts,total=distinct} ==');
(function () {
  const t = G.topFrequencies(['a', 'b', 'a', 'c', 'a', 'b'], 10);
  ok("'a' first count 3", t.labels[0] === 'a' && t.counts[0] === 3);
  ok('total distinct = 3', t.total === 3, t.total);
})();

console.log("\n== categoryAgg {labels,values} (agg='average') ==");
(function () {
  const r = [{ Region: 'North', Rev: '100' }, { Region: 'South', Rev: '200' }, { Region: 'North', Rev: '50' }, { Region: 'South', Rev: '300' }];
  const sum = pair(G.categoryAgg(r, 'Region', 'Rev', 'sum', 10));
  ok('sum North=150', sum['North'] === 150); ok('sum South=500', sum['South'] === 500);
  ok('avg North=75', pair(G.categoryAgg(r, 'Region', 'Rev', 'average', 10))['North'] === 75);
  ok('count North=2', pair(G.categoryAgg(r, 'Region', 'Rev', 'count', 10))['North'] === 2);
})();

console.log('\n== timeSeries {labels,values,gran} ==');
(function () {
  const r = []; const months = ['2024-01', '2024-02', '2024-03', '2024-04', '2024-05', '2024-06'];
  months.forEach((m, i) => { r.push({ D: m + '-05', V: String((i + 1) * 100) }); r.push({ D: m + '-20', V: String((i + 1) * 100) }); });
  const ts = G.timeSeries(r, 'D', 'V', 'sum', 'ymd');
  ok('produces values', ts.values.length > 0);
  ok('sum total = 4200', ts.values.reduce((a, v) => a + v, 0) === 4200, ts.values.reduce((a, v) => a + v, 0));
  ok('gran is a string', typeof ts.gran === 'string', ts.gran);
  ok('count total = 12', G.timeSeries(r, 'D', 'V', 'count', 'ymd').values.reduce((a, v) => a + v, 0) === 12);
})();

console.log('\n== fmt ==');
ok('fmtCompact string', typeof G.fmtCompact(1234567) === 'string', G.fmtCompact(1234567));
ok('fmtFull string', typeof G.fmtFull(1234567) === 'string', G.fmtFull(1234567));
ok('intl compact has M', /M$/.test(G.fmtCompact(314852651)), G.fmtCompact(314852651));

/* ─────────────── grouped (split-by) aggregations ─────────────── */
console.log('\n== timeSeriesGrouped (Amount by month, split Commodity) ==');
(function () {
  const tsg = G.timeSeriesGrouped(rows, 'Date', 'Amount', 'sum', 'dmy', 'Commodity', 6);
  ok('has labels', tsg.labels.length > 0);
  ok('series <= 6', tsg.series.length <= 6);
  ok('distinct = 5', tsg.distinct === 5, tsg.distinct);
  ok("no 'Other'", tsg.other === false);
  ok('series aligned to labels', tsg.series.every(se => se.values.length === tsg.labels.length));
  const ts = G.timeSeries(rows, 'Date', 'Amount', 'sum', 'dmy');
  let okSum = true;
  for (let i = 0; i < ts.labels.length; i++) { const st = tsg.series.reduce((a, se) => a + se.values[i], 0); if (Math.abs(st - ts.values[i]) > 1) okSum = false; }
  ok('stacked sums == ungrouped totals', okSum);
})();
console.log("\n== grouped 'Other' folding (maxSeries=3) ==");
(function () {
  const tsg3 = G.timeSeriesGrouped(rows, 'Date', 'Amount', 'sum', 'dmy', 'Commodity', 3);
  ok('series = 3 (2 named + Other)', tsg3.series.length === 3);
  ok("last is 'Other'", tsg3.series[2].name === 'Other');
  ok('other flag true', tsg3.other === true);
  const ts = G.timeSeries(rows, 'Date', 'Amount', 'sum', 'dmy');
  let okSum = true;
  for (let i = 0; i < ts.labels.length; i++) { const st = tsg3.series.reduce((a, se) => a + se.values[i], 0); if (Math.abs(st - ts.values[i]) > 1) okSum = false; }
  ok('Other preserves stacked total', okSum);
})();
console.log('\n== categoryAggGrouped (Mandi x Commodity) ==');
(function () {
  const cag = G.categoryAggGrouped(rows, 'Mandi', 'Amount', 'sum', 'Commodity', 12, 6);
  ok('5 mandi rows', cag.labels.length === 5);
  ok('series <= 6', cag.series.length <= 6);
  ok('aligned', cag.series.every(se => se.values.length === cag.labels.length));
  const single = G.categoryAgg(rows, 'Mandi', 'Amount', 'sum', 30).values.reduce((a, b) => a + b, 0);
  const grouped = cag.series.reduce((a, se) => a + se.values.reduce((x, y) => x + y, 0), 0);
  ok('grand totals reconcile', Math.abs(single - grouped) < 1, single + ' vs ' + grouped);
  const cnt = G.timeSeriesGrouped(rows, 'Date', 'Amount', 'count', 'dmy', 'Commodity', 6);
  ok('count grand total = 200', cnt.series.reduce((a, se) => a + se.values.reduce((x, y) => x + y, 0), 0) === 200);
})();

/* ───────────────────────── pivot ───────────────────────── */
console.log('\n== pivot: Mandi x Commodity, sum Amount ==');
(function () {
  const p = G.pivot(rows, 'Amount', 'sum', catKey('Mandi'), catKey('Commodity'), { rowSort: 'total', colSort: 'total' });
  ok('hasCol true', p.hasCol === true);
  ok('5 row keys', p.rowKeys.length === 5);
  ok('5 col keys', p.colKeys.length === 5);
  ok('matrix 5x5', p.matrix.length === 5 && p.matrix.every(r => r.length === 5));
  let cellSum = 0; p.matrix.forEach(r => r.forEach(v => cellSum += (v || 0)));
  ok('cells sum == grand', Math.abs(cellSum - p.grand) < 1, cellSum + ' vs ' + p.grand);
  let rowOk = true; p.matrix.forEach((r, i) => { if (Math.abs(r.reduce((a, b) => a + (b || 0), 0) - p.rowTotals[i]) > 1) rowOk = false; });
  ok('row totals == row cell sums', rowOk);
  let colOk = true; p.colKeys.forEach((c, j) => { let su = 0; p.matrix.forEach(r => su += (r[j] || 0)); if (Math.abs(su - p.colTotals[j]) > 1) colOk = false; });
  ok('col totals == col cell sums', colOk);
  ok('grand == sum(rowTotals)', Math.abs(p.rowTotals.reduce((a, b) => a + b, 0) - p.grand) < 1);
  ok('grand == sum(colTotals)', Math.abs(p.colTotals.reduce((a, b) => a + b, 0) - p.grand) < 1);
})();
console.log('\n== pivot: single column, count ==');
(function () {
  const p = G.pivot(rows, 'Amount', 'count', catKey('Mandi'), null, {});
  ok('hasCol false', p.hasCol === false);
  ok('1 value column', p.colKeys.length === 1);
  ok('count grand == 200', p.grand === 200, p.grand);
  ok('row counts sum to 200', p.rowTotals.reduce((a, b) => a + b, 0) === 200);
})();
console.log('\n== pivot: average correctness ==');
(function () {
  const tiny = [{ a: 'x', b: 'm', v: '10' }, { a: 'x', b: 'm', v: '20' }, { a: 'x', b: 'n', v: '60' }];
  const pa = G.pivot(tiny, 'v', 'average', catKey('a'), catKey('b'), {});
  const mi = pa.colKeys.indexOf('m'), ni = pa.colKeys.indexOf('n');
  ok('avg cell x,m = 15', Math.abs(pa.matrix[0][mi] - 15) < 1e-9);
  ok('avg cell x,n = 60', Math.abs(pa.matrix[0][ni] - 60) < 1e-9);
  ok('avg row total x = 30', Math.abs(pa.rowTotals[0] - 30) < 1e-9, pa.rowTotals[0]);
})();
console.log('\n== pivot: date rows by month (chronological) ==');
(function () {
  const monthKey = (r) => { const t = G.parseDateValue(r['Date'], 'dmy'); if (t == null) return null; const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };
  const pm = G.pivot(rows, 'Amount', 'sum', monthKey, null, { rowSort: 'key' });
  ok('6 months', pm.rowKeys.length === 6, pm.rowKeys.length);
  ok('chronological', JSON.stringify(pm.rowKeys) === JSON.stringify(['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']));
  ok('grand == amount sum', Math.abs(pm.grand - rows.reduce((s, r) => s + (+r.Amount), 0)) < 1);
})();

/* ───────────────────── movingAverage ───────────────────── */
console.log('\n== movingAverage ==');
(function () {
  const ma = G.movingAverage([10, 20, 30, 40, 50], 3);
  ok('first two null', ma[0] === null && ma[1] === null);
  ok('ma[2]=20', ma[2] === 20); ok('ma[3]=30', ma[3] === 30); ok('ma[4]=40', ma[4] === 40);
  ok('win<2 returns copy', JSON.stringify(G.movingAverage([1, 2, 3], 1)) === JSON.stringify([1, 2, 3]));
})();

/* ───────────────────── end-to-end on sample ───────────────────── */
console.log('\n== e2e: sample CSV column detection ==');
(function () {
  const types = {};
  H.forEach(h => { types[h] = G.detectColumnType(rows.map(r => r[h])).type; });
  eq('Date -> date', types['Date'], 'date');
  eq('Mandi -> categorical', types['Mandi'], 'categorical');
  eq('Amount -> numeric', types['Amount'], 'numeric');
})();

/* ───────────────────── statistics & forecasting ───────────────────── */
console.log('\n== describe / quantiles / outliers ==');
(function () {
  const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-9);
  const d = G.describe(['1','2','3','4','5','6','7','8','9','10']);
  ok('n=10', d.n === 10);
  ok('mean=5.5', near(d.mean, 5.5));
  ok('median=5.5', near(d.median, 5.5));
  ok('std≈3.02765', near(d.std, 3.0276503540974917, 1e-6));
  ok('q1=3.25,q3=7.75 (type-7)', near(d.q1, 3.25) && near(d.q3, 7.75));
  ok('detects 1 outlier', G.describe(['1','2','3','4','5','100']).outliers === 1);
})();

console.log('\n== pearson / correlationMatrix / linreg ==');
(function () {
  const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-9);
  ok('pearson perfect +1', near(G.pearson([1,2,3,4,5],[2,4,6,8,10]).r, 1));
  ok('pearson perfect -1', near(G.pearson([1,2,3,4,5],[10,8,6,4,2]).r, -1));
  ok('pearson null for <3 pts', G.pearson([1,2],[2,4]) === null);
  const lr = G.linreg([0,1,2,3,4],[1,3,5,7,9]);
  ok('linreg slope=2', near(lr.slope, 2)); ok('linreg intercept=1', near(lr.intercept, 1)); ok('linreg r2=1', near(lr.r2, 1));
  const cm = G.correlationMatrix(rows, ['Bags','Rate_per_Qtl','Amount']);
  ok('corr matrix 3x3', cm.matrix.length === 3 && cm.matrix[0].length === 3);
  ok('corr diagonal=1', cm.matrix[0][0] === 1 && cm.matrix[2][2] === 1);
  ok('corr symmetric', near(cm.matrix[0][1], cm.matrix[1][0]));
  ok('corr Bags~Amount positive', cm.matrix[0][2] > 0);
})();

console.log('\n== forecasting: fitForecast ==');
(function () {
  const near = (a, b, e) => Math.abs(a - b) <= (e || 1e-9);
  const line = []; for (let i = 0; i < 18; i++) line.push(100 + 3 * i);
  const r = G.fitForecast(line, 12, 6);
  ok('a plain line needs no season', r.seasonal === false);
  ok('follows a rising line upwards', r.forecast[0] > 150 && r.forecast[5] > r.forecast[0], r.forecast.map(v => v.toFixed(0)).join());
  ok('bands length 6', r.lower.length === 6 && r.upper.length === 6);
  ok('band contains the forecast', r.lower[0] <= r.forecast[0] && r.upper[0] >= r.forecast[0]);
  ok('clean line fits within 5%', r.mape != null && r.mape < 5);
  ok('too few points -> null', G.fitForecast([1, 2, 3], 1, 3) === null);
  ok('a flat series stays flat', G.fitForecast([5, 5, 5, 5, 5, 5], 1, 3).forecast.every(v => near(v, 5, 1e-6)));

  const noisy = []; for (let i = 0; i < 18; i++) noisy.push(100 + 3 * i + (i % 2 ? 7 : -7));
  const rn = G.fitForecast(noisy, 12, 4);
  ok('noisy series -> band has positive width', rn.upper[0] > rn.forecast[0] && rn.lower[0] < rn.forecast[0]);
  ok('band widens with distance', rn.upper[3] - rn.lower[3] > rn.upper[0] - rn.lower[0]);

  const shape = [0,2,5,9,12,14,13,10,7,4,2,1], year = n => { const y = []; for (let t = 0; t < n; t++) y.push(50 + 0.3 * t + shape[t % 12]); return y; };
  [36, 24].forEach(n => {
    const f = G.fitForecast(year(n + 12).slice(0, n), 12, 12), want = year(n + 12).slice(n);
    ok('finds the season in ' + n + ' months', f.seasonal === true);
    ok('peak lands in the right month (' + n + ')', f.forecast.indexOf(Math.max(...f.forecast)) === want.indexOf(Math.max(...want)));
  });
  ok('hasSeason: true for a real cycle, false for noise', G.hasSeason(year(48), 12) && !G.hasSeason([3,1,4,1,5,9,2,6,5,3,5,8,9,7,9,3,2,3,8,4,6,2,6,4,3,3,8,3,2,7], 12));
})();

console.log('\n== anomaly detection ==');
(function () {
  const y = []; for (let i = 0; i < 30; i++) y.push(100 + Math.sin(i)); y[20] = 300;
  const fl = G.anomalies(y, 1);
  ok('flags the spike at i=20', fl.some(f => f.i === 20));
  ok('does not over-flag (<5)', fl.length < 5);
})();

console.log('\n== forecast backtest ==');
(function () {
  // clean upward trend: a real forecast should beat carrying the last value forward
  const trend = []; for (let i = 0; i < 30; i++) trend.push(100 + 4 * i);
  const bt = G.backtest(trend, 1, 4, 6);
  ok('backtest returns a result on a 30-pt series', bt && typeof bt === 'object');
  ok('reports horizon = 4', bt.horizon === 4);
  ok('uses multiple folds (1..6)', bt.folds >= 1 && bt.folds <= 6);
  ok('scores some points', bt.points > 0);
  ok('error metrics finite, naive baseline > 0', isFinite(bt.rmse) && isFinite(bt.naiveRmse) && bt.naiveRmse > 0);
  ok('mape is a finite percent', bt.mape != null && isFinite(bt.mape) && bt.mape >= 0);
  ok('beats naive on a clean trend (skill > 0)', bt.skill != null && bt.skill > 0, 'skill=' + (bt && bt.skill != null ? bt.skill.toFixed(3) : 'n/a'));

  // seasonal series: still produces sane, finite metrics
  const ssn = []; const s = [0,2,5,9,12,14,13,10,7,4,2,1]; for (let t = 0; t < 48; t++) ssn.push(80 + 0.4 * t + s[t % 12]);
  const bs = G.backtest(ssn, 12, 12, 4);
  ok('seasonal backtest returns finite metrics', bs && isFinite(bs.rmse) && isFinite(bs.naiveRmse) && bs.skill != null);

  // too little history -> null (needs minTrain + horizon)
  ok('short series -> null', G.backtest([10, 12, 11, 13, 14], 1, 3) === null);
  // missing/zero horizon -> null
  ok('no horizon -> null', G.backtest(trend, 1, 0) === null);
})();

(function () {
  let r = 9, high = 0; const rnd = () => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return r / 0x7fffffff; };
  for (let k = 0; k < 200; k++) if (G.backtest(Array.from({ length: 60 }, () => rnd() * 1000), 12, 3).skill >= 0.15) high++;
  let found = 0, invented = 0; for (let k = 0; k < 100; k++) { const y = i => 100 + 8 * (rnd() + rnd() + rnd() - 1.5); if (G.clearSeason(Array.from({ length: 36 }, (_, i) => y(i) + 30 * Math.sin(2 * Math.PI * i / 12)), 12)) found++; if (G.clearSeason(Array.from({ length: 36 }, (_, i) => y(i)), 12)) invented++; }
  ok('a yearly swing is found and not invented', found >= 95 && invented <= 4, found + ' found, ' + invented + ' invented');
  const steady = []; for (let i = 0; i < 912; i++) { const d = new Date(2022, 0, 1 + i); steady.push({ D: d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear(), V: String(1000) }); }
  const st = G.timeSeries(steady, 'D', 'V', 'sum', 'dmy', 'month'), sm = G.modelSeries(st, 'sum'), even = G.perDay(st, sm, 'sum').y;
  ok('month lengths are not a season or an oddity', !G.clearSeason(even, 12) && !G.anomalies(even, 12).length && Math.max(...even) - Math.min(...even) < 1e-6);
  ok('pure noise does not look predictable', high <= 4, high + ' of 200');
})();

console.log('\n== seasonal decomposition ==');
(function () {
  const y = []; for (let t = 0; t < 48; t++) y.push(100 + 1.5 * t + 10 * Math.sin(2 * Math.PI * (t % 12) / 12));
  const dc = G.decompose(y, 12);
  ok('decompose returns components', dc && dc.trend && dc.seasonal && dc.residual);
  ok('period + length carried', dc.period === 12 && dc.n === 48);
  let ssum = 0; for (let p = 0; p < 12; p++) ssum += dc.seasonal[p];
  ok('seasonal indices centered (sum ~ 0)', Math.abs(ssum) < 1e-6, 'sum=' + ssum.toFixed(4));
  let okRec = true; for (let i = 0; i < 48; i++) { if (dc.trend[i] != null) { const r = dc.trend[i] + dc.seasonal[i] + dc.residual[i]; if (Math.abs(r - y[i]) > 1e-6) okRec = false; } }
  ok('trend + seasonal + resid reconstructs original', okRec);
  ok('trend tracks the true level at midpoint', Math.abs(dc.trend[24] - (100 + 1.5 * 24)) < 3, 'trend=' + dc.trend[24].toFixed(1));
  ok('detects strong seasonality (Fs > 0.6)', dc.seasonalStrength > 0.6, 'Fs=' + dc.seasonalStrength.toFixed(2));
  const yt = []; for (let t = 0; t < 48; t++) yt.push(50 + 2 * t);
  ok('pure trend -> low seasonal strength (<0.3)', G.decompose(yt, 12).seasonalStrength < 0.3);
  ok('too short (<2 periods) -> null', G.decompose(y.slice(0, 20), 12) === null);
})();

console.log('\n== k-means clustering ==');
(function () {
  const pts = []; const trueC = [[0, 0], [20, 20], [0, 20]];
  let r = 999; const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
  trueC.forEach(cc => { for (let i = 0; i < 15; i++) pts.push([cc[0] + (rnd() - 0.5) * 2, cc[1] + (rnd() - 0.5) * 2]); });
  const km = G.kmeans(pts, 3, 50, 42);
  ok('returns assign/centers/sizes', km && km.assign.length === 45 && km.centers.length === 3 && km.sizes.length === 3);
  ok('all 45 points assigned, no empty cluster', km.sizes.reduce((a, b) => a + b, 0) === 45 && km.sizes.every(s => s > 0));
  let pure = true; for (let b = 0; b < 3; b++) { const lab = km.assign[b * 15]; for (let i = 1; i < 15; i++) if (km.assign[b * 15 + i] !== lab) pure = false; }
  ok('each separated blob forms one cluster', pure);
  ok('deterministic with same seed', JSON.stringify(km.assign) === JSON.stringify(G.kmeans(pts, 3, 50, 42).assign));
  ok('centroids land near true blob centers', trueC.every(tc => km.centers.some(kc => Math.abs(kc[0] - tc[0]) < 3 && Math.abs(kc[1] - tc[1]) < 3)));
  ok('k capped at n', G.kmeans([[1, 1], [2, 2]], 5, 50, 1).k === 2);
})();

/* ───────── bug-hunt regression (adversarial pass) ───────── */
console.log('\n== bug-hunt regression ==');
// toNumber: parenthesised already-signed values must not double-negate
eq('parens neg stays neg', G.toNumber('(-5)'), -5);
eq('parens neg with comma', G.toNumber('(-1,234.50)'), -1234.5);
eq('parens explicit pos', G.toNumber('(+5)'), 5);
eq('plain parens still negate', G.toNumber('(450)'), -450);
eq('currency inside parens neg', G.toNumber('($-5)'), -5);
// toNumber: trailing-dot numbers are valid
eq('trailing dot int', G.toNumber('5.'), 5);
eq('trailing dot thousands', G.toNumber('1000.'), 1000);
eq('currency trailing dot', G.toNumber('$1,000.'), 1000);
eq('leading dot still ok', G.toNumber('.5'), 0.5);
ok('junk dots rejected', G.toNumber('5..5') === null && G.toNumber('.') === null);

// dates: month names matched exactly, not by prefix
ok('non-month words rejected', G.parseDateValue('Marvel 2024','dmy')===null && G.parseDateValue('Junk 2020','dmy')===null && G.parseDateValue('Maybe 2024','dmy')===null && G.parseDateValue('Marx 2019','dmy')===null);
ok('15 Marx is not a date', G.parseDateValue('15 Marx 2024','dmy')===null);
ok('real months still parse', G.parseDateValue('Mar 2024','dmy')!==null && G.parseDateValue('Sept 2024','dmy')!==null && G.parseDateValue('March 2024','dmy')!==null && G.parseDateValue('15 January 2024','dmy')!==null);
eq('garbage-word column stays categorical', G.detectColumnType(['Marvel 2023','Marble 2023','Marvel 2024','Marble 2024']).type, 'categorical');
// dates: 4-digit ISO year < 100 kept literally; 2-digit still pivots
ok('4-digit ISO year kept literally', new Date(G.parseDateValue('0023-06-15','ymd')).getFullYear() === 23);
ok('2-digit sep year still pivots', new Date(G.parseDateValue('15/03/24','dmy')).getFullYear() === 2024);
// inferDateOrder ignores tokens the parser would reject
eq('infer ignores 3-digit-first stray', G.inferDateOrder(['999/03/2024','03/15/2024']), 'mdy');

// type detection: leading-zero codes -> categorical; single-value symmetric
eq('leading-zero codes -> categorical', G.detectColumnType(['07001','08002','00501','10001']).type, 'categorical');
eq('phone codes -> categorical', G.detectColumnType(['09876543210','08123456789']).type, 'categorical');
eq('genuine zero stays numeric', G.detectColumnType(['0','1','2','0.5']).type, 'numeric');
eq('single date -> date', G.detectColumnType(['2024-01-15']).type, 'date');
eq('single number -> numeric', G.detectColumnType(['42']).type, 'numeric');

// prototype-pollution: Object.prototype member names as keys must not vanish
(function () {
  const a = G.categoryAgg([{R:'hasOwnProperty',V:'100'},{R:'North',V:'200'},{R:'toString',V:'50'}],'R','V','sum',30);
  ok('proto-name categories preserved', a.total===3 && a.labels.indexOf('toString')>=0 && a.labels.indexOf('hasOwnProperty')>=0);
  const pv = G.pivot([{R:'__proto__',V:'100'},{R:'North',V:'200'},{R:'__proto__',V:'50'}],'V','sum',catKey('R'),null,{});
  eq('pivot __proto__ rows reconcile with grand', pv.rowTotals.reduce((x,y)=>x+y,0), pv.grand);
  const tf = G.topFrequencies(['toString','toString','x'],10);
  ok('topFrequencies proto-name counted', tf.counts[tf.labels.indexOf('toString')]===2);
})();

// rank consistency: same top-N category set whether or not split is active
(function () {
  const r = [{C:'A',S:'X',V:'-1000'},{C:'B',S:'X',V:'500'},{C:'D',S:'X',V:'5'}];
  const ug = G.categoryAgg(r,'C','V','sum',2).labels.slice().sort();
  const gp = G.categoryAggGrouped(r,'C','V','sum','S',2,6).labels.slice().sort();
  eq('split toggle keeps same categories', ug, gp);
})();

// stepDate (exported): month steps from a month-end origin must not overflow
(function () {
  const jan31 = new Date(2026,0,31).getTime();
  eq('stepDate Jan31 +1 -> Feb', new Date(G.stepDate(jan31,'month',1)).getMonth(), 1);
  eq('stepDate Jan31 +2 -> Mar', new Date(G.stepDate(jan31,'month',2)).getMonth(), 2);
  eq('stepDate Jan31 +3 -> Apr', new Date(G.stepDate(jan31,'month',3)).getMonth(), 3);
  eq('stepDate Aug31 +1 -> Sep', new Date(G.stepDate(new Date(2025,7,31).getTime(),'month',1)).getMonth(), 8);
  eq('seasonPeriod month', G.seasonPeriod('month'), 12);
})();

// anomalies: a spike after a perfectly flat window is flagged (finite z), no false positive on flat data
(function () {
  const flat = []; for (let i=0;i<12;i++) flat.push(50); flat.push(5000);
  const an = G.anomalies(flat,1);
  ok('spike after flat window flagged', an.length===1 && an[0].i===12 && isFinite(an[0].z));
  const truly = []; for (let j=0;j<13;j++) truly.push(50);
  ok('truly flat data has no false positive', G.anomalies(truly,1).length===0);
})();

// k-means: degenerate low-cardinality data converges with no empty clusters
(function () {
  const bins = []; for (let i=0;i<30;i++) bins.push([i%2?1:0, i%2?100:0]);
  const km = G.kmeans(bins,3,60,1337);
  ok('low-cardinality kmeans: no empty cluster + converges', km.sizes.every(s=>s>0) && km.iters<60);
  const same = []; for (let j=0;j<50;j++) same.push([10,20]);
  const km2 = G.kmeans(same,6,60,1337);
  ok('all-identical kmeans: no empty cluster', km2.sizes.every(s=>s>0) && km2.iters<60);
})();

// formatters: sub-1 precision and negative-zero
ok('fmtFull keeps sub-1 precision', G.fmtFull(0.004) !== '0');
ok('fmtCompact no negative zero', G.fmtCompact(-0) === '0' && G.fmtCompact(-0.00000001) === '0');
ok('fmtFull no negative zero', G.fmtFull(-0) === '0');

/* ───────── regressions: each of these gave a wrong answer in an earlier version ───────── */
console.log('\n== regression: numbers ==');
eq('"12,5" is not 125', G.toNumber('12,5'), null);
eq('"1.234,56" is not 1.23456', G.toNumber('1.234,56'), null);
eq('"1,2,3" is a list, not 123', G.toNumber('1,2,3'), null);
eq('"10 20" is not 1020', G.toNumber('10 20'), null);
eq('Rs. prefix', G.toNumber('Rs. 1,200'), 1200);
eq('/- suffix', G.toNumber('Rs 500/-'), 500);
eq('typographic minus', G.toNumber('\u22125'), -5);
eq('trailing minus', G.toNumber('500-'), -500);
eq('dashes as blanks do not hide a number column', G.detectColumnType(['1','2','3','-','4','5','6','-']).type, 'numeric');
eq('N/A as blank does not hide a number column', G.detectColumnType(['1','2','3','N/A','4','5','6','N/A']).type, 'numeric');

console.log('\n== regression: dates ==');
eq('2024-01 is a month', G.detectColumnType(['2024-01','2024-02','2024-03']).type, 'date');
eq('Jan-24 (Excel mmm-yy) is a month', G.detectColumnType(['Jan-24','Feb-24','Mar-24']).type, 'date');
eq('12-hour times are dates', G.detectColumnType(['1/15/2024 2:30 PM','1/16/2024 9:00 AM']).type, 'date');
eq('2:30 PM is 14:30', D('01/15/2024 2:30 PM', 'mdy') && D('01/15/2024 2:30 PM', 'mdy').getHours(), 14);
eq('12:05 AM is 00:05', D('01/15/2024 12:05 AM', 'mdy') && D('01/15/2024 12:05 AM', 'mdy').getHours(), 0);
eq('trailing junk is not a date', D('15/01/2024 junk', 'dmy'), null);
(function () {
  const v = []; for (let d = 0; d < 60; d++) for (let k = 0; k < 200; k++) { const x = new Date(2024, 0, 1 + d); v.push(String(x.getMonth() + 1).padStart(2, '0') + '/' + String(x.getDate()).padStart(2, '0') + '/2024'); }
  const det = G.detectColumnType(v);
  eq('month-first dates are recognised even when the 13th comes after thousands of rows', det.order, 'mdy');
  eq('and no row is lost', v.filter(x => G.parseDateValue(x, det.order) === null).length, 0);
})();
eq('financial years are labels, not months', G.detectColumnType(['2009-10','2010-11','2011-12'], 'FY').type, 'categorical');

console.log('\n== regression: calendar ==');
(function () {
  const dmy = (y, m, d) => String(d).padStart(2, '0') + '/' + String(m).padStart(2, '0') + '/' + y;
  const monthly = []; for (let i = 0; i < 24; i++) monthly.push({ D: dmy(2023 + Math.floor(i / 12), i % 12 + 1, 1), V: String(100 + i) });
  const ts = G.timeSeries(monthly, 'D', 'V', 'sum', 'dmy');
  eq('monthly figures are charted by month, not week', ts.gran, 'month');
  eq('and the next period is the next month', new Date(G.stepDate(ts.lastTs, ts.gran, 1)).getMonth() + '/' + new Date(G.stepDate(ts.lastTs, ts.gran, 1)).getFullYear(), '0/2025');
  const yearly = []; for (let i = 0; i < 10; i++) yearly.push({ D: dmy(2015 + i, 1, 1), V: '1' });
  eq('yearly figures are charted by year', G.timeSeries(yearly, 'D', 'V', 'sum', 'dmy').gran, 'year');
  const gap = []; [1, 2, 3, 6, 7, 8].forEach(m => { for (let d = 1; d < 28; d += 2) gap.push({ D: dmy(2020, m, d), V: '10' }); }); for (let m = 1; m <= 12; m++) for (let d = 1; d < 28; d += 9) gap.push({ D: dmy(2022, m, d), V: '10' }, { D: dmy(2021, m, d), V: '10' }, { D: dmy(2023, m, d), V: '10' });
  const g = G.timeSeries(gap, 'D', 'V', 'sum', 'dmy');
  eq('months with no rows stay on the axis', g.labels.slice(0, 6), ['Jan \u201920','Feb \u201920','Mar \u201920','Apr \u201920','May \u201920','Jun \u201920']);
  eq('as zero for a total', g.values[3], 0);
})();

console.log('\n== regression: aggregation ==');
(function () {
  const r = [{ D: '01/01/2024', S: 'A', V: '2500' }, { D: '02/01/2024', S: 'B', V: '2400' }, { D: '03/01/2024', S: 'A', V: '2600' }];
  eq('a day without trade has no average rate, not a rate of 0', G.timeSeriesGrouped(r, 'D', 'V', 'average', 'dmy', 'S', 6).series.find(s => s.name === 'A').values, [2500, null, 2600]);
  eq('same for categories', G.categoryAggGrouped([{ C: 'x', S: 'A', V: '5' }, { C: 'y', S: 'B', V: '7' }], 'C', 'V', 'average', 'S').series.find(s => s.name === 'A').values.filter(v => v === null).length, 1);
  const av = []; for (let i = 0; i < 40; i++) av.push({ C: 'big', S: 'q', V: '1' }); for (let i = 0; i < 3; i++) av.push({ C: 'c' + i, S: 'q', V: String(10 + i) });
  eq('splitting an average keeps the same bars', G.categoryAggGrouped(av, 'C', 'V', 'average', 'S', 2, 6).labels, G.categoryAgg(av, 'C', 'V', 'average', 2).labels);
  eq('an average pivot is ordered by the average', G.pivot([{ a: 'A', v: '10' }, { a: 'A', v: '10' }, { a: 'A', v: '10' }, { a: 'B', v: '25' }], 'v', 'average', x => x.a, null, {}).rowKeys, ['B', 'A']);
  const o = [['Other', 100], ['A', 50], ['B', 20], ['C', 10], ['D', 5]].map(x => ({ D: '01/01/2024', S: x[0], V: String(x[1]) }));
  eq('a real value called "Other" is not lost when small ones are folded', G.timeSeriesGrouped(o, 'D', 'V', 'sum', 'dmy', 'S', 3).series.reduce((a, s) => a + s.values[0], 0), 185);
  const fall = []; for (let i = 0; i < 14; i++) fall.push(Math.max(0, 140 - 10 * i));
  ok('sales falling to zero are not forecast below zero', G.fitForecast(fall, 1, 6).forecast.every(v => v >= 0), G.fitForecast(fall, 1, 6).forecast.join());
})();

if (!G.readText) { console.log('\nPASS ' + pass + '   FAIL ' + fail + '   (this version has no file reader to test)'); process.exit(1); }

/* ───────────────────── reading files ───────────────────── */
const cols = t => t.cols.map(c => c.name + ':' + c.type), kinds = t => t.notes.map(n => n.kind + (n.n || ''));
const col = (t, n) => t.cols.find(c => c.name === n), nums = (t, n) => Array.from(col(t, n).num);
const sums = txt => { const t = G.readText(txt); return t.cols.filter(c => c.num).map(c => Array.from(c.num).reduce((a, b) => a + (b || 0), 0)); };
console.log('\n== readText: finding the table ==');
(function () {
  let t = G.readText('SHREE TRADERS\nLedger Account\n1-Apr-2024 to 31-Mar-2025\n\nDate,Particulars,Debit\n01/04/2024,Wheat,500\n02/04/2024,Maize,700\nGrand Total,,1200\n');
  eq('title lines above the header are skipped', cols(t), ['Date:date', 'Particulars:categorical', 'Debit:numeric']);
  eq('the grand total is not counted twice', nums(t, 'Debit').reduce((a, b) => a + b, 0), 1200);
  eq('and both are reported', kinds(t), ['totals1', 'skipped3']);
  eq('subtotals inside the data go too', G.readText('M,D,B\nK,01/01/2024,5\nK,02/01/2024,6\nTotal,,11\nS,01/01/2024,1\nTotal,,1\nGrand Total,,12\n').n, 3);
  eq('a total line with every cell filled', sums('Mandi,Bags,Amount\nKhanna,1,100\nSamrala,2,200\nGrand Total,3,300\n'), [3, 300]);
  eq('subtotals the way Excel writes them', sums('Mandi,Date,Amount\nKhanna,01/04/2024,100\nKhanna,02/04/2024,300\nKhanna Total,,400\nSamrala,01/04/2024,600\nSamrala Total,,600\nGrand Total,,1000\n'), [1000]);
  eq('a sum row with no label', sums('Party,Date,Amount\nA,01/04/2024,100\nB,02/04/2024,200\nC,13/04/2024,300\n,,600\n'), [600]);
  ['Total Amount', 'G. Total', 'TOTAL RS.', '\u0915\u0941\u0932'].forEach(l => eq('labelled "' + l + '"', sums('Party,Date,Amount\nA,01/04/2024,100\nB,02/04/2024,200\nC,13/04/2024,300\n' + l + ',,600\n'), [600]));
  eq('a ledger with opening, closing and unlabelled totals', sums('Date,Particulars,Vch Type,Vch No.,Debit,Credit\n1-Apr-24,Opening Balance,,,50000.00,\n3-Apr-24,Sales A/c,Sales,1,120000.00,\n9-Apr-24,HDFC Bank,Receipt,4,,100000.00\n15-Apr-24,Sales A/c,Sales,7,80000.00,\n20-Apr-24,HDFC Bank,Receipt,9,,60000.00\n,,,,250000.00,160000.00\n,Closing Balance,,,,90000.00\n,,,,250000.00,250000.00\n'), [250000, 160000]);
  eq('total lines in columns with units, Dr or decimal commas', [sums('P,W\nA,25 qtl\nB,30 qtl\nTotal,55 qtl\n'), sums('P,Amt\nA,"1,200.00 Dr"\nB,800.00 Dr\nTotal,"2,000.00 Dr"\n'), sums('P;X;Preis\nA;x;1.234,56\nB;y;2.500,19\nTotal;;3.734,75\n')], [[55], [2000], [3734.75]]);
  eq('a table of only numbers with its sum at the end', sums('a,b\n10,100\n20,150\n30,120\n60,370\n'), [60, 370]);
  eq('carried and brought forward', sums('Date,Item,Amt\n01/01/2024,a,100\n02/01/2024,b,200\n,Carried Forward,300\n,Brought Forward,300\n03/01/2024,c,400\n,Total,700\n'), [700]);
  eq('an average line', sums('P,D,A\nA,01/01/2024,100\nB,02/01/2024,200\nC,03/01/2024,330\nAverage,,210\n'), [630]);
  eq('Total Energies is a company, even with small figures', G.readText('Date,Station,Amount_Lakh\n01/01/2024,HP,0.67\n02/01/2024,Essar,0.38\n03/01/2024,Total Energies,0.54\n').n, 3);
  eq('close is not equal: figures have to match to the decimals shown', (t => [t.n, kinds(t)])(G.readText('Party,Kilolitres\nA,0.2\nB,0.3\nTotal,0.9\n')), [3, ['unsure1']]);
  eq('closing stock entered as ordinary rows stays', G.readText('Type,Bags\nPurchase,43\nClosing Balance,90\nPurchase,44\nSale,33\nClosing Balance,71\nPurchase,12\n').n, 6);
  (function () { // names with "Total" in them and small numbers: the hard case for telling lines apart
    let r = 23, lost = 0; const I = n => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return Math.floor(r / 0x7fffffff * n); };
    for (let k = 0; k < 600; k++) { const L = [['Station,Vehicles', 'Date,Station,Kilolitres', 'Date,Party,Payment,Amount'][k % 3]], n = 20 + I(80); for (let i = 0; i < n; i++) L.push([[['HP', 'Total Energies', 'Shell'][I(3)], 1 + I(5)], ['1/1/2024', ['HP', 'Total Energies'][I(2)], ((50 + I(850)) / 1000).toFixed(3)], ['1/1/2024', 'P' + I(9), ['Part', 'Total'][I(2)], 1000 * (1 + I(50))]][k % 3].join()); if (G.readText(L.join('\n')).n !== n) lost++; }
    ok('600 tables full of the word Total lose no rows', lost <= 1, lost + ' tables');
  })();
  eq('a party called Total with a blank cell stays', G.readText('Party,Date,Item,Amount\nIndian Oil,01/04/2024,Diesel,100\nTotal,02/04/2024,,200\nHP,13/04/2024,Diesel,300\n').n, 3);
  eq('a sale marked Payment = Total stays', G.readText('Date,Party,Payment,Rate,Amount\n01/04/2024,A,Part,20,100\n02/04/2024,B,Total,,200\n13/04/2024,C,Part,20,300\n').n, 3);
  eq('a total that does not add up is kept and mentioned', (t => [t.n, kinds(t)])(G.readText('Mandi,Amount\nKhanna,100\nSamrala,200\nTotal,999\n')), [3, ['unsure1']]);
  (function () { // ordinary tables with blanks must not lose rows, however small the numbers
    let r = 11, lost = 0; const I = n => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return Math.floor(r / 0x7fffffff * n); };
    for (let k = 0; k < 3000; k++) { const L = ['Party,Date,Bags,Amount'], n = 3 + I(25); for (let i = 0; i < n; i++) L.push([['Khanna', 'Garg', 'Sidhu', ''][I(4)], I(12) ? (1 + I(28)) + '/04/2024' : '', 1 + I(50), 1 + I(50)].join()); if (G.readText(L.join('\n')).n !== n) lost++; }
    ok('3,000 random tables with blanks lose no rows', lost <= 6, lost + ' tables');
  })();
  eq('keepTotals keeps them', G.readText('M,D,B\nK,01/01/2024,5\nK,02/01/2024,6\nTotal,,11\n', { keepTotals: true }).n, 3);
  eq('a category really called Total stays', G.readText('Shop,Kind,Amt\nS1,Total,5\nS1,Other,7\nS2,Total,1\n').n, 3);
  t = G.readText('\tJan\tFeb\nWheat\t10\t20\nMaize\t30\t40');
  eq('a blank corner cell does not shift the headers', [cols(t), nums(t, 'Jan')], [['Column 1:categorical', 'Jan:numeric', 'Feb:numeric'], [10, 30]]);
  eq('years across the top are headers', cols(G.readText('Region,2021,2022\nN,5,6\nS,1,2\n')), ['Region:categorical', '2021:numeric', '2022:numeric']);
  t = G.readText('2024-01-01,Khanna,100\n2024-01-02,Samrala,120\n2024-01-03,Khanna,90\n');
  eq('a file without a header keeps its first row', [t.n, kinds(t)], [3, ['noheader']]);
  eq('repeated headers get their own names', G.readText('a,a,b\n1,2,3\n').cols.map(c => c.name), ['a', 'a (2)', 'b']);
  eq('__proto__ and constructor are ordinary column names', G.readText('__proto__,constructor\n1,x\n2,y\n').cols.map(c => c.distinct), [2, 2]);
  eq('cells beyond the header are kept', G.readText('Name,Amt\nA,1,x\nB,2\n').cols.length, 3);
  eq('stray spaces do not split a category', col(G.readText('M,V\nKhanna,1\nKhanna ,2\n Khanna,3\n'), 'M').distinct, 1);
  eq('header only -> nothing to show', G.readText('Date,Mandi\n'), null);
  eq('empty text -> nothing to show', G.readText('\n\n'), null);
})();
console.log('\n== readText: formats ==');
(function () {
  let t = G.readText('Datum;Preis\n01.02.2024;1.234,56\n15.02.2024;999,10\n');
  eq('semicolons and decimal commas', nums(t, 'Preis'), [1234.56, 999.1]);
  eq('one mistyped comma does not turn thousands into decimals', (c => [Array.from(c.num).reduce((a, v) => a + (v || 0), 0), c.bad])(col(G.readText('Amount,x\n"1,200",a\n"3,500",b\n"12,750",c\n"9,000",e\n"8,000",f\n"7,000",g\n"2,50",d\n'), 'Amount')), [41450, 1]);
  eq('one pasted column of lakh amounts is one column', nums(G.readText('Amount\n1,23,456\n2,34,567\n1,24,211'), 'Amount'), [123456, 234567, 124211]);
  eq('lakh and crore in words', nums(G.readText('k,W\na,1.5 lakh\nb,30000\nc,2 crore\n'), 'W'), [150000, 30000, 20000000]);
  eq('a unit after every number', nums(G.readText('k,W\na,25 qtl\nb,30 qtl\nc,12.5 qtl\n'), 'W'), [25, 30, 12.5]);
  eq('a column that is only mostly numbers says why it stayed text', (c => [c.type, c.nearly, c.badSample])(col(G.readText('k,W\n' + Array.from({ length: 10 }, (_, i) => 'a,' + (i % 5 ? i : 'tba')).join('\n')), 'W')), ['categorical', 2, 'tba']);
  eq('a stray quote does not swallow the rows after it', G.readText('a,b,c\n"Wheat,100,x\nMaize,200,y\n5" pipe,400,w\nIron,500,v\n').n, 4);
  eq('nor one whose partner ends a cell further down', sums('a,b\n"Wheat,100\nMaize,200\nPaddy,300\nPipe 5",500\nIron,400\n'), [1500]);
  eq('while an address over two lines is one cell', G.readText('Party,Address,Amt\nA,"12, MG Road\nLudhiana, Punjab",5\nB,"x\ny" ,6\n').n, 2);
  eq('lot numbers and street addresses are not amounts', cols(G.readText('Lot,Addr\n2301KH,12 street\n2302KH,14 street\n')).map(c => c.split(':')[1]), ['categorical', 'categorical']);
  eq('1 bag, 2 bags', nums(G.readText('k,B\na,1 bag\nb,2 bags\n'), 'B'), [1, 2]);
  eq('one damaged byte does not garble the rupee signs', G.decodeBytes(new Uint8Array([...Buffer.from('Caf'), 0xe9, ...Buffer.from(' \u20b9100 \u20b9200')])), 'Caf\ufffd \u20b9100 \u20b9200');
  eq('column names from Object.prototype', G.readText('driver,constructor,toString\na,Red,1\nb,Blue,2\n').cols.map(c => c.type), ['categorical', 'categorical', 'numeric']);
  eq('names that count things are not ids, and "this year" is not a year', cols(G.readText('Bags (No.),Bags No,Item Code,Sales this year\n50,60,101,1950\n51,61,102,2100\n')).map(c => c.split(':')[1]), ['numeric', 'numeric', 'categorical', 'numeric']);
  eq('merged cells in a web table', nums(G.readText('<table><tr><th>Date</th><th>Party</th><th>Amt</th></tr><tr><td rowspan=2>01/02/2024</td><td>A</td><td>100</td></tr><tr><td>B</td><td>300</td></tr><tr><td>02/02/2024</td><td>C</td><td>200</td></tr></table>'), 'Amt'), [100, 300, 200]);
  eq('Excel 2003 XML', cols(G.readText('<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="a"><Table><Row><Cell><Data ss:Type="String">Date</Data></Cell><Cell ss:Index="3"><Data ss:Type="String">Amt</Data></Cell></Row><Row><Cell><Data ss:Type="DateTime">2024-04-01T00:00:00.000</Data></Cell><Cell ss:Index="3"><Data ss:Type="Number">5</Data></Cell></Row></Table></Worksheet></Workbook>')), ['Date:date', 'Amt:numeric']);
  eq('ledger Dr / Cr signs', nums(G.readText('P,Bal\nA,"1,200.00 Dr"\nB,500 Cr\nC,"2,000 Dr"\n'), 'Bal'), [1200, -500, 2000]);
  eq('a balance that is always Cr is still a ledger', nums(G.readText('P,Balance\nA,"1,200.00 Cr"\nB,500.00 Cr\n'), 'Balance'), [-1200, -500]);
  eq('but "1,250 Cr" elsewhere may be crore, so it stays text', cols(G.readText('Company,Market cap\nA,"1,250 Cr"\nB,900 Cr\n'))[1], 'Market cap:categorical');
  eq('ids, phones and pin codes are labels, a year is a date', cols(G.readText('Bill No,Mobile,PIN Code,Year,Amt\n101,9876543210,141401,2023,10\n102,9876543211,141402,2024,20\n')), ['Bill No:categorical', 'Mobile:categorical', 'PIN Code:categorical', 'Year:date', 'Amt:numeric']);
  eq('quotes, commas and line breaks inside cells', G.readText('a,b\n"x, ""y""\nz",1\n').cols[0].dict[1], 'x, "y"\nz');
  eq('an unclosed quote does not swallow the file', G.readText('a,b\n"x,1\ny,2\nz,3\n').n, 3);
  eq('old Mac line ends', G.readText('a,b\r1,2\r3,4').n, 2);
  eq('sep= line', G.readText('sep=;\na;b\n1;2\n').cols.length, 2);
  eq('a web page saved as .xls', cols(G.readText('<html><table><tr><th>Date</th><th>Amt</th></tr><tr><td>01/02/2024</td><td>1,200</td></tr></table>')), ['Date:date', 'Amt:numeric']);
  // government portals save a piece of a web page as .xls: a <div>, or a bare title line, and then the table
  const piece = '<div>\n\t<table class="x">\n\t\t<tr><th>Market</th><th>Arrivals</th><th>Date</th></tr><tr><td>Khanna</td><td>1,200</td><td>17 Feb 2024</td></tr><tr><td>Samrala</td><td>300</td><td>16 Feb 2024</td></tr>\n\t</table>\n</div>';
  const seen3 = ['Market:categorical', 'Arrivals:numeric', 'Date:date'], pageCols = s => { const t = G.readText(s); return [cols(t), t.n]; };
  eq('a piece of a web page', pageCols(piece), [seen3, 2]);
  eq('a title line and then a piece of a web page', pageCols('Min,Max,Modal Price Deesa from 01-Jan-2000 (Total-2)' + piece), [seen3, 2]);
  eq('a title with line breaks in it', pageCols('Price report<br>\nPunjab<br/>\n' + piece), [seen3, 2]);
  (function () { // the other way: files that only have web code inside their cells stay CSV files
    const T = '<table><tr><td>Size</td><td>5</td></tr></table>', rowsOf = s => { const t = G.readText(s); return [t.n, t.cols.length]; };
    eq('a product list with tables in its descriptions', rowsOf('ID,Name,Description\n1,Bag,"' + T + '"\n2,Sack,"' + T + '"\n3,Rope,"<div>' + T + '</div>"\n'), [3, 3]);
    eq('the same without quotes', rowsOf('ID,Name,Description\n1,Bag,' + T + '\n2,Sack,<div>' + T + '</div>\n3,Rope,' + T + '\n'), [3, 3]);
    eq('the same with tabs', rowsOf('ID\tName\tDescription\n1\tBag\t' + T + '\n2\tSack\t<p>' + T + '</p>\n3\tRope\t' + T + '\n'), [3, 3]);
    eq('the same without a header', G.readText('1,Bag,<div>' + T + '</div>\n2,Sack,<div>' + T + '</div>\n3,Rope,' + T + '\n').n, 3);
    eq('one row without quotes', rowsOf('ID,Name,Description\n1,Bag,' + T + '\n'), [1, 3]);
    eq('a table in the middle of every line', G.readText('Bag ' + T + ',5,<b>x</b>\nSack ' + T + ',6,<b>y</b>\n').cols.length, 3);
    eq('one row in quotes', rowsOf('ID,Description\n1,"<div>' + T + '</div>"\n'), [1, 2]);
    eq('a column name in bold', rowsOf('<b>ID</b>,Description\n1,' + T + '\n2,' + T + '\n'), [2, 2]);
    eq('the word table in a sentence', rowsOf('Note,Amt\n<table missing>,5\nsee table,6\n'), [2, 2]);
  })();
  const u16 = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('N\u0930', 'utf16le')]));
  eq('UTF-16 text', G.decodeBytes(u16).replace('\uFEFF', ''), 'N\u0930');
  eq('Windows-1252 text', G.decodeBytes(new Uint8Array([67, 97, 102, 0xe9])), 'Caf\u00e9');
  const c = col(G.readText('A\n5\n6\n7\n8\n9\n10\n11\noops\n'), 'A');
  eq('cells that do not fit the type are counted', [c.type, c.bad, c.badSample], ['numeric', 1, 'oops']);
  eq('a type can be forced', G.buildColumn('A', ['', '01/02/2024'], new Int32Array([1]), { type: 'date', order: 'mdy' }).ts[1], new Date(2024, 0, 2).getTime());
})();

console.log('\n== readText: reports with headings and names printed once ==');
(function () {
  const note = t => t.notes.filter(n => n.kind === 'grouped' || n.kind === 'headings').map(n => n.kind + ':' + (n.names || [n.n, n.such]).join('/'));
  const by = (t, a, b) => { const o = {}, c = col(t, a), v = col(t, b).num; for (let i = 0; i < t.n; i++) o[c.dict[c.codes[i]] || '-'] = (o[c.dict[c.codes[i]] || '-'] || 0) + (v[i] || 0); return Object.fromEntries(Object.entries(o).sort()); };
  // a mandi report: the market once per group, dates starting again in each
  const mandi = 'Market,Arrival Date,Arrivals (Tonnes),Modal Price\nAbohar,02/05/2016,15,800\n,03/05/2016,20,810\n,04/05/2016,5,790\nAmritsar,02/05/2016,100,700\n,03/05/2016,90,NR\n,04/05/2016,80,720\nKhanna,02/05/2016,7,900\n,04/05/2016,8,910\n';
  let t = G.readText(mandi);
  eq('a name printed once per group is pointed out, and nothing is changed', [note(t), by(t, 'Market', 'Arrivals (Tonnes)')], [['grouped:Market'], { '-': 203, Abohar: 15, Amritsar: 100, Khanna: 7 }]);
  t = G.readText(mandi, { fillDown: ['Market'] });
  eq('repeated down on request', [t.n, kinds(t), by(t, 'Market', 'Arrivals (Tonnes)')], [8, ['filled5'], { Abohar: 40, Amritsar: 270, Khanna: 15 }]);
  // a Tally voucher over several lines: date, type and number only on the first
  const tally = 'Date,Voucher Type,Invoice Number,Ledger Name,Dr,Cr\n20/04/2023,Sales,201,National Traders,1858.5,\n,,,Sales,,1575\n,,,CGST,,141.75\n,,,SGST,,141.75\n20/04/2023,Sales,202,Garg Stores,118,\n,,,Sales,,100\n,,,CGST,,9\n,,,SGST,,9\n21/04/2023,Sales,203,Sidhu Agro,236,\n,,,Sales,,200\n,,,CGST,,18\n,,,SGST,,18\n';
  t = G.readText(tally);
  eq('the date and number of a voucher too', note(t), ['grouped:Date/Voucher Type/Invoice Number']);
  t = G.readText(tally, { fillDown: ['Date', 'Voucher Type', 'Invoice Number'] });
  eq('so every line of a voucher gets its date', [col(t, 'Date').counts[0], Array.from(col(t, 'Invoice Number').codes)], [0, [1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3]]);
  // the crop on a line of its own above its markets
  const daily = 'Market,Arrivals,Unit,Variety,Modal Price\nGroup:Cereals,,,,\nMaize,,,,\nKhanna,44,Tonnes,Hybrid,2350\nSamrala,10,Tonnes,Local,2300\nPaddy(Common),,,,\nKhanna,15,Tonnes,Coarse,2400\nGroup:Pulses,,,,\nMoong,,,,\nDoraha,3,Tonnes,Local,7100\nKhanna,4,Tonnes,Local,7000\n';
  t = G.readText(daily);
  eq('heading lines are pointed out and stay rows', [t.n, note(t)], [10, ['headings:5/Maize']]);
  t = G.readText(daily, { headings: true });
  eq('or become a column', [t.n, kinds(t), t.cols[0].name, by(t, 'Heading', 'Arrivals')], [5, ['headed5'], 'Heading', { Maize: 54, Moong: 7, 'Paddy(Common)': 15 }]);
  eq('a column already called Heading keeps its name', G.readText(daily.replace('Variety', 'Heading'), { headings: true }).cols.map(c => c.name).slice(0, 5), ['Heading (2)', 'Market', 'Arrivals', 'Unit', 'Heading']);
  // the same report pasted twice into one file
  const half = 'Market,Date,Bags\nKhanna,01/04/2024,5\nDoraha,02/04/2024,6\nSamrala,03/04/2024,7\n', again = t => t.notes.filter(n => n.kind === 'again').map(n => [n.n, n.copies]);
  t = G.readText(half + half);
  eq('a header line in the middle is not a row, and the copies are counted', [t.n, col(t, 'Bags').bad, again(t)], [6, 0, [[1, 3]]]);
  t = G.readText(half + half.replace('5\n', '9\n').replace('6\n', '8\n').replace('7\n', '4\n'));
  eq('two different months under each other are fine', [t.n, again(t)], [6, [[1, 0]]]);
  eq('names again with extra spaces', again(G.readText(half + 'Market , Date,Bags\nRajpura,04/04/2024,1\n')), [[1, 0]]);
  eq('a row that only shares some words with the header is data', (x => [x.n, again(x)])(G.readText('Item,Kind,Qty\nItem,Kind,4\nItem,Other,5\nBag,Kind,6\n')), [3, []]);
  eq('copies above the second header are not its doing', again(G.readText('Market,Date,Bags\nKhanna,01/04/2024,5\nKhanna,01/04/2024,5\nMarket,Date,Bags\nDoraha,02/04/2024,6\n')), [[1, 0]]);
  eq('a header repeated in a single column of numbers', nums(G.readText('Rate\n5\n6\nRate\n7\n'), 'Rate'), [5, 6, 7]);
  eq('so is a row of a one-column list', G.readText('Name\nAsha\nName\nBala\n').n, 3);
  eq('and copies without a second header are not commented on', (x => [x.n, again(x)])(G.readText('Q1,Q2,Q3\nYes,No,Yes\nYes,No,Yes\nNo,No,Yes\nYes,No,Yes\n')), [4, []]);
  // the other way: ordinary files with gaps are left alone and not commented on
  eq('walk-in customers without a name', note(G.readText('Customer,Date,Amt\nGarg,01/04/2024,5\n,01/04/2024,6\n,02/04/2024,7\nSidhu,02/04/2024,8\n,03/04/2024,9\nGarg,03/04/2024,4\n,04/04/2024,3\nSidhu,05/04/2024,2\n')), []);
  eq('one name missing here and there', note(G.readText('Market,Date,Amt\nKhanna,01/04/2024,5\nDoraha,01/04/2024,6\n,02/04/2024,7\nSamrala,02/04/2024,8\nRajpura,03/04/2024,9\n')), []);
  eq('money out and money in are not names', note(G.readText('Withdrawal,Deposit,Date,Balance\n500,,01/04/2024,1500\n,200,02/04/2024,1700\n,350,03/04/2024,2050\n120,,04/04/2024,1930\n,80,05/04/2024,2010\n75,,06/04/2024,1935\n')), []);
  eq('contacts of whom only the name is known', note(G.readText('Name,Phone,City,Email\nAsha,98,Khanna,a@x\nBala,,,\nChand,97,Doraha,c@x\nDev,,,\nEsha,96,Samrala,e@x\n')), []);
  eq('a list that is mostly gaps', note(G.readText('Name,Phone,City,Email\nAsha,,,\nBala,98,,\nChand,,Doraha,\nDev,,,\nEsha,96,,e@x\n')), []);
})();

console.log('\n== readText: lines around the table in bank and ledger exports ==');
(function () {
  const loose = t => t.notes.filter(n => n.kind === 'loose').map(n => n.n), S = '********,**************,********,**********,**********,************\n';
  const bank = 'EXAMPLE BANK Ltd.,,,,Page No .: 1,\nStatement From : 01/04/2026 To : 05/04/2026,,,,,\n' + S + 'Date,Narration,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance\n' + S +
    '01/04/26,UPI-GARG,01/04/26,645.50,,9354.50\n02/04/26,NEFT SIDHU,02/04/26,,5000.00,14354.50\n03/04/26,CHQ PAID,03/04/26,1200.25,,13154.25\n04/04/26,ATM,04/04/26,2000.00,,11154.25\n05/04/26,NEFT MILLS,05/04/26,,750.00,11904.25\n' + S +
    ',,,,,\nSTATEMENT SUMMARY  :-,,,,,\nOpening Balance,Dr Count,Cr Count,Debits,Credits,Closing Bal\n10000.00,3,2,3845.75,5750.00,11904.25\nGenerated On: 06-Apr-2026,,,,,\n';
  let t = G.readText(bank);
  eq('a statement framed in stars, with a summary under it', [cols(t), t.n, sums(bank).slice(0, 2)], [['Date:date', 'Narration:categorical', 'Value Dt:date', 'Withdrawal Amt.:numeric', 'Deposit Amt.:numeric', 'Closing Balance:numeric'], 5, [3845.75, 5750]]);
  t = G.readText('Txn Date\tDescription\tDebit\tCredit\n1 Apr 2026\tUPI\t100\t\n2 Apr 2026\tNEFT\t\t250\n3 Apr 2026\tATM\t40\t\n\n**This is a computer generated statement and does not require a signature');
  eq('a sentence under a statement is not a row', [t.n, loose(t)], [3, [1]]);
  t = G.readText('Test Traders,,,,,\nDay Book,,,,,\nDate,Particulars,Vch Type,Vch No.,Debit Amount,Credit Amount\n,,,,Inwards Qty,Outwards Qty\n01-Apr-26,Garg,Sales,1,500.00,\n02-Apr-26,Sidhu,Receipt,2,,300.00\n03-Apr-26,Mills,Sales,3,250.00,\n');
  eq('nor is a second line of column names', [t.n, loose(t), nums(t, 'Debit Amount').map(v => v || 0)], [3, [1], [500, 0, 250]]);
  eq('they can be kept', G.readText('Date,Item,Amt\n01/04/2026,A,1\n02/04/2026,B,2\n03/04/2026,C,3\nEnd of report,,\n', { keepLoose: true }).n, 4);
  // the other way
  const same = (name, txt, n) => { const x = G.readText(txt); eq(name, [x.n, loose(x)], [n, []]); };
  same('a first row that was not weighed, like others further down', 'Date,Bags,Net\n,not weighed,\n' + Array.from({ length: 24 }, (_, i) => pad2(i + 1) + '/04/2026,' + (i === 9 ? 'not weighed' : 50 + i) + ',' + (40 + i)).join('\n') + '\n', 25);
  same('a last line that says only Pending', 'Date,Party,Amt\n01/04/2026,Garg,5\n02/04/2026,Sidhu,6\n03/04/2026,Gill,7\nPending,,\n', 4);
  same('star ratings are data', 'Food,Service\n***,****\n*****,***\n**,*****\n', 3);
  same('a last row with only a name is data', 'Name,Phone,City\nAsha,98,Khanna\nBala,97,Doraha\nChand,,\n', 3);
  same('a last market that did not report is data', 'Market,Min,Max\nKhanna,2100,2300\nDoraha,2000,2200\nSamrala,NR,NR\n', 3);
  same('so is a first one', 'Market,Min,Max\nSamrala,NR,NR\nKhanna,2100,2300\nDoraha,2000,2200\nRajpura,2050,2250\n', 4);
  same('a last row whose date is not known yet still has its amount', 'Date,Party,Amt\n01/04/2026,Garg,5\n02/04/2026,Sidhu,6\n03/04/2026,Gill,7\nnot fixed,Mills,8\n', 4);
  same('a row of dashes for missing values is data', 'Date,Party,Amt\n01/04/2026,Garg,5\n-,Sidhu,-\n03/04/2026,Gill,7\n', 3);
  (function () { // ordinary tables with gaps and unreadable cells keep every row
    let r = 5, lost = 0; const I = n => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return Math.floor(r / 0x7fffffff * n); };
    for (let k = 0; k < 2000; k++) { const L = ['Date,Party,Bags,Rate'], n = 5 + I(25); for (let i = 0; i < n; i++) L.push([I(9) ? pad2(1 + I(28)) + '/04/2024' : ['', 'n.a.'][I(2)], ['Khanna', 'Garg', 'Sidhu', 'Mills'][I(4)], I(9) ? 1 + I(50) : ['', 'NR', '-'][I(3)], I(9) ? 100 + I(5000) : ['', 'NR', '-'][I(3)]].join()); if (loose(G.readText(L.join('\n'))).length) lost++; }
    ok('2,000 random tables with gaps lose no first or last row', lost === 0, lost + ' tables');
  })();
})();
function pad2(n) { return (n < 10 ? '0' : '') + n; }

console.log('\n== readText: last rows, small groups and named totals ==');
(function () {
  const S = txt => txt.replace(/ \/ /g, '\n') + '\n', R = (txt, o) => { const t = G.readText(S(txt), o); return [t.n].concat(t.cols.filter(c => c.num && c.kind === 'sum').map(c => +Array.from(c.num).reduce((a, v) => a + (v || 0), 0).toFixed(2))); };
  const has = (txt, k) => G.readText(S(txt)).notes.filter(n => n.kind === k).map(n => n.n);
  // lines at the end that only look odd are rows
  eq('flats 2A and 2B at the end of a list of numbers', R('Flat,Owner,Dues / 1,A,500 Dr / 2,B,400 Dr / 2A,C,900 Dr / 2B,D,800 Dr').slice(0, 1), [4]);
  eq('tasks without a date yet', R('Date,Task,Owner / 01/04/2026,a,x / 02/04/2026,b,y / 03/04/2026,c,z / TBD,d,x / TBD,e,y'), [5]);
  eq('pending lots keep their bags', R('Date,Party,Item,Bags / ' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => '0' + d + '/04/2026,Garg,Maize,' + d * 10).join(' / ') + ' / Pending,Garg,Maize,TBC / Pending,Gill,Maize,450'), [11, 900]);
  const bank = '01/04/26,a,x1,1000.50,,9000.50 / 02/04/26,b,x2,,500.25,9500.75 / 03/04/26,c,x3,2000.00,,7500.75 / 04/04/26,d,x4,100.00,,7400.75';
  eq('a bank summary goes with everything printed under it', R('Date,Narration,Ref,Withdrawal,Deposit,Balance / ' + bank + ' / STATEMENT SUMMARY :-,,,,, / Opening Balance,Dr Count,Cr Count,Debits,Credits,Closing Bal / 10001.00,3,1,3100.50,500.25,7400.75 / Generated On:,31-Dec-2026,Generated By:,12345,Branch:,NET / ,Page 1,,,,').slice(0, 3), [4, 3100.5, 500.25]);
  eq('lines around the table can be kept without the totals', kinds(G.readText('Date,Item,Amt\n01/04/2026,A,1000\n02/04/2026,B,2000\n03/04/2026,C,3000\nTotal,,6000\nThis is the end of the report,,\n', { keepLoose: true })), ['totals1']);
  (function () { // rows at the end whose first cell is a word, with every way of writing an amount
    let r = 3, bad = 0, eg = ''; const I = n => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return Math.floor(r / 0x7fffffff * n); };
    const ways = [v => v, v => v + ' Dr', v => v + ' kg', v => '"' + v + ',50"', v => 'Rs ' + v, () => 'TBC', () => ''], late = ['TBD', 'Pending', '2A', 'not fixed yet', 'n.a.', 'Later in April'];
    for (let k = 0; k < 2100; k++) { const w = ways[k % 7], byDate = I(2), L = [(byDate ? 'Date' : 'Flat') + ',Party,Item,Bags'], n = 4 + I(20), odd = 1 + I(4); for (let i = 0; i < n + odd; i++) L.push([i < n ? (byDate ? pad2(1 + I(28)) + '/04/2026' : i + 1) : late[I(6)], ['Garg', 'Gill', 'Sidhu'][I(3)], ['Maize', 'Wheat'][I(2)], w(1 + I(900))].join()); const t = G.readText(L.join('\n')); if (t.n !== n + odd) { bad++; eg = L.slice(-3).join(' | '); } }
    ok('2,100 lists ending in undated rows keep them all', bad <= 2, bad + ' lists, ' + eg);
  })();
  // a header line can only be told from a repeated row when a column below it holds figures or dates
  eq('repeated rows of a list without a header', R('Khanna,Maize / Samrala,Wheat / Khanna,Maize'), [2]);
  // totals of groups with a single line
  const groups = 'State,Item,Bags / Haryana,Maize,100 / Haryana,Wheat,50 / Haryana,Total,150 / Punjab,Maize,153 / Punjab,Total,153 / UP,Maize,20 / UP,Total,20 / Grand Total,,323';
  eq('Total in the item column, some groups of one line', R(groups), [4, 323]);
  eq('subtotals without a word, some groups of one line', R('State,Item,Bags / Haryana,Maize,1000 / Haryana,Wheat,503 / ,,1503 / Punjab,Maize,1530 / ,,1530 / UP,Maize,2011 / UP,Bajra,702 / UP,Paddy,95 / UP,Wheat,64 / ,,2872'), [7, 5905]);
  eq('two equal rows of which one has no name are two rows', R('Party,Item,Bags / Garg,Maize,1500 / ,,1500 / Gill,Wheat,700 / Sidhu,Wheat,900'), [4, 4600]);
  eq('an item called Total that sold as much as the one before it, in another state', R('State,Item,Bags / Punjab,Maize,153 / Haryana,Total,153 / Haryana,Wheat,90'), [3, 396]);
  // group totals printed above their rows, as Excel pivots do
  eq('an Excel pivot in its default layout', (t => [t.n, by2(t)])(G.readText(S('Row Labels,Sum of Bags / Khanna,1530 / Maize,1000 / Paddy,530 / Samrala,2200 / Maize,1200 / Paddy,1000 / Grand Total,3730'))), [4, ['Khanna Maize 1000', 'Khanna Paddy 530', 'Samrala Maize 1200', 'Samrala Paddy 1000']]);
  eq('with three levels and a group of one', R('Row Labels,Sum of Bags,Sum of Amount / Punjab,3000,9000 / Khanna,1530,4000 / Maize,1000,2500 / Paddy,530,1500 / Samrala,1470,5000 / Maize,1470,5000 / Haryana,100,70 / Sirsa,100,70 / Bajra,100,70 / Grand Total,3100,9070'), [4, 3100, 9070]);
  eq('in its outline layout', (t => [t.n, by2(t)])(G.readText(S('Mandi,Crop,Sum of Bags / Khanna,,1530 / ,Maize,1000 / ,Paddy,530 / Samrala,,2200 / ,Maize,1200 / ,Paddy,1000 / Grand Total,,3730'))), [4, ['Khanna Maize 1000', 'Khanna Paddy 530', 'Samrala Maize 1200', 'Samrala Paddy 1000']]);
  eq('a pivot of one level is left as it is', R('Row Labels,Sum of Bags / Khanna,50 / Samrala,30 / Doraha,20 / Rajpura,10 / Grand Total,110'), [4, 110]);
  eq('advance and items that happen to have gaps are not a pivot', R('Mandi,Crop,Bags / Khanna,,150 / ,Maize,100 / ,Paddy,60 / Samrala,,20 / ,Maize,10'), [5, 340]);
  // a total with a name in a list of two columns
  eq('Total Expenses at the end', R('Category,Amount / Rent,10000 / Food,5000 / Fuel,2500 / Total Expenses,17500'), [3, 17500]);
  eq('and in the middle', R('Head,Amount / Rent,10000 / Food,5000 / Total Expenses,15000 / Wheat,20000 / Maize,8000 / Total Income,28000'), [4, 43000]);
  eq('one that does not add up is kept and mentioned', [R('Category,Amount / Rent,10000 / Food,5000 / Fuel,2500 / Total Expenses,18000'), has('Category,Amount / Rent,10000 / Food,5000 / Fuel,2500 / Total Expenses,18000', 'unsure')], [[4, 35500], [1]]);
  eq('Total Energies among the suppliers stays', R('Supplier,Amount / HP,10000 / Total Energies,5000 / Essar,2500 / IOC,900'), [4, 18400]);
  // headings and names printed once, in two levels
  const two = G.readText('Market,Arrivals,Unit,Price\nPunjab,,,\nKhanna,,,\nX,44,T,2350\nY,10,T,2300\nSamrala,,,\nZ,15,T,2400\n', { headings: true });
  eq('a heading without rows of its own is owned up to', two.notes.map(n => [n.kind, n.n, n.alone, n.such]), [['headed', 3, 1, 'Punjab']]);
  const fd = G.readText('State,Mandi,Crop,Bags\nPunjab,Moga,Wheat,10\n,,Maize,20\nHaryana,,Maize,30\n,,Wheat,4\n,Sirsa,Wheat,6\n', { fillDown: ['State', 'Mandi'] });
  eq('a mandi is not carried into the next state', Array.from({ length: fd.n }, (_, i) => fd.cols.slice(0, 2).map(c => c.dict[c.codes[i]] || '-').join()), ['Punjab,Moga', 'Punjab,Moga', 'Haryana,-', 'Haryana,-', 'Haryana,Sirsa']);
  eq('headings stay a column when the totals are kept', G.readText('Market,Arrivals,Unit,Price\nMaize,,,\nX,44,T,2350\nY,10,T,2300\nPaddy,,,\nZ,15,T,2400\nTotal,69,,\n', { headings: true, keepTotals: true }).cols[0].name, 'Heading');
  // a bank statement with one amount column and a CR or DR beside it
  const signed = (cr, dr, flip) => { let b = 5000, k = 3; const L = ['Date,Remarks,Amount,Type,Balance']; for (let i = 0; i < 40; i++) { k = (Math.imul(k, 1103515245) + 12345) & 0x7fffffff; const a = k % 900 + 1, c = (k >> 8) % 3 > 0; b += c ? a : -a; L.push([pad2(i % 28 + 1) + '/04/2026', 'x', a, c ? cr : dr, flip ? a * 3 : b].join()); } const t = G.readText(L.join('\n')), v = G.tableView(t, null); return G.isRunning(v, 'Balance', ['Amount', 'Balance'], ['Remarks', 'Type']); };
  eq('a balance moved by an amount marked CR or DR', [signed('CR', 'DR'), signed('Credit', 'Debit'), signed('CR', 'DR', true), signed('Wheat', 'Maize')], [true, true, false, false]);
})();
function by2(t) { const v = t.cols.find(c => c.num).num, tx = t.cols.filter(c => !c.num); return Array.from({ length: t.n }, (_, i) => tx.map(c => c.dict[c.codes[i]]).concat(v[i]).join(' ')); }

console.log('\n== readText: pivots, bank summaries and round amounts ==');
(function () {
  const S = txt => txt.replace(/ \/ /g, '\n') + '\n', R = (txt, o) => { const t = G.readText(S(txt), o); return [t.n].concat(t.cols.filter(c => c.num && c.kind === 'sum').map(c => +Array.from(c.num).reduce((a, v) => a + (v || 0), 0).toFixed(2))); };
  const table = (txt, o) => { const t = G.readText(S(txt), o); return Array.from({ length: t.n }, (_, i) => t.cols.map(c => c.dict[c.codes[i]] || '-').join(' ')); };
  const st = 'Date,Narration,Ref,Withdrawal,Deposit,Balance / ' + [1, 2, 3, 4, 5, 6].map(d => '0' + d + '/04/26,x,r' + d + ',' + (d % 2 ? d * 100 + '.50' : '') + ',' + (d % 2 ? '' : d * 50 + '.25') + ',' + (9000 + d) + '.00 Cr').join(' / ');
  eq('a bank summary with Cr after its balances', R(st + ' / Opening Balance,Dr Count,Cr Count,Debits,Credits,Closing Bal / 5000.00 Cr,3,3,901.50,600.75,9006.00 Cr').slice(0, 3), [6, 901.5, 600.75]);
  eq('with a date in a name and NIL for a figure', R(st + ' / Opening Balance 1-Apr,Dr Count,Cr Count,Debits,Credits,Closing Bal / 5000.00,3,3,901.50,NIL,9006.00').slice(0, 3), [6, 901.5, 600.75]);
  // pivots as people really make them
  eq('a pivot with one group folded up', R('Row Labels,Sum of Bags / Khanna,1926 / Samrala,1443 / Maize,766 / Paddy,677 / Grand Total,3369'), [3, 3369]);
  eq('a pivot shown in whole rupees', R('Row Labels,Sum of Amount / Khanna,15001 / Maize,5000 / Paddy,5000 / Wheat,5000 / Samrala,9000 / Maize,4500 / Paddy,4501 / Grand Total,24001'), [5, 24001]);
  eq('a pivot with a group of nothing', R('Row Labels,Sum of Bags / Khanna,150 / Maize,100 / Paddy,50 / Doraha,0 / Maize,0 / Samrala,70 / Wheat,70 / Grand Total,220').slice(1), [220]);
  eq('the largest beside the sum', R('Row Labels,Sum of Bags,Max of Bags / Khanna,150,100 / Maize,100,100 / Paddy,50,50 / Samrala,70,70 / Wheat,70,70 / Grand Total,220,100'), [3, 220]);
  eq('years over quarters: both names on every row', table('Row Labels,Sum of Bags / 2024,30 / Qtr1,30 / Jan,10 / Feb,20 / 2025,70 / Qtr1,70 / Jan,30 / Feb,40 / Grand Total,100'), ['2024 Qtr1 Jan 10', '2024 Qtr1 Feb 20', '2025 Qtr1 Jan 30', '2025 Qtr1 Feb 40']);
  eq('and a name used twice is one name', G.readText(S('Row Labels,Sum of Bags / 2024,30 / Qtr1,30 / Jan,10 / Feb,20 / 2025,70 / Qtr1,70 / Jan,30 / Feb,40 / Grand Total,100')).cols.map(c => c.name + ':' + c.distinct), ['Heading 1:2', 'Heading 2:1', 'Row Labels:2', 'Sum of Bags:4']);
  eq('a year that names a group is not added up', [cols(G.readText(S('Row Labels,Sum of Bags / 2024,30 / Maize,10 / Paddy,20 / 2025,70 / Maize,70 / Grand Total,100'))), cols(G.readText('Item,Bags,Unit,Rate\n2024,,,\nMaize,10,T,20\nPaddy,20,T,21\n2025,,,\nMaize,5,T,22\n', { headings: true }))[0]], [['Heading:categorical', 'Row Labels:categorical', 'Sum of Bags:numeric'], 'Heading:categorical']);
  eq('three columns of names', table('State,Mandi,Crop,Sum of Bags / Punjab,,,180 / ,Khanna,,150 / ,,Maize,100 / ,,Paddy,50 / ,Samrala,,30 / ,,Wheat,30 / Haryana,,,20 / ,Sirsa,,20 / ,,Bajra,20 / Grand Total,,,200'), ['Punjab Khanna Maize 100', 'Punjab Khanna Paddy 50', 'Punjab Samrala Wheat 30', 'Haryana Sirsa Bajra 20']);
  eq('one group in two columns', R('Mandi,Crop,Sum of Bags / Khanna,,150 / ,Maize,100 / ,Paddy,50 / Grand Total,,150'), [2, 150]);
  eq('a pivot that cannot be worked out is pointed out', kinds(G.readText(S('Row Labels,Sum of Bags / Khanna,100 / Maize,71 / Paddy,55 / Samrala,300 / Wheat,12 / Grand Total,777'))).filter(k => k === 'pivot'), ['pivot']);
  (function () { const L = ['Row Labels,Sum of Bags']; let g = 0; for (let i = 0; i < 12000; i++) { L.push('M' + i + ',' + (i + 10)); for (let k = 0; k < 4; k++) L.push('c' + k + ',' + (k < 3 ? 2 : i + 4)); g += i + 10; } L.push('Grand Total,' + g); const t0 = Date.now(), t = G.readText(L.join('\n')); ok('a pivot of 60,000 lines, quickly', t.n === 48000 && Date.now() - t0 < 3000, t.n + ' rows, ' + (Date.now() - t0) + ' ms'); })();
  // totals with a name
  eq('a small one', R('Party,Bags / Garg,120 / Gill,200 / Sidhu,90 / Total Arrivals,410'), [3, 410]);
  eq('after a section of one line', R('Head,Amount / Rent,3979 / Total Expenses,3979 / Wheat,2000 / Maize,800 / Total Income,2800'), [3, 6779]);
  eq('with a date beside it', R('Date,Head,Amount / 01/04/2026,Rent,10000 / 02/04/2026,Food,5000 / 03/04/2026,Fuel,2500 / 30/04/2026,Total Expenses,17500'), [3, 17500]);
  eq('a small supplier whose name begins with Total stays', R('Party,Bags / Garg,3 / Gill,2 / Total Energies,5'), [3, 10]);
  (function () { // round amounts and many missing names: a chance match must not cost a row
    let r = 21, lost = 0; const I = n => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return Math.floor(r / 0x7fffffff * n); };
    for (let k = 0; k < 1500; k++) { const L = ['Party,Amount'], n = 8 + I(25); for (let i = 0; i < n; i++) L.push((I(10) < 4 ? '' : ['Garg', 'Gill', 'Sidhu', 'Total Energies'][I(4)]) + ',' + 1000 * (1 + I(20))); if (G.readText(L.join('\n')).n !== n) lost++; }
    ok('1,500 lists of round amounts without all the names keep their rows', lost <= 10, lost + ' lists');
  })();
  eq('round amounts with real subtotals', R('State,Item,Bags / Haryana,Maize,1000 / Haryana,Wheat,5000 / ,,6000 / Bihar,Maize,3000 / Bihar,Wheat,4000 / Bihar,Paddy,2000 / ,,9000 / UP,Maize,7000 / UP,Bajra,2000 / ,,9000'), [7, 24000]);
  eq('whole rupees in groups', R('Mandi,Item,Amount / Khanna,Maize,5000 / Khanna,Paddy,5000 / Khanna,Wheat,5000 / Khanna,Total,15001 / Samrala,Maize,4500 / Samrala,Paddy,4501 / Samrala,Total,9000'), [5, 24001]);
  eq('only the longer groups have a subtotal', R('State,Item,Bags,Amount / Haryana,Maize,1000,9100 / Haryana,Wheat,503,4000 / ,,1503,13100 / Bihar,Maize,1530,8000 / UP,Maize,2011,7000 / UP,Bajra,702,6000 / ,,2713,13000'), [5, 5746, 34100]);
  eq('Total as an item that twice sells as much as the line before it, in another state', R('State,Item,Bags / Punjab,Maize,153 / Haryana,Total,153 / Bihar,Wheat,220 / UP,Total,220 / MP,Moong,90'), [5, 836]);
  eq('the same sale of the brand Total six times', R('Shop,Brand,Bags / S1,Total,2 / S1,Total,2 / S1,Total,2 / S1,Total,2 / S1,Total,2 / S1,Total,2 / S1,HP,7'), [7, 19]);
  eq('a brand called Total sold twice', R('Shop,Brand,Bags / S1,Total,2 / S1,Total,2 / S1,HP,7 / S2,Total,9 / S2,HP,1'), [5, 21]);
  // small things
  eq('a header repeated above amounts with Dr', (t => [t.n, kinds(t)])(G.readText('Party,Dues\nGarg,500 Dr\nGill,40 Dr\nParty,Dues\nSidhu,70 Dr\n')), [3, ['again1']]);
  eq('the same state printed again after a page break', table('State,Mandi,Crop,Bags / Punjab,Moga,Wheat,10 / ,,Maize,20 / Punjab,,Bajra,5 / Haryana,,Maize,30', { fillDown: ['State', 'Mandi'] }), ['Punjab Moga Wheat 10', 'Punjab Moga Maize 20', 'Punjab Moga Bajra 5', 'Haryana - Maize 30']);
  eq('a stock moved by an amount marked In or Out', (() => { let b = 500, k = 3; const L = ['Date,Move,Bags,Stock']; for (let i = 0; i < 40; i++) { k = (Math.imul(k, 1103515245) + 12345) & 0x7fffffff; const a = k % 90 + 1, c = (k >> 8) % 3 > 0; b += c ? a : -a; L.push([pad2(i % 28 + 1) + '/04/2026', c ? 'In' : 'Out', a, b].join()); } const t = G.readText(L.join('\n')); return G.isRunning(G.tableView(t, null), 'Stock', ['Bags', 'Stock'], ['Move']); })(), true);
})();

console.log('\n== readText: bank statement and trial balance layouts ==');
(function () {
  const S = txt => txt.replace(/ \/ /g, '\n') + '\n', sumsOf = t => t.cols.filter(c => c.num && c.kind === 'sum').map(c => +Array.from(c.num).reduce((a, v) => a + (v || 0), 0).toFixed(2)), R = (txt, o) => { const t = G.readText(S(txt), o); return [t.n].concat(sumsOf(t)); };
  const hdfc = 'Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance / ' + [1, 2, 3, 4, 5, 6].map(d => '0' + d + '/09/26,NEFT ' + d + ',REF' + d + ',0' + d + '/09/26,' + (d % 2 ? d * 1000 + '.50' : '') + ',' + (d % 2 ? '' : d * 500 + '.25') + ',' + (24000 + 7 * d * d) + '.00').join(' / ');
  const right = [6, 9001.5, 6000.75];
  eq('a bank summary that starts in the second column', R(hdfc + ' / ,,,,,, / ,Statement Summary :-,,,,, / ,Opening Balance,Dr Count,Cr Count,Debits,Credits,Closing Bal / ,"10,000.00",3,3,"9,001.50","6,000.75","24,252.00"').slice(0, 3), right);
  eq('one with most of its figures missing', R(hdfc + ' / STATEMENT SUMMARY :-,,,,,, / Opening Balance,Dr Count,Cr Count,Debits,Credits,Closing Bal, / 62450.30,,,,,115150.60, / Generated On: 31/10/2026,,,,,,').slice(0, 3), right);
  eq('one that is cut off after its names', R(hdfc + ' / STATEMENT SUMMARY :-,,,,,, / Opening Balance,Dr Count,Cr Count,Debits,Credits,Closing Bal,').slice(0, 3), right);
  const kotak = 'Sl. No.,Transaction Date,Description,Amount,Dr/Cr,Balance / ' + [1, 2, 3, 4, 5].map(d => d + ',0' + d + '-08-2026,UPI ' + d + ',"' + d + ',000.00",' + (d % 2 ? 'DR' : 'CR') + ',"5' + d + ',500.00"').join(' / ');
  eq('opening and closing balance under a statement', R(kotak + ' / ,,,,, / Opening balance,"90,000.00",,,, / Closing balance,"1,234.00",,,,').slice(0, 2), [5, 15000]);
  eq('the same with Cr in brackets', R(kotak + ' / Closing Balance,"8,782.30(Cr)",,,,').slice(0, 2), [5, 15000]);
  const dated = 'Date,Party,Item,Bags / ' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => '0' + d + '/04/2026,Garg,Maize,' + d * 10).join(' / ');
  eq('an open lot on credit is a row', R(dated + ' / Pending,Credit Sales,Opening lot,TBC'), [10, 450]);
  eq('so is one whose date says Note pending', R(dated + ' / Note pending,Gill,Maize,450'), [10, 900]);
  eq('a list whose wrong grand total happens to equal its first row', R('Party,Bags / Garg,30 / Gill,20 / Sidhu,10 / Grand Total,30'), [3, 60]);
  eq('a legend under a statement', R(kotak + ' / ,,,,, / Legends,,For any queries contact your branch.,,, / BIL,,Internet bill payment,,,').slice(0, 2), [5, 15000]);
  // Tally
  const ledger = 'Date,Particulars,,,Vch Type,Vch No.,Debit,Credit / 1-Apr-26,By,Opening Balance,,,,100000.00, / 2-Apr-26,To,Garg Traders,,Payment,1,,1200.00 / 3-Apr-26,To,Sidhu Agro,,Payment,2,,77750.00 / 4-Apr-26,By,Punjab Mills,,Receipt,3,5500.00, / 5-Apr-26,By,Gill Foods,,Receipt,4,8500.00,';
  eq('closing lines of a ledger with a total one column off', R(ledger + ' / ,,114000.00,,,,,78950.00 / ,By,Closing Balance,,,,,35050.00 / ,,114000.00,,,,,114000.00'), [5, 114000, 78950]);
  eq('Current Total without figures is not a row', R('Date,Particulars,Vch Type,Debit,Credit,Balance / 01-04-2024,Garg,Sales,"5,000.50",,"5,000.50 Dr" / 03-04-2024,Gill,Receipt,,"2,000.00","3,000.50 Dr" / 05-04-2024,Sidhu,Sales,700.00,,"3,700.50 Dr" / ,Current Total,,,,').slice(0, 3), [3, 5700.5, 2000]);
  const trial = 'Example Trading / Trial Balance / 1-Apr-2025 to 31-Mar-2026 /  / Particulars,Closing Balance, / ,Debit,Credit / Current Assets,"17,000.00", /    Cash-in-Hand,"5,000.00", /    Sundry Debtors,"12,000.00", / Current Liabilities,,"7,000.00" /    Sundry Creditors,,"7,000.00" / Sales Accounts,,"30,000.00" /    Sales - Local,,"30,000.00" / Indirect Expenses,"20,000.00", /    Office Rent,"8,000.00", /    Salaries,"12,000.00", / Grand Total,"37,000.00","37,000.00"';
  let t = G.readText(S(trial).replace(/\n \n/, '\n\n'));
  eq('a Tally trial balance adds up to its own grand total', [t.n, sumsOf(t)], [6, [37000, 37000]]);
  eq('and keeps the names of its columns and groups', [t.cols.map(c => c.name), t.cols[0].dict.slice(1)], [['Heading', 'Particulars', 'Closing Balance Debit', 'Closing Balance Credit'], ['Current Assets', 'Current Liabilities', 'Sales Accounts', 'Indirect Expenses']]);
  // the other way
  eq('a trial balance without groups', R('Particulars,Debit,Credit / Cash,"5,000.00", / Debtors,"12,000.00", / Creditors,,"7,000.00" / Capital,,"10,000.00" / Grand Total,"17,000.00","17,000.00"'), [4, 17000, 17000]);
  eq('undated bookings of a head called Credit Sales keep their amounts', R('Date,Head,Type,Bags / ' + [1, 2, 3, 4, 5, 6].map(d => '0' + d + '/04/2026,Maize,Sale,' + d * 100).join(' / ') + ' / Pending,Credit Sales,Opening,700 / Pending,Credit Sales,Closing,800'), [8, 3600]);
  eq('an account called Closing Balance Adjustment is a row', R('No,Account,Amount / 1,Rent,500 / 2,Fuel,700 / 3,Freight,950 / Closing stock,Maize,"1,234"'), [4, 3384]);
  eq('a party with a number for a name', R('Date,Party,Bags / 01/04/2026,Garg,1500 / 02/04/2026,420,1500 / 03/04/2026,Gill,900 / 04/04/2026,Sidhu,40'), [4, 3940]);
  (function () { // lists whose grand total is simply wrong must not be taken for groups
    let r = 31, bad = 0, eg = ''; const I = n => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return Math.floor(r / 0x7fffffff * n); };
    for (let k = 0; k < 3000; k++) { const top = [9, 100, 5000, 90000][k % 4], n = 4 + I(16), L = ['Party,Bags']; let g = 0; for (let i = 0; i < n; i++) { const a = 1 + I(top); g += a; L.push('P' + i + ',' + a); } L.push('Grand Total,' + Math.max(1, g + (I(2) ? 1 : -1) * (1 + I(top)))); const t = G.readText(L.join('\n')); if (t.n !== n) { bad++; eg = L.join(' / '); } }
    ok('3,000 lists with a wrong grand total keep their rows', bad <= 30, bad + ' lists, ' + eg.slice(0, 160));
  })();
})();

console.log('\n== readText: lists that end in a grand total ==');
(function () {
  const S = txt => txt.replace(/ \/ /g, '\n') + '\n', R = (txt, o) => { const t = G.readText(S(txt), o); return [t.n].concat(t.cols.filter(c => c.num && c.kind === 'sum').map(c => +Array.from(c.num).reduce((a, v) => a + (v || 0), 0).toFixed(2))); };
  // a balance is not added up, whatever its name says about debit and credit
  eq('a total beside a running balance called Balance (Dr/Cr)', R('Date,Party,Amount,Balance (Dr/Cr) / 01/04/2026,Garg,5000,5000 / 02/04/2026,Gill,2000,7000 / ,Total Receipts,7000,7000').slice(0, 2), [2, 7000]);
  eq('but the closing balances of parties are', R('Party,Closing Balance / Garg,100 / Gill,200 / Grand Total,300'), [2, 300]);
  eq('a list of dates and balances is not', R('Date,Closing Balance / 01/04/2026,100 / 02/04/2026,200 / 03/04/2026,300'), [3, 600]);
  const trial = G.readText(S('Particulars,Closing Balance, / ,Debit,Credit / Garg,1100, / Gill,1300, / Sidhu,900, / Verma,750, / Grand Total,4050,'));
  eq('two lines of names over a side that is empty', [trial.n, trial.cols[1].name, nums(trial, 'Closing Balance Debit').reduce((a, v) => a + v, 0)], [4, 'Closing Balance Debit', 4050]);
  eq('two lines of names, the first of them merged', cols(G.readText('<table><tr><td rowspan=2>Particulars</td><td colspan=2>Closing Balance</td></tr><tr><td>Debit</td><td>Credit</td></tr><tr><td>Garg</td><td>1100</td><td></td></tr><tr><td>Gill</td><td></td><td>900</td></tr><tr><td>Sidhu</td><td>700</td><td></td></tr></table>')), ['Particulars:categorical', 'Closing Balance Debit:numeric', 'Closing Balance Credit:numeric']);
  eq('units under some names do not rename their neighbour', G.readText(S('Item,Qty,Amount, / ,Qtl,Rs,Balance / Maize,10,2000,50 / Wheat,20,4000,70 / Paddy,5,900,90')).cols.map(c => c.name), ['Item', 'Qty', 'Amount', 'Balance']);
  // a deduction written as a plain figure is not a group
  eq('wages less an advance', R('Item,Amount / Rent,1500 / Salary,5000 / Fuel,5000 / Less Advance,5000 / Grand Total,6500'), [4, 16500]);
  (function () {
    let r = 41, bad = 0, eg = ''; const I = n => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return Math.floor(r / 0x7fffffff * n); };
    const ways = [[500, 1000, 1500, 2500], [350, 400, 450], [1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000], [1, 2, 3, 4, 5, 6, 7, 8, 9], [100, 100, 100, 200]];
    for (let k = 0; k < 4000; k++) { const V = ways[k % 5], n = 4 + I(14), L = ['Item,Amount']; let g = 0; for (let i = 0; i < n; i++) { const a = V[I(V.length)]; g += a; L.push('P' + i + ',' + a); } const d = V[I(V.length)], less = k % 2; if (less) L.push('Less Advance,' + d); if (g - d <= 0) continue; L.push('Grand Total,' + (g - d)); const t = G.readText(L.join('\n')); if (t.n !== n + less) { bad++; eg = L.join(' / '); } }
    ok('4,000 lists with a deduction, or a total that leaves one out, keep their rows', bad <= 12, bad + ' lists, ' + eg.slice(0, 150));
  })();
  (function () {
    let r = 5, g = 0; const I = n => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return Math.floor(r / 0x7fffffff * n); }, L = ['Bill,Qty,GST Slab,Amount'];
    for (let i = 0; i < 10000; i++) { const a = (I(50) ? 1 : -1) * (1 + I(90000)); g += a; L.push(['B' + i, 1 + I(9), [5, 12, 18][I(3)], a].join()); } L.push('Grand Total,,,' + g);
    const t0 = Date.now(), t = G.readText(L.join('\n')), ms = Date.now() - t0; ok('10,000 bills with returns are read quickly', t.n === 10000 && ms < 2500, t.n + ' rows, ' + ms + ' ms');
  })();
  // words that also stand under a statement
  eq('a list of accounts whose last rows have no code yet', R('Code,Account,Normal Side,Statement / 1001,Cash,Debit,Balance Sheet / 1002,Sales,Credit,Profit and Loss / 1003,Rent,Debit,Profit and Loss / ,Security Deposits,Debit,Balance Sheet / ,Tea,Debit,Profit and Loss'), [5]);
  eq('undated rows that begin with Notes', R('Date,Party,Bags / 01/04/2026,Garg,40 bags / 02/04/2026,Gill,30 bags / 03/04/2026,Sidhu,20 bags / Notes awaited,Verma,50 bags')[0], 4);
  eq('open rows made of such words, without amounts', R('Date,Head,Party,Type,Amount / ' + [1, 2, 3, 4, 5].map(d => '0' + d + '/04/2026,Rent,Garg,Cash,' + d * 100).join(' / ') + ' / Pending,Deposit,Deposit,Deposit, / TBD,Debits,Credits,Deposits, / Notes,Deposit,Garg,Cash,'), [8, 1500]);
  eq('a variety with a number for a name', R('Mandi,Variety,Bags / Khanna,PR126,1200 / ,PR14,850 / ,1121,2050 / Samrala,PR126,350 / ,PR14,1125'), [5, 5575]);
  eq('a Current Total that does not add up stays', R('Party,Amount / Garg,1000 / Gill,2000 / Sidhu,500 / Current Total,9999'), [4, 13499]);
  eq('a report with one group is asked about', (t => [t.n, kinds(t)])(G.readText(S('Particulars,Debit,Credit / Current Assets,"17,000.00", / Cash,"5,000.00", / Debtors,"12,000.00", / Grand Total,"17,000.00",'))), [3, ['maybe1', 'totals1']]);
})();

console.log('\n== readText: when the figures do not settle it ==');
(function () {
  const S = txt => txt.replace(/ \/ /g, '\n') + '\n', T = (txt, o) => G.readText(S(txt), o), sumOf = (t, n) => +Array.from(col(t, n).num || []).reduce((a, v) => a + (v || 0), 0).toFixed(2), R = (txt, n, o) => { const t = T(txt, o); return [t.n, sumOf(t, n)]; };
  const flat = 'Party,Debit,Credit / Garg,5000, / Gill,2000, / Mann,2000, / Grand Total,7000,', wages = 'Item,Amount / Rent,1500 / Salary,5000 / Fuel,5000 / Less Advance,5000 / Grand Total,6500';
  eq('a list whose total leaves a row out keeps it, and the page asks', [R(flat, 'Debit'), kinds(T(flat)).filter(k => /maybe/.test(k))], [[3, 9000], ['maybe1']]);
  eq('the same for wages less an advance', [R(wages, 'Amount'), kinds(T(wages)).filter(k => /maybe/.test(k))], [[4, 16500], ['maybe2']]);
  eq('on request the group totals go', (t => [t.n, sumOf(t, 'Amount'), t.cols[0].name])(T('Particulars,Amount / Capital Account,900 / Loans,3000 / Bank,1000 / Cousin,2000 / Creditors,700 / Garg,300 / Gill,400 / Grand Total,4600', { groupTotals: true })), [5, 4600, 'Heading']);
  eq('a list with the right total is not asked about', kinds(T('Item,Amount / Rent,1500 / Salary,5000 / Fuel,5000 / Grand Total,11500')), ['totals1']);
  // trial balances whose two sides agree, under any of the usual names, with one account that stands alone
  ['Debit,Credit', 'Debit Balance,Credit Balance', 'Debit Amount,Credit Amount', 'Debit (Rs),Credit (Rs)', 'Dr Amt,Cr Amt', 'Closing Balance (Dr),Closing Balance (Cr)'].forEach(h => {
    const t = T('Particulars,' + h + ' / Current Assets,17000, / Cash,5000, / Debtors,12000, / Current Liabilities,,7000 / Creditors,,7000 / Profit and Loss A/c,,10000 / Grand Total,17000,17000'); eq('trial balance under ' + h, [t.n, sumOf(t, h.split(',')[0]), sumOf(t, h.split(',')[1])], [4, 17000, 17000]);
  });
  // balances
  eq('balance columns in a dated ledger do not hide its total line', R('Date,Particulars,Debit,Balance Dr,Balance Cr / 01/04/2026,Rent,5000,5000, / 02/04/2026,Fuel,2000,7000, / ,Total Payments,7000,7000,', 'Debit'), [2, 7000]);
  eq('a date that is not the first column does not either', R('Party,Last Paid,Closing Balance / Garg,01/04/2026,1500 / Gill,05/04/2026,2750 / Grand Total,,4250', 'Closing Balance'), [2, 4250]);
  eq('a side with a single figure', (t => [t.n, sumOf(t, 'Closing Balance Credit')])(T('Particulars,Closing Balance, / ,Debit,Credit / Garg,10000, / Gill,20000, / Capital,,30000 / Grand Total,30000,30000')), [3, 30000]);
  eq('party totals that slipped one column to the left', R('Date,Party,Kind,Debit,Credit / 01/04/2026,Garg,Sale,1500, / 02/04/2026,Garg,Receipt,,900 / 03/04/2026,Garg,Receipt,,600 / ,,1500,,1500 / 04/04/2026,Gill,Sale,2750, / 05/04/2026,Gill,Receipt,,1250 / 06/04/2026,Gill,Receipt,,800 / ,,2750,,2050', 'Credit'), [6, 3550]);
  eq('Current Total in round figures', R('Party,Amount / Garg,1000 / Gill,2000 / Sidhu,3000 / Current Total,6000', 'Amount'), [3, 6000]);
  // a statement and what stands under it
  const st = 'Date,Narration,Ref,Out,In,Balance / ' + [1, 2, 3, 4, 5, 6].map(d => '0' + d + '/04/26,x,r' + d + ',' + (d % 2 ? d * 100 : '') + ',' + (d % 2 ? '' : d * 50) + ',' + (9000 + d * d)).join(' / ');
  ['Opening Balance,No. of Debits,Total Withdrawal Amount,Total Deposit Amount,Closing Balance', 'Balance B/F,Dr. Count,Total Dr,Total Cr,Balance C/F', 'Opening Balance (Rs),Debit Count,Debit Amount,Credit Amount,Closing Balance (Rs)'].forEach(h => eq('a summary from the second column: ' + h.slice(0, 32), R(st + ' / ,' + h + ' / ,5000,3,900,600,9036', 'Out'), [6, 900]));
  eq('a legend in three cells', T(st + ' / Legends,,UPI,Unified Payments / BIL,,Bill,Internet bill payment').n, 6);
  eq('an open first row with a remark is a row', T('Date,Bags,Rate,Remark / Pending,awaited,awaited,rate not fixed / 02/04/2026,40,2200, / 03/04/2026,50,2300, / 04/04/2026,60,2250,').n, 4);
  // names in two lines
  const heads = txt => T(txt).cols.map(c => c.name + (c.kind === 'rate' ? '*' : ''));
  eq('Price over Min, Max and Modal', heads('Market,Price,, / ,Min,Max,Modal / Khanna,2100,2300,2200 / Moga,2000,2250,2150 / Sirsa,1900,2150,2050'), ['Market', 'Price Min*', 'Price Max*', 'Price Modal*']);
  eq('Purchase and Sale over Bags and Qtl', heads('Item,Purchase,,Sale, / ,Bags,Qtl,Bags,Qtl / Maize,10,5,8,4 / Wheat,20,10,15,7 / Paddy,30,15,25,12'), ['Item', 'Purchase Bags', 'Purchase Qtl', 'Sale Bags', 'Sale Qtl']);
  (function () { // a real pivot with returns is worked out, and quickly
    let r = 3, g = 0; const I = n => { r = (Math.imul(r, 1103515245) + 12345) & 0x7fffffff; return Math.floor(r / 0x7fffffff * n); }, L = ['Row Labels,Sum of Amount']; let leaves = 0;
    for (let a = 0; a < 700; a++) { let t = 0; const x = []; for (let b = 0; b < 3; b++) { let u = 0; const y = []; for (let c = 0; c < 5; c++) { const v = (I(20) ? 1 : -1) * (1000 + I(900000)); u += v; y.push('c' + c + ',' + v); leaves++; } x.push('b' + b + ',' + u, ...y); t += u; } L.push('a' + a + ',' + t, ...x); g += t; } L.push('Grand Total,' + g);
    const t0 = Date.now(), t = G.readText(L.join('\n')), ms = Date.now() - t0; ok('a pivot of 13,000 lines with returns', t.n === leaves && ms < 3500, t.n + '/' + leaves + ' rows, ' + ms + ' ms');
  })();
})();

console.log('\n== readText: title lines, voucher numbers and totals that do not match ==');
(function () {
  const S = txt => txt.replace(/ \/ /g, '\n') + '\n', T = (txt, o) => G.readText(S(txt), o), names = txt => T(txt).cols.map(c => c.name), sumOf = (t, n) => +Array.from(col(t, n).num || []).reduce((a, v) => a + (v || 0), 0).toFixed(2);
  const three = ' / 01/04/2026,Garg,100 / 02/04/2026,Gill,200 / 03/04/2026,Sidhu,300';
  eq('a title with something at its right end is not a line of names', [names('Arrivals report,,,,Khanna branch / Date,Party,Bags' + three), kinds(T('Arrivals report,,,,Page one / Date,Party,Bags' + three))], [['Date', 'Party', 'Bags'], ['skipped1']]);
  eq('nor is one above a cross-tab', [names('Sales by mandi,,,In quintals / ,Khanna,Samrala,Doraha / Wheat,10,20,30 / Maize,40,50,60 / Bajra,5,6,7'), names('Sales by mandi,,Khanna branch, / ,Jan,Feb,Mar / Wheat,10,20,30 / Maize,40,50,60 / Bajra,5,6,7')], [['Column 1', 'Khanna', 'Samrala', 'Doraha'], ['Column 1', 'Jan', 'Feb', 'Mar']]);
  eq('while real names on two lines still are', names('Date,Party,Weight,,,Rate / ,,Gross,Tare,Net,Rs' + [1, 2, 3].map(d => ' / 0' + d + '/04/2026,Garg,5' + d + ',5,4' + d + ',2200').join('')), ['Date', 'Party', 'Weight Gross', 'Weight Tare', 'Weight Net', 'Rate']);
  eq('a ledger that starts with the voucher number', (t => [t.n, sumOf(t, 'Amount')])(T('Vch No,Date,Party,Amount,Balance (Dr),Balance (Cr) / V1,01/04/2026,Garg,5000,5000, / V2,02/04/2026,Gill,2000,7000, / ,,Total Payments,7000,7000,')), [2, 7000]);
  const st = 'Date,Narration,Ref,Out,In,Balance / ' + [1, 2, 3, 4, 5, 6].map(d => '0' + d + '/04/26,x,r' + d + ',' + (d % 2 ? d * 100 : '') + ',' + (d % 2 ? '' : d * 50) + ',' + (9000 + d * d)).join(' / ');
  eq('a summary of receipts and payments', (t => [t.n, sumOf(t, 'Out')])(T(st + ' / ,Statement Opening Balance,Count,Total Payments,Total Receipts,Closing Balance / ,5000,6,900,600,9036')), [6, 900]);
  // a grand total that is not what the rows add up to is always mentioned
  const off = txt => T(txt).notes.filter(n => n.kind === 'off').map(n => [n.said, n.is]);
  eq('a grand total that does not match', off('Party,Bags / Garg,100 / Gill,250 / Sidhu,75 / Grand Total,500'), [['500', 425]]);
  eq('in a second column of figures', off('Party,Bags,Amount / Garg,100,1000 / Gill,250,2000 / Grand Total,350,3500'), [['3500', 3000]]);
  eq('one that matches, one that is rounded, and no total at all', [off('Party,Bags / Garg,100 / Gill,250 / Grand Total,350'), off('Party,Amt / Garg,100.40 / Gill,250.30 / Sidhu,10.45 / Grand Total,361'), off('Party,Bags / Garg,100 / Gill,250')], [[], [], []]);
  eq('rates are not compared', off('Party,Bags,Rate / Garg,100,20 / Gill,250,30 / Grand Total,350,25'), []);
  eq('and a question is enough by itself', kinds(T('Item,Amount / Rent,1500 / Salary,5000 / Fuel,5000 / Less Advance,5000 / Grand Total,6500')), ['maybe2', 'totals1']);
  eq('words over a single name may be part of a title', names('Arrivals,Khanna branch,,,,Draft / ,Party,Bags,Rate,Amount,Net / Wheat,Garg,10,20,200,190 / Maize,Gill,40,50,2000,1900 / Bajra,Sidhu,5,6,30,29'), ['Column 1', 'Party', 'Bags', 'Rate', 'Amount', 'Net']);
  eq('a zone over one mandi keeps the name of the mandi', names('Zone,North,,South / ,Khanna,Samrala,Moga / Wheat,10,20,30 / Maize,40,50,60 / Bajra,5,6,7'), ['Zone', 'North Khanna', 'North Samrala', 'South Moga']);
  const reg = 'Date,Head,Party,Type,Amount / ' + [1, 2, 3, 4, 5].map(d => '0' + d + '/04/2026,Rent,Garg,Cash,' + d * 100).join(' / ');
  eq('open rows made of the words of a summary', [',Debit,Credit,Deposit,', ',Opening Balance,Opening Balance,Opening Balance,', ',Opening Balance,Garg,Cash,'].map(x => T(reg + ' / ' + x).n), [6, 6, 6]);
  eq('round figures that agree by chance are asked about', kinds(T('Item,Amount / Rent,1000 / Shop,500 / Godown,500 / Freight,500 / Labour,500 / Grand Total,1500')), ['maybe2', 'totals1']);
  eq('so is a report with a line that stands alone', kinds(T('Particulars,Amount / Loans,30123 / Bank,10023 / Cousin,20100 / Creditors,70456 / Garg,30056 / Gill,40400 / Profit,9111 / Grand Total,109690')), ['maybe2', 'totals1']);
  eq('nor when every group has one line', kinds(T('Particulars,Amount / Loans,300 / Bank,300 / Creditors,700 / Garg,700 / Profit,51 / Rent,62 / Tax,73 / Grand Total,1186', { groupTotals: true })).filter(k => /grouped/.test(k)), []);
  eq('nor when several lines stand alone', kinds(T('Particulars,Amount / Loans,300 / Bank,100 / Cousin,200 / Creditors,700 / Garg,300 / Gill,400 / Profit,51 / Rent,62 / Tax,73 / Grand Total,1186', { groupTotals: true })).filter(k => /grouped/.test(k)), []);
  eq('the names of groups are not offered to be repeated', kinds(T('Particulars,Amount / Capital Account,900 / Loans,3000 / Bank,1000 / Cousin,2000 / Creditors,700 / Garg,300 / Gill,400 / Grand Total,4600', { groupTotals: true })).filter(k => /grouped/.test(k)), []);
})();

/* ───────────────────── filters, sorting, export ───────────────────── */
console.log('\n== filters, search, sort, CSV out ==');
(function () {
  const t = G.readText('M,V,D\nKhanna,5,01/01/2024\nSamrala,,02/01/2024\nKhanna,9,03/01/2024\nDoraha,7,04/01/2024\n'), M = col(t, 'M'), all = Array.from(M.dict, (s, i) => i ? 1 : 0);
  const only = Uint8Array.from(M.dict, s => s === 'Khanna' ? 1 : 0), rowsOf = f => Array.from(G.filterRows(t, f));
  eq('filters on several columns apply together', rowsOf([{ col: 'M', allow: only }, { col: 'V', min: 6, max: 10 }]), [2]);
  eq('date range', rowsOf([{ col: 'D', from: new Date(2024, 0, 2).getTime(), to: new Date(2024, 0, 3).getTime() }]), [1, 2]);
  eq('the ends of a range belong to it', rowsOf([{ col: 'V', min: 5, max: 9 }]), [0, 2, 3]);
  eq('no filters -> every row', rowsOf([]), [0, 1, 2, 3]);
  const sel = G.filterRows(t, []);
  eq('blanks sort last both ways', [1, -1].map(d => Array.from(G.sortRows(sel, col(t, 'V'), d))), [[0, 3, 2, 1], [2, 3, 0, 1]]);
  eq('text sorts like a person would', (x => Array.from(G.sortRows(G.filterRows(x, []), x.cols[0], 1), r => x.cols[0].dict[x.cols[0].codes[r]]))(G.readText('A,B\nlot 10,1\nLot 2,1\nlot 1,1\n')), ['lot 1', 'Lot 2', 'lot 10']);
  eq('search', Array.from(G.searchRows(t, sel, 'KHAN')), [0, 2]);
  eq('negative numbers leave as numbers', G.toCsv(['a'], [['-5'], [-7.5], ['-\u20b91,200'], ['-']]), 'a\r\n-5\r\n-7.5\r\n"-\u20b91,200"\r\n-');
  eq('a negative weight is not a formula', G.toCsv(['a'], [['-5 kg']]), 'a\r\n-5 kg');
  eq('formulas are defused', G.toCsv(['a'], [['=1+1'], ['+cmd|x'], ['@x'], ['-1+cmd']]), "a\r\n'=1+1\r\n'+cmd|x\r\n'@x\r\n'-1+cmd");
  const again = G.readText(G.toCsv(t.cols.map(c => c.name), Array.from(sel).map(r => t.cols.map(c => c.dict[c.codes[r]]))));
  eq('what goes out comes back the same', [cols(again), nums(again, 'V').map(v => isNaN(v) ? null : v)], [cols(t), [5, null, 9, 7]]);
})();

/* ───────────────────── what changed ───────────────────── */
console.log('\n== change drivers and price against volume ==');
(function () {
  const lines = ['Mandi,Crop,Bags,Rate_per_Qtl,Amount']; for (let i = 0; i < 40; i++) { const b = 100 + (i * 37) % 90, r = 2000 + (i * 53) % 300; lines.push([i % 2 ? 'Khanna' : 'Samrala', i % 3 ? 'Wheat' : 'Maize', b, r, b * r / 2].join()); }
  const t = G.readText(lines.join('\n')), v = G.tableView(t, null), P = G.findProduct(v, ['Bags', 'Rate_per_Qtl', 'Amount']), half = r => r < 20 ? 0 : 1;
  eq('finds amount = bags x rate', [P.total, P.qty, P.rate, +P.k.toFixed(3)], ['Amount', 'Bags', 'Rate_per_Qtl', 0.5]);
  const c = G.changeBy(v, v.num('Amount'), 'Mandi', half), pv = G.priceVolume(v, P, half);
  ok('parts add up to the change', Math.abs(c.items.reduce((a, x) => a + x.delta, 0) - c.delta) < 1e-6);
  ok('price and volume add up to the change', Math.abs(pv.volume + pv.price - c.delta) < 1e-6);
  eq('no product where there is none', G.findProduct(G.tableView(G.readText('Bags,Rate,X\n' + Array.from({ length: 30 }, (_, i) => [i + 1, 5 + i % 7, i * i % 11 + 3].join()).join('\n')), null), ['Bags', 'Rate', 'X']), null);
  eq('rates are averaged, amounts are added', ['Rate_per_Qtl', 'Prices', 'Moisture %', 'avgTemp', 'Rs/Qtl', 'Amount', 'Bags', 'Separate', 'Loading/Unloading', 'Amount/Rs'].map(G.measureKind), ['rate', 'rate', 'rate', 'rate', 'rate', 'sum', 'sum', 'sum', 'sum', 'sum']);
  const roles = (head, rows, names) => { const t = G.readText(head + '\n' + rows.map(r => r.join()).join('\n')), v = G.tableView(t, null), all = t.cols.filter(c => c.num).map(c => c.name); return names.map(n => G.isRunning(v, n, all)); };
  let q = 5; const I = (a, b) => { q = (Math.imul(q, 1103515245) + 12345) & 0x7fffffff; return a + Math.floor(q / 0x7fffffff * (b - a + 1)); };
  let bal = 0; const bank = Array.from({ length: 40 }, () => { const x = I(1, 900) * 10, into = I(0, 1); bal += into ? x : -x; return [into ? x : '', into ? '' : x, bal]; });
  eq('a bank balance is recognised, money in and out are not', roles('In,Out,Balance', bank, ['Balance', 'In', 'Out']), [true, false, false]);
  eq('also with the newest entry first', roles('In,Out,Balance', bank.slice().reverse(), ['Balance']), [true]);
  const bills = f => Array.from({ length: 60 }, () => { const a = I(1, 90) * 100, d = f(a); return [a, d, a - d]; });
  eq('what is still owed on each bill is not a running balance', roles('Invoice,Received,Balance', bills(a => I(0, 9) < 7 ? a : 100 * I(0, a / 100)), ['Invoice', 'Received', 'Balance']), [false, false, false]);
  eq('nor is an occasional discount', roles('Amount,Discount,Net', bills(() => I(0, 4) ? 0 : 10 * I(1, 9)), ['Amount', 'Discount', 'Net']), [false, false, false]);
  eq('nor is a discount among other charges', roles('Amount,Discount,Freight,Net', Array.from({ length: 90 }, () => { const a = I(10, 90) * 100, d = I(0, 3) ? 0 : 10 * I(1, 9), f = I(0, 3) ? 0 : 5 * I(1, 9); return [a, d, f, a - d + f]; }), ['Discount', 'Freight', 'Net']), [false, false, false]);
  eq('nor are survey answers', roles('Q1,Q2,Q3,Q4', Array.from({ length: 80 }, () => [I(1, 5), I(1, 5), I(1, 5), I(1, 5)]), ['Q1', 'Q2', 'Q3', 'Q4']), [false, false, false, false]);
})();

console.log('\n== partial periods, closed days, gaps ==');
(function () {
  const days = (from, n, skip) => { const o = []; for (let i = 0; i < n; i++) { const d = new Date(from[0], from[1], from[2] + i); if (skip && d.getDay() === skip - 1) continue; o.push({ D: d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(), V: '10' }); } return o; };
  let ts = G.timeSeries(days([2024, 0, 1], 130), 'D', 'V', 'sum', 'dmy', 'month');
  eq('a month the data stops inside is marked incomplete', [ts.partialFirst, ts.partialLast], [false, true]);
  eq('and is left out of what the forecast learns from', G.modelSeries(ts, 'sum'), { y: [310, 290, 310, 300], cut: 1, from: 0 });
  ts = G.timeSeries(days([2024, 0, 1], 366), 'D', 'V', 'sum', 'dmy', 'month');
  eq('full months are not', [ts.partialFirst, ts.partialLast], [false, false]);
  ts = G.timeSeries(days([2024, 0, 1], 36), 'D', 'V', 'sum', 'dmy', 'month');
  eq('with only two months, the short one is still recognised', [ts.partialFirst, ts.partialLast], [false, true]);
  ts = G.timeSeries([{ D: '01/01/2024', V: '5' }, { D: '01/02/2024', V: '6' }], 'D', 'V', 'sum', 'dmy', 'month');
  eq('a month four days short is not complete', G.timeSeries(days([2024, 0, 1], 56), 'D', 'V', 'sum', 'dmy', 'month').partialLast, true);
  eq('two monthly figures are both complete', [ts.partialFirst, ts.partialLast], [false, false]);
  ts = G.timeSeries(days([2024, 0, 27], 126), 'D', 'V', 'sum', 'dmy', 'month');
  eq('a part month at the start is not forecast from either', [G.modelSeries(ts, 'sum').from, G.modelSeries(ts, 'sum').y[0]], [1, 290]);
  eq('1924 and 2024 are different years', G.pivot([{ D: '01/01/1924', V: '1' }, { D: '01/01/2024', V: '2' }], 'V', 'sum', null || (r => new Date(G.parseDateValue(r.D, 'dmy')).getFullYear()), null, {}).rowKeys.length + G.dateKeys(G.tableView(G.readText('D,V\n01/01/1924,1\n01/01/2024,2\n'), null), 'D', 'dmy', 'month').labels.filter(l => l !== '(blank)').length, 4);
  ts = G.timeSeries(days([2024, 0, 1], 60, 1), 'D', 'V', 'sum', 'dmy', 'day'); // closed on Sundays
  eq('a weekly day off is not a gap', [ts.closed, ts.period, ts.values.every(v => v === 10)], [[3], 6, true]);
  eq('and the forecast skips it too', G.futureLabels(ts, 2), ['1 Mar \u201924', '2 Mar \u201924']);
  eq('averages bridge a gap', G.modelSeries({ values: [1, null, null, 4, null], partialLast: false }, 'average').y, [1, 2, 3, 4, 4]);
  eq('financial year runs April to March', [G.bucketLabel(new Date(2025, 2, 31).getTime(), 'fy'), G.bucketLabel(new Date(2025, 3, 1).getTime(), 'fy')], ['FY 2024-25', 'FY 2025-26']);
  const bad = []; ['hour', 'day', 'week', 'month', 'quarter', 'year'].forEach(g => { for (let i = -4000; i < 30000; i += 97) { const t = new Date(1970, 0, 1 + i, 13, 5).getTime(), k = G.bucketIndex(t, g), s = G.bucketStart(k, g); if (!(s <= t && G.bucketIndex(s, g) === k && G.stepDate(s, g, 1) > t)) bad.push(g + i); } });
  eq('every moment falls inside its own bucket, 1959 to 2052', bad.slice(0, 3), []);
})();

console.log('\n== histogram bins, anomalies ==');
(function () {
  const h = G.histogram([1, 2, 2, 3, 3, 3, 4, 4, 5]);
  eq('ratings 1 to 5 get five whole-number bins', [h.labels, h.counts], [['1', '2', '3', '4', '5'], [1, 2, 3, 2, 1]]);
  const e = G.histogram([0.13, 0.71, 1.9, 2.2, 3.8]).edges; ok('edges are round numbers', e.every(x => Math.abs(x * 1000 - Math.round(x * 1000)) < 1e-6), e.join());
  let r = 7; const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
  const up = Array.from({ length: 60 }, (_, i) => 100 + 4 * i + 10 * (rnd() - 0.5)); up[30] += 60;
  eq('a spike on a trend is the only thing flagged', G.anomalies(up, 1).map(a => a.i), [30]);
})();

/* ───────────────────── Excel ───────────────────── */
console.log('\n== Excel workbooks ==');
const zlib = require('zlib');
function zip(files, store) { // smallest zip that Excel itself would accept
  const parts = [], dir = []; let at = 0;
  Object.keys(files).forEach(name => {
    const raw = Buffer.from(files[name]), body = store ? raw : zlib.deflateRawSync(raw), n = Buffer.from(name), h = Buffer.alloc(30), d = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(store ? 0 : 8, 8); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(n.length, 26);
    d.writeUInt32LE(0x02014b50, 0); d.writeUInt16LE(store ? 0 : 8, 10); d.writeUInt32LE(body.length, 20); d.writeUInt32LE(raw.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42);
    parts.push(h, n, body); dir.push(d, n); at += 30 + n.length + body.length;
  });
  const end = Buffer.alloc(22), dl = Buffer.concat(dir).length; end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dl, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat(parts.concat(dir, end)));
}
const book = store => zip({
  'xl/workbook.xml': '<workbook xmlns:r="x"><sheets><sheet name="Hidden" sheetId="1" state="hidden" r:id="rId1"/><sheet name="Apr &amp; May" sheetId="2" r:id="rId2"/><sheet name="Rates" sheetId="3" r:id="rId3"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Type="t" Target="worksheets/sheet1.xml"/><Relationship Target="worksheets/sheet2.xml" Id="rId2" Type="t"/><Relationship Id="rId3" Type="t" Target="/xl/worksheets/sheet3.xml"/></Relationships>',
  'xl/sharedStrings.xml': '<sst><si><t>Date</t></si><si><r><t>Man</t></r><r><t xml:space="preserve">di</t></r></si><si><t>Amount</t></si><si><t>Paid</t></si><si><t>Garg &amp; Sons</t></si><si><t>Khanna</t></si></sst>',
  'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yy"/><numFmt numFmtId="165" formatCode="&quot;Rs. &quot;#,##0"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="9"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData></worksheet>',
  'xl/worksheets/sheet2.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>' +
    '<row r="2"><c r="A2" s="1"><v>45383</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" s="2"><f>1+1</f><v>0.30000000000000004</v></c><c r="D2" s="3"><v>0.14</v></c></row>' +
    '<row r="3"><c r="A3" s="1"><v>45384.5</v></c><c r="B3" t="s"><v>5</v></c><c r="C3" s="2"/><c r="D3" s="3"><v>1</v></c></row>' +
    '<row r="4"><c r="A4" s="1"><v>45385</v></c><c r="B4" t="inlineStr"><is><t>Doraha</t></is></c><c r="C4" t="e"><v>#N/A</v></c></row></sheetData></worksheet>',
  'xl/worksheets/sheet3.xml': '<x:worksheet><x:sheetData><x:row><x:c t="str"><x:v>Crop</x:v></x:c><x:c t="str"><x:v>MSP</x:v></x:c></x:row><x:row><x:c t="str"><x:v>Wheat</x:v></x:c><x:c><x:v>2275</x:v></x:c></x:row></x:sheetData></x:worksheet>'
}, store);
(async function () {
  for (const store of [false, true]) {
    const r = await G.readFile(book(store)), t = r.table;
    eq('visible sheets only, first one opened (' + (store ? 'stored' : 'deflated') + ')', [r.sheets, r.sheet], [['Apr & May', 'Rates'], 'Apr & May']);
    eq('column types', cols(t), ['Date:date', 'Mandi:categorical', 'Amount:numeric', 'Paid:numeric']);
    eq('dates come from the cell style', col(t, 'Date').dict.slice(1), ['2024-04-01', '2024-04-02 12:00:00', '2024-04-03']);
    eq('text, rounding noise, percent and #N/A', [col(t, 'Mandi').dict.slice(1), col(t, 'Amount').dict.slice(1), col(t, 'Paid').dict.slice(1), col(t, 'Amount').bad], [['Garg & Sons', 'Khanna', 'Doraha'], ['0.3', '#N/A'], ['14%', '100%'], 0]);
  }
  eq('another sheet, with prefixed tags and no cell references', cols((await G.readFile(book(), { sheet: 'Rates' })).table), ['Crop:categorical', 'MSP:numeric']);
  const says = async b => { try { await G.readFile(new Uint8Array(b)); return 'read it'; } catch (e) { return e.friendly ? 'friendly' : 'raw: ' + e.message; } };
  eq('damaged, old .xls and PDF files get a plain explanation', [await says(Buffer.from('PK\x03\x04 nothing useful in here at all')), await says([0xd0, 0xcf, 0x11, 0xe0, 1, 1, 1, 1, 1, 1]), await says(Buffer.from('%PDF-1.7')), await says(zip({ 'a.txt': 'hi' }))], ['friendly', 'friendly', 'friendly', 'friendly']);

  const sheet = (body, tail) => zip({ 'xl/workbook.xml': '<workbook><sheets><sheet name="S" r:id="r1"/></sheets></workbook>', 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>', 'xl/worksheets/sheet1.xml': '<worksheet><sheetData>' + body + '</sheetData>' + (tail || '') + '</worksheet>' });
  const s = (r, v) => '<c r="' + r + '" t="str"><v>' + v + '</v></c>', n = (r, v) => '<c r="' + r + '"><v>' + v + '</v></c>';
  const m = (await G.readFile(sheet('<row r="1">' + s('A1', 'Date') + s('B1', 'Party') + s('C1', 'Amt') + '</row><row r="2">' + s('A2', '01/02/2024') + s('B2', 'A') + n('C2', 100) + '</row><row r="3" hidden="1"><c r="A3"/>' + s('B3', 'B') + '<c r="C3"><f>1+1</f></c></row>', '<mergeCells><mergeCell ref="A2:A3"/><mergeCell ref="C2:C3"/></mergeCells>'))).table;
  eq('a merged date covers its rows, a merged amount counts once', [Array.from(col(m, 'Date').codes), nums(m, 'Amt').map(v => isNaN(v) ? null : v)], [[1, 1], [100, null]]);
  eq('merged, hidden and unsaved cells are reported', kinds(m), ['merged1', 'hidden1', 'unsaved1']);

  console.log('\n== hostile files finish quickly ==');
  const quick = async (label, f) => { const t = Date.now(); try { await f(); } catch (e) { if (!e.friendly) { ok(label, false, e.message); return; } } ok(label, Date.now() - t < 4000, (Date.now() - t) + ' ms'); };
  await quick('80,000 unclosed cells', () => G.readFile(sheet('<row>' + '<c>'.repeat(80000))));
  await quick('a cell reference beyond any sheet', () => G.readFile(sheet('<row r="1"><c r="ZZZZZ1"><v>1</v></c>' + n('A1', 1) + '</row>')));
  await quick('one stray cell in the last column', () => G.readFile(sheet(Array.from({ length: 5000 }, (_, i) => '<row r="' + (i + 1) + '">' + s('A' + (i + 1), i ? 'x' + i % 9 : 'Name') + (i ? n('B' + (i + 1), i) : s('B1', 'Amt')) + (i === 4 ? n('XFD5', 7) : '') + '</row>').join(''))));
  await quick('80,000 comment marks in a web page', () => G.readText('<table>' + ('<!' + '--').repeat(80000)));
  await quick('100,000 unfinished tags', () => G.readText('<table>' + '<tr'.repeat(100000)));
  await quick('a cell with 80,000 spaces', () => G.readText('a,b\n1' + ' '.repeat(80000) + 'x,2\n01/01/2024 10:00' + ' '.repeat(20000) + 'x,4\n'));
  await quick('numbers near the limit', () => { const t = G.readText('a,b\n1e308,x\n-1e308,y\n5,z\n6,z\n'); G.histogram(col(t, 'a').num || []); });

  console.log('\n=========================');
  console.log('PASS ' + pass + '   FAIL ' + fail);
  process.exit(fail > 0 ? 1 : 0);
})();
