// Builds the fixture with a given `next` build, starts it and measures
// HTML / RSC / CSS sizes, CSS duplication, route-foreign CSS, CSS coverage,
// FCP/LCP and visual correctness (computed styles) incl. client navigation.
//
//   node scripts/run.mjs --label C                 (inlineCss: true)
//   node scripts/run.mjs --label A --inline 0      (inlineCss: false)
//   node scripts/run.mjs --label B --next /path/to/next/dist/bin/next
//
// Options: --runs <n> (browser runs per route, default 5), --port <n>,
//          --skip-build, --next <path to next bin>,
//          --dev        run `next dev` instead of build + start (style,
//                       cascade, navigation and hydration checks only)
//          --app <dir>  build/serve a copy of this fixture located elsewhere
//                       (e.g. one whose node_modules/next is another build);
//                       results are still written to ./results
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { spawn, spawnSync } from 'child_process'
import { fileURLToPath } from 'url'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const cheerio = require('cheerio')
const postcss = require('postcss')
const { chromium } = require('playwright-chromium')

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const owners = JSON.parse(
  fs.readFileSync(path.join(root, 'scripts', 'owners.json'), 'utf8')
)

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split('--')
    .filter(Boolean)
    .map((part) => {
      const [key, ...rest] = part.trim().split(/\s+/)
      return [key, rest.length ? rest.join(' ') : true]
    })
)

const label = args.label || 'C'
const devMode = !!args.dev
const appRoot = path.resolve(args.app || root)
const inline = args.inline !== '0'
const port = Number(args.port || 3400)
const runs = devMode ? 1 : Number(args.runs || 5)
const nextBin = path.resolve(
  args.next ||
    (args.app
      ? path.join(appRoot, 'node_modules', 'next', 'dist', 'bin', 'next')
      : path.join(root, '..', '..', 'packages', 'next', 'dist', 'bin', 'next'))
)
const distDir = `.next-${label}`
const base = `http://localhost:${port}`

// Which CSS owners a route is allowed to receive (its real dependency graph).
const ROUTES = {
  '/': ['globals', 'home'],
  '/products': ['globals', 'shop', 'products', 'order', 'card', 'counter'],
  '/products/1': [
    'globals',
    'shop',
    'product',
    'reviews',
    'counter',
    'loading',
    'error',
  ],
  '/blog': ['globals', 'blog', 'card', 'chart'],
  '/about': ['globals', 'about'],
  // Class names only known at runtime (CMS data, string concatenation).
  '/dynamic-classes': ['globals'],
}

const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: '1',
  BENCH_DIST_DIR: distDir,
  BENCH_INLINE_CSS: inline ? '1' : '0',
}

function bytes(str) {
  return Buffer.byteLength(str, 'utf8')
}
function gzip(str) {
  return zlib.gzipSync(str, { level: 6 }).length
}
function brotli(str, quality) {
  return zlib.brotliCompressSync(str, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality },
  }).length
}
function countOccurrences(haystack, needle) {
  if (!needle) return 0
  let count = 0
  let index = haystack.indexOf(needle)
  while (index !== -1) {
    count++
    index = haystack.indexOf(needle, index + needle.length)
  }
  return count
}
function median(values) {
  const sorted = values
    .filter((v) => typeof v === 'number')
    .sort((a, b) => a - b)
  if (!sorted.length) return null
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// ---------------------------------------------------------------------------
// CSS ownership (for route-foreign CSS). Module classes look like
// `products_item1__AbC12`, global fixture classes like `globals-item1`.
const MODULE_NAME = /([a-z]+)_[A-Za-z0-9-]+__[A-Za-z0-9_-]{5}/
const GLOBAL_NAME = /(globals|order)-(?:check|marker|item\d+|pulse\d+)/
function ownerOf(text) {
  const moduleMatch = MODULE_NAME.exec(text)
  if (moduleMatch && owners[moduleMatch[1]]) return moduleMatch[1]
  const globalMatch = GLOBAL_NAME.exec(text)
  if (globalMatch) return globalMatch[1]
  return 'globals' // tailwind base/utilities and other global rules
}
function bytesByOwner(css) {
  const result = {}
  const add = (owner, size) => (result[owner] = (result[owner] || 0) + size)
  postcss.parse(css).walk((node) => {
    if (node.type === 'atrule' && /keyframes$/i.test(node.name)) {
      add(ownerOf(node.params), bytes(node.toString()))
    } else if (
      node.type === 'rule' &&
      !(node.parent?.type === 'atrule' && /keyframes$/i.test(node.parent.name))
    ) {
      add(ownerOf(node.selector), bytes(node.toString()))
    }
  })
  return result
}

// ---------------------------------------------------------------------------
function build() {
  console.log(`[${label}] building with ${nextBin} (inlineCss: ${inline})`)
  const result = spawnSync(process.execPath, [nextBin, 'build'], {
    cwd: appRoot,
    env,
    stdio: 'inherit',
  })
  if (result.status !== 0) throw new Error('build failed')
}

async function start() {
  const command = devMode ? 'dev' : 'start'
  const child = spawn(
    process.execPath,
    [nextBin, command, '-p', String(port)],
    {
      cwd: appRoot,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  )
  child.stderr.on('data', (d) => process.stderr.write(d))
  for (let i = 0; i < 240; i++) {
    try {
      const res = await fetch(base + '/')
      if (res.ok) {
        if (devMode) {
          // Compile every route once so measurements do not include compiling.
          for (const route of Object.keys(ROUTES)) await fetch(base + route)
        }
        return child
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 500))
  }
  child.kill()
  throw new Error('server did not start')
}

function readCssFiles() {
  const dir = path.join(appRoot, distDir, 'static', 'css')
  const files = {}
  if (!fs.existsSync(dir)) return files
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.css')) continue
    const content = fs
      .readFileSync(path.join(dir, name), 'utf8')
      .replace(/\s*\/\*# sourceMappingURL=[^*]*\*\/\s*$/, '')
    files[`/_next/static/css/${name}`] = content
  }
  return files
}

function parseInlineFlight($) {
  let embeddedBytes = 0
  let text = ''
  $('script').each((_, el) => {
    const code = $(el).html() || ''
    if (!code.startsWith('self.__next_f.push(')) return
    embeddedBytes += bytes(code)
    const arg = code.slice('self.__next_f.push('.length, code.lastIndexOf(')'))
    try {
      const [type, chunk] = JSON.parse(arg)
      if (type === 1 && typeof chunk === 'string') text += chunk
    } catch {}
  })
  return { embeddedBytes, text }
}

// How many bytes of CSS file text are contained in `text` (raw or JSON-escaped).
function cssTextIn(text, cssFiles) {
  let total = 0
  const perFile = {}
  for (const [href, content] of Object.entries(cssFiles)) {
    const raw = countOccurrences(text, content)
    const escaped = countOccurrences(text, JSON.stringify(content).slice(1, -1))
    const count = Math.max(raw, escaped)
    if (count) {
      perFile[href] = count
      total += count * bytes(content)
    }
  }
  return { total, perFile }
}

const ROOT_TREE = encodeURIComponent(
  JSON.stringify(['', { children: ['__PAGE__', {}] }, null, null, true])
)

async function measureHttp(route, allowed, cssFiles) {
  const html = await (await fetch(base + route)).text()
  const $ = cheerio.load(html)

  const styleTexts = []
  const inlinedHrefs = []
  // Markers identify inlined subsets. Browser network events record whether
  // any corresponding external stylesheet is actually requested.
  const subsetHrefs = []
  $('style').each((_, el) => {
    styleTexts.push($(el).html() || '')
    const href = $(el).attr('data-href')
    for (const h of href ? href.split(' ') : []) {
      const clean = h.split(/[?#]/)[0]
      inlinedHrefs.push(clean)
      if (h.endsWith('#subset') || h.endsWith('#rendered'))
        subsetHrefs.push(clean)
    }
  })
  const styleText = styleTexts.join('')
  const linkHrefs = $('link[rel="stylesheet"]')
    .map((_, el) => $(el).attr('href'))
    .get()
    .map((href) => href.split(/[?#]/)[0])

  const flight = parseInlineFlight($)
  const cssInFlight = cssTextIn(flight.text, cssFiles)
  const cssInStyle = cssTextIn(styleText, cssFiles)
  // Inlined text (incl. subsets, which differ from the files) inside Flight data.
  let styleTextInFlight = 0
  for (const text of styleTexts) {
    if (text.length < 64) continue
    const escaped = JSON.stringify(text).slice(1, -1)
    if (flight.text.includes(text) || flight.text.includes(escaped)) {
      styleTextInFlight += bytes(text)
    }
  }

  // CSS the route receives for the first paint (inline text + <link> files),
  // and how much of it belongs to other routes.
  const firstPaintCss = [styleText]
  for (const href of new Set(linkHrefs)) {
    if (cssFiles[href]) firstPaintCss.push(cssFiles[href])
  }
  let receivedBytes = 0
  let foreignBytes = 0
  const foreignOwners = new Set()
  for (const css of firstPaintCss) {
    receivedBytes += bytes(css)
    for (const [owner, size] of Object.entries(bytesByOwner(css))) {
      if (!allowed.includes(owner)) {
        foreignBytes += size
        foreignOwners.add(owner)
      }
    }
  }

  // Linked stylesheets are separate (cacheable) requests; count them compressed
  // like the HTML so "first load transfer" compares like with like.
  let linkedCssGzip = 0
  for (const href of new Set(linkHrefs)) {
    const content = cssFiles[href]
    if (content) linkedCssGzip += gzip(content)
  }

  const rscHeaders = { RSC: '1', 'Next-Router-State-Tree': ROOT_TREE }
  const rsc = await (await fetch(base + route, { headers: rscHeaders })).text()
  const prefetch = await (
    await fetch(base + route, {
      headers: { ...rscHeaders, 'Next-Router-Prefetch': '1' },
    })
  ).text()

  return {
    html: {
      bytes: bytes(html),
      gzip: gzip(html),
      brotli5: brotli(html, 5),
      brotli11: brotli(html, 11),
    },
    inlineCss: {
      styleTags: styleTexts.length,
      bytes: bytes(styleText),
      files: inlinedHrefs.length,
    },
    linkStylesheets: linkHrefs.length,
    linkedCssGzip,
    subsetStylesheets: new Set(subsetHrefs).size,
    firstLoadTransferGzip: gzip(html) + linkedCssGzip,
    flightInHtml: {
      embeddedBytes: flight.embeddedBytes,
      decodedBytes: bytes(flight.text),
      cssBytes: Math.max(cssInFlight.total, styleTextInFlight),
    },
    // Every copy beyond the first one in the HTML is redundant: all copies
    // inside the inlined Flight data plus repeated copies in <style> tags.
    duplicatedCssBytesInHtml:
      Math.max(cssInFlight.total, styleTextInFlight) +
      Object.entries(cssInStyle.perFile).reduce(
        (sum, [href, count]) => sum + (count - 1) * bytes(cssFiles[href]),
        0
      ),
    cssTextCopiesInHtml:
      Object.values(cssInStyle.perFile).reduce((a, b) => a + b, 0) +
      Object.values(cssInFlight.perFile).reduce((a, b) => a + b, 0),
    cssFilesInHtml: Object.keys(cssInStyle.perFile).length,
    rscNavigation: {
      bytes: bytes(rsc),
      gzip: gzip(rsc),
      cssBytes: cssTextIn(rsc, cssFiles).total,
    },
    rscPrefetch: {
      bytes: bytes(prefetch),
      cssBytes: cssTextIn(prefetch, cssFiles).total,
    },
    receivedCssBytes: receivedBytes,
    foreignCssBytes: foreignBytes,
    foreignOwners: [...foreignOwners].sort(),
  }
}

// ---------------------------------------------------------------------------
async function checkStyles(page) {
  return page.evaluate((owners) => {
    const failures = []
    for (const el of document.querySelectorAll('[data-check]')) {
      const owner = el.getAttribute('data-check')
      const expected = owners[owner].checkColor
      const actual = getComputedStyle(el).outlineColor
      if (actual !== expected)
        failures.push(`${owner}: ${actual} != ${expected}`)
    }
    for (const el of document.querySelectorAll('[data-expect-outline]')) {
      const expected = el.getAttribute('data-expect-outline')
      const actual = getComputedStyle(el).outlineColor
      if (actual !== expected)
        failures.push(`#${el.id}: ${actual} != ${expected}`)
    }
    const probe = document.getElementById('order-probe')
    if (probe && getComputedStyle(probe).color !== 'rgb(0, 128, 0)') {
      failures.push(`cascade order: ${getComputedStyle(probe).color}`)
    }
    // Every stylesheet href must exist only once (inline or link).
    const hrefs = []
    for (const s of document.querySelectorAll('style[data-href]'))
      hrefs.push(...s.getAttribute('data-href').split(' '))
    for (const l of document.querySelectorAll('link[rel="stylesheet"]'))
      hrefs.push(new URL(l.href).pathname)
    const seen = new Set()
    const duplicates = []
    for (const h of hrefs) {
      if (seen.has(h)) duplicates.push(h)
      seen.add(h)
    }
    return {
      failures,
      duplicates,
      checked: document.querySelectorAll('[data-check]').length,
    }
  }, owners)
}

async function observeCssNetwork(page) {
  const cdp = await page.context().newCDPSession(page)
  const requests = new Map()
  cdp.on('Network.requestWillBeSent', ({ requestId, request, initiator }) => {
    const pathname = new URL(request.url).pathname
    if (!pathname.includes('/_next/static/css/')) return
    requests.set(requestId, {
      pathname,
      initiator: initiator.type,
      bytes: 0,
      cached: false,
    })
  })
  cdp.on('Network.requestServedFromCache', ({ requestId }) => {
    const request = requests.get(requestId)
    if (request) request.cached = true
  })
  cdp.on('Network.responseReceived', ({ requestId, response }) => {
    const request = requests.get(requestId)
    if (request) request.cached ||= !!response.fromDiskCache
  })
  cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
    const request = requests.get(requestId)
    if (request && !request.cached) request.bytes = encodedDataLength
  })
  await cdp.send('Network.enable')
  return { cdp, getRequests: () => [...requests.values()] }
}

async function measureBrowser(browser) {
  const perRoute = {}
  for (const route of Object.keys(ROUTES)) {
    const fcp = []
    const lcp = []
    const startupBlocking = []
    let coverage = null
    let correctness = null
    let cssNetwork = []
    for (let run = 0; run < runs; run++) {
      const context = await browser.newContext()
      const page = await context.newPage()
      const { cdp, getRequests } = await observeCssNetwork(page)
      await page.addInitScript(() => {
        self.__benchLongTasks = []
        new PerformanceObserver((list) => {
          self.__benchLongTasks.push(...list.getEntries())
        }).observe({ type: 'longtask', buffered: true })
      })
      const sheets = new Map()
      cdp.on('CSS.styleSheetAdded', ({ header }) =>
        sheets.set(header.styleSheetId, header.length)
      )
      await cdp.send('DOM.enable')
      await cdp.send('CSS.enable')
      await cdp.send('CSS.startRuleUsageTracking')
      const errors = []
      page.on('pageerror', (e) => errors.push(String(e)))
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))

      await page.goto(base + route, { waitUntil: 'networkidle' })
      if (route === '/products/1') await page.waitForSelector('#reviews')
      if (route === '/blog') await page.waitForSelector('[data-check="chart"]')

      const paint = await page.evaluate(
        () =>
          new Promise((resolve) => {
            const result = {
              fcp:
                performance.getEntriesByName('first-contentful-paint')[0]
                  ?.startTime ?? null,
              lcp: null,
              startupBlocking: 0,
            }
            new PerformanceObserver((list) => {
              const entries = list.getEntries()
              result.lcp = entries[entries.length - 1].startTime
            }).observe({ type: 'largest-contentful-paint', buffered: true })
            setTimeout(() => {
              for (const task of self.__benchLongTasks) {
                if (result.fcp !== null && task.startTime >= result.fcp) {
                  result.startupBlocking += Math.max(task.duration - 50, 0)
                }
              }
              resolve(result)
            }, 300)
          })
      )
      fcp.push(paint.fcp)
      lcp.push(paint.lcp)
      startupBlocking.push(paint.startupBlocking)

      if (run === 0) {
        cssNetwork = getRequests()
        const { ruleUsage } = await cdp.send('CSS.stopRuleUsageTracking')
        let total = 0
        for (const length of sheets.values()) total += length
        let used = 0
        for (const rule of ruleUsage)
          if (rule.used) used += rule.endOffset - rule.startOffset
        coverage = {
          totalBytes: Math.round(total),
          usedBytes: Math.round(used),
        }

        const counter = await page.$('#counter')
        if (counter) await counter.click()
        correctness = { ...(await checkStyles(page)), errors }
        if (counter) {
          const animation = await page.$eval(
            '#counter',
            (el) => getComputedStyle(el).animationName
          )
          if (animation === 'none')
            correctness.failures.push('counter state style (.active) missing')
        }
      }
      await context.close()
    }
    // First paint without JavaScript: only what the HTML itself carries
    // (inlined CSS/subsets and <link>s), before any deferred full stylesheet.
    const noJs = await browser.newContext({ javaScriptEnabled: false })
    const noJsPage = await noJs.newPage()
    await noJsPage.goto(base + route, { waitUntil: 'load' })
    const firstPaint = await checkStyles(noJsPage)
    await noJs.close()

    perRoute[route] = {
      fcp: median(fcp),
      lcp: median(lcp),
      startupBlocking: median(startupBlocking),
      cssNetwork,
      coverage,
      correctness,
      firstPaintFailures: firstPaint.failures,
    }
  }

  // Client navigation across routes, checking styles + duplicates after each step.
  const context = await browser.newContext()
  const page = await context.newPage()
  const { getRequests } = await observeCssNetwork(page)
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(base + '/', { waitUntil: 'networkidle' })
  const beforeNavigation = getRequests().length
  const steps = [
    ['#nav-products', '[data-check="products"]'],
    ['#nav-blog', '[data-check="chart"]'],
    ['#nav-products', '[data-check="products"]'],
    ['#nav-product', '#reviews'],
    ['#nav-about', '[data-check="about"]'],
    ['#nav-dynamic', '#cms'],
    ['#nav-home', '[data-check="home"]'],
  ]
  const navigation = []
  for (const [link, waitFor] of steps) {
    await page.click(link)
    await page.waitForSelector(waitFor)
    await page.waitForLoadState('networkidle')
    navigation.push({
      to: link.replace('#nav-', ''),
      ...(await checkStyles(page)),
    })
  }
  const cssNetwork = getRequests().slice(beforeNavigation)
  const cssRequests = cssNetwork
    .filter(({ pathname }) => pathname.endsWith('.css'))
    .map(({ pathname }) => pathname)
  await context.close()
  return {
    perRoute,
    navigation: { steps: navigation, cssRequests, cssNetwork, errors },
  }
}

// ---------------------------------------------------------------------------
async function main() {
  if (!args['skip-build'] && !devMode) build()
  const cssFiles = readCssFiles()
  const server = await start()
  try {
    const http = {}
    for (const [route, allowed] of Object.entries(ROUTES)) {
      http[route] = await measureHttp(route, allowed, cssFiles)
    }
    const browser = await chromium.launch()
    let browserResults
    try {
      browserResults = await measureBrowser(browser)
    } finally {
      await browser.close()
    }
    const result = {
      label,
      inlineCss: inline,
      nextBin,
      date: new Date().toISOString(),
      cssAssets: {
        files: Object.keys(cssFiles).length,
        bytes: Object.values(cssFiles).reduce((a, c) => a + bytes(c), 0),
      },
      http,
      browser: browserResults,
    }
    fs.mkdirSync(path.join(root, 'results'), { recursive: true })
    const out = path.join(root, 'results', `${label}.json`)
    fs.writeFileSync(out, JSON.stringify(result, null, 2))
    console.log(`[${label}] written ${out}`)
  } finally {
    server.kill()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
