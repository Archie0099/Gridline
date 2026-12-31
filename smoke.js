/* ============================================================================
 * Gridline - headless-DOM smoke test
 *
 * Loads gridline.html in jsdom with a stubbed Chart.js, feeds in a CSV through
 * the paste path, then exercises the pivot, cross-tab, trend overlay, split-by,
 * number-format toggle and date filter - asserting the dashboard renders with
 * ZERO runtime errors. The second half opens a fresh page per case and replays
 * bugs that were found in the past, plus the filters, notes and type overrides.
 * Complements the pure-logic suite in gridline-tests.js.
 *
 * SETUP (install the dev deps if node_modules is missing):
 *   cd <folder containing these files>
 *   npm install jsdom --no-audit --no-fund --loglevel=error
 *
 * USAGE:
 *   node smoke.js [path/to/gridline.html] [path/to/sample-mandi-sales.csv]
 *   # if modules were installed elsewhere:
 *   NODE_PATH=/path/to/node_modules node smoke.js
 *
 * A benign "Window.scrollTo() not implemented" line may print to stderr - that
 * is a jsdom limitation, not a test failure.
 * ==========================================================================*/

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const HTML = process.argv[2] || path.join(__dirname, 'gridline.html');
const CSV  = process.argv[3] || path.join(__dirname, 'sample-mandi-sales.csv');

const html = fs.readFileSync(HTML, 'utf8');
const csv  = fs.readFileSync(CSV, 'utf8');

let pass = 0, fail = 0;
const ok = (n, c, d) => { c ? (pass++, console.log('  ok  ' + n))
                            : (fail++, console.log('FAIL  ' + n + (d !== undefined ? ('  [' + d + ']') : ''))); };

// minimal Chart stub (jsdom has no canvas); records every config it receives
class StubChart {
  constructor(ctx, cfg) { this.ctx = ctx; this.config = cfg; StubChart.last = cfg; StubChart.all.push(cfg); }
  destroy() {} update() {} resize() {} toBase64Image() { return 'data:image/png;base64,'; }
}
StubChart.all = [];
StubChart.register = function () {};
StubChart.defaults = { font: {}, color: null, animation: null };

// a fresh page. saved collects every file the page offers for download
function open(errors, saved) {
  return new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.Chart = StubChart;                             // stubbed charts
      window.TextEncoder = TextEncoder; window.TextDecoder = TextDecoder; // jsdom has neither
      window.HTMLCanvasElement.prototype.getContext = function () { return {}; };
      window.URL.createObjectURL = function (blob) { if (saved) saved.push(blob); return 'blob:stub'; };
      window.URL.revokeObjectURL = function () {};
      window.HTMLAnchorElement.prototype.click = function () {};
      window.scrollTo = function () {};
      window.matchMedia = window.matchMedia || function () {
        return { matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} };
      };
      window.onerror = function (msg) { errors.push(String(msg)); };
    }
  });
}
const errors = [];
const { window } = open(errors);
const doc = window.document;
const fire = (el, type) => el.dispatchEvent(new el.ownerDocument.defaultView.Event(type, { bubbles: true }));
// the lists behind "by month" and "by Mandi": pick a column, and for a date the step
const axis = (sel, col, gran) => { const o = [].find.call(sel.options, o => o.getAttribute('data-col') === col && o.getAttribute('data-gran') === (gran || null)); if (!o) throw new Error('no such choice: ' + col + ' ' + gran); sel.value = o.value; fire(sel, 'change'); };

setTimeout(() => {
  try {
    ok('dash hidden before load', doc.getElementById('dash').classList.contains('hidden'));

    // ---- ingest via the paste path ----
    doc.getElementById('pasteArea').value = csv;
    fire(doc.getElementById('pasteRead'), 'click');

    ok('no runtime errors during ingest/render', errors.length === 0, errors.join(' | '));
    ok('dash shown after load', !doc.getElementById('dash').classList.contains('hidden'));
    ok('stat cards rendered', doc.querySelectorAll('#statgrid .fig').length >= 4, doc.querySelectorAll('#statgrid .fig').length);
    ok('number format toggle present', !!doc.getElementById('numFmtSeg'));
    ok('columns table has 6 headers incl Filled and Unreadable', doc.querySelectorAll('#typesTable thead th').length === 6, doc.querySelectorAll('#typesTable thead th').length);
    ok('columns table has 6 column rows', doc.querySelectorAll('#typesTable tbody tr').length === 6, doc.querySelectorAll('#typesTable tbody tr').length);
    ok('main chart built as line', StubChart.all.some(c => c.type === 'line'), StubChart.all.map(c => c.type).join(','));

    // ---- pivot (default: Date rows by month, no col, sum Amount) ----
    ok('pivot rendered rows', doc.querySelectorAll('#pivotTable tbody tr').length > 0, doc.querySelectorAll('#pivotTable tbody tr').length);
    ok('pivot has grand-total row', !!doc.querySelector('#pivotTable tbody tr.grand'));
    ok('pivot corner shows Date', /Date/.test((doc.querySelector('#pivotTable thead .corner') || {}).textContent || ''));

    // cross-tab: columns = Commodity
    const pvCol = doc.getElementById('pvCol'); pvCol.value = 'Commodity'; fire(pvCol, 'change');
    ok('no errors after colDim change', errors.length === 0, errors.join(' | '));
    ok('cross-tab header has 7 cols', doc.querySelectorAll('#pivotTable thead th').length === 7, doc.querySelectorAll('#pivotTable thead th').length);

    // row dim -> categorical (Mandi): no step to choose
    const pvRow = doc.getElementById('pvRow'); axis(pvRow, 'Mandi');
    ok('no errors after rowDim change', errors.length === 0, errors.join(' | '));
    ok('steps are offered for dates only', !pvRow.selectedOptions[0].hasAttribute('data-gran') && [].some.call(pvRow.options, o => o.getAttribute('data-gran') === 'fy'));
    ok('pivot now 5 Mandi rows + grand', doc.querySelectorAll('#pivotTable tbody tr').length === 6, doc.querySelectorAll('#pivotTable tbody tr').length);

    // aggregate -> average
    doc.getElementById('pvAgg').value = 'average'; fire(doc.getElementById('pvAgg'), 'change');
    ok('no errors after agg=average', errors.length === 0, errors.join(' | '));

    // pivot CSV export (URL stubbed) - must not throw
    fire(doc.getElementById('dlPivot'), 'click');
    ok('pivot export no errors', errors.length === 0, errors.join(' | '));

    // ---- trend overlay (X is date) ----
    ok('MA field visible (date X)', !doc.getElementById('maField').classList.contains('hidden'));
    doc.getElementById('cMa').value = '7'; fire(doc.getElementById('cMa'), 'change');
    ok('no errors after MA toggle', errors.length === 0, errors.join(' | '));
    ok('chart now has 2 datasets (series + MA)', StubChart.last.data.datasets.length === 2, StubChart.last.data.datasets.length);

    // ---- split-by series ----
    const cSplit = doc.getElementById('cSplit'); cSplit.value = 'Commodity'; fire(cSplit, 'change');
    ok('no errors after split', errors.length === 0, errors.join(' | '));
    ok('MA field hidden when split active', doc.getElementById('maField').classList.contains('hidden'));
    ok('split produced multiple datasets', StubChart.last.data.datasets.length >= 2, StubChart.last.data.datasets.length);

    // ---- number format -> Indian ----
    fire(doc.getElementById('numFmtSeg').querySelector('[data-fmt="in"]'), 'click');
    ok('no errors after number-format switch', errors.length === 0, errors.join(' | '));

    // ---- date range filter ----
    fire([].find.call(doc.querySelectorAll('#pills .b'), b => b.getAttribute('data-col') === 'Date'), 'click');
    ok('the date filter opens from its button', !doc.getElementById('pop').classList.contains('hidden') && !doc.getElementById('dateFilterBody').classList.contains('hidden'));
    ok('two date inputs', doc.querySelectorAll('#dateFilterBody input[type=date]').length === 2, doc.querySelectorAll('#dateFilterBody input[type=date]').length);

    regressions().then(() => {
      console.log('\n=========================');
      console.log('PASS ' + pass + '  FAIL ' + fail);
      process.exit(fail > 0 ? 1 : 0);
    }).catch(e => { console.log('HARNESS EXCEPTION:', (e && e.stack) || e); process.exit(2); });
  } catch (e) {
    console.log('HARNESS EXCEPTION:', (e && e.stack) || e);
    process.exit(2);
  }
}, 50);

/* ───────── one fresh page per case ───────── */
const wait = ms => new Promise(r => setTimeout(r, ms));
async function page(csvText) {
  const errs = [], saved = [], w = open(errs, saved).window, d = w.document, $ = q => d.querySelector(q);
  const p = {
    w, d, $, errs, saved,
    all: q => [].slice.call(d.querySelectorAll(q)),
    text: q => { const e = $(q); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; },
    hidden: q => $(q).classList.contains('hidden'),
    set: (q, v) => { const e = $(q); e.value = v; fire(e, 'change'); },
    click: q => { const e = typeof q === 'string' ? $(q) : q; e.dispatchEvent(new w.MouseEvent('click', { bubbles: true, cancelable: true })); },
    paste: t => { $('#pasteArea').value = t; p.click('#pasteRead'); },
    file: async (name, bytes) => { // the real file path: picker -> bytes -> dashboard
      const input = $('#fileInput'), f = new w.File([bytes], name); Object.defineProperty(input, 'files', { value: [f], configurable: true }); fire(input, 'change'); await wait(150);
    },
    download: q => new Promise(done => { saved.length = 0; p.click(q); const r = new w.FileReader(); r.onload = () => done(Buffer.from(r.result).toString('utf8').replace('\uFEFF', '')); r.readAsArrayBuffer(saved[0]); }),
    axis: (q, col, gran) => axis($(q), col, gran),
    open: name => { // a column's filter, through "+ Filter" when it has no button yet
      const at = () => p.all('#pills .b').find(b => b.getAttribute('data-col') === name);
      if (at()) { if (at().getAttribute('aria-expanded') !== 'true') p.click(at()); } else { p.click('#addFilter'); p.click(p.all('#addFilterBody [data-add]').find(b => b.textContent === name)); }
    },
    rows: () => +(p.text('#shown').match(/^([\d,]+)/) || [0, 'NaN'])[1].replace(/,/g, ''),
    types: () => p.all('#typesTable tbody tr').map(r => r.children[0].textContent)
  };
  if (csvText) p.paste(csvText);
  return p;
}
const same = (n, got, want) => ok(n, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) + ' want ' + JSON.stringify(want));

async function regressions() {
  console.log('\n== regressions ==');
  let p = await page('Party,Net\nA,-5\nB,10\nC,-7.5\n');
  same('negative numbers are exported as numbers', (await p.download('#dlCsv')).trim(), 'Party,Net\r\nA,-5\r\nB,10\r\nC,-7.5');

  p = await page('\tJan\tFeb\nWheat\t10\t20\nMaize\t30\t40');
  same('a pasted cross-tab keeps its row labels under their own column', p.all('#dataTable tbody tr:first-child td').map(e => e.textContent), ['Wheat', '10', '20']);

  p = await page('Shop,Kind,Amt\nS1,Total,5\nS1,Other,7\nS2,Total,1\nS2,Other,2\n'); p.set('#pvCol', 'Kind');
  same('pivot export survives a category called Total', (await p.download('#dlPivot')).trim().split('\r\n')[1], 'S1,7,5,12');

  p = await page(csv); p.axis('#cX', 'Mandi');
  same('trend and forecast controls hide for a category', [p.hidden('#maField'), p.hidden('#fcField')], [true, true]);
  p.axis('#cX', 'Date', 'auto'); p.set('#cSplit', 'Mandi'); p.axis('#cX', 'Mandi'); p.axis('#cX', 'Date', 'auto');
  same('and come back when the split goes away', [p.hidden('#maField'), p.hidden('#fcField')], [false, false]);

  p = await page('K,V,Note\n' + Array.from({ length: 100 }, (_, i) => (i < 10 ? 'x' : 'y') + ',' + i + ',' + (i < 10 ? 'n' : '')).join('\n'));
  p.open('K'); p.click(p.all('#catFilterBody input[type=checkbox]').find(e => /y/.test(e.closest('label').textContent)));
  same('filtering down to complete rows', p.rows(), 10);
  ok('removes the blank-cells warning', !/Note.*blank/.test(p.text('#insightsBody')), p.text('#insightsBody'));

  p = await page('K,V\nA,200\nB,-100\nC,5\nA,1\n');
  ok('no share above 100% when some values are negative', !/makes up (1\d\d|[2-9]\d\d)/.test(p.text('#insightsBody')), p.text('#insightsBody'));

  p = await page(csv); p.open('Mandi'); const chosen = p.all('#catFilterBody input[type=checkbox]'); chosen.slice(1).forEach(e => p.click(e)); const one = p.rows();
  p.open('Commodity');
  ok('looking at another column keeps the first filter', one < 200 && p.rows() === one, one + ' -> ' + p.rows());

  p = await page(csv);
  p.set('#cY', 'Rate_per_Qtl');
  ok('a rate is averaged in the key figures, not added up', !/total/i.test(p.text('#statgrid')) && /average/i.test(p.text('#statgrid')), p.text('#statgrid'));

  StubChart.all = []; p = await page('D,Mandi,Rate\n01/01/2024,A,2500\n02/01/2024,B,2400\n03/01/2024,A,2600\n04/01/2024,B,2300\n');
  p.set('#cSplit', 'Mandi'); p.set('#cAgg', 'average'); StubChart.all = []; p.click('#typeSeg [data-type="bar"]');
  ok('averages are not stacked on each other', !StubChart.all[0].options.scales.y.stacked);

  p = await page('height,weight\n150,50\n160,60\n170,72\n180,80\n');
  ok('a file with only numbers charts one against the other', !/Sum of height by height/.test(p.text('#mainTitle')) && /weight/.test(p.text('#mainTitle')) && /height/.test(p.text('#mainTitle')), p.text('#mainTitle'));

  p = await page(csv); const drop = new p.w.Event('drop', { bubbles: true, cancelable: true }); drop.dataTransfer = { types: ['Files'], files: [] }; p.$('#dash').dispatchEvent(drop);
  ok('dropping a file on the open dashboard does not navigate away', drop.defaultPrevented);

  p = await page('K,V\n__proto__,1\nb,2\nb,3\n'); p.open('K'); p.click(p.all('#catFilterBody input[type=checkbox]').find(e => /__proto__/.test(e.closest('label').textContent)));
  same('a value called __proto__ can be filtered out', p.rows(), 2);

  p = await page('Date,V\n' + Array.from({ length: 200000 }, (_, i) => '0' + (i % 9 + 1) + '/01/2024,' + i % 97).join('\n'));
  same('200,000 rows open without running out of stack', [p.errs, p.all('#dataTable tbody tr').length > 0 || (await wait(2500), p.all('#dataTable tbody tr').length > 0)], [[], true]);

  console.log('\n== files ==');
  p = await page(); await p.file('x.xlsx', Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(4000, 65)]));
  ok('a damaged workbook is refused, not charted', p.hidden('#dash') && !p.hidden('#loadError') && /damaged/.test(p.text('#loadError')), p.text('#loadError'));
  await p.file('tally.csv', 'SHREE TRADERS\nLedger\n\nDate,Item,Debit\n01/04/2024,Wheat,500\n02/04/2024,Maize,700\nGrand Total,,1200\n');
  same('title lines and the grand total are left out', [p.types(), p.rows()], [['Date', 'Item', 'Debit'], 2]);
  ok('and the page says so', /Left out 1 total line/.test(p.text('#readNotes')) && /Skipped 2 lines/.test(p.text('#readNotes')), p.text('#readNotes'));
  p.click('#readNotes [data-do="totals"]'); await wait(150);
  same('the total line can be kept', p.rows(), 3);
  p = await page('Date,V\n01/02/2024,5\n03/04/2024,6\n');
  ok('ambiguous dates are pointed out', /day-first or month-first/.test(p.text('#readNotes')), p.text('#readNotes'));
  p.click('#readNotes [data-do="mdy"]');
  ok('and can be switched', p.all('#typesTable select')[0].value === 'mdy' && p.hidden('#readNotes'));
  p = await page(); p.click('#sampleBtn'); same('sample data opens', [p.hidden('#dash'), p.errs], [false, []]);

  console.log('\n== filters, types, changes ==');
  p = await page(csv);
  p.open('Mandi'); p.click('#catFilterBody .only'); const khanna = p.rows(); p.open('Commodity'); p.click('#catFilterBody .only');
  ok('two filters narrow further', p.rows() < khanna && p.all('#pills .pill.on').length === 2, p.text('#pills'));
  p.click('#pills .x'); same('the cross removes just its own filter', p.all('#pills .pill.on').length, 1);
  p.click('#clearFilters'); same('clear all', [p.rows(), p.hidden('#clearFilters'), p.all('#pills .pill.on').length], [200, true, 0]);
  p.set('#topCol', 'Commodity'); p.click('#topBody button');
  ok('clicking a bar filters to it', /Commodity/.test(p.text('#pills .pill.on')) && p.rows() < 200, p.text('#pills'));
  p.click('#clearFilters'); p.set('#typesTable select[data-col="Bags"]', 'categorical');
  ok('a column can be read as text instead', /2 numeric . 1 date . 3 text/.test(p.text('#metabar')) && !p.all('#cY option').some(o => o.value === 'Bags'), p.text('#metabar'));
  ok('what changed explains the difference', /Amount (rose|fell) by/.test(p.text('#changesBody')) && p.all('#changesBody .chg').length > 0, p.text('#changesBody'));
  p.set('#cFc', '6'); ok('forecast reports how it did on the past', /hidden and forecast/.test(p.text('#fcAccuracy')), p.text('#fcAccuracy'));
  p.w.dispatchEvent(new p.w.Event('beforeprint')); ok('report layout on', p.d.body.classList.contains('printing') && /200 rows/.test(p.text('#printHead')));
  p.w.dispatchEvent(new p.w.Event('afterprint')); ok('and off again', !p.d.body.classList.contains('printing'));
  console.log('\n== figures and labels line up ==');
  const daily = (from, n, f) => 'Date,Amount\n' + Array.from({ length: n }, (_, i) => { const d = new Date(from[0], from[1], from[2] + i); return d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear() + ',' + f(d); }).join('\n');
  const configs = () => StubChart.all, mainCfg = () => StubChart.all.filter(c => (c.data.datasets[0] || {}).segment !== undefined || (c.options.interaction && c.options.onClick)).pop();
  StubChart.all = []; p = await page(daily([2024, 0, 20], 300, d => d.getMonth() === 5 ? 3000 : 1000 + d.getDate() * 5)); // 20 Jan to 14 Nov: both ends cut off, June is odd
  p.axis('#cX', 'Date', 'month'); p.set('#cFc', '3'); let cfg = mainCfg(), fc = cfg.data.datasets.find(x => x.label === 'Forecast');
  same('the forecast leaves from the last full month', [cfg.data.labels[fc.data.findIndex(v => v !== null)], cfg.data.labels.length], ['Oct \u201924', 14]);
  same('the odd month is the one marked', cfg.data.labels.filter((_, i) => cfg.data.datasets[0].pointRadius({ dataIndex: i }) === 5), ['Jun \u201924']);
  same('cut-off months are named', /Jan .24 and Nov .24 are incomplete/.test(p.text('#mainSub')), true);
  ok('insights name the right week or month', /The week of \d+ Jun .24 was the highest/.test(p.text('#insightsBody')), p.text('#insightsBody'));
  ok('and the right lowest one', /The lowest was 1 Apr .24 at/.test(p.text('#insightsBody')), p.text('#insightsBody')); // the 1st to the 7th fall in one week, and these figures grow with the day of the month
  StubChart.all = []; p = await page(daily([2023, 0, 20], 700, d => 1000 + d.getMonth())); p.click('#tab-decompose'); StubChart.all = []; p.set('#dcPeriod', p.$('#dcPeriod').options[0].value);
  same('decomposition starts at the first full period', configs().filter(c => c.options.scales.y.afterFit).map(c => c.data.labels[0]).slice(0, 1), ['23 Jan \u201923']);
  p = await page('Month,Sales\n' + Array.from({ length: 24 }, (_, i) => 'Q'.slice(1) + ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][i % 12] + '-' + (23 + Math.floor(i / 12)) + ',' + (i === 11 ? 50 : 100 + i)).join('\n'));
  ok('a year ago is twelve months ago', /vs Dec .23/.test(p.text('#statgrid')) && /\u25b2 146\.0%/.test(p.text('#statgrid')), p.text('#statgrid'));
  p = await page('Month,Net\nJan-24,-80\nFeb-24,-100\nMar-24,-50\n'); ok('from -100 to -50 is a rise of 50%', /\u25b2 50\.0%/.test(p.text('#statgrid')), p.text('#statgrid'));
  p = await page('Date,Bags,Rate,Amount\n' + Array.from({ length: 20 }, (_, i) => (i + 1) + '/01/2024,' + (i === 4 ? '' : 100 + i) + ',' + (2000 + i * 10) + ',' + (i === 9 ? '' : (100 + i) * (2000 + i * 10) / 2)).join('\n')); p.set('#cY', 'Rate');
  (() => { let a = 0, b = 0; for (let i = 0; i < 20; i++) if (i !== 4 && i !== 9) { a += (100 + i) * (2000 + i * 10); b += 100 + i; } ok('the average rate is weighted, in the right unit, from complete rows', p.text('#statgrid').includes(Math.round(a / b).toLocaleString('en-US')), p.text('#statgrid') + ' want ' + a / b); })();
  p = await page('Date,In,Out,Balance\n6/1/2024,,5,405\n6/1/2024,10,,410\n4/1/2024,,70,400\n3/1/2024,90,,470\n2/1/2024,,120,380\n1/1/2024,500,,500\n'); p.set('#cY', 'Balance');
  ok('a statement with the newest entry first shows its newest balance', /Latest Balance405/.test(p.text('#statgrid')), p.text('#statgrid'));
  p.set('#typesTable select[data-col="Balance"]', 'sum'); ok('and the reading can be overruled', /Total Balance2,565/.test(p.text('#statgrid')), p.text('#statgrid'));
  p = await page('When,V\n04/01/2024 09:00,1\n05/01/2024 18:30,2\n06/01/2024 07:00,3\n'); p.open('When'); const box = p.all('#dateFilterBody input[type=date]'); box[1].value = '2024-01-05'; fire(box[1], 'change'); await wait(60);
  same('a date filter includes the whole last day', p.rows(), 2);
  StubChart.all = []; p = await page('V,K\n' + [1, 5, 10, 10, 12, 19, 20, 21, 29, 30, 31, 44, 50, 58].map(v => v + ',a').join('\n')); cfg = StubChart.all.find(c => c.data.datasets[0].categoryPercentage); const at = cfg.data.datasets[0].data.findIndex(v => v > 1);
  cfg.options.onClick({}, [{ index: at }]); await wait(20); same('clicking a histogram bar keeps exactly its rows', p.rows(), cfg.data.datasets[0].data[at]);
  p = await page(csv); p.open('Mandi'); p.click('#catFilterBody .only'); const some = p.rows(); same('the row export follows the filter', (await p.download('#dlCsv')).trim().split('\r\n').length - 1, some);
  p = await page('a,b,c\n1,9,4\n2,7,1\n3,8,5\n4,3,2\n5,4,9\n'); ok('five rows are too few to claim a relationship', !/move (together|in opposite)/.test(p.text('#insightsBody')), p.text('#insightsBody'));
  const jumpy = [25,29,158,131,79,19,26,24,43,105,26,37,24,38,308,223,134,28,9,10,65,118,35,37,26,43,71,292,111,23,31,27,84,109,23,25,21,14,310,397,61,31,28,27,61,142,26,30,21,18,168,153,43,30,30,26,89,182,19,18];
  p = await page('Month,V\n' + jumpy.map((v, i) => '01/' + (i % 12 + 1) + '/' + (2019 + Math.floor(i / 12)) + ',' + v).join('\n')); p.set('#cFc', '6');
  ok('a forecast that misses by a lot is not called reliable', /still misses by a lot/.test(p.text('#fcAccuracy')), p.text('#fcAccuracy'));
  p = await page('Date,V\n01/01/2024,5\n,6\n02/01/2024,7\n'); ok('rows without a date are mentioned', /1 row without a date/.test(p.text('#mainSub')), p.text('#mainSub'));

  p = await page(); await p.file('<img src=x onerror=1>.csv', 'Date,Item,Debit\n01/04/2024,a,500\n02/04/2024,b,700\nTotal,,1200\n'); p.w.dispatchEvent(new p.w.Event('beforeprint'));
  same('the report shows the file name as text and carries the notes', [p.all('#printHead img').length, /Left out 1 total line/.test(p.text('#printHead')), p.all('#printHead button').length], [0, true, 0]);
  p = await page(); const Reader = p.w.FileReader; p.w.FileReader = class extends Reader { readAsArrayBuffer(f) { setTimeout(() => super.readAsArrayBuffer(f), f.name === 'slow.csv' ? 200 : 0); } };
  p.file('slow.csv', 'a,b\n1,2\n'); await p.file('quick.csv', 'a,b\n1,2\n3,4\n'); await wait(500); ok('the file chosen last stays, however slowly an earlier one arrives', /quick/.test(p.text('#metabar')), p.text('#metabar'));

  p = await page('Market,Arrival Date,Arrivals\nAbohar,02/05/2016,15\n,03/05/2016,20\n,04/05/2016,5\nKhanna,02/05/2016,7\n,04/05/2016,8\n'); p.click('#readNotes [data-do="filldown"]'); await wait(150);
  same('a market printed once per group can be repeated down', [p.all('#dataTable tbody tr').map(r => r.children[0].textContent.trim()), /blanks repeat the line above/.test(p.text('#readNotes'))], [['Abohar', 'Abohar', 'Abohar', 'Khanna', 'Khanna'], true]);
  p.click('#readNotes [data-do="unfilldown"]'); await wait(150); ok('and left blank again', /blank on 3 rows/.test(p.text('#readNotes')), p.text('#readNotes'));
  p = await page('Market,Arrivals,Unit,Price\nMaize,,,\nKhanna,44,Tonnes,2350\nSamrala,10,Tonnes,2300\nPaddy,,,\nKhanna,15,Tonnes,2400\n'); same('heading lines count as rows until told otherwise', p.rows(), 5);
  p.click('#readNotes [data-do="headings"]'); await wait(150); same('then they are a column', [p.rows(), p.all('#dataTable tbody tr').map(r => r.children[0].textContent.trim())], [3, ['Maize', 'Maize', 'Paddy']]);
  p.click('#readNotes [data-do="unheadings"]'); await wait(150); same('and rows again', p.rows(), 5);
  { // a workbook of two sheets, stored without compression
    const cells = t => t.split('\n').map((l, r) => '<row r="' + (r + 1) + '">' + l.split(',').map((v, c) => v === '' ? '' : '<c r="' + 'ABCD'[c] + (r + 1) + '" t="str"><v>' + v + '</v></c>').join('') + '</row>').join(''), files = { 'xl/workbook.xml': '<workbook><sheets><sheet name="April" r:id="a"/><sheet name="May" r:id="b"/></sheets></workbook>', 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="a" Target="worksheets/s1.xml"/><Relationship Id="b" Target="worksheets/s2.xml"/></Relationships>' };
    files['xl/worksheets/s1.xml'] = '<worksheet><sheetData>' + cells('Market,Arrivals,Unit,Price\nMaize,,,\nKhanna,44,T,2350\nSamrala,10,T,2300\nPaddy,,,\nKhanna,15,T,2400') + '</sheetData></worksheet>'; files['xl/worksheets/s2.xml'] = '<worksheet><sheetData>' + cells('Market,Arrivals,Unit,Price\nMoong,,,\nMoga,4,T,7350\nSirsa,1,T,7300\nBajra,,,\nMoga,5,T,2100') + '</sheetData></worksheet>';
    const parts = [], dir = []; let at = 0; for (const name in files) { const b = Buffer.from(files[name]), n = Buffer.from(name), h = Buffer.alloc(30), d = Buffer.alloc(46); h.writeUInt32LE(0x04034b50, 0); h.writeUInt32LE(b.length, 18); h.writeUInt32LE(b.length, 22); h.writeUInt16LE(n.length, 26); d.writeUInt32LE(0x02014b50, 0); d.writeUInt32LE(b.length, 20); d.writeUInt32LE(b.length, 24); d.writeUInt16LE(n.length, 28); d.writeUInt32LE(at, 42); parts.push(h, n, b); dir.push(d, n); at += 30 + n.length + b.length; }
    const end = Buffer.alloc(22), dl = Buffer.concat(dir).length; end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(4, 10); end.writeUInt32LE(dl, 12); end.writeUInt32LE(at, 16);
    p = await page(); await p.file('two.xlsx', Buffer.concat(parts.concat(dir, end))); await wait(200); p.click('#readNotes [data-do="headings"]'); await wait(200); const april = p.rows();
    p.set('#sheetSel', 'May'); await wait(200); same('a choice made for one sheet is not carried to the next', [april, p.rows(), p.all('#readNotes [data-do="headings"]').length], [3, 5, 1]);
  }
  p = await page('Date,Item,Amt\n01/04/2026,A,1\n02/04/2026,B,2\n03/04/2026,C,3\n<b>End</b> of report,,\n'); same('a line under the table is left out, and named as text', [p.rows(), /such as \u201c<b>End<\/b> of report/.test(p.text('#readNotes'))], [3, true]);
  p.click('#readNotes [data-do="loose"]'); await wait(150); same('and can be kept', [p.rows(), /Lines around the table are counted as data/.test(p.text('#readNotes'))], [4, true]);
  p = await page('Row Labels,Sum of Bags\n<i>Khanna</i>,1530\nMaize,1000\nPaddy,530\nSamrala,2200\nMaize,1200\nPaddy,1000\nGrand Total,3730\n'); same('an Excel pivot adds up to its own grand total', [p.rows(), /Total Sum of Bags3,730/.test(p.text('#statgrid')), /Left out 2 group totals printed above their rows, such as \u201c<i>Khanna/.test(p.text('#readNotes'))], [4, true, true]);
  p = await page('Item,Amount\n<u>Rent</u>,3000\nShop,1000\nGodown,2000\nSalary,5000\nGrand Total,8000\n'); same('lines that may be group totals stay until told otherwise', [p.rows(), /such as \u201c<u>Rent<\/u>\u201d are themselves totals/.test(p.text('#readNotes')), p.all('#readNotes u').length], [4, true, 0]);
  p.click('#readNotes [data-do="grouptotals"]'); await wait(150); same('then they go', [p.rows(), /Total Amount8,000/.test(p.text('#statgrid'))], [3, true]);
  p.click('#readNotes [data-do="ungrouptotals"]'); await wait(150); same('and come back without the grand total', p.rows(), 4);
  p = await page('Party,<b>Bags</b>\nGarg,100\nGill,250\nSidhu,75\nGrand Total,500\n'); same('a grand total that does not match is mentioned', [p.rows(), /own total for <b>Bags<\/b> is 500, but its rows add up to 425/.test(p.text('#readNotes'))], [3, true]);
  p = await page('Date,Mandi,Bags\n01/04/2024,Khanna,5\n02/04/2024,Doraha,6\nDate,Mandi,Bags\n01/04/2024,Khanna,5\n02/04/2024,Doraha,6\n'); ok('a report pasted twice is pointed out', p.rows() === 4 && /2 rows below it are copies of earlier rows/.test(p.text('#readNotes')), p.text('#readNotes'));

  console.log('\n== title, filter bar, tabs ==');
  p = await page(csv); const word = q => p.$(q).selectedOptions[0].textContent, lead = () => p.text('#statgrid .fig dt');
  same('the title reads as a sentence', [word('#cAgg'), word('#cY'), word('#cX'), word('#cSplit'), p.text('#mainTitle')], ['Total', 'Amount', 'week', 'nothing', 'Total Amount by week']);
  p.set('#cY', 'Bags'); const bags = lead(); p.set('#cAgg', 'count'); same('the figures follow the title', [bags, lead(), p.hidden('#cY')], ['Total Bags', 'Rows', true]);
  ok('and so does what changed', /^Rows (rose|fell)/.test(p.text('#changesBody')), p.text('#changesBody'));
  p.set('#cAgg', 'average'); same('an average leads with the average', lead(), 'Average Bags');
  p.axis('#cX', 'Bags'); same('two measures: one against the other', [p.text('#byWord'), p.hidden('#cAgg'), p.hidden('#splitField')], ['against', true, true]);
  p = await page(csv); same('no filter is open at first', [p.hidden('#pop'), p.all('#pills .pill.on').length], [true, 0]);
  p.click('#addFilter'); ok('+ Filter lists the columns without a button', p.all('#addFilterBody [data-add]').map(b => b.textContent).join() === 'Bags,Rate_per_Qtl', p.text('#addFilterBody'));
  p.click('#addFilterBody [data-add]'); same('choosing one opens it', [p.text('#popTitle'), p.hidden('#numFilterBody'), p.all('#pills .b').some(b => b.getAttribute('data-col') === 'Bags')], ['Bags', false, true]);
  p.d.dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); same('Escape closes it and gives the keyboard back to its button', [p.hidden('#pop'), p.d.activeElement.getAttribute('data-col')], [true, 'Bags']);
  p.open('Date'); p.click(p.all('#dateFilterBody .opt').find(b => /2026/.test(b.textContent)) || p.all('#dateFilterBody .opt')[1]); ok('a quick range filters', p.rows() < 200 && p.all('#pills .pill.on').length === 1, p.text('#pills')); p.click(p.all('#dateFilterBody .opt')[0]); same('and All dates clears it', p.rows(), 200);
  p.set('#cSplit', 'Commodity'); const tints = () => { const o = {}; StubChart.all.filter(c => c.data.datasets.some(s => s.key) && c.data.datasets.length > 1).pop().data.datasets.forEach(s => { o[s.label] = s.key; }); return o; }, before = tints(); p.open('Commodity'); p.click(p.all('#catFilterBody input[type=checkbox]')[0]); const after = tints();
  ok('a filter does not repaint the series that stay', Object.keys(after).length === Object.keys(before).length - 1 && Object.keys(after).every(k => after[k] === before[k]) && new Set(Object.values(before)).size === Object.keys(before).length, JSON.stringify([before, after]));
  same('one analysis panel shows at a time', ['stats', 'decompose', 'cluster', 'sql'].map(t => p.hidden('#sec-' + t)), [false, true, true, true]); p.$('#tab-stats').focus(); p.$('#tab-stats').dispatchEvent(new p.w.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  same('the arrow keys move between them', [p.d.activeElement.id, p.hidden('#sec-stats'), p.hidden('#sec-decompose'), p.$('#tab-decompose').getAttribute('aria-selected')], ['tab-decompose', true, false, 'true']);
  p = await page('Ordered,Shipped,V\n01/01/2024,05/01/2024,1\n02/02/2024,09/02/2024,2\n03/03/2024,13/03/2024,3\n15/04/2024,20/04/2024,4\n'); p.axis('#cX', 'Shipped', 'month'); same('with two dates the title says which', [word('#cX'), p.text('#mainTitle')], ['month of Shipped', 'Total V by month of Shipped']); ok('and the figures follow that date', /20 Apr/.test(p.text('#metabar')), p.text('#metabar'));
  console.log('\n== title and figures agree ==');
  const two = 'Ordered,Shipped,Kind,V\n' + Array.from({ length: 60 }, (_, i) => '01/' + String(i % 12 + 1).padStart(2, '0') + '/' + (2019 + Math.floor(i / 12)) + ',01/' + String(i % 12 + 1).padStart(2, '0') + '/' + (2009 + Math.floor(i / 12)) + ',' + 'ab'[i % 2] + ',' + (10 + i)).join('\n');
  p = await page(two); p.click('#tab-decompose'); StubChart.all = []; p.axis('#cX', 'Shipped', 'month'); const dc = StubChart.all.filter(c => c.options.scales.y.afterFit).map(c => c.data.labels[0]); ok('decompose follows the date in the title', dc.length === 4 && /09/.test(dc[0]), dc.join());
  p = await page('City,Code\n' + Array.from({ length: 30 }, (_, i) => 'xy'[i % 2] + ',' + (1000 + i)).join('\n')); if (p.$('#typesTable select[data-col="Code"]').value === 'categorical') p.set('#typesTable select[data-col="Code"]', 'sum'); same('the first number to arrive is added up', [lead(), word('#cAgg')], ['Total Code', 'Total']);
  p = await page('Date,In,Out,Balance\n1/1/2024,500,,500\n2/1/2024,,120,380\n3/1/2024,90,,470\n4/1/2024,,70,400\n6/1/2024,10,,410\n6/1/2024,,5,405\n'); p.set('#cY', 'Balance'); const bal = lead(); p.set('#cAgg', 'sum'); same('a balance set to Total is totalled everywhere', [bal, lead()], ['Latest Balance', 'Total Balance']);
  p = await page('Date,Price,Amount\n' + Array.from({ length: 12 }, (_, i) => '01/' + String(i + 1).padStart(2, '0') + '/2024,' + (100 + i) + ',' + (4000 + 7 * i)).join('\n')); const lines = () => StubChart.all.filter(c => (c.data.datasets[0] || {}).key).pop();
  StubChart.all = []; p.set('#cAgg', 'average'); same('an average is drawn as a line, not filled from a cut axis', [lines().data.datasets[0].fill, p.$('#typeSeg [data-type="line"]').getAttribute('aria-pressed')], [false, 'true']); p.set('#cAgg', 'sum'); same('a total is filled again', p.$('#typeSeg [data-type="area"]').getAttribute('aria-pressed'), 'true'); p.set('#cAgg', 'average'); p.click('#typeSeg [data-type="area"]'); same('and filled only from zero', [lines().data.datasets[0].fill, lines().options.scales.y.beginAtZero], [true, true]); p.set('#cAgg', 'sum');
  p.axis('#cX', 'Amount'); p.axis('#cX', 'Date', 'month'); same('a price is not added up after a comparison', [word('#cY'), word('#cAgg')], ['Price', 'Average']);
  ok('the exact figure is one hover away', /^[\d,.]+$/.test((p = await page('A,V\nx,2814099\ny,3\n')).$('#statgrid .lead .v').title), p.$('#statgrid .lead .v').title);
  p = await page('Date,City,V\n01/01/2024,a,1\n01/02/2024,a,2\n01/03/2024,a,3\n01/03/2024,b,9\n'); p.set('#cAgg', 'average'); p.axis('#cX', 'Date', 'month'); StubChart.all = []; p.set('#cSplit', 'City'); same('a series with a single point still shows', lines().data.datasets.map(s => [s.label, s.pointRadius]).sort(), [['a', 0], ['b', 4]]);
  p = await page(csv);
  p.open('Mandi'); p.w.dispatchEvent(new p.w.Event('beforeprint')); ok('the report closes an open filter', p.hidden('#pop')); p.w.dispatchEvent(new p.w.Event('afterprint'));
  p = await page('Name,City\nA,x\nB,y\nC,x\n'); same('without numbers the page counts rows', [lead(), p.errs], ['Rows', []]); p.click('#resetBtn'); same('New file clears the bar as well', [p.hidden('#filterBar'), p.hidden('#dash'), p.hidden('#empty')], [true, true, false]);

  p = await page(daily([2025, 0, 2], 120, d => d.getMonth() === 0 && d.getDate() === 2 ? 900 : 5 + d.getDate() % 3)); const peak = StubChart.all.filter(c => (c.plugins || []).some(x => x.id === 'labelMarks')).pop().plugins.find(x => x.id === 'labelMarks').marks[0]; // starts on a Thursday
  same('an unfinished week that is already the highest is called the highest', [peak.i, /^Highest 9\d\d$/.test(peak.text)], [0, true]);
  ok('in words as well', /The week of 30 Dec .24 was the highest at 9\d\d, although it is incomplete/.test(p.text('#insightsBody')), p.text('#insightsBody'));
  p = await page('Date,V\n' + Array.from({ length: 24 }, (_, i) => '01/' + String(i % 12 + 1).padStart(2, '0') + '/' + (2022 + Math.floor(i / 12)) + ',' + (5 + i)).join('\n')); const chosen2 = () => p.all('#typeSeg button').find(b => b.getAttribute('aria-pressed') === 'true').getAttribute('data-type');
  p.click('#typeSeg [data-type="bar"]'); p.set('#typesTable select[data-col="V"]', 'rate'); const kept = chosen2(); p.set('#typesTable select[data-col="V"]', 'sum'); p.click('#typeSeg [data-type="line"]'); p.set('#cAgg', 'average'); p.set('#cAgg', 'sum'); same('a chart type picked by hand stays', [kept, chosen2()], ['bar', 'line']);
  p = await page('Date,Amount,Discount\n' + Array.from({ length: 36 }, (_, i) => '01/' + String(i % 12 + 1).padStart(2, '0') + '/' + (2022 + Math.floor(i / 12)) + ',' + (100 + i) + ',' + (i > 31 ? i : '')).join('\n')); p.click('#tab-decompose'); p.set('#dcMetric', 'Discount'); same('a measure with too little history can be swapped for another', [p.hidden('#dcNote'), p.hidden('#dcTools')], [false, false]); p.set('#dcMetric', 'Amount'); same('and then the charts are back', [p.hidden('#dcNote'), p.hidden('#dcCycle')], [true, false]);
  p = await page('Code\nx1\nx2\n'); p = await page('City,V\na,1\nb,2\na,3\n'); p.open('V'); const late = p.$('#numFilterBody input'); late.value = '2'; p.paste('Other,W\nq,7\nr,8\n'); fire(late, 'change'); await wait(60); p.open('W'); same('a value typed for one file never reaches the next', [p.errs, p.rows(), p.all('#pills .on').length], [[], 2, 0]);
  p = await page('V\n5\n6\n9\n'); ok('one column of numbers is not asked to be two', /only one column/.test(p.text('#mainNote')), p.text('#mainNote'));

  p = await page('Name\nAsha\nRavi\nMeera\n'); p.set('#typesTable select', 'sum'); same('a type that fits nothing in the column is refused', [p.errs, p.$('#typesTable select').value, p.rows(), /Nothing in Name/.test(p.text('#status'))], [[], 'categorical', 3, true]);
  p.set('#typesTable select', 'dmy'); same('and so is a date', [p.errs, p.$('#typesTable select').value], [[], 'categorical']);

  p = await page('Date,Mandi,Bags\n'); same('header only: a message, no dashboard', [p.hidden('#dash'), p.hidden('#loadError')], [true, false]);
  p = await page('Cat,Num\nA,\nB,\nC,\n'); same('an empty column does no harm', p.errs, []);
  p = await page('<img src=x onerror=alert(1)>,"a""b",V\n<b>1</b>,<script>x</script>,5\n<b>2</b>,y,6\n<b>1</b>,y,7\n'); p.set('#pvCol', 'a"b'); p.open('a"b'); p.click('#catFilterBody .only');
  same('markup in names and cells is shown, never run', [p.all('#dash img, #dash script, #dash td b, #pills img, #pop img, #pop script').length, p.errs], [0, []]);
}
