/* ============================================================================
 * Gridline - forecast benchmark on the M3 competition (3,003 real series)
 *
 * Scores fitForecast() from gridline.html on the official hold-out of each
 * series: 6 steps for yearly, 8 for quarterly and other, 18 for monthly data.
 * Reports sMAPE (the measure the competition used) and how often the actual
 * value fell inside the 95% range.
 *
 * GET THE DATA (needs R once; the series are not included in this repo)
 *   install.packages("Mcomp"); library(Mcomp)
 *   row <- function(s) sprintf('{"p":"%s","m":%d,"h":%d,"x":[%s],"xx":[%s]}', s$period,
 *     as.integer(frequency(s$x)), as.integer(s$h), paste(s$x, collapse=","), paste(s$xx, collapse=","))
 *   writeLines(paste0("[", paste(sapply(M3, row), collapse=",\n"), "]"), "m3.json")
 *
 * USAGE
 *   node forecast-benchmark.js m3.json [path/to/gridline.html]
 *
 * For comparison, the entries published with the Mcomp package score, on the
 * same points: Theta 13.05, ForecastPro 13.23, Holt 15.03, Naive2 15.46.
 * ==========================================================================*/
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const file = process.argv[2], page = process.argv[3] || path.join(__dirname, 'gridline.html');
if (!file) { console.error('Usage: node forecast-benchmark.js m3.json [gridline.html]'); process.exit(2); }

const html = fs.readFileSync(page, 'utf8'), tmp = path.join(os.tmpdir(), 'gridline_mod_bench_' + process.pid + '.js');
fs.writeFileSync(tmp, html.slice(html.lastIndexOf('\n<script>') + 9, html.lastIndexOf('</script>')));
const G = require(tmp); fs.unlinkSync(tmp);

const groups = {}, add = (k, err, inside) => { const g = groups[k] = groups[k] || { err: 0, inside: 0, n: 0 }; g.err += err; g.inside += inside; g.n++; };
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const s of data) {
  const f = G.fitForecast(s.x, s.m, s.h);
  s.xx.forEach((actual, i) => {
    const guess = f.forecast[i], err = 200 * Math.abs(actual - guess) / (Math.abs(actual) + Math.abs(guess) || 1);
    const inside = actual >= f.lower[i] && actual <= f.upper[i] ? 1 : 0;
    add(s.p, err, inside); add('ALL', err, inside);
  });
}
console.log(data.length + ' series');
Object.keys(groups).sort().forEach(k => { const g = groups[k]; console.log(k.padEnd(10) + ' sMAPE ' + (g.err / g.n).toFixed(2).padStart(6) + '   inside the 95% range ' + (100 * g.inside / g.n).toFixed(1) + '%'); });
