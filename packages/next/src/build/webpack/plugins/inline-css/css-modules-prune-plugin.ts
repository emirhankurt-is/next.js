import postcss from 'postcss'
import type { Root } from 'postcss'
import { webpack, sources } from 'next/dist/compiled/webpack/webpack'
import {
  CSS_FILE_RE,
  CSS_MODULE_RE,
  getModuleResource,
  inlineCssState,
  isProjectFile,
  removeUnmatchableRules,
} from './shared'

const PLUGIN_NAME = 'InlineCssModulesPlugin'

/**
 * Records which exports of every CSS module are read by JavaScript
 * (`styles.foo`, `styles['foo']`, `import { foo }`). Runs in every compiler:
 * server components are only visible to the server compiler, `ssr: false`
 * modules only to the client compiler.
 *
 * Anything that is not a plain static property access marks the module as
 * fully used (`'*'`): `styles[name]`, passing `styles` around, spreading,
 * `require()`, `import()`, re-exports, unknown dependency types.
 */
export class CssModuleUsagePlugin {
  constructor(private compilerName: string) {}

  apply(compiler: webpack.Compiler) {
    compiler.hooks.thisCompilation.tap(PLUGIN_NAME, (compilation) => {
      compilation.hooks.finishModules.tap(PLUGIN_NAME, (modules) => {
        const moduleGraph = compilation.moduleGraph
        const usage = new Map<string, Set<string>>()

        for (const module of modules) {
          const resource = getModuleResource(module)
          if (!resource || !CSS_MODULE_RE.test(resource)) continue
          // The JS side of a CSS module (class name map), not the CSS itself.
          if (!module.type?.startsWith('javascript')) continue

          let used = usage.get(resource)
          if (!used) usage.set(resource, (used = new Set()))

          for (const connection of moduleGraph.getIncomingConnections(module)) {
            recordConnection(connection, moduleGraph, used)
          }
        }

        const byCompiler = inlineCssState.cssModuleUsage
        const records = (byCompiler[this.compilerName] ||= {})
        for (const [resource, used] of usage) {
          records[resource] = [...(records[resource] || []), ...used]
        }
      })
    })
  }
}

function recordConnection(
  connection: any,
  moduleGraph: webpack.ModuleGraph,
  used: Set<string>
) {
  const dependency = connection.dependency
  const origin = connection.originModule
  if (!dependency || !origin) return

  // Next.js' client entry imports server component CSS only for its side
  // effect (to emit it); the real usage is recorded by the server compiler.
  const originRequest: string = origin.request || ''
  if (originRequest.includes('next-flight-client-entry-loader')) return

  // CSS importing CSS (`composes`, `@import`): covered by the export values,
  // which contain the composed class names.
  const originResource = getModuleResource(origin)
  if (originResource && CSS_FILE_RE.test(originResource)) return

  switch (dependency.type) {
    case 'harmony side effect evaluation':
      return
    case 'harmony import specifier': {
      const ids: unknown =
        typeof dependency.getIds === 'function'
          ? dependency.getIds(moduleGraph)
          : dependency.ids
      if (!Array.isArray(ids) || ids.length === 0) {
        used.add('*')
      } else if (ids[0] === 'default') {
        // `styles.foo` -> ['default', 'foo'], bare `styles` -> ['default']
        used.add(ids.length > 1 ? String(ids[1]) : '*')
      } else {
        used.add(String(ids[0]))
      }
      return
    }
    default:
      used.add('*')
  }
}

/** Reads the `{ exportName: "hashed class names" }` map of a CSS module. */
function readLocals(module: webpack.Module): Record<string, string> | null {
  try {
    const source = (module as any).originalSource?.()?.source?.()
    if (typeof source !== 'string') return null
    // mini-css-extract-plugin output: `module.exports = {...};`
    const marker = 'module.exports ='
    const index = source.lastIndexOf(marker)
    if (index === -1) return {}
    const json = source
      .slice(index + marker.length)
      .trim()
      .replace(/;\s*$/, '')
    const locals = JSON.parse(json)
    return locals && typeof locals === 'object' ? locals : null
  } catch {
    return null
  }
}

export type CssModulesPruneReport = {
  skipped?: string
  removableClasses: number
  assets: Array<{ file: string; before: number; after: number; rules: number }>
}

export const cssModulesPruneReports = new WeakMap<
  webpack.Compilation,
  CssModulesPruneReport
>()

/**
 * Removes rules of CSS modules whose classes are never read by any code.
 * Such a class can never end up in the DOM (the name is hashed), so this is
 * independent of routes, state or timing and needs no runtime fallback.
 */
export class CssModulesPrunePlugin {
  constructor(private options: { projectDir: string }) {}

  apply(compiler: webpack.Compiler) {
    compiler.hooks.thisCompilation.tap(PLUGIN_NAME, (compilation) => {
      compilation.hooks.processAssets.tap(
        {
          name: PLUGIN_NAME,
          // Before CssMinimizerPlugin (OPTIMIZE_SIZE) and before the real
          // content hash is calculated (OPTIMIZE_HASH).
          stage: webpack.Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE,
        },
        () => this.prune(compilation)
      )
    })
  }

  private prune(compilation: webpack.Compilation) {
    const report: CssModulesPruneReport = { removableClasses: 0, assets: [] }
    cssModulesPruneReports.set(compilation, report)

    const usageByCompiler = inlineCssState.cssModuleUsage
    if (!usageByCompiler.server) {
      // Without the server compiler's view, server component usage is unknown.
      report.skipped = 'server usage information unavailable'
      return
    }

    const locals = new Map<string, Record<string, string> | null>()
    for (const module of compilation.modules) {
      const resource = getModuleResource(module)
      if (!resource || !CSS_MODULE_RE.test(resource)) continue
      if (!module.type?.startsWith('javascript')) continue
      if (!locals.get(resource)) locals.set(resource, readLocals(module))
    }

    const usedTokens = new Set<string>()
    const candidates = new Set<string>()
    for (const [resource, map] of locals) {
      if (!map) continue
      const used = new Set<string>()
      let all = false
      let seenByServer = false
      for (const [compilerName, records] of Object.entries(usageByCompiler)) {
        const keys = records[resource]
        if (!keys) continue
        if (compilerName !== 'client') seenByServer = true
        for (const key of keys) {
          if (key === '*') all = true
          else used.add(key)
        }
      }
      const eligible =
        seenByServer && !all && isProjectFile(resource, this.options.projectDir)

      for (const [key, value] of Object.entries(map)) {
        const tokens = String(value).split(/\s+/).filter(Boolean)
        if (!eligible || used.has(key)) {
          for (const token of tokens) usedTokens.add(token)
        } else if (tokens[0]) {
          // The first token is the module's own hashed name for `key`.
          candidates.add(tokens[0])
        }
      }
    }

    const removable = new Set<string>()
    for (const name of candidates) {
      if (!usedTokens.has(name)) removable.add(name)
    }
    report.removableClasses = removable.size
    if (!removable.size) return

    const isAbsent = (className: string) => removable.has(className)
    const changed: Array<{
      file: string
      root: Root
      map: any
      before: number
      rules: number
    }> = []
    const referencedNames = new Set<string>()

    for (const file of Object.keys(compilation.assets)) {
      if (!file.endsWith('.css')) continue
      const asset = compilation.getAsset(file)
      if (!asset) continue
      const { source, map } = asset.source.sourceAndMap()
      const css = source.toString()
      const root = postcss.parse(css, { from: file })
      const rules = removeUnmatchableRules(root, isAbsent)
      root.walkDecls(/animation/i, (decl) => {
        for (const token of decl.value.split(/[\s,]+/))
          referencedNames.add(token)
      })
      if (rules) {
        changed.push({ file, root, map, before: Buffer.byteLength(css), rules })
      }
    }

    // Local @keyframes no code and no remaining rule refers to.
    for (const entry of changed) {
      entry.root.walkAtRules(/keyframes$/i, (atRule) => {
        if (
          removable.has(atRule.params) &&
          !referencedNames.has(atRule.params)
        ) {
          atRule.remove()
        }
      })
    }

    for (const { file, root, map, before, rules } of changed) {
      const result = root.toResult({
        map: map
          ? {
              prev: map,
              inline: false,
              annotation: false,
              sourcesContent: true,
            }
          : false,
      })
      compilation.updateAsset(
        file,
        (result.map
          ? new sources.SourceMapSource(
              result.css,
              file,
              result.map.toJSON() as any
            )
          : new sources.RawSource(result.css)) as any
      )
      report.assets.push({
        file,
        before,
        after: Buffer.byteLength(result.css),
        rules,
      })
    }
  }
}
