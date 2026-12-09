/* eslint-env jest */
import postcss from 'postcss'
import { buildCssRuleIndex } from 'next/dist/build/webpack/plugins/inline-css/css-rule-index'
import { removeUnmatchableRules } from 'next/dist/build/webpack/plugins/inline-css/shared'
import {
  filterCssRuleIndex,
  getCssRuleIndexClasses,
} from 'next/dist/shared/lib/inline-css-rules'

// Minified, Tailwind-like output incl. escapes, states, nested groups.
const css = [
  '@charset "UTF-8";',
  '@layer base,components;',
  '*,:after,:before{box-sizing:border-box}',
  ':root{--x:1}',
  '.flex{display:flex}',
  '.hidden{display:none}',
  '.md\\:p-4{padding:1rem}',
  '.w-1\\/2{width:50%}',
  '.group:hover .group-hover\\:block{display:block}',
  '.btn:not(.disabled):hover{opacity:.8}',
  '.a,.b{color:red}',
  '@media (min-width:768px){.md\\:flex{display:flex}.hidden{display:none}}',
  '@supports (display:grid){.grid{display:grid}}',
  '@keyframes spin{to{transform:rotate(1turn)}}',
  '@font-face{font-family:X;src:url(x.woff2)}',
  '@layer components{.card{padding:1px}}',
  '.dark .dark\\:bg-black{background:#000}',
].join('')

describe('inline-css rule index', () => {
  it('reproduces the stylesheet when every class is present', () => {
    const index = buildCssRuleIndex(css)!
    expect(index).toBeDefined()
    expect(filterCssRuleIndex(index, () => true)).toBe(css)
  })

  it.each([
    [['flex']],
    [['md:p-4', 'w-1/2', 'group']],
    [['group', 'group-hover:block', 'btn']],
    [['a', 'md:flex', 'grid', 'card', 'dark']],
    [['dark', 'dark:bg-black', 'hidden']],
    [[]],
  ])('cuts the same subset as the build for %j', (present) => {
    const index = buildCssRuleIndex(css)!
    const isPresent = (c: string) => present.includes(c)
    const root = postcss.parse(css)
    removeUnmatchableRules(root, (c) => !isPresent(c))
    expect(filterCssRuleIndex(index, isPresent)).toBe(root.toString())
  })

  it('lists the classes rules require', () => {
    const index = buildCssRuleIndex(css)!
    expect(getCssRuleIndexClasses(index)).toEqual(
      [
        'a',
        'b',
        'btn',
        'card',
        'dark',
        'dark:bg-black',
        'flex',
        'grid',
        'group',
        'group-hover:block',
        'hidden',
        'md:flex',
        'md:p-4',
        'w-1/2',
      ].sort()
    )
  })

  it('always keeps what does not depend on a class', () => {
    const index = buildCssRuleIndex(css)!
    expect(filterCssRuleIndex(index, () => false)).toBe(
      [
        '@charset "UTF-8";',
        '@layer base,components;',
        '*,:after,:before{box-sizing:border-box}',
        ':root{--x:1}',
        '@keyframes spin{to{transform:rotate(1turn)}}',
        '@font-face{font-family:X;src:url(x.woff2)}',
        // An empty layer block still defines the layer order.
        '@layer components{}',
      ].join('')
    )
  })

  it('keeps a rule when one selector of its list can match', () => {
    const index = buildCssRuleIndex('.a,.b .c{color:red}.d,p{color:blue}')!
    expect(filterCssRuleIndex(index, (c) => c === 'a')).toBe(
      '.a,.b .c{color:red}.d,p{color:blue}'
    )
    // `.b .c` needs both classes; `.d,p` matches every <p>.
    expect(filterCssRuleIndex(index, (c) => c === 'c')).toBe('.d,p{color:blue}')
  })

  it('ignores classes inside functional pseudo-classes and attributes', () => {
    const source =
      '.x:not(.off){color:red}:is(.y,.z){color:blue}[class~="q"]{color:green}'
    const index = buildCssRuleIndex(source)!
    // `:not(.off)` matches when `off` is absent, `:is()` needs one of two.
    expect(filterCssRuleIndex(index, (c) => c === 'x')).toBe(source)
    expect(getCssRuleIndexClasses(index)).toEqual(['x'])
  })

  it('drops a conditional group without a kept rule, at any depth', () => {
    const source =
      '@media print{@supports (display:grid){.grid{display:grid}}.p{color:red}}' +
      '@container (min-width:1px){.c{color:red}}'
    const index = buildCssRuleIndex(source)!
    expect(filterCssRuleIndex(index, () => false)).toBe('')
    expect(filterCssRuleIndex(index, (c) => c === 'p')).toBe(
      '@media print{.p{color:red}}'
    )
    expect(filterCssRuleIndex(index, (c) => c === 'grid')).toBe(
      '@media print{@supports (display:grid){.grid{display:grid}}}'
    )
  })

  it('keeps a nested rule with its parent', () => {
    const source = '.card{color:red;.title{color:blue}}'
    const index = buildCssRuleIndex(source)!
    expect(filterCssRuleIndex(index, (c) => c === 'card')).toBe(source)
    expect(filterCssRuleIndex(index, (c) => c === 'title')).toBe('')
  })

  it('does not index a stylesheet it cannot parse', () => {
    expect(buildCssRuleIndex('.a{color:red')).toBeUndefined()
  })
})
