/* eslint-env jest */
import { prepareInlinedCss } from 'next/dist/build/webpack/plugins/flight-manifest-plugin'
import { getInlinedCssLookup } from 'next/dist/server/app-render/inlined-css-lookup'
import { buildCssRuleIndex } from 'next/dist/build/webpack/plugins/inline-css/css-rule-index'
import {
  filterRenderedCss,
  hasSubsettableCss,
} from 'next/dist/server/app-render/rendered-css-subset'
import fs from 'fs'

describe('experimental.inlineCss helpers', () => {
  describe('prepareInlinedCss', () => {
    it('keeps already minified CSS byte-identical', () => {
      const css = '.a>.b{color:red}@media (max-width:10px){.c{content:"x"}}'
      expect(prepareInlinedCss(css)).toBe(css)
    })

    it('removes a trailing sourceMappingURL annotation', () => {
      expect(
        prepareInlinedCss('.a{color:red}\n/*# sourceMappingURL=abc.css.map*/')
      ).toBe('.a{color:red}')
    })

    it('escapes </style so the text cannot close the <style> element', () => {
      const out = prepareInlinedCss('.a:after{content:"</style><script>"}')
      expect(out).toBe('.a:after{content:"<\\/style><script>"}')
      expect(out.toLowerCase()).not.toContain('</style')
      expect(prepareInlinedCss('.a{content:"</STYLE"}')).toBe(
        '.a{content:"<\\/STYLE"}'
      )
    })
  })

  describe('getInlinedCssLookup', () => {
    const manifest: any = {
      entryCSSFiles: {
        '/app/layout': [
          { path: 'static/css/a.css', inlined: true, content: '.a{}' },
        ],
        '/app/page': [
          { path: 'static/css/a.css', inlined: true, content: '.a{}' },
          { path: 'static/css/b.css', inlined: true, content: '.b{}' },
          { path: 'static/css/c.css', inlined: false },
        ],
      },
    }

    it('maps every inlined file path to its content', () => {
      const lookup = getInlinedCssLookup(manifest)
      expect([...lookup.entries()]).toEqual([
        ['static/css/a.css', '.a{}'],
        ['static/css/b.css', '.b{}'],
      ])
    })

    it('builds the lookup once per manifest object', () => {
      expect(getInlinedCssLookup(manifest)).toBe(getInlinedCssLookup(manifest))
    })

    it('returns an empty lookup without a manifest', () => {
      expect(getInlinedCssLookup(undefined).size).toBe(0)
    })
  })

  describe('filterRenderedCss', () => {
    // Every call uses its own "distDir": the rule plans are read once per
    // directory.
    let distDir = 0
    function filter(files: Record<string, string>, html: string) {
      const plans: Record<string, unknown> = {}
      const resources = []
      for (const [path, css] of Object.entries(files)) {
        const index = buildCssRuleIndex(css)
        if (index) plans[path] = index
        resources.push({ path, inlined: true, content: css })
      }
      const manifest: any = { entryCSSFiles: { '/app/layout': resources } }
      const read = jest
        .spyOn(fs, 'readFileSync')
        .mockReturnValue(JSON.stringify(plans))
      try {
        return {
          manifest,
          output: filterRenderedCss(
            manifest,
            'css-scan-test-' + distDir++,
            html
          ),
        }
      } finally {
        read.mockRestore()
      }
    }
    const style = (path: string, css: string, attributes = '') =>
      `<style data-precedence="next_${path}" data-href="/_next/${path}#rendered"${attributes}>${css}</style>`

    it('uses classes throughout the HTML while skipping markup inside raw text', () => {
      const path = 'static/css/test.css'
      const css =
        '.first{color:red}.last{color:blue}.fake{color:black}.consent{display:block}'
      const { output } = filter(
        { [path]: css },
        '<head>' +
          style(path, css) +
          '<script>document.documentElement.classList.add("consent")</script></head>' +
          '<body CLASS = first><textarea><i class="fake"></i></textarea>' +
          '<script>self.__next_f.push([1,"<span class=\'fake\'>"])</script>' +
          '<main class="l&#97;st"></main></body>'
      )
      expect(output).toContain(
        'data-next-css-late="">.first{color:red}.last{color:blue}.consent{display:block}</style>'
      )
      expect(output).not.toContain('.fake{color:black}')
    })

    it('marks only a stylesheet that lost rules', () => {
      const partial = 'static/css/partial.css'
      const whole = 'static/css/whole.css'
      const { output } = filter(
        {
          [partial]: '.used{color:red}.unused{color:blue}',
          [whole]: '.used{margin:0}',
        },
        '<head>' +
          style(partial, '.used{color:red}.unused{color:blue}') +
          style(whole, '.used{margin:0}') +
          '</head><body><p class="used"></p></body>'
      )
      expect(output).toBe(
        '<head>' +
          style(partial, '.used{color:red}', ' data-next-css-late=""') +
          style(whole, '.used{margin:0}') +
          '</head><body><p class="used"></p></body>'
      )
    })

    it('finds classes of content that is streamed in later', () => {
      const path = 'static/css/test.css'
      const css = '.shell{color:red}.late{color:blue}.never{color:black}'
      const { output } = filter(
        { [path]: css },
        '<html><head>' +
          style(path, css) +
          '</head><body><div class="shell"><template id="B:0"></template></div>' +
          '<div hidden id="S:0"><svg class="late"></svg></div>' +
          '<script>$RC("B:0","S:0")</script></body></html>'
      )
      expect(output).toContain('>.shell{color:red}.late{color:blue}</style>')
    })

    it('filters a stylesheet that React flushed with a later boundary', () => {
      const path = 'static/css/page.css'
      const css = '.page{color:red}.other{color:blue}'
      const { output } = filter(
        { [path]: css },
        '<body><main class="page"></main>' +
          style(path, css, ' media="not all"') +
          '</body>'
      )
      expect(output).toContain(
        ' media="not all" data-next-css-late="">.page{color:red}</style>'
      )
    })

    it('leaves other <style> elements alone', () => {
      const path = 'static/css/test.css'
      const css = '.a{color:red}.b{color:blue}'
      const html =
        '<head><style>.b{color:blue}.zz{top:0}</style>' +
        // not marked as a rendered subset
        `<style data-precedence="x" data-href="/_next/${path}">${css}</style>` +
        // no rule plan (the build could not index it)
        style('static/css/unknown.css', '.a{color:red}.zz{top:0}') +
        '</head><body class="a"></body>'
      expect(filter({ [path]: css }, html).output).toBe(html)
    })

    it('knows whether a route has a stylesheet to filter', () => {
      expect(hasSubsettableCss(undefined)).toBe(false)
      expect(
        hasSubsettableCss({
          entryCSSFiles: {
            '/app/layout': [{ path: 'a.css', inlined: true, content: 'p{}' }],
          },
        } as any)
      ).toBe(false)
      expect(
        hasSubsettableCss({
          entryCSSFiles: {
            '/app/layout': [
              {
                path: 'a.css',
                inlined: true,
                content: '.a{}',
                subsettable: true,
              },
            ],
          },
        } as any)
      ).toBe(true)
    })
  })
})
