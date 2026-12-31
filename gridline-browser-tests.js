/*
 * gridline-browser-tests.js - full INTEGRATION test (real Chromium + the live DuckDB engine).
 *
 * The two Node suites cover the rest:
 *   gridline-tests.js  → pure-logic unit tests   (node gridline-tests.js)
 *   smoke.js           → headless-DOM checks     (npm i jsdom; node smoke.js)
 *
 * THIS file additionally drives a real browser through every feature end-to-end:
 * dashboard render, forecast + backtest readout, chart-type cycling, decomposition (4 panels),
 * clustering scatter, correlation heatmap, the three exports, pagination, the SQL engine load +
 * default query, registering a SECOND table, a cross-table JOIN, SQL-result CSV export, saving a
 * query, saved-query PERSISTENCE across a page reload, delete-persistence, dark mode, three
 * adversarial CSVs (header-only / all-null / XSS), the numbers SQL sees, chart clicks, the filter
 * slider, a big file read in the background worker, the report layout and a phone-sized screen.
 * It asserts ZERO JS errors and that the #gl-errbar error banner never appears.
 *
 * ── ONE-TIME SETUP (the libs are large WASM binaries, deliberately not bundled into the repo) ──
 *
 *   # 1) test deps + a browser
 *   npm i jsdom chart.js @duckdb/duckdb-wasm@1.32.0 apache-arrow playwright esbuild   (the DuckDB version the app uses)
 *   npx playwright install chromium
 *
 *   # 2) build a self-contained DuckDB ESM bundle (mirrors the CDN "+esm" build) and stage fixtures
 *   mkdir -p gltest
 *   echo "export * from '@duckdb/duckdb-wasm';" > dd_entry.js
 *   npx esbuild dd_entry.js --bundle --format=esm --outfile=gltest/duckdb-bundle.mjs
 *   D=node_modules/@duckdb/duckdb-wasm/dist
 *   cp "$D/duckdb-browser-eh.worker.js" "$D/duckdb-eh.wasm" gltest/
 *   cp gridline.html gltest/gridline.html
 *   cp sample-mandi-sales.csv gltest/data.csv
 *   printf 'Mandi,District,State\nKhanna,Ludhiana,Punjab\nDoraha,Ludhiana,Punjab\nSamrala,Ludhiana,Punjab\nGulabbagh,Purnia,Bihar\nRajpura,Patiala,Punjab\n' > gltest/mandi_ref.csv
 *
 *   # 3) run  (GLDIR points at the staged fixtures)
 *   GLDIR=./gltest NODE_PATH="$(npm root)" node gridline-browser-tests.js
 *   PW_BROWSER=firefox (or webkit) runs the same checks in another engine
 *
 * Why a local DuckDB bundle: CI / offline environments often can't reach the jsDelivr CDN, so the test serves the
 * bundle from localhost and gridline.html honours a window.__DUCKDB_TEST_BUNDLE__ same-origin override
 * (see loadDuckDB() in the app). cdnjs (Chart.js) and Google Fonts are intercepted and
 * served locally / empty. The ONLY path this can't exercise is the live cross-origin CDN download.
 */
'use strict';
const http = require('http'), fs = require('fs'), path = require('path');
const GLDIR = process.env.GLDIR || path.join(process.cwd(), 'gltest');
// Locate a file inside an installed package robustly (some packages' "exports" maps block deep require.resolve).
function pkgFile(pkg, rel) {
  try { return require.resolve(pkg + '/' + rel); } catch (_) {}
  try { return path.join(path.dirname(require.resolve(pkg + '/package.json')), rel); } catch (_) {}
  for (const nm of (process.env.NODE_PATH || '').split(path.delimiter).concat([path.join(process.cwd(), 'node_modules')])) {
    if (!nm) continue; const cand = path.join(nm, pkg, rel); if (fs.existsSync(cand)) return cand;
  }
  throw new Error('cannot locate ' + pkg + '/' + rel + ' — is it installed?');
}
const CHART = fs.readFileSync(pkgFile('chart.js', 'dist/chart.umd.js'));
const CSV   = fs.readFileSync(path.join(GLDIR, 'data.csv'), 'utf8');
const REF   = path.join(GLDIR, 'mandi_ref.csv');
const MIME  = { '.mjs':'text/javascript', '.js':'text/javascript', '.wasm':'application/wasm', '.html':'text/html' };
const ADV = {
  header_only: "Date,Mandi,Bags\n",
  all_null:    "Cat,Num\nA,\nB,\nC,\n",
  xss:         "Name,<img src=x onerror=\"window.__XSS__=1\">,Amt\n\"<script>window.__XSS__=2<\\/script>\",bad,500\n"
};

// put in front of the engine's worker, so the tests can see how much memory the engine holds
const SEE_MEMORY = ';{ const Was = WebAssembly.Memory; WebAssembly.Memory = class extends Was { constructor(x) { super(x); self.__heap = this; } }; }\n';

const server = http.createServer((q, s) => {
  let p = q.url === '/' ? '/gridline.html' : q.url.split('?')[0];
  fs.readFile(path.join(GLDIR, p), (e, b) => {
    if (e) { s.writeHead(404); s.end(); return; }
    s.writeHead(200, { 'Content-Type': MIME[path.extname(p)] || 'application/octet-stream' });
    if (/worker\.js$/.test(p)) s.write(SEE_MEMORY);
    s.end(b);
  });
});

server.listen(0, async () => {
  const port = server.address().port, U = 'http://localhost:' + port + '/';
  const engine = require('playwright')[process.env.PW_BROWSER || 'chromium'];
  const launchOpts = { headless: true };
  if (process.env.PW_EXECUTABLE) launchOpts.executablePath = process.env.PW_EXECUTABLE; // optional: point at a pre-cached Chromium when `npx playwright install` can't run
  const b = await engine.launch(launchOpts);
  const ctx = await b.newContext({ viewport: { width: 1240, height: 1300 }, acceptDownloads: true }); // one context → localStorage persists across reloads
  const p = await ctx.newPage();
  let errs = [], curr = '';
  p.on('pageerror', e => errs.push('[' + curr + '] ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('[' + curr + '] ' + m.text()); });
  const dls = []; p.on('download', d => dls.push(d.suggestedFilename()));
  await p.addInitScript(() => { window.__DUCKDB_TEST_BUNDLE__ = { module: '/duckdb-bundle.mjs', wasm: '/duckdb-eh.wasm', worker: '/duckdb-browser-eh.worker.js' }; });
  await p.route('**/*', r => {
    const u = r.request().url();
    if (u.includes('chart.umd') || u.includes('Chart')) return r.fulfill({ contentType: 'application/javascript', body: CHART });
    if (u.includes('fonts.goog') || u.includes('gstatic')) return r.fulfill({ contentType: 'text/css', body: '' });
    return r.continue();
  });

  let fails = 0;
  const ck = (l, c, d) => { console.log((c ? 'ok  ' : 'FAIL') + '  ' + l + (c ? '' : ('   ' + (d || '')))); if (!c) fails++; };
  const cw = id => p.$eval('#' + id, e => e.width || 0).catch(() => 0);
  const ingest = async v => { await p.$eval('#pasteArea', (el, x) => el.value = x, v); await p.$eval('#pasteRead', el => el.click()); await p.waitForTimeout(350); };
  const noLeak = async () => !(await p.evaluate(() => /(\bNaN\b|\bInfinity\b|\bundefined\b)/.test((document.getElementById('dash').innerText) || '')));
  async function dl(sel) { try { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 4000 }).catch(() => null), p.click(sel)]); return d ? d.suggestedFilename() : null; } catch (e) { return null; } }

  // ── Phase 1: dashboard + analytics ──
  curr = 'ingest'; await p.goto(U, { waitUntil: 'load' }); await ingest(CSV);
  ck('dashboard renders', (await cw('mainChart')) > 0 && await noLeak());
  curr = 'forecast'; await p.selectOption('#cFc', '12'); await p.waitForTimeout(400);
  ck('forecast + backtest readout shows', !(await p.$eval('#fcAccuracy', e => e.classList.contains('hidden'))) && (await p.$eval('#fcAccuracy .verdict', e => !!e).catch(() => false)));
  curr = 'chart-cycle'; for (const t of ['bar', 'area', 'line']) { await p.click('#typeSeg button[data-type="' + t + '"]'); await p.waitForTimeout(120); }
  await p.selectOption('#cFc', '0'); await p.waitForTimeout(150);
  ck('chart type cycling clean', (await cw('mainChart')) > 0 && await noLeak());
  // the two heavy panels are drawn when their tab is open and they come near the screen
  ck('a hidden panel is not drawn', await p.evaluate(() => !window.Chart.getChart(document.getElementById('dcResidual')) && !window.Chart.getChart(document.getElementById('clChart'))));
  const reach = async (id, canvas) => { await p.click('[data-tab="' + id + '"]'); await p.$eval('#' + id, e => e.scrollIntoView()); for (let i = 0; i < 40 && !(await p.$eval('#' + canvas, e => !!(window.Chart.getChart(e)))); i++) await p.waitForTimeout(50); };
  await reach('sec-decompose', 'dcResidual');
  ck('decompose: 4 panels render', (await cw('dcObserved')) > 0 && (await cw('dcTrend')) > 0 && (await cw('dcSeasonal')) > 0 && (await cw('dcResidual')) > 0 && await p.$eval('#dcTrend', e => e.clientWidth > 600));
  await reach('sec-cluster', 'clChart');
  ck('cluster: scatter + chips', (await cw('clChart')) > 0 && (await p.$$eval('#clSummary li', e => e.length)) >= 2);
  await p.click('#tab-stats'); ck('statistics: correlation heatmap', (await p.$$eval('#corrBody td.cell', e => e.length)) > 0);

  // ── Phase 2: exports + pagination ──
  curr = 'exports';
  const csv1 = await dl('#dlCsv'), piv = await dl('#dlPivot'), png = await dl('#dlMainPng');
  ck('exports: filtered CSV + pivot CSV + chart PNG', /filtered\.csv$/.test(csv1 || '') && /pivot\.csv$/.test(piv || '') && (/chart\.png$/.test(png || '') || /PNG/.test(await p.$eval('#status', e => e.textContent).catch(() => ''))));
  curr = 'pager'; const ps = await p.$$eval('#pageSize option', o => o.map(x => x.value)); await p.selectOption('#pageSize', ps[0]); await p.waitForTimeout(120);
  await p.click('#pgNext'); await p.waitForTimeout(100); await p.click('#pgLast'); await p.waitForTimeout(100);
  ck('pagination works', /Page \d+ \/ \d+/.test(await p.$eval('#pager', e => e.textContent)) && (await p.$eval('#pgNext', e => e.disabled)));

  // ── Phase 3: SQL + JOIN + export + save ──
  curr = 'sql-enable'; await p.click('#tab-sql'); await p.click('#sqlEnable'); await p.waitForSelector('#sqlResult table tbody tr', { timeout: 150000 });
  ck('SQL engine loads + default query', (await p.$$eval('#sqlResult table tbody tr', e => e.length)) > 0);
  curr = 'sql-join'; await p.setInputFiles('#sqlAddTable', REF); await p.waitForFunction(() => document.querySelectorAll('#sqlSchema .sql-tablegrp').length === 2, null, { timeout: 60000 }).catch(() => {});
  ck('2nd table registered', (await p.$$eval('#sqlSchema .sql-tablegrp', e => e.length)) === 2);
  const heap = async () => { for (const w of p.workers()) { const m = await w.evaluate(() => self.__heap ? Math.round(self.__heap.buffer.byteLength / 1048576) : 0).catch(() => 0); if (m) return m; } return -1; };
  const mb = await heap(); ck('SQL on a small file takes little memory', mb > 0 && mb < 300, mb + ' MB');
  await p.fill('#sqlEditor', 'SELECT mandi_ref.State, sum(data.Bags) AS bags FROM data JOIN mandi_ref USING (Mandi) GROUP BY 1 ORDER BY bags DESC;');
  await p.click('#sqlRun'); await p.waitForFunction(() => !document.getElementById('sqlRun').disabled, null, { timeout: 60000 });
  ck('cross-table JOIN runs', !(await p.$eval('#sqlError', e => e.style.display === 'block')) && (await p.$$eval('#sqlResult table tbody tr', e => e.length)) > 0 && /Punjab|Bihar/.test(await p.$eval('#sqlResult', e => e.textContent)));
  curr = 'sql-export'; const qcsv = await dl('#sqlExport'); ck('SQL result export CSV', /query\.csv$/.test(qcsv || ''));
  curr = 'sql-save'; await p.click('#sqlSave'); await p.waitForTimeout(150);
  ck('query saved to localStorage', JSON.parse(await p.evaluate(() => localStorage.getItem('gridline.savedQueries') || '[]')).length >= 1);

  // ── Phase 4: reload persistence ──
  curr = 'reload'; await p.reload({ waitUntil: 'load' }); await ingest(CSV); await p.click('#tab-sql'); await p.click('#sqlEnable'); await p.waitForSelector('#sqlResult table tbody tr', { timeout: 150000 }); await p.waitForTimeout(200);
  ck('saved query persists across reload', (await p.$$eval('#sqlSaved option', e => e.length)) >= 2);
  await p.selectOption('#sqlSaved', '0'); await p.waitForTimeout(150); await p.click('#sqlDeleteSaved'); await p.waitForTimeout(200);
  await p.reload({ waitUntil: 'load' }); await ingest(CSV); await p.click('#tab-sql'); await p.click('#sqlEnable'); await p.waitForSelector('#sqlResult table tbody tr', { timeout: 150000 });
  ck('delete persists across reload', (await p.$eval('#sqlSaved', e => e.style.display === 'none')) || (await p.$$eval('#sqlSaved option', e => e.length)) < 2);

  // ── Phase 4b: SQL sees the same numbers and dates as the dashboard ──
  curr = 'sql-types'; await ingest('Date,Mandi,Amount\n13/02/2024,Khanna,"\u20b91,23,456"\n01/03/2024,Khanna,"\u20b92,000"\n05/03/2024,Samrala,"\u20b93,500.50"\n'); await p.waitForTimeout(500);
  const sql = async q => { await p.fill('#sqlEditor', q); await p.click('#sqlRun'); await p.waitForFunction(() => !document.getElementById('sqlRun').disabled); return p.evaluate(() => { const e = document.getElementById('sqlError'); return e.style.display === 'block' ? 'ERR ' + e.textContent : [...document.querySelectorAll('#sqlResult tbody tr')].map(r => [...r.children].map(c => c.textContent)); }); };
  const got = async (l, q, want) => { const r = await sql(q); ck(l, JSON.stringify(r) === JSON.stringify(want), JSON.stringify(r)); };
  await got('rupee amounts can be summed', 'SELECT Mandi, sum(Amount)::DOUBLE::VARCHAR FROM data GROUP BY 1 ORDER BY 1', [['Khanna', '125456.0'], ['Samrala', '3500.5']]);
  await got('day-first dates reach SQL as day-first', 'SELECT month("Date"), count(*) FROM data GROUP BY 1 ORDER BY 1', [['2', '1'], ['3', '2']]);
  await got('two result columns with one name keep their own values', 'SELECT 1 AS x, 2 AS x', [['1', '2']]);
  await got('a year is not shown as 2,024', 'SELECT 2024 AS yr', [['2024']]);
  for (const b of await p.$$('#sqlExamples button')) { await b.evaluate(e => e.click()); await p.waitForFunction(() => !document.getElementById('sqlRun').disabled); const er = await p.$eval('#sqlError', e => e.style.display === 'block' ? e.textContent : ''); if (er) ck('example query: ' + await b.textContent(), false, er); }
  ck('every example query runs', true);
  await p.evaluate(() => { window.pick = f => { const dt = new DataTransfer(); dt.items.add(f); const i = document.getElementById('fileInput'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); }; });
  const pick = async (name, text) => { await p.evaluate(([n, t]) => window.pick(new File([t], n)), [name, text]); await p.waitForFunction(n => document.getElementById('metabar').innerText.includes(n) && !document.getElementById('sqlRun').disabled, name, { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(150); };
  await pick('break.csv', '"Bags\n(50 kg)",x\n5,a\n6,b\n'); await got('a line break in a header does not empty the SQL table', 'SELECT count(*) FROM data', [['2']]);
  await pick('case.csv', 'Amount,amount\n5,1\n6,3\n'); await got('names that differ only by case both reach SQL', 'SELECT * FROM data', [['5', '1'], ['6', '3']]);
  await ingest(CSV);

  // ── Phase 4c: working with the charts and filters ──
  curr = 'chart-click'; const chips = () => p.evaluate(() => { const on = [...document.querySelectorAll('#pills .pill.on')]; return on.length ? (document.getElementById('shown').innerText + ' ' + on.map(e => e.innerText).join(' ')).replace(/\s+/g, ' ') : ''; }), changed = async was => { for (let i = 0; i < 60 && (await chips()) === was; i++) await p.waitForTimeout(50); await p.waitForTimeout(60); };
  const clickPoint = async (id, i) => { await p.$eval('#' + id, e => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await p.waitForTimeout(80); const xy = await p.evaluate(([id, i]) => { const c = window.Chart.getChart(id), e = c.getDatasetMeta(0).data[i], r = c.canvas.getBoundingClientRect(), q = e.getCenterPoint(); return [r.x + q.x, r.y + q.y]; }, [id, i]); const was = await chips(); await p.mouse.click(xy[0], xy[1]); await changed(was); };
  await p.click('#topBody button:nth-child(2)'); await p.waitForTimeout(150); const c1 = await chips(); await p.click('#topBody button:nth-child(1)'); await p.waitForTimeout(150); const c2 = await chips();
  ck('clicking a bar filters, clicking it again clears', /of 200 rows/.test(c1) && c2 === '', c1 + ' | ' + c2);
  const step = async g => { await p.selectOption('#cX', await p.$eval('#cX option[data-col="Date"][data-gran="' + g + '"]', e => e.value)); await p.waitForTimeout(80); }; await step('month'); await clickPoint('mainChart', 2); ck('clicking a month narrows the dates to it', /1 Mar .26 to 31 Mar .26|Mar .26/.test(await chips()), await chips()); await p.click('#clearFilters'); await step('auto');
  const openPill = async name => { const at = await p.$$('#pills .b'); for (const b of at) if (await b.getAttribute('data-col') === name) { if (await b.getAttribute('aria-expanded') !== 'true') await b.evaluate(e => e.click()); await p.waitForTimeout(60); return; } throw new Error('no filter button for ' + name); };
  curr = 'slider'; await openPill('Amount'); const dual = await p.$('.dual'); await p.waitForTimeout(200); const top0 = (await dual.boundingBox()).y;
  const drag = async (from, to) => { const b = await dual.boundingBox(), was = await chips(); await p.mouse.move(b.x + from(b.width), b.y + 13); await p.mouse.down(); await p.mouse.move(b.x + b.width * to, b.y + 13, { steps: 5 }); await p.mouse.up(); await changed(was); return chips(); };
  const low = await drag(() => 9, 0.4); ck('the page holds still while a filter is applied', Math.abs((await dual.boundingBox()).y - top0) < 3, top0 + ' -> ' + (await dual.boundingBox()).y); const both = await drag(w => w - 9, 0.7);
  ck('both slider handles work', /from/.test(low) && / to /.test(both), low + ' | ' + both); await p.keyboard.press('Escape'); ck('Escape closes the filter', await p.$eval('#pop', e => e.classList.contains('hidden'))); await p.click('#clearFilters');

  // ── Phase 4d: a file big enough for the background worker ──
  curr = 'worker'; await p.evaluate(() => { const o = ['Date,Mandi,Bags']; for (let i = 0; i < 120000; i++) o.push('0' + (i % 9 + 1) + '/0' + (i % 6 + 1) + '/2024,' + ['Khanna', 'Samrala', 'Doraha'][i % 3] + ',' + (i * 7919 % 997)); const dt = new DataTransfer(); dt.items.add(new File([o.join('\n')], 'big.csv')); const f = document.getElementById('fileInput'); f.files = dt.files; f.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.waitForFunction(() => /120,000|1,20,000/.test(document.getElementById('metabar').innerText) && !document.documentElement.hasAttribute('data-busy'), null, { timeout: 60000 }).catch(() => {});
  ck('120,000 rows load through the worker', /120,000|1,20,000/.test(await p.$eval('#metabar', e => e.innerText)) && (await p.$$eval('#dataTable tbody tr', e => e.length)) > 0);
  await ingest(CSV);

  curr = 'race'; await p.evaluate(() => { const o = ['Date,M,V']; for (let i = 0; i < 400000; i++) o.push('0' + (i % 9 + 1) + '/01/2024,a,' + i % 97); window.pick(new File([o.join('\n')], 'BIG-first.csv')); window.pick(new File(['a,b\n1,x\n2,y\n'], 'small-second.csv')); });
  await p.waitForTimeout(3500); ck('of two files picked quickly, the second stays', /small-second/.test(await p.$eval('#metabar', e => e.innerText)), await p.$eval('#metabar', e => e.innerText));
  await ingest(CSV);
  curr = 'focus'; const lost = []; const press = async (sel, key) => { await p.focus(sel); await p.keyboard.press(key || 'Enter'); await p.waitForTimeout(150); if (await p.evaluate(() => document.activeElement === document.body)) lost.push(sel); };
  for (const q of ['#numFmtSeg [data-fmt="intl"]', '#pgNext', '#pgLast']) await press(q); await p.focus('#typesTable select[data-col="Bags"]'); for (const v of ['rate', 'sum']) { await p.selectOption('#typesTable select[data-col="Bags"]', v); await p.waitForTimeout(120); if ((await p.evaluate(() => document.activeElement.getAttribute('data-col'))) !== 'Bags') lost.push('type of Bags'); } await openPill('Mandi'); for (const q of ['#catFilterBody [data-do="none"]', '#catFilterBody .only', '#pills .x', '#topBody button']) await press(q);
  ck('keyboard focus is never dropped', lost.length === 0, lost.join(', '));

  // ── Phase 5: dark mode ──
  curr = 'pop-up'; const at = name => p.$$eval('#pills .b', (l, n) => { const r = l.find(e => e.dataset.col === n).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, name), press2 = async xy => { await p.mouse.move(xy[0], xy[1]); await p.mouse.down(); await p.waitForTimeout(90); await p.mouse.up(); await p.waitForTimeout(200); }, inside = () => p.evaluate(() => document.getElementById('pop').contains(document.activeElement));
  await p.click('#clearFilters').catch(() => {}); await openPill('Mandi'); await p.keyboard.press('Escape'); const in1 = []; for (const n of ['Amount', 'Date', 'Commodity']) { await openPill(n); in1.push(await inside()); await p.keyboard.press('Escape'); } await p.focus('#addFilter'); await p.keyboard.press('Enter'); await p.waitForTimeout(80); await p.keyboard.press('Enter'); await p.waitForTimeout(80); in1.push(await inside()); await p.keyboard.press('Escape'); ck('the keyboard goes into every filter that opens', in1.every(Boolean), in1.join());
  for (const n of ['Mandi', 'Commodity']) { await openPill(n); await p.click('#catFilterBody .only'); await p.waitForTimeout(80); await p.keyboard.press('Escape'); } await p.focus('#pills .x[data-col="Commodity"]'); await p.keyboard.press('Enter'); await p.waitForTimeout(120); const after = await p.evaluate(() => [document.activeElement.className, document.activeElement.dataset.col, document.querySelectorAll('#pills .on').length].join()); ck('after a cross the keyboard is on that column, not on the next cross', after === 'b,Commodity,1', after); await p.click('#clearFilters');
  await openPill('Amount'); await p.fill('#numFilterBody input', '400000'); await press2(await at('Mandi')); ck('a value typed and left with a click counts, and so does the click', /Amount/.test(await chips()) && (await p.$eval('#popTitle', e => e.textContent)) === 'Mandi', await chips()); await p.keyboard.press('Escape');
  await openPill('Amount'); await p.fill('#numFilterBody input', '500000'); const clr = await p.$eval('#clearFilters', e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); await press2(clr); ck('Clear all is not undone by a value typed just before', (await chips()) === '', await chips());
  const typeMin = async v => { await openPill('Amount'); await p.fill('#numFilterBody input', String(v)); }, mid = sel => p.$eval(sel, e => { e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }), shownRows = async () => +(await p.$eval('#shown b', e => e.textContent)).replace(/,/g, '');
  await typeMin(1500000); { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 8000 }), press2(await mid('#dlCsv'))]); const n = fs.readFileSync(await d.path(), 'utf8').trim().split('\n').length - 1, now = await shownRows(); ck('an export clicked straight from a filter box holds the filtered rows', n === now && n < 200, n + ' in the file, ' + now + ' shown'); } await p.click('#clearFilters');
  await p.evaluate(() => { window.print = () => {}; window.scrollTo({ top: 0, behavior: 'instant' }); }); await typeMin(1500000); await press2(await mid('#printBtn')); { const t = await p.evaluate(() => [document.getElementById('printHead').innerText, document.querySelector('#statgrid .lead').innerText, document.getElementById('shown').innerText].map(x => (x.match(/([\d,]+) (?:rows|of)/) || [])[1]).join()); ck('so does a report', /^(\d+),\1,\1$/.test(t) && !/^200/.test(t), t); } await p.evaluate(() => window.dispatchEvent(new Event('afterprint'))); await p.click('#clearFilters');
  { let hit = 0; for (let k = 0; k < 4; k++) { await p.$eval('#distChart', e => e.scrollIntoView({ block: 'center', behavior: 'instant' })); await typeMin(200000 + k); const typed = await p.evaluate(() => { const c = window.Chart.getChart('distChart'), q = c.getDatasetMeta(0).data[1].getCenterPoint(), r = c.canvas.getBoundingClientRect(); return [r.x + q.x, r.y + q.y]; }); await press2(typed); await p.waitForTimeout(120); if (/ to /.test((await chips()).replace(/^.*rows/, ''))) hit++; await p.click('#clearFilters'); await p.waitForTimeout(60); } ck('a bar clicked straight from a filter box still filters', hit === 4, hit + ' of 4'); }
  await p.evaluate(() => { window.scrollTo({ top: 0, behavior: 'instant' }); document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); }); await typeMin(1500000); await p.keyboard.press('Tab'); await p.waitForTimeout(1200); ck('a press that never ends does not hold the page back', (await shownRows()) < 200, await shownRows()); await p.keyboard.press('Escape'); await p.click('#clearFilters');
  await p.setViewportSize({ width: 700, height: 280 }); await openPill('Date'); const low2 = await p.$eval('#pop', e => window.innerHeight - e.getBoundingClientRect().bottom); ck('nor does it leave a very low one', low2 >= 0, low2); await p.keyboard.press('Escape');
  await p.setViewportSize({ width: 1280, height: 420 }); await openPill('Date'); const room = await p.$eval('#pop', e => window.innerHeight - e.getBoundingClientRect().bottom); ck('a filter fits a low window', room >= 0, room); await p.keyboard.press('Escape'); await p.setViewportSize({ width: 1240, height: 1300 });
  await ingest('A,V\nx,-9999900000\ny,5\n'); const spill = await p.$eval('#statgrid .lead .v', e => e.scrollWidth - e.clientWidth); ck('a long figure stays in its place', spill <= 0, spill); await ingest(CSV);
  curr = 'dark'; await p.click('#themeToggle'); await p.waitForTimeout(450);
  const bg = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const sum = (bg.match(/\d+/g) || [255, 255, 255]).reduce((a, x) => a + +x, 0);
  ck('dark: body dark + charts re-render', sum < 160 && (await cw('mainChart')) > 0);
  await p.selectOption('#cMa', '7'); await p.waitForTimeout(150);
  const faint = await p.evaluate(() => { const lum = h => { const n = parseInt(h.slice(1), 16), f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(n >> 16) + 0.7152 * f(n >> 8 & 255) + 0.0722 * f(n & 255); }, v = (e, n) => lum(getComputedStyle(e).getPropertyValue(n).trim()), panel = v(document.getElementById('hero'), '--surface'), page = v(document.documentElement, '--paper'), m = window.Chart.getChart('mainChart').config, t = window.Chart.getChart('distChart').config, tip = m.options.plugins.tooltip; return [[m.data.datasets[0].borderColor, panel], [m.data.datasets[1].borderColor, panel], [m.options.plugins.legend.labels.color, panel], [m.options.scales.x.ticks.color, panel], [t.options.scales.y.ticks.color, page], [tip.bodyColor, lum(tip.backgroundColor)]].map(([c, bg]) => (Math.max(lum(c), bg) + 0.05) / (Math.min(lum(c), bg) + 0.05)).filter(r => r < 4.5).length; });
  ck('dark: trend line, legend and labels are readable (4.5:1)', faint === 0, faint + ' too faint');
  // every text on the page against what is really behind it, in both themes and with each panel open
  const pale = () => p.evaluate(() => { const P = s => { const m = s.match(/[\d.]+/g).map(Number); return m.length < 4 ? [...m, 1] : m; }, L = c => { const f = c.slice(0, 3).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; }, back = e => { const st = []; for (; e; e = e.parentElement) { const c = P(getComputedStyle(e).backgroundColor); if (c[3] > 0) { st.push(c); if (c[3] === 1) break; } } let o = [255, 255, 255]; st.reverse().forEach(c => { o = o.map((v, i) => v + (c[i] - v) * c[3]); }); return o; }, out = {}; document.querySelectorAll('body *').forEach(e => { if (![...e.childNodes].some(t => t.nodeType === 3 && t.textContent.trim()) || !e.offsetParent || e.closest('.sr-only, script, option, [disabled]')) return; const a = L(P(getComputedStyle(e).color)), b = L(back(e)), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); if (k < 4.5) out[e.tagName + '.' + e.className] = k.toFixed(2) + ' ' + e.textContent.trim().slice(0, 20); }); return JSON.stringify(out); });
  for (const theme of ['dark', 'light']) { for (const t of ['stats', 'decompose', 'cluster', 'sql']) { await p.click('#tab-' + t); await p.waitForTimeout(120); if (t === 'stats') await openPill('Mandi'); const weak = await pale(); ck(theme + ', ' + t + ': all text is readable (4.5:1)', weak === '{}', weak); await p.keyboard.press('Escape'); } await p.click('#themeToggle'); await p.waitForTimeout(250); }

  // ── Phase 6: adversarial ──
  for (const name of Object.keys(ADV)) {
    curr = 'adv:' + name; const before = errs.length;
    await p.evaluate(() => { window.__XSS__ = undefined; });
    await ingest(ADV[name]);
    const xss = await p.evaluate(() => window.__XSS__);
    const inj = await p.$$eval('#dash script', e => e.length).catch(() => 0);
    ck('adversarial ' + name + ': no crash/leak/xss', errs.length === before && await noLeak() && !xss && inj === 0, 'xss=' + xss + ' inj=' + inj);
  }

  // ── Phase 7: report and phone ──
  curr = 'report'; await ingest(CSV); await p.evaluate(() => window.dispatchEvent(new Event('beforeprint'))); await p.waitForTimeout(150);
  const rep = await p.evaluate(() => ({ w: Math.max(...[...document.querySelectorAll('#hero, #sec-insights > div, #sec-breakdown > div, #sec-stats, #sec-decompose, .pivot-wrap')].map(e => e.getBoundingClientRect().right - document.querySelector('main').getBoundingClientRect().left)), bar: getComputedStyle(document.getElementById('filterBar')).display === 'none' || getComputedStyle(document.querySelector('.top')).display === 'none', panel: getComputedStyle(document.getElementById('hero')).backgroundColor, title: document.getElementById('mainTitle').getBoundingClientRect().width, tall: [...document.querySelectorAll('#dash *')].filter(e => e.id !== 'hero' && getComputedStyle(e).breakInside === 'avoid' && e.offsetHeight > 420).map(e => e.id || e.className).join(), pieces: [...document.querySelectorAll('#dcPanels canvas')].every(c => c.clientWidth > 300 && window.Chart.getChart(c)) }));
  ck('report fits the page and drops the controls', rep.w <= 701 && rep.bar, JSON.stringify(rep)); ck('report prints on white, with its title and the decomposition', rep.panel === 'rgb(255, 255, 255)' && rep.title > 100 && rep.pieces, JSON.stringify(rep)); ck('nothing tall insists on staying on one page, which would leave the page before it empty', rep.tall === '', rep.tall); await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  curr = 'phone'; await ingest('Date,' + 'Averylongcolumnname'.repeat(10) + ',Mandi\n01/01/2024,5,a\n02/01/2024,6,b\n09/02/2024,6,b\n'); for (const w of [360, 390, 768, 1280]) { await p.setViewportSize({ width: w, height: 800 }); await p.waitForTimeout(250); const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); ck('no sideways scroll at ' + w + 'px', over <= 0, over + 'px'); }
  await p.setViewportSize({ width: 390, height: 800 }); await ingest(CSV); await openPill('Commodity'); const sheet = await p.$eval('#pop', e => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(window.innerWidth - r.right), Math.round(window.innerHeight - r.bottom)]; }); ck('on a phone a filter is a sheet along the bottom', JSON.stringify(sheet) === '[0,0,0]', JSON.stringify(sheet)); { const b = await p.$eval('#resetBtn', e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }); await p.mouse.click(b[0], b[1]); await p.waitForTimeout(150); ck('a tap beside the sheet only closes it', await p.evaluate(() => document.getElementById('pop').classList.contains('hidden') && !document.getElementById('dash').classList.contains('hidden'))); }
  await p.evaluate(() => window.scrollTo({ top: 2500, behavior: 'instant' })); await p.waitForTimeout(100); ck('and the filters stay in view', Math.abs(await p.$eval('#filterBar', e => e.getBoundingClientRect().top)) < 2);

  curr = 'sql-swap'; await p.setViewportSize({ width: 1240, height: 1300 }); await p.reload({ waitUntil: 'load' }); await ingest('a\n1\n2\n3\n');
  await p.evaluate(() => { const reg = new MutationObserver(() => { if (/Loading/.test(document.getElementById('sqlStatus').textContent)) { reg.disconnect(); setTimeout(() => { document.getElementById('pasteArea').value = 'b\n10\n20\n'; document.getElementById('pasteRead').click(); }, 100); } }); reg.observe(document.getElementById('sqlStatus'), { childList: true, subtree: true }); document.getElementById('tab-sql').click(); document.getElementById('sqlEnable').click(); });
  await p.waitForSelector('#sqlResult table tbody tr', { timeout: 150000 }); await p.waitForTimeout(300);
  await got('a file opened while SQL starts is the one SQL answers from', 'SELECT sum(b)::INT FROM data', [['30']]);

  curr = 'sql-long'; const LONG = 'K,Note\na,' + 'x'.repeat(5e6) + '\nb,' + '\u0915'.repeat(9e5) + '\nc,short\n'; // 5 MB in one cell, and 2.7 MB that is only 900,000 letters
  await p.setInputFiles('#sqlAddTable', { name: 'long.csv', mimeType: 'text/csv', buffer: Buffer.from(LONG) }); await p.waitForFunction(() => /Added|Couldn/.test(document.getElementById('sqlStatus').textContent), null, { timeout: 60000 }).catch(() => {});
  await got('very long cells reach SQL whole', 'SELECT K, length(Note)::INT AS n FROM long ORDER BY K', [['a', '5,000,000'], ['b', '900,000'], ['c', '5']]);

  curr = 'sql-breaks'; const addFile = async (name, text) => { await p.setInputFiles('#sqlAddTable', { name, mimeType: 'text/csv', buffer: Buffer.from(text) }); await p.waitForFunction(n => new RegExp('Added table ' + n + '|Couldn').test(document.getElementById('sqlStatus').textContent), name.replace('.csv', ''), { timeout: 60000 }).catch(() => {}); };
  await addFile('address.csv', 'Name,Address,Amt\nGarg,"12 MG Road\nLudhiana",100\nGill,"5 Mall Road\r\nMoga",250\n');
  await got('a line break inside the first row does not stop SQL', 'SELECT count(*)::INT, sum(Amt)::INT FROM address', [['2', '350']]);
  await addFile('single.csv', 'Rate\n5\nNR\n' + '7\n'.repeat(20));
  await got('a one-column table keeps its unreadable row', 'SELECT count(*)::INT, sum(Rate)::INT FROM single', [['22', '145']]);
  await addFile('withtotal.csv', 'Item,Bags\nMaize,1000\nWheat,503\nTotal,1503\n');
  ck('and says when total lines were left out of a table', /without 1 total or stray line/.test(await p.$eval('#sqlStatus', e => e.textContent)), await p.$eval('#sqlStatus', e => e.textContent));

  curr = 'final'; const banner = await p.$('#gl-errbar'); ck('no error banner anywhere', !banner);
  await b.close(); server.close();
  console.log('\ndownloads: ' + JSON.stringify(dls));
  console.log('total JS errors: ' + errs.length); errs.slice(0, 10).forEach(e => console.log('  ' + e));
  console.log('\nFINAL INTEGRATION: ' + (fails === 0 && errs.length === 0 ? 'PASS' : (fails + ' fails, ' + errs.length + ' errors')));
  process.exit(fails === 0 && errs.length === 0 ? 0 : 1);
});
