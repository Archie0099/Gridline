# Gridline

Gridline is a local analytics dashboard for spreadsheets. Open one HTML file, drop in a CSV or Excel file, and you get charts, a plain-language summary, a breakdown of what changed and why, pivots, forecasting, and a SQL console.

Live demo: https://archie0099.github.io/Gridline/

![Gridline demo](docs/demo.gif)

## Features

- **Reads real files:** CSV, TSV, pasted rows, and Excel workbooks with a sheet picker. It skips title lines above the header and the summary under a bank statement, leaves out total and subtotal lines so sums are not doubled, takes the group totals out of an Excel pivot or a Tally trial balance, reads the .xls reports of the Agmarknet mandi price portal, and understands rupee amounts, lakh commas, Dr and Cr, decimal commas, and most ways of writing a date. Whatever it did to the file is listed at the top, with a button to undo the choices that change the figures.
- **Column types:** each column is read as a date, text, or a number that is added up, averaged, or treated as a running balance. If a guess is wrong, change it from the Columns table and everything updates.
- **Charts:** time series, bars, distributions, top categories, and scatter plots of two measures, with an optional split by a second column and moving averages. The title of the main chart is a sentence you can edit, such as "Total Amount by month split by City", and the key figures follow it.
- **Filters:** any number of columns at once, by value, range, or date, from a bar that stays at the top of the page. Clicking a bar, or a point on a time series, filters to it.
- **What changed:** compares the latest full period with the one before, or with a year earlier, and shows which categories drove the difference. When one column is quantity times rate, the change is also split into volume and price.
- **Forecasting:** projects a series with its likely range, and reports how the same method did on your own past data against the best of three naive guesses.
- **Pivot tables:** cross-tab with totals, by day up to financial year (April to March), exported to CSV.
- **Statistics:** per-column summaries, a correlation heatmap, seasonal decomposition, and k-means clustering that says when there are no real groups.
- **SQL workspace:** real queries in the browser with DuckDB-WASM, joins across files, CSV export, and saved queries.
- **Other:** a printable report, dark mode, phone layout, PNG and CSV export, and Indian (lakh and crore) or international number formatting.

## Getting started

Open the live demo and press "Try sample data", or download gridline.html and open it in a browser. That single file is the whole app. The first load fetches Chart.js and fonts from a CDN; the SQL engine is downloaded only if you switch it on.

## How it works

Gridline is a single self-contained HTML file (about 3,500 lines of HTML, CSS, and JavaScript), with no framework, no build step, and no backend. Each column is stored as its distinct values plus a code per row, so text is parsed once and every filter works on typed arrays. Large files are read in a background worker. Data is processed locally and never leaves the browser.

The forecast is an average of three simple methods with any repeating season taken out first. On the 3,003 series of the M3 forecasting competition its average error (sMAPE) is 13.05, level with Theta, the best of the 24 contest entries published in the Mcomp package, and its 95% range contains the actual value 94.9% of the time. forecast-benchmark.js reproduces those numbers.

## Limits

- Files are held in memory. A CSV of a million rows (54 MB) opens in three to four seconds on an ordinary laptop; much beyond that is DuckDB territory.
- Old .xls workbooks, password-protected files, and OpenDocument files are not read. Save them as .xlsx or CSV.
- Total lines are recognised by their arithmetic. A grand total that does not match its rows is left out and pointed out; other totals that do not add up are counted as data. When lines may be the totals of groups but the figures do not settle it, the page asks.
- SQL runs on the whole file, not on the filtered view.
- Column roles are guessed from names and values. A wrong guess has to be corrected in the Columns table.

## Tests

```bash
node gridline-tests.js          # unit tests, no dependencies
npm install jsdom
node smoke.js                   # headless-DOM checks
```

A full browser and DuckDB test, which also runs in Firefox and WebKit, is in gridline-browser-tests.js. Architecture notes are in ARCHITECTURE.md.
