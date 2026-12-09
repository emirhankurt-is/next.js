/**
 * Build-time index of an inlined stylesheet for `experimental.inlineCss` and
 * the dependency-free filter that cuts a subset out of it. The build (with
 * postcss) creates the index once per CSS file; the server uses it to keep
 * only the rules that can match the classes of a rendered document, without
 * parsing CSS at request time.
 */

/**
 * A node of the stylesheet, by character offsets into `css` (end exclusive):
 * - `[start, end, 0]`: always kept (at-rule statements, @font-face,
 *   @keyframes, rules without class requirements, ...)
 * - `[start, end, requires]`: a rule; `requires` holds the classes every
 *   complex selector of its selector list needs at the top level. The rule is
 *   kept when one of them has all its classes present.
 * - `[start, end, -1, bodyStart, children, keepEmpty]`: a conditional group
 *   (@media, @supports, @container, @layer, ...). `bodyStart` is the offset
 *   after `{`. Dropped when no child is kept, unless `keepEmpty` (`@layer`
 *   blocks define the layer order even when empty).
 */
export type CssRuleIndexNode =
  | [number, number, 0]
  | [number, number, string[][]]
  | [number, number, -1, number, CssRuleIndexNode[], 0 | 1]

export type CssRuleIndex = {
  /** The (inlined) CSS text the offsets refer to. */
  css: string
  nodes: CssRuleIndexNode[]
}

function filterNodes(
  css: string,
  nodes: CssRuleIndexNode[],
  isPresent: (className: string) => boolean
): string {
  let output = ''
  for (const node of nodes) {
    const [start, end, kind] = node
    if (kind === 0) {
      output += css.slice(start, end)
    } else if (kind === -1) {
      const [, , , bodyStart, children, keepEmpty] = node as [
        number,
        number,
        -1,
        number,
        CssRuleIndexNode[],
        0 | 1
      ]
      const inner = filterNodes(css, children, isPresent)
      if (inner || keepEmpty) {
        output += css.slice(start, bodyStart) + inner + css.slice(end - 1, end)
      }
    } else if (
      (kind as string[][]).some((classes) => classes.every(isPresent))
    ) {
      output += css.slice(start, end)
    }
  }
  return output
}

/**
 * Keeps every rule that can match given the classes present in a document,
 * in the order of the stylesheet. Same decision as `removeUnmatchableRules`
 * at build time.
 */
export function filterCssRuleIndex(
  index: CssRuleIndex,
  isPresent: (className: string) => boolean
): string {
  return filterNodes(index.css, index.nodes, isPresent)
}

/** Every class a rule of the index requires. */
export function getCssRuleIndexClasses(index: CssRuleIndex): string[] {
  const classes = new Set<string>()
  const visit = (nodes: CssRuleIndexNode[]) => {
    for (const node of nodes) {
      if (node[2] === -1) visit(node[4] as CssRuleIndexNode[])
      else if (node[2] !== 0) {
        for (const list of node[2] as string[][]) {
          for (const className of list) classes.add(className)
        }
      }
    }
  }
  visit(index.nodes)
  return [...classes].sort()
}
