# Gridline - Architecture and Development

Architecture and development notes for Gridline.

---

## 0. Overview

Gridline is a single self-contained HTML file that turns a CSV or Excel file into an interactive,
fully client-side analytics dashboard. There is no build, no server, no framework, and no backend. To
use it, open it in a browser and drop in a file. To develop it, edit the one file and re-run the
checks in section 4.

```
gridline.html                the entire product (HTML + CSS + vanilla JS)
sample-mandi-sales.csv       test data (200 rows; Date, Mandi, Commodity, Bags, Rate_per_Qtl, Amount)
gridline-tests.js            unit tests for the core (Node, no dependencies)
smoke.js                     headless-DOM checks (Node and jsdom)
gridline-browser-tests.js    full browser and live DuckDB test (setup recipe in its header)
forecast-benchmark.js        scores the forecaster on the M3 competition data
README.md, ARCHITECTURE.md   what it is, and this file
```

## 1. Tests

- `gridline-tests.js` covers the core: number and date parsing, type detection, finding the table
  inside a file, Excel reading, aggregation, the calendar axis, pivots, statistics, forecasting,
  clustering, filters, sorting, and CSV output. Sections titled "regression" replay bugs from earlier
  versions.
- `smoke.js` renders the dashboard in jsdom with a stubbed Chart.js. The second half opens a fresh
  page per case and replays page-level regressions, the reading notes, filters, and type overrides.
- `gridline-browser-tests.js` drives a real browser and the real DuckDB engine: every panel, exports,
  SQL types, chart clicks, the filter slider, a 120,000-row file through the worker, contrast in dark
  mode, the report layout, and phone widths. `PW_BROWSER=firefox` or `webkit` runs it in those engines.
- `forecast-benchmark.js` is not a pass or fail test. Run it after touching the forecaster.

Counts are printed by each suite rather than repeated here, so they cannot go stale.

## 2. How to run it

Open `gridline.html` in any modern browser (double-click is fine). Drop in a file, paste rows, or
press "Try sample data". The first load pulls Chart.js from cdnjs and fonts from Google Fonts; after
that the analytics run locally. If Chart.js is unavailable the tables and figures still work.

## 3. How it is built (navigation map)

One IIFE in a single inline `<script>` at the end of `<body>`, in numbered sections (search for
`N ·`):

```
1 · core            gridlineCore(): everything pure. No DOM, no state
2 · state + dom     the `state` object and small helpers
3 · Chart.js setup  defaults, theme colours, axis and tooltip helpers, labels on the line
4 · opening files   picker, drop, paste, sample, worker, reading notes, type overrides
5 · controls        selects and segmented buttons
6 · filters         per-column filters, the filter bar, its pop-up
7 · render          one function per panel, plus the SQL workspace
8 · export          CSV, PNG, printed report
9 · wiring          event listeners; boot
```

### The core and why it is one function

`gridlineCore()` returns every pure helper as an object. It is used three ways: called once by the
page, exported to Node for the tests (`module.exports = core`, then the script stops), and turned back
into text with `toString()` to run inside a Blob worker. That only works while nothing inside it refers
to anything outside it.

### Columns

`tableFromRows()` turns rows into columns. A column holds:

```
dict     the distinct texts, trimmed; dict[0] is always "" (blank)
codes    Int32Array, one dict index per row
counts   how many rows use each dict entry
num      Float64Array per row, NaN for missing        (numeric columns)
ts       Float64Array of epoch ms per dict entry      (date columns)
type, order, style, kind, min, max, distinct, filled, bad, sample
```

Every distinct text is parsed once. A date bucket or a category filter is worked out per dict entry and
then looked up by code, which is what makes filtering quick. `bad` counts cells that hold something the
column's type cannot read; they are reported, never silently dropped.

`tableView(table, sel)` gives the aggregation functions `num(name)`, `ts(name)`, and `cat(name)` over a
selection of row numbers. `asView()` builds the same interface from plain row objects, so the helpers
can be called with an array of rows in tests.

### Flow

```
bytes -> readFile -> table -> useTable -> settle -> buildControls, buildFilters, renderAll
filter change -> filterChanged -> renderAll (filterRows -> state.sel, state.view -> panels)
```

`settle()` sorts columns into roles and repairs any selection that no longer fits. It runs on a new
file and after a type override. `renderAll()` draws what is near the top first. For tables of 20,000
rows and more the remaining panels follow in steps, and a newer change cancels steps still waiting.
Decomposition and clustering are drawn only when their tab is open and they are scrolled near.

## 4. How to develop and test

A. Edit `gridline.html`.

B. Run the unit tests. They extract the script themselves, so a syntax error shows up here:
```bash
node gridline-tests.js
```

C. For anything in the page, run the headless checks:
```bash
npm install jsdom --no-audit --no-fund --loglevel=error
node smoke.js
```

D. For layout, charts, SQL, or the worker, run `gridline-browser-tests.js` in Chromium and at least one
other engine. jsdom has no canvas or layout.

E. After touching the forecaster, run `forecast-benchmark.js`. Choose settings on other data (the M1
set in the same package) and keep M3 for checking, otherwise the score stops meaning anything.

F. Check that no new storage or network use crept in:
```bash
grep -nE 'localStorage|sessionStorage|fetch\(|XMLHttpRequest' gridline.html   # only the saved-query lines
```

Add a test that fails without the fix for every bug.

## 5. Hard constraints (what not to do)

- No browser storage, with one scoped exception: saved SQL queries under `gridline.savedQueries`, every
  access in a try/catch. Never data, theme, or table state.
- No network at runtime beyond Chart.js, the fonts, and DuckDB when the SQL panel is switched on.
- One file. The Excel reader and the CSV reader are written in the core for this reason.
- Do not put a chart's container behind `display:none` when it is drawn. Chart.js sizes to its container.
- Nothing inside `gridlineCore()` may touch `state`, `document`, or any outer variable.
- One signal colour (cobalt) for data marks, white on the blue panel. The palette appears only when a chart is split
  or rows are clustered.
- Chart.js animations stay off. On some Firefox builds its animation loop throws and blanks the chart.
- Keep the global error catcher in front of the app script. It makes silent failures visible.
- Copy is plain and does not apologise.

## 6. How key parts work

### Reading files

- `readFile()` looks at the first bytes. Zip means .xlsx, D0CF11 means old .xls (refused with a reason),
  %PDF is refused, everything else is text. Workbooks and files over 1.5 MB go to the worker; if a worker
  is not allowed the page reads them itself.
- Text is decoded as UTF-16 when it has the mark or every other byte is zero, else UTF-8. If it is not
  clean UTF-8, it is read as Windows-1252 only when that fits better, so one damaged byte does not turn
  every rupee sign into noise.
- `sniffDelimiter()` prefers the delimiter that gives the same number of cells on every line, with a
  bonus when the first line agrees. That separates `a;b;c` with decimal commas from a real comma file.
- `findHeader()` skips title lines: the header is the first row about as wide as the data. A blank first
  cell counts as filled, since cross-tabs have one. A file is treated as having no header only when its
  first row matches the type of every column below it and there is further proof.
- `totalRows()` leaves out lines that only repeat others: totals, subtotals, averages, lines carried
  forward, closing balances, and sum lines with no label. A label proves little, since Total Energies is a
  company, so the figures have to add up to the precision they are written in. `check()` tells a certain
  match (several columns, or a figure with four telling digits: 12,000 in a file of round thousands has two)
  from one that could be luck, and luck is only accepted when nearly all such lines in the file match. A
  closing balance has to make both sides of the ledger equal, or be the only one and come last. The one
  exception to the arithmetic is a line that holds nothing but the word Total: it goes even if it does not
  add up, since rows may be hidden, unless Total is also an ordinary name in the file. If its figures are
  not what the rows come to, the notes say so (`off`). A line that only says Total, or a closing balance, is
  mentioned when it is kept (`unsure`); a subtotal such as "Khanna Total" that does not add up is not. If
  you change this, fuzz it both ways: tables without totals must not lose rows.
- Balances are left out of the arithmetic, since a total line shows the last one, not their sum. The exceptions
  are the two sides of a trial balance (`sided()`), and a list of parties with nothing but a balance.
- `isWebPage()` recognises the .xls files of government portals, which are often a piece of a web page: a
  `<div>`, or a bare title line, and then the table. A CSV can hold a table inside a cell, so what surrounds
  the tables has to be tags alone.
- `isRule()` skips lines drawn with stars or dashes. `looseLines()` leaves out a second line of column names
  and what is printed under a statement: a whole sentence alone on its line, or a summary (names, and
  nothing but figures under them) with everything after it. Do not loosen this. Rows whose date is still
  open, and flats 2A and 2B, also stand at the end with a word in the first cell.
- A header repeated further down is left out when a column below it holds figures or dates, and the page says
  how many of the rows after it are copies. Without such a column it may be a first row like any other.
- `totalsAbove()` handles Excel pivots and Tally trial balances, where the total of a group comes before its
  rows. The rows get the group's name. One in a single column is read level by level and has to add up to
  its own grand total. That is acted on when it is headed Row Labels, when debit and credit agree in the
  grand total, or when every line at the top opens a group and the figures are too precise to match by luck.
  Otherwise nothing is changed and the page asks (`maybe` in the notes, `groupTotals` in the options),
  because a plain list with a deduction (Salary 5,000, Less Advance 5,000) can match its total by accident.
  Prefer asking over a cleverer guess.
- `joinNames()` puts column names together that are printed on two lines, whichever of them was found to be
  the header. A lower line that only holds units is dropped.
- `headingLines()` and `printedOnce()` find names on a line of their own, and names printed only on the
  first line of a group. They change nothing by themselves. The page offers it, because a blank can also
  mean that nobody knows. The choices are `headings` and `fillDown` in the reading options.
- `openWorkbook()` reads the zip directory, inflates with `DecompressionStream` while counting the bytes,
  and walks the XML with `elements()`, because workers have no DOM parser. Dates, durations, and
  percentages are recognised by the cell format. Text merged down several rows is repeated in each,
  amounts are not. Hidden sheets are ignored; hidden rows are included and mentioned.
- `elements()` and `htmlRows()` make one forward pass with `indexOf`. Do not replace them with patterns of
  the form open-anything-close: a 1 KB workbook can then hang the page. For the same reason
  `toNumber()` and `parseDateValue()` refuse long text before any pattern runs.
- Errors meant for people are made with `readError()`. Anything else is treated as a bug and also
  reaches the error banner.

### Numbers and dates

- Commas are accepted only where a thousands separator could be, in western or Indian grouping. `12,5`
  is not 125. A column is read the European way only when decimal commas outnumber both
  decimal points and thousands such as 1,200, so one mistyped cell changes nothing.
- Percent is kept literal: `toNumber("14%")` is 14.
- Dr and Cr are read as plus and minus when Dr occurs, or when the column is named like a balance and the
  amounts look like ledger entries. Cr alone may mean crore, so otherwise the column stays text and the
  page says why. Lakh and crore written out are multiplied. A unit after the numbers is ignored when it is
  in the `UNITS` list; anything else, such as a lot number, stays text.
- Day-first or month-first is decided from every value in the column, never a sample. With no value over
  12 it defaults to day-first and the page says so, with a button to switch.
- `2023-24` style values are financial years, not months. Columns named like identifiers (Bill No, PIN
  code, Order ID) are text. A column named Year holding years is a date.
- `measureKind()` decides by name whether a measure is added up or averaged (rate, price, %, Rs/Qtl).
  `isRunning()` finds running balances: one or two other columns have to explain at least 90% of the steps,
  with the same signs and from the same row each time. A looser rule once hid the totals of ordinary
  bills. One amount with a CR or DR column beside it counts too. Balances show their latest value. The Columns table overrides all of this.

### Time

- `timeAxis()` produces every period from first to last, including empty ones. An empty period is 0 for a
  sum or count and a gap for an average.
- The automatic step is the finest one with data in at least 60% of its periods.
- Weekdays that never have data are treated as closed days: they are left off the axis, the weekly cycle
  gets shorter, and the forecast skips them.
- `partialFirst` and `partialLast` mark a period the data only reaches part-way into. Comparisons and
  forecasts leave it out, and the chart draws it dashed or faded. With only two periods there is nothing
  in between to compare with, so the usual gap between dates decides.
- Key figures and "What changed" compare full months when there are two, then weeks, then the chart step.

### Forecasting

- `fitForecast()` averages three methods: simple exponential smoothing, damped trend, and Theta. A
  repeating season is taken out first, multiplicatively when all values are positive.
- `hasSeason(y, m, bar)` tests autocorrelation at lag m. The page claims a pattern only at the 90% level.
  The forecaster uses a lower bar, 0.6 standard errors, because missing a real season costs far more than
  removing a weak one: on two-year histories from M3 the error is 11.56 against 12.97 with the strict bar.
  On full-length series it is slightly worse (10.65 against 10.57).
- The band is the residual spread, widened with distance and for short histories. Its three constants
  were set on M1 so that about 94% of actual values fell inside.
- A series that never goes below zero is never forecast below zero.
- `backtest()` hides the latest periods, forecasts them from what came before, and repeats further back.
  The yardstick is the best of three naive guesses: last value, last cycle, or plain average. Without the
  average, pure noise looked predictable. "Reliable" also needs a typical miss under 30%.
- `anomalies()` compares each point with the median of its neighbours after removing the season, on a
  median-based scale. A trailing window with a standard deviation misses spikes on a trend and is
  inflated by the spike itself.

### The title and the key figures

- The title of the main chart is a row of selects: how to count (`cAgg`), what (`cY`), by what (`cX`), split by
  what (`cSplit`). `renderStats()` and `renderChanges()` read the same choices, so the figures and the chart
  always answer the same question. The timeline (`state.dateCol`) is the date column in the title.
- `fillAxis()` offers a date column once per step (day, week, month) and any other column once. Under
  Automatic the step is the one the data picked, and `nameStep()` puts its name in the title.
- Totals are drawn as a filled area and averages as a line, until a chart type is picked by hand (`typePicked`), which
  then stays for that file. A filled area always starts at zero.
- Decomposition follows the measure in the title until one is picked there.
- `fitSelects()` makes a select as wide as the chosen word. It runs again when the fonts arrive.

### What changed

- `changeBy()` totals a measure per category for the two periods. The dimension offered first is the one
  whose biggest mover stands out most from an even share.
- `findProduct()` looks for a column equal to quantity times rate, allowing one constant factor such as
  0.5 quintal per bag. `priceVolume()` then splits a change: volume at the old average rate, and the rest
  as price and mix. The split is hidden when rows without a quantity leave part of the change unexplained.
- A correlation is only mentioned from 10 rows up, against a bar that rises with the number of pairs.

### Filters

- `state.f` holds one filter per column in three maps (`cat`, `num`, `date`). `activeFilters()` turns them
  into the list `filterRows()` takes. A filter that allows everything is removed, not stored.
- The counts beside category values apply every other filter but not the column's own.
- `renderPills()` draws one button per column in the bar: the timeline, up to three groupings and the main
  measure, then any column that was added or has a filter. The rest are behind "+ Filter". There is one pop-up
  (`openPop()`, `fillPop()`), a sheet along the bottom on a phone. The width in `isSheet()` has to match the styles.
- A box reports its change while the mouse button that left it is still down. The filter counts at once, but
  `afterPress()` holds the redraw until the click has landed, otherwise the button being clicked is replaced under the
  pointer. It never waits longer than 0.8 seconds. Anything that reads the rows on a click, such as an export or the
  report, has to call `flush()` first, or it works with the rows from before the change.
- The veil behind the sheet closes it on click, not on pointer down, or the tap would reach what is under it.
- `steady()` wraps redraws that replace buttons and selects, and puts keyboard focus back where it was.

### Charts and theme

- Theme colours are CSS variables. The blue panel (`.blue`) sets its own, the same in both themes. Canvas cannot
  read them, so `refreshThemeColors()` copies them at the start of every render: `C` for the page, `H` for the
  panel. Never write a colour for text or lines into a chart config directly.
- The six split colours differ per background and were checked for colour-blind readers and for contrast. A value
  keeps its colour when a filter changes, because `seriesColours()` goes by the order in the whole file.
- `labelMarks()` writes the highest, the latest and the unusual values on the line, and leaves out a label that would
  run into another.
- Statistics, decomposition, clustering and SQL share one place behind tabs. `drawHeavy()` never draws a chart in a
  closed tab; `showTab()` draws it when the tab opens.
- Charts are transparent. `exportPng()` puts the panel's blue behind the picture.
- Averages are not stacked. Rates drawn as lines do not start at zero; bars always do.
- Scatter plots draw at most 2,500 points, evenly spread, and say so.
- Click handlers run after Chart.js has finished its own event, because they replace the chart.
- A grid or flex track holding a chart needs `minmax(0,1fr)` and `min-width:0`, or the canvas will not
  shrink.

### SQL workspace

- DuckDB-WASM is imported from jsDelivr when the panel is enabled, at a pinned version. npm's "latest"
  tag is a development build.
- `sqlCreate()` hands DuckDB the values Gridline already read, with explicit types, instead of letting it
  guess from the text. That is why rupee amounts can be summed and dates agree with the dashboard.
- Do not give DuckDB a high `max_line_size` for every file. Measured, it takes about 32 times that length at
  once and never gives it back: 60 MB meant 2 GB for a file of 200 rows, against 79 MB, and Safari crashed. `sqlCreate()` raises it
  only when a row needs it. `new_line` is stated because DuckDB otherwise guesses it from the first line
  break it meets, which may be one inside a cell.
- `sqlSync()` copies the dashboard table and repeats if another file arrived meanwhile. If a file cannot be
  loaded, `data` is emptied, so a query never answers from the previous file. SQL ignores case, so names
  that differ only by case get a number.
- `arrowToTable()` reads columns by position. A join can return two columns with the same name.
- `arrowValue()` converts 128-bit integers and decimals, which Arrow returns as arrays of 32-bit parts.
- `window.__DUCKDB_TEST_BUNDLE__` points the loader at local files for tests without network access.

### Exports and report

- `csvSafe()` puts an apostrophe before text a spreadsheet would run as a formula. Genuine numbers,
  including negative ones, are left alone. Files start with a byte order mark so Excel shows the rupee sign.
- The report is the dashboard under a `printing` class: light colours, a white panel to save ink, no controls,
  statistics and decomposition both open, 700px wide. Only blocks well under a page are kept whole; a tall one
  would leave the rest of the page before it empty. It is
  switched on by `beforeprint` and off by `afterprint`.

## 7. Project context

Gridline is designed for Indian-locale data out of the box: lakh and crore formatting, day-first dates,
financial years, and ledger exports, with international formats fully supported. The sample is three
years of a made-up shop. Keep the "drop any sheet and it just works" bias: sensible defaults over configuration, and say what was assumed.

## 8. Possible future work

- Saved views: keep a dashboard's filters and choices, for example in the page address.
- Unpivot a cross-tab (months across the top) into rows.
- Merge near-duplicate categories such as "khanna" and "Khanna".
- Forecast several series at once from a split chart.
- A local copy of Chart.js for fully offline use.
- Keyboard access to individual chart points. Every filter a click makes can also be set from the bar.

## 9. Keeping docs in sync

Keep `README.md` and this file in sync with the code, and re-run the section 4 checks before delivering
changes.
