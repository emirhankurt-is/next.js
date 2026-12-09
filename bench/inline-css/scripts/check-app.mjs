// Checks a running Next.js app (`next start`) that uses experimental.inlineCss.
// Works with any app; nothing is assumed about its routes or CSS.
//
//   node scripts/check-app.mjs --url http://localhost:3000 --routes / /products /blog
//
// Per route it reports:
// - HTML size (raw/gzip), inlined CSS bytes, how many files are inlined as a part
// - whether inlined CSS text leaks into the Flight data or the RSC payload
// - duplicate stylesheets and console/hydration errors after load
// - "first paint misses": classes present in the DOM that the inlined CSS does
//   not style but the full CSS does. These are styled only after the full
//   stylesheet arrives (after hydration), i.e. candidates for a short flash.
// Exit code 1 when a hard failure is found (CSS in Flight/RSC, duplicates,
// page errors). First paint misses are reported, not treated as failures.
import zlib from 'zlib'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright-chromium')

const argv = process.argv.slice(2)
const url = (
  argv[argv.indexOf('--url') + 1] || 'http://localhost:3000'
).replace(/\/$/, '')
const routesIndex = argv.indexOf('--routes')
// Routes may be given without the leading slash (`products`), which avoids Git
// Bash on Windows rewriting `/products` into a file system path (or use
// MSYS_NO_PATHCONV=1).
const routes = (
  routesIndex === -1
    ? ['/']
    : argv.slice(routesIndex + 1).filter((arg) => !arg.startsWith('--'))
).map((route) => (route.startsWith('/') ? route : '/' + route))

const kb = (n) => (n / 1024).toFixed(1) + ' KB'
let hardFailures = 0

// Collects class names used in selectors of all style sheets of the page
// (inline <style> only when `inlineOnly`).
function collectStyledClasses(inlineOnly) {
  const classes = new Set()
  const visit = (rules) => {
    for (const rule of rules) {
      if (rule.selectorText) {
        for (const match of rule.selectorText.matchAll(/\.((?:\\.|[\w-])+)/g)) {
          classes.add(match[1].replace(/\\(.)/g, '$1'))
        }
      }
      if (rule.cssRules) visit(rule.cssRules)
    }
  }
  for (const sheet of document.styleSheets) {
    if (inlineOnly && sheet.ownerNode?.tagName !== 'STYLE') continue
    try {
      visit(sheet.cssRules)
    } catch {}
  }
  return [...classes]
}

function domClasses() {
  const classes = new Set()
  for (const el of document.querySelectorAll('[class]')) {
    for (const c of el.classList) classes.add(c)
  }
  return [...classes]
}

function stylesheetDuplicates() {
  const hrefs = []
  for (const style of document.querySelectorAll('style[data-href]')) {
    for (const href of style.getAttribute('data-href').split(' ')) {
      if (!href.endsWith('#rendered')) hrefs.push(href)
    }
  }
  for (const link of document.querySelectorAll('link[rel="stylesheet"]')) {
    hrefs.push(new URL(link.href).pathname + new URL(link.href).search)
  }
  return hrefs.filter((href, i) => hrefs.indexOf(href) !== i)
}

const browser = await chromium.launch()
try {
  for (const route of routes) {
    const html = await (await fetch(url + route)).text()
    const styles = [...html.matchAll(/<style([^>]*)>([\s\S]*?)<\/style>/g)]
    const inlineBytes = styles.reduce((a, m) => a + Buffer.byteLength(m[2]), 0)
    const subsets = styles.filter((m) =>
      /data-href="[^"]*#rendered/.test(m[1])
    ).length
    const flight = [
      ...html.matchAll(/<script>self\.__next_f\.push\(([\s\S]*?)\)<\/script>/g),
    ]
      .map((m) => {
        try {
          return JSON.parse(m[1])[1] || ''
        } catch {
          return ''
        }
      })
      .join('')
    const rsc = await (
      await fetch(url + route, { headers: { RSC: '1' } })
    ).text()
    const leaks = (text) =>
      styles.filter(
        (m) =>
          m[2].length > 64 &&
          (text.includes(m[2]) ||
            text.includes(JSON.stringify(m[2]).slice(1, -1)))
      ).length

    // Compare only classes present in the delivered HTML.
    const noJs = await browser.newContext({ javaScriptEnabled: false })
    const noJsPage = await noJs.newPage()
    await noJsPage.goto(url + route, { waitUntil: 'load' })
    const inlineStyled = new Set(
      await noJsPage.evaluate(collectStyledClasses, true)
    )
    const used = await noJsPage.evaluate(domClasses)
    await noJs.close()

    const context = await browser.newContext()
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(String(e)))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    await page.goto(url + route, { waitUntil: 'networkidle' })
    const allStyled = new Set(await page.evaluate(collectStyledClasses, false))
    const duplicates = await page.evaluate(stylesheetDuplicates)
    await context.close()

    const misses = used.filter((c) => allStyled.has(c) && !inlineStyled.has(c))
    const flightLeaks = leaks(flight)
    const rscLeaks = leaks(rsc)
    if (flightLeaks || rscLeaks || duplicates.length || errors.length)
      hardFailures++

    console.log(`\n${route}`)
    console.log(
      `  HTML ${kb(Buffer.byteLength(html))} (gzip ${kb(
        zlib.gzipSync(html).length
      )})`
    )
    console.log(
      `  inline CSS ${kb(inlineBytes)} in ${
        styles.length
      } <style>, ${subsets} filtered`
    )
    console.log(
      `  inlined CSS text in Flight data: ${
        flightLeaks ? 'YES (' + flightLeaks + ')' : 'no'
      }`
    )
    console.log(
      `  inlined CSS text in RSC payload: ${
        rscLeaks ? 'YES (' + rscLeaks + ')' : 'no'
      }`
    )
    console.log(
      `  duplicate stylesheets: ${
        duplicates.length ? duplicates.join(', ') : 'none'
      }`
    )
    console.log(
      `  page/console errors: ${errors.length ? errors.join(' | ') : 'none'}`
    )
    console.log(
      `  first paint misses (styled only after hydration): ${
        misses.length ? misses.join(' ') : 'none'
      }`
    )
  }
} finally {
  await browser.close()
}
process.exit(hardFailures ? 1 : 0)
