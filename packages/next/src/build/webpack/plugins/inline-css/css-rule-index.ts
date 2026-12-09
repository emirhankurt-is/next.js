import postcss from 'postcss'
import type { ChildNode, Container } from 'postcss'
import {
  getRequiredClasses,
  splitSelectorList,
} from '../../../../shared/lib/inline-css-selectors'
import { filterCssRuleIndex } from '../../../../shared/lib/inline-css-rules'
import type {
  CssRuleIndex,
  CssRuleIndexNode,
} from '../../../../shared/lib/inline-css-rules'

const GROUP_AT_RULES = new Set([
  'media',
  'supports',
  'container',
  'document',
  'scope',
  'starting-style',
  'layer',
])

/**
 * Indexes a (minified) stylesheet by character offsets so a subset can be cut
 * out without parsing CSS again. Returns `undefined` when the index cannot
 * reproduce the stylesheet exactly; such a file is then always inlined whole.
 */
export function buildCssRuleIndex(css: string): CssRuleIndex | undefined {
  let root
  try {
    root = postcss.parse(css)
  } catch {
    return undefined
  }

  let valid = true
  const nodesOf = (container: Container): CssRuleIndexNode[] => {
    const nodes: CssRuleIndexNode[] = []
    container.each((node: ChildNode) => {
      const start = node.source?.start?.offset
      let end = node.source?.end?.offset
      if (typeof start !== 'number' || typeof end !== 'number') {
        valid = false
        return false
      }
      // `end` is exclusive in postcss 8.4.31; tolerate an inclusive offset.
      const hasBody = 'nodes' in node && !!(node as Container).nodes
      const last = hasBody ? '}' : ';'
      if (css[end - 1] !== last && css[end] === last) end++

      if (node.type === 'rule') {
        const requires = splitSelectorList(node.selector).map(
          getRequiredClasses
        )
        nodes.push(
          requires.some((classes) => classes.length === 0)
            ? [start, end, 0]
            : [start, end, requires]
        )
      } else if (
        node.type === 'atrule' &&
        node.nodes &&
        GROUP_AT_RULES.has(node.name.toLowerCase())
      ) {
        const bodyStart = css.indexOf('{', start) + 1
        nodes.push([
          start,
          end,
          -1,
          bodyStart,
          nodesOf(node),
          node.name.toLowerCase() === 'layer' ? 1 : 0,
        ])
      } else {
        // @font-face, @keyframes, @import, @charset, @layer statements, ...
        nodes.push([start, end, 0])
      }
    })
    return nodes
  }

  const index: CssRuleIndex = { css, nodes: nodesOf(root) }
  // Keeping every rule must give back the original text, otherwise the
  // offsets cannot be trusted for this file.
  if (!valid || filterCssRuleIndex(index, () => true) !== css) return undefined
  return index
}
