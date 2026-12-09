import type { ClientReferenceManifest } from '../../build/webpack/plugins/flight-manifest-plugin'
import type { DeepReadonly } from '../../shared/lib/deep-readonly'
import type { CssRuleIndex } from '../../shared/lib/inline-css-rules'
import { filterCssRuleIndex } from '../../shared/lib/inline-css-rules'
import { getInlinedCssResources } from './inlined-css-lookup'

type Manifest = DeepReadonly<ClientReferenceManifest>
type StyleSlot = { headEnd: number; end: number; path: string }

/**
 * Attribute of an inlined <style> that holds only a part of its stylesheet.
 * The browser then loads the stylesheet itself after hydration, see
 * `client/components/inlined-stylesheet.tsx`.
 */
export const LATE_STYLESHEET_ATTRIBUTE = 'data-next-css-late'

const plans = new Map<string, Record<string, CssRuleIndex> | undefined>()

function readPlans(distDir: string) {
  if (process.env.NEXT_RUNTIME === 'edge') return
  if (!plans.has(distDir)) {
    const fs = require('fs') as typeof import('fs')
    const path = require('path') as typeof import('path')
    try {
      plans.set(
        distDir,
        JSON.parse(
          fs.readFileSync(
            path.join(distDir, 'server/inline-css-rules.json'),
            'utf8'
          )
        )
      )
    } catch {
      plans.set(distDir, undefined)
    }
  }
  return plans.get(distDir)
}

export function hasSubsettableCss(manifest: Manifest | undefined) {
  for (const resource of getInlinedCssResources(manifest).values()) {
    if (resource.inlined && resource.subsettable) return true
  }
  return false
}

function decodeAttribute(value: string): string {
  if (!value.includes('&')) return value
  return value.replace(
    /&(?:amp|quot|apos|lt|gt|nbsp|#\d+|#x[\da-f]+);/gi,
    (entity) => {
      switch (entity) {
        case '&amp;':
          return '&'
        case '&quot;':
          return '"'
        case '&apos;':
          return "'"
        case '&lt;':
          return '<'
        case '&gt;':
          return '>'
        case '&nbsp;':
          return '\xa0'
        default: {
          const number = entity.slice(2, -1)
          const code = /^x/i.test(number)
            ? parseInt(number.slice(1), 16)
            : Number(number)
          return code > 0 && code <= 0x10ffff
            ? String.fromCodePoint(code)
            : entity
        }
      }
    }
  )
}

function recordClasses(classes: Set<string>, value: string) {
  for (const name of value.split(/[\t\n\f\r ]+/)) {
    if (name) classes.add(name)
  }
}

function assetPath(hrefs: string) {
  const href = hrefs.split(/[\t\n\f\r ]+/, 2)
  // Each filtered stylesheet has its own React precedence group.
  if (href.length !== 1 || !href[0].endsWith('#rendered')) return
  const start = href[0].lastIndexOf('/_next/')
  if (start === -1) return
  try {
    return decodeURI(href[0].slice(start + 7).split(/[?#]/, 1)[0])
  } catch {
    return
  }
}

/** Scan HTML once, skipping raw-text bodies such as embedded Flight scripts. */
function scanDocument(html: string) {
  const classes = new Set<string>()
  const styles: StyleSlot[] = []
  const tags =
    /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi
  const attributes =
    /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
  const rawEnd =
    /<\/(script|style|textarea|title|xmp|iframe|noembed|noframes)\s*>/gi
  const rawNames = new Set([
    'script',
    'style',
    'textarea',
    'title',
    'xmp',
    'iframe',
    'noembed',
    'noframes',
  ])
  let match: RegExpExecArray | null
  while ((match = tags.exec(html))) {
    if (!match[2] || match[1]) continue
    const name = match[2].toLowerCase()
    const headEnd = tags.lastIndex
    let path: string | undefined
    attributes.lastIndex = name.length + 1
    let attr: RegExpExecArray | null
    while ((attr = attributes.exec(match[0]))) {
      const key = attr[1].toLowerCase()
      const value = attr[2] ?? attr[3] ?? attr[4]
      if (value === undefined) continue
      if (key === 'class') recordClasses(classes, decodeAttribute(value))
      if (name === 'style' && key === 'data-href')
        path = assetPath(decodeAttribute(value))
    }

    if (!rawNames.has(name)) continue
    rawEnd.lastIndex = headEnd
    let end: RegExpExecArray | null
    while ((end = rawEnd.exec(html)) && end[1].toLowerCase() !== name) {}
    tags.lastIndex = end ? rawEnd.lastIndex : html.length

    if (name === 'style' && path && end) {
      styles.push({ headEnd, end: end.index, path })
    } else if (
      name === 'script' &&
      end &&
      !html.startsWith('self.__next_f', headEnd)
    ) {
      // Keep literal pre-hydration classes used by theme and consent scripts.
      const script = html.slice(headEnd, end.index)
      for (const call of script.matchAll(
        /\.classList\.(?:add|toggle|replace)\(\s*(['"])([^'"]+)\1/g
      )) {
        recordClasses(classes, call[2])
      }
    }
  }
  return { classes, styles }
}

/**
 * Cuts every inlined stylesheet of a complete document down to the rules that
 * can match a class of that document, using the immutable build-time plans.
 * Rules that do not depend on a class are always kept.
 */
export function filterRenderedCss(
  manifest: Manifest,
  distDir: string,
  html: string
): string {
  const indexes = readPlans(distDir)
  if (!indexes) return html

  const resources = getInlinedCssResources(manifest)
  const { classes, styles } = scanDocument(html)
  const isPresent = (name: string) => classes.has(name)
  let offset = 0
  const parts: string[] = []
  for (const style of styles) {
    const resource = resources.get(style.path)
    const index = indexes[style.path]
    if (!resource?.inlined || !index) continue

    const critical = filterCssRuleIndex(index, isPresent)
    // Every rule is needed: the document already holds the whole stylesheet.
    if (critical.length === index.css.length) continue

    parts.push(
      html.slice(offset, style.headEnd - 1),
      ' ' + LATE_STYLESHEET_ATTRIBUTE + '="">',
      critical
    )
    offset = style.end
  }

  if (!parts.length) return html
  parts.push(html.slice(offset))
  return parts.join('')
}
