// Combines results/<label>.json files into results/report.md.
//
//   node scripts/compare.mjs A B C
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const labels = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ['A', 'B', 'C']
const results = labels
  .map((label) => path.join(root, 'results', `${label}.json`))
  .filter((file) => fs.existsSync(file))
  .map((file) => JSON.parse(fs.readFileSync(file, 'utf8')))

const kb = (n) => (n == null ? '–' : (n / 1024).toFixed(1) + ' KB')
const ms = (n) => (n == null ? '–' : n.toFixed(0) + ' ms')
const pct = (n) => (n == null ? '–' : (n * 100).toFixed(1) + ' %')
const sum = (r, fn) => Object.values(r.http).reduce((a, v) => a + fn(v), 0)

const metrics = [
  ['HTML (raw)', (r) => kb(sum(r, (v) => v.html.bytes))],
  ['HTML (gzip -6)', (r) => kb(sum(r, (v) => v.html.gzip))],
  ['HTML (brotli q5)', (r) => kb(sum(r, (v) => v.html.brotli5))],
  ['HTML (brotli q11)', (r) => kb(sum(r, (v) => v.html.brotli11))],
  ['Inline <style> CSS', (r) => kb(sum(r, (v) => v.inlineCss.bytes))],
  [
    'Flight data in HTML (embedded)',
    (r) => kb(sum(r, (v) => v.flightInHtml.embeddedBytes)),
  ],
  [
    'CSS text inside Flight data in HTML',
    (r) => kb(sum(r, (v) => v.flightInHtml.cssBytes)),
  ],
  [
    'Redundant CSS copies in HTML',
    (r) => kb(sum(r, (v) => v.duplicatedCssBytesInHtml)),
  ],
  ['RSC navigation payload', (r) => kb(sum(r, (v) => v.rscNavigation.bytes))],
  [
    'CSS text inside RSC navigation payload',
    (r) => kb(sum(r, (v) => v.rscNavigation.cssBytes)),
  ],
  ['RSC prefetch payload', (r) => kb(sum(r, (v) => v.rscPrefetch.bytes))],
  [
    'CSS received by routes (inline + link)',
    (r) => kb(sum(r, (v) => v.receivedCssBytes)),
  ],
  ['Route-foreign CSS', (r) => kb(sum(r, (v) => v.foreignCssBytes))],
  [
    'CSS unused at initial render (coverage)',
    (r) => {
      const c = Object.values(r.browser.perRoute).map((v) => v.coverage)
      const total = c.reduce((a, v) => a + v.totalBytes, 0)
      const used = c.reduce((a, v) => a + v.usedBytes, 0)
      return pct(total ? 1 - used / total : null)
    },
  ],
  [
    'First load transfer (HTML + linked CSS, gzip)',
    (r) => kb(sum(r, (v) => v.firstLoadTransferGzip)),
  ],
  [
    'Measured CSS and CSS script network transfer',
    (r) => {
      const routes = Object.values(r.browser.perRoute)
      return kb(
        routes.every((route) => route.cssNetwork)
          ? routes.reduce(
              (bytes, route) =>
                bytes +
                route.cssNetwork.reduce(
                  (total, request) => total + request.bytes,
                  0
                ),
              0
            )
          : null
      )
    },
  ],
  [
    'Style misses at first paint without JS',
    (r) =>
      String(
        Object.values(r.browser.perRoute).reduce(
          (a, v) => a + (v.firstPaintFailures?.length || 0),
          0
        )
      ),
  ],
  [
    'Style failures after load (must be 0)',
    (r) =>
      String(
        Object.values(r.browser.perRoute).reduce(
          (a, v) => a + v.correctness.failures.length,
          0
        )
      ),
  ],
  [
    'First load requests for CSS',
    (r) => String(sum(r, (v) => v.linkStylesheets)),
  ],
  [
    'Emitted CSS assets',
    (r) => `${r.cssAssets.files} files / ${kb(r.cssAssets.bytes)}`,
  ],
]

let md = `# inline-css benchmark\n\n`
md += `Routes: ${Object.keys(results[0].http).join(
  ', '
)} (sums over all routes; local \`next start\`).\n\n`
md += `| Metric | ${results
  .map((r) => `${r.label} (inlineCss: ${r.inlineCss})`)
  .join(' | ')} |\n`
md += `|---|${results.map(() => '---').join('|')}|\n`
for (const [name, fn] of metrics)
  md += `| ${name} | ${results.map(fn).join(' | ')} |\n`

md += `\n## Per route\n\n`
for (const route of Object.keys(results[0].http)) {
  md += `### ${route}\n\n| Metric | ${results
    .map((r) => r.label)
    .join(' | ')} |\n|---|${results.map(() => '---').join('|')}|\n`
  const rows = [
    ['HTML raw / gzip', (v) => `${kb(v.html.bytes)} / ${kb(v.html.gzip)}`],
    [
      'Inline CSS (files)',
      (v) => `${kb(v.inlineCss.bytes)} (${v.inlineCss.files})`,
    ],
    ['<link> stylesheets', (v) => String(v.linkStylesheets)],
    ['Inlined subsets', (v) => String(v.subsetStylesheets || 0)],
    ['CSS in Flight (HTML)', (v) => kb(v.flightInHtml.cssBytes)],
    [
      'RSC nav / CSS in it',
      (v) => `${kb(v.rscNavigation.bytes)} / ${kb(v.rscNavigation.cssBytes)}`,
    ],
    [
      'Route-foreign CSS',
      (v) => `${kb(v.foreignCssBytes)} ${v.foreignOwners.join(',')}`,
    ],
  ]
  for (const [name, fn] of rows)
    md += `| ${name} | ${results.map((r) => fn(r.http[route])).join(' | ')} |\n`
  const browserRows = [
    ['FCP (median)', (v) => ms(v.fcp)],
    ['LCP (median)', (v) => ms(v.lcp)],
    ['Startup blocking (median)', (v) => ms(v.startupBlocking)],
    [
      'CSS and CSS script network transfer',
      (v) =>
        kb(v.cssNetwork?.reduce((total, request) => total + request.bytes, 0)),
    ],
    [
      'Style check failures',
      (v) =>
        v.correctness.failures.length
          ? v.correctness.failures.join('; ')
          : 'none',
    ],
    [
      'First paint misses (no JS)',
      (v) =>
        v.firstPaintFailures?.length ? v.firstPaintFailures.join('; ') : 'none',
    ],
    ['Duplicate stylesheets', (v) => String(v.correctness.duplicates.length)],
    ['Console/hydration errors', (v) => String(v.correctness.errors.length)],
  ]
  for (const [name, fn] of browserRows)
    md += `| ${name} | ${results
      .map((r) => fn(r.browser.perRoute[route]))
      .join(' | ')} |\n`
  md += '\n'
}

md += `## Client navigation (/ → products → blog → products → products/1 → about → dynamic-classes → home)\n\n`
md += `| | ${results.map((r) => r.label).join(' | ')} |\n|---|${results
  .map(() => '---')
  .join('|')}|\n`
md += `| Style check failures | ${results
  .map(
    (r) =>
      r.browser.navigation.steps
        .flatMap((s) => s.failures.map((f) => `${s.to}: ${f}`))
        .join('; ') || 'none'
  )
  .join(' | ')} |\n`
md += `| Duplicate stylesheets (max over steps) | ${results
  .map((r) =>
    Math.max(...r.browser.navigation.steps.map((s) => s.duplicates.length))
  )
  .join(' | ')} |\n`
md += `| CSS requests during navigation | ${results
  .map((r) => r.browser.navigation.cssRequests.length)
  .join(' | ')} |\n`
md += `| Page errors | ${results
  .map((r) => r.browser.navigation.errors.length)
  .join(' | ')} |\n`

fs.writeFileSync(path.join(root, 'results', 'report.md'), md)
console.log(md)
