import { nextTestSetup } from 'e2e-utils'
import { waitFor } from 'next-test-utils'
import type { Route } from 'playwright'

// Every stylesheet must exist only once in the document: either inlined
// (`style[data-href]`) or linked. An inlined part of a stylesheet
// (`<href>#rendered`) may be followed by the stylesheet itself as a <link>.
const GET_STYLESHEETS = `(() => {
  const inlined = []
  const subsets = []
  for (const style of document.querySelectorAll('style[data-href]')) {
    for (const href of style.getAttribute('data-href').split(' ')) {
      if (href.endsWith('#rendered')) subsets.push(href.slice(0, -9))
      else inlined.push(href)
    }
  }
  const links = [...document.querySelectorAll('link[rel="stylesheet"]')].map(
    (link) => new URL(link.href).pathname + new URL(link.href).search
  )
  return { inlined, subsets, links }
})()`

function expectNoDuplicateStylesheets({ inlined, subsets, links }) {
  const all = [...inlined, ...links]
  expect(new Set(all).size).toBe(all.length)
  expect(new Set(subsets).size).toBe(subsets.length)
  for (const link of links) {
    // A <link> next to inlined CSS is only expected for an inlined part.
    expect(inlined).not.toContain(link)
  }
}

// The <style> the server wrote for the global stylesheet of the layout.
function getGlobalStylesheet(html: string) {
  const match = html.match(
    /<style[^>]*data-href="([^"]+\.css)#rendered"([^>]*)>([^<]*)<\/style>/
  )
  return { pathname: match?.[1], attributes: match?.[2], css: match?.[3] }
}

describe('app dir - css - experimental inline css', () => {
  const { next, isNextDev } = nextTestSetup({
    files: __dirname,
  })

  ;(isNextDev ? describe.skip : describe)('Production only', () => {
    it('should render page with correct styles', async () => {
      const browser = await next.browser('/')

      const inlineStyleTag = await browser.elementByCss('style')
      expect(await inlineStyleTag.text()).toContain('color')

      const p = await browser.elementByCss('p')
      expect(await p.getComputedCss('color')).toBe('rgb(255, 255, 0)') // yellow
    })

    it('should not return rsc payload with inlined style as a dynamic client nav', async () => {
      const rscPayload = await (
        await next.fetch('/a', {
          method: 'GET',
          headers: {
            rsc: '1',
          },
        })
      ).text()

      const style = 'font-size'

      expect(rscPayload).toContain('__PAGE__') // sanity check
      expect(rscPayload).not.toContain(style)

      expect(
        await (
          await next.fetch('/a', {
            method: 'GET',
          })
        ).text()
      ).toContain(style) // sanity check that HTML has the style
    })

    it('should write the inlined CSS text into the HTML only once (not into the inlined flight data)', async () => {
      const html = await (await next.fetch('/a')).text()

      // `.page{font-size:100px}` from app/a/styles.css
      expect(html.split('font-size').length - 1).toBe(1)

      const flightScripts = html
        .split('<script>')
        .filter((chunk) => chunk.startsWith('self.__next_f.push('))
      expect(flightScripts.length).toBeGreaterThan(0)
      for (const script of flightScripts) {
        expect(script).not.toContain('font-size')
        expect(script).not.toMatch(/color:\s*(yellow|#ff0)/)
      }
    })

    it('should not include CSS text in the prerendered RSC payload of a static page', async () => {
      const rscPayload = await (
        await next.fetch('/', { headers: { rsc: '1' } })
      ).text()

      expect(rscPayload).toContain('static/css/')
      expect(rscPayload).not.toMatch(/color:\s*(yellow|#ff0)/)
    })

    it('should inline only the rules for the rendered classes on a static page', async () => {
      const html = await (await next.fetch('/')).text()
      const { attributes, css } = getGlobalStylesheet(html)

      // `p` is an element selector and stays; no element has the classes
      // `runtime-only` and `page`.
      expect(css).toMatch(/^p\{color:(yellow|#ff0)\}$/)
      expect(attributes).toContain('data-next-css-late')
      expect(html).not.toContain('runtime-only')
    })

    it('should filter the CSS of a dynamically rendered page', async () => {
      const html = await (await next.fetch('/c')).text()

      expect(getGlobalStylesheet(html).css).toMatch(
        /^p\{color:(yellow|#ff0)\}$/
      )
      expect(html).not.toContain('runtime-only')
    })

    it('should inline styles for a class chosen at request time below the viewport', async () => {
      const html = await (await next.fetch('/c?cls=runtime-only')).text()
      const head = html.split('</head>')[0]
      expect(head).toMatch(/\.runtime-only\{color:(rgb\(1,2,3\)|#010203)\}/)
    })

    it('should inline a small stylesheet whole', async () => {
      // app/a/styles.css is too small to be worth a request after hydration.
      const html = await (await next.fetch('/a')).text()
      const style = html.match(/<style[^>]*>[^<]*font-size:100px[^<]*<\/style>/)
      expect(style?.[0]).toMatch(/data-href="[^"#]+\.css"/)
      expect(style?.[0]).not.toContain('data-next-css-late')
    })

    it('should complete the inlined rules with the stylesheet after hydration', async () => {
      const browser = await next.browser('/')
      await browser.eval(`(() => {
        const el = document.createElement('div')
        el.id = 'late'
        el.className = 'runtime-only'
        el.textContent = 'late'
        document.body.appendChild(el)
      })()`)
      await browser.waitForCondition(
        `getComputedStyle(document.getElementById('late')).color === 'rgb(1, 2, 3)'`
      )
      const { links, subsets } = await browser.eval(GET_STYLESHEETS)
      // The stylesheet the build emitted for global.css, not a copy of it.
      expect(links).toEqual(subsets)
      expect(links).toHaveLength(1)
      const stylesheet = await (await next.fetch(links[0])).text()
      expect(stylesheet).toContain('.runtime-only')
      expect(stylesheet).toMatch(/color:\s*(yellow|#ff0)/)
      // The inlined part is switched off; the stylesheet has all its rules.
      expect(
        await browser.eval(
          `document.querySelector('style[data-next-css-late]').sheet.disabled`
        )
      ).toBe(true)
      const p = await browser.elementByCss('p')
      expect(await p.getComputedCss('color')).toBe('rgb(255, 255, 0)')
    })

    it('should not show a page before the stylesheet of its layout is complete', async () => {
      const html = await (await next.fetch('/')).text()
      const { pathname } = getGlobalStylesheet(html)
      expect(pathname).toMatch(/\/_next\/static\/css\/[^/]+\.css$/)
      let requested!: () => void
      let release!: () => void
      let received!: () => void
      const started = new Promise<void>((resolve) => (requested = resolve))
      const blocked = new Promise<void>((resolve) => (release = resolve))
      const pageData = new Promise<void>((resolve) => (received = resolve))
      const browser = await next.browser('/', {
        beforePageLoad(page) {
          page.route(
            (url: URL) => url.pathname === pathname,
            async (route: Route) => {
              requested()
              await blocked
              await route.continue()
            }
          )
          page.on('response', (response) => {
            if (new URL(response.url()).pathname === '/a') received()
          })
        },
      })

      try {
        // Requested right after hydration, without anyone waiting for it.
        await started
        await browser.waitForElementByCss('#link-a').click()
        await pageData
        await waitFor(500)
        // The page is there, `.page{color:red}` of the layout's stylesheet is
        // not: the transition waits.
        expect(await browser.eval('location.pathname')).toBe('/')
        expect(
          await browser.eval("document.querySelector('#page-a') === null")
        ).toBe(true)
      } finally {
        release()
      }
      await browser.waitForElementByCss('#page-a')
      const page = await browser.elementByCss('#page-a')
      // app/a/styles.css follows the layout's stylesheet in the cascade.
      expect(await page.getComputedCss('color')).toBe('rgb(0, 0, 255)')
      expect(await page.getComputedCss('font-size')).toBe('100px')
      expectNoDuplicateStylesheets(await browser.eval(GET_STYLESHEETS))
    })

    it('should show the page when the stylesheet of its layout cannot be loaded', async () => {
      const html = await (await next.fetch('/')).text()
      const { pathname } = getGlobalStylesheet(html)
      const browser = await next.browser('/', {
        beforePageLoad(page) {
          page.route(
            (url: URL) => url.pathname === pathname,
            (route: Route) => route.abort()
          )
        },
      })

      await browser.waitForElementByCss('#link-a').click()
      await browser.waitForElementByCss('#page-a')
      const page = await browser.elementByCss('#page-a')
      expect(await page.getComputedCss('font-size')).toBe('100px')
    })

    it('should not load a stylesheet twice when navigating back', async () => {
      const browser = await next.browser('/a')

      await browser.waitForElementByCss('#link-b').click()
      await browser.waitForElementByCss('#page-b')
      await browser.waitForElementByCss('#link-a').click()
      await browser.waitForElementByCss('#page-a')

      expectNoDuplicateStylesheets(await browser.eval(GET_STYLESHEETS))

      const page = await browser.elementByCss('#page-a')
      expect(await page.getComputedCss('font-size')).toBe('100px')
    })

    it('should load the CSS of a page that was not inlined yet via <link> on client navigation', async () => {
      const browser = await next.browser('/')

      await browser.waitForElementByCss('#link-a').click()
      await browser.waitForElementByCss('#page-a')

      const page = await browser.elementByCss('#page-a')
      expect(await page.getComputedCss('font-size')).toBe('100px')
    })

    it('should have only one copy of each stylesheet when navigating from page with inlining to page without inlining', async () => {
      const browser = await next.browser('/')

      await browser.waitForElementByCss('#link-b').click()
      await browser.waitForElementByCss('#page-b')

      const styleTags = await browser.elementsByCss('style')
      expect(styleTags).toHaveLength(1)
      expectNoDuplicateStylesheets(await browser.eval(GET_STYLESHEETS))
    })
  })
})
