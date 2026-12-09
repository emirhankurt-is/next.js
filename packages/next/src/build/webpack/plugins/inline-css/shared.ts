import path from 'path'
import type { Root, ChildNode, Container } from 'postcss'
import type { webpack } from 'next/dist/compiled/webpack/webpack'
import { getProxiedPluginState } from '../../../build-context'
import { selectorListMayMatch } from './selector-classes'

export const CSS_MODULE_RE = /\.module\.(css|scss|sass)$/
export const CSS_FILE_RE = /\.(css|scss|sass|less)$/

/**
 * Build-time state shared between the server, edge and client compilers
 * (also across build workers, where arrays are concatenated on merge).
 */
export const inlineCssState = getProxiedPluginState({
  /** compiler name -> CSS module resource -> used export names ('*' = all) */
  cssModuleUsage: {} as Record<string, Record<string, string[]>>,
})

export function stripQuery(resource: string) {
  const index = resource.search(/[?#]/)
  return index === -1 ? resource : resource.slice(0, index)
}

/** Source file of a module, or of the CSS module extracted by mini-css-extract. */
export function getModuleResource(
  module: webpack.Module | null | undefined
): string | undefined {
  if (!module) return undefined
  const mod = module as any
  if (mod.type === 'css/mini-extract' && typeof mod._identifier === 'string') {
    const identifier: string = mod._identifier
    return stripQuery(identifier.slice(identifier.lastIndexOf('!') + 1))
  }
  const resource: string | undefined =
    mod.resourceResolveData?.path || mod.resource
  return typeof resource === 'string' ? stripQuery(resource) : undefined
}

/** A file of the application itself (not a dependency and not Next.js). */
export function isProjectFile(resource: string, projectDir: string) {
  const relative = path.relative(projectDir, resource)
  return (
    !!relative &&
    !relative.startsWith('..') &&
    !path.isAbsolute(relative) &&
    !/(^|[\\/])node_modules[\\/]/.test(relative)
  )
}

export type CssKind = 'module' | 'global' | 'external'

export function getCssKind(resource: string | undefined, projectDir: string) {
  if (!resource || !isProjectFile(resource, projectDir)) return 'external'
  return CSS_MODULE_RE.test(resource) ? 'module' : 'global'
}

function isKeyframes(node: Container | undefined) {
  return node?.type === 'atrule' && /keyframes$/i.test((node as any).name)
}

// `@layer` is deliberately not listed: an empty `@layer x {}` still defines the
// layer order.
const CONTAINER_AT_RULES = new Set([
  'media',
  'supports',
  'container',
  'document',
  'scope',
  'starting-style',
])

function removeEmptyAtRules(container: Container) {
  container.each((node: ChildNode) => {
    if (node.type !== 'atrule' || !node.nodes) return
    removeEmptyAtRules(node)
    if (CONTAINER_AT_RULES.has(node.name.toLowerCase()) && !node.nodes.length) {
      node.remove()
    }
  })
}

/**
 * Removes every rule that can never match because it requires a class that is
 * absent. Element, attribute, id, `:root`, `@font-face`, `@keyframes` etc. are
 * never touched. Returns the number of removed rules.
 */
export function removeUnmatchableRules(
  root: Root,
  isAbsent: (className: string) => boolean
): number {
  let removed = 0
  root.walkRules((rule) => {
    if (isKeyframes(rule.parent as Container)) return
    if (!selectorListMayMatch(rule.selector, isAbsent)) {
      rule.remove()
      removed++
    }
  })
  if (removed) removeEmptyAtRules(root)
  return removed
}
