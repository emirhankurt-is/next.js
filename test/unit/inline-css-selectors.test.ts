/* eslint-env jest */
import postcss from 'postcss'
import {
  getRequiredClasses,
  selectorListMayMatch,
  splitSelectorList,
  unescapeCssIdentifier,
} from 'next/dist/build/webpack/plugins/inline-css/selector-classes'
import {
  getCssKind,
  isProjectFile,
  removeUnmatchableRules,
} from 'next/dist/build/webpack/plugins/inline-css/shared'

describe('inline-css selector scanning', () => {
  it('unescapes CSS identifiers', () => {
    expect(unescapeCssIdentifier('md\\:p-4')).toBe('md:p-4')
    expect(unescapeCssIdentifier('w-1\\/2')).toBe('w-1/2')
    expect(unescapeCssIdentifier('\\32 xl\\:p-4')).toBe('2xl:p-4')
    expect(unescapeCssIdentifier('\\[mask-type\\:luminance\\]')).toBe(
      '[mask-type:luminance]'
    )
  })

  it('splits selector lists on top-level commas only', () => {
    expect(splitSelectorList('.a, :is(.b, .c) .d, [data-x="1,2"], .e')).toEqual(
      ['.a', ':is(.b, .c) .d', '[data-x="1,2"]', '.e']
    )
  })

  it('returns the classes a complex selector requires', () => {
    expect(getRequiredClasses('.a .b:hover > .c::before')).toEqual([
      'a',
      'b',
      'c',
    ])
    expect(getRequiredClasses('.md\\:p-4')).toEqual(['md:p-4'])
    expect(getRequiredClasses('.\\32 xl\\:p-4:focus')).toEqual(['2xl:p-4'])
    expect(getRequiredClasses('.group:hover .group-hover\\:block')).toEqual([
      'group',
      'group-hover:block',
    ])
    expect(getRequiredClasses('.a.b#id[data-x=".c"]')).toEqual(['a', 'b'])
  })

  it('ignores classes inside functional pseudo-classes', () => {
    expect(getRequiredClasses('.a:not(.b)')).toEqual(['a'])
    expect(getRequiredClasses(':is(.a, .b) .c')).toEqual(['c'])
    expect(getRequiredClasses(':where(.a) :has(.b)')).toEqual([])
  })

  it('decides whether a selector list can match', () => {
    const absent = (name: string) => name === 'gone'
    expect(selectorListMayMatch('.gone, .kept', absent)).toBe(true)
    expect(selectorListMayMatch('.gone, .gone:hover', absent)).toBe(false)
    expect(selectorListMayMatch('.kept:not(.gone)', absent)).toBe(true)
    expect(selectorListMayMatch(':is(.gone, .kept)', absent)).toBe(true)
    expect(selectorListMayMatch('button, [data-state=open]', absent)).toBe(true)
  })
})

describe('removeUnmatchableRules', () => {
  const css = [
    ':root{--x:1}',
    'html,body{margin:0}',
    '.used{color:red}',
    '.gone{color:blue}',
    '.gone:hover{color:green}',
    '.used:not(.gone){color:pink}',
    '@media (min-width:640px){.gone{padding:0}}',
    '@media (min-width:768px){.used{padding:1px}.gone{padding:2px}}',
    '@supports (display:grid){.gone{display:grid}}',
    '@keyframes spin{from{opacity:0}to{opacity:1}}',
    '@font-face{font-family:X;src:url(x.woff2)}',
    '@layer base{.gone{color:red}}',
  ].join('')

  it('removes only rules that can never match and empty containers', () => {
    const root = postcss.parse(css)
    const removed = removeUnmatchableRules(root, (name) => name === 'gone')
    expect(removed).toBe(6)
    expect(root.toString()).toBe(
      [
        ':root{--x:1}',
        'html,body{margin:0}',
        '.used{color:red}',
        '.used:not(.gone){color:pink}',
        '@media (min-width:768px){.used{padding:1px}}',
        '@keyframes spin{from{opacity:0}to{opacity:1}}',
        '@font-face{font-family:X;src:url(x.woff2)}',
        // An empty @layer block still defines the layer order.
        '@layer base{}',
      ].join('')
    )
  })

  it('keeps everything when no class is absent', () => {
    const root = postcss.parse(css)
    expect(removeUnmatchableRules(root, () => false)).toBe(0)
    expect(root.toString()).toBe(css)
  })
})

describe('project file classification', () => {
  const project = process.platform === 'win32' ? 'C:\\app' : '/app'
  const join = (...parts: string[]) =>
    [project, ...parts].join(process.platform === 'win32' ? '\\' : '/')

  it('separates project CSS from dependencies', () => {
    expect(isProjectFile(join('app', 'globals.css'), project)).toBe(true)
    expect(
      isProjectFile(join('node_modules', 'lib', 'style.css'), project)
    ).toBe(false)
    expect(isProjectFile(join('..', 'other', 'x.css'), project)).toBe(false)
    expect(getCssKind(join('app', 'a.module.css'), project)).toBe('module')
    expect(getCssKind(join('app', 'globals.css'), project)).toBe('global')
    expect(getCssKind(undefined, project)).toBe('external')
  })
})
