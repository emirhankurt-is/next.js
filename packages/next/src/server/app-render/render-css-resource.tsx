import type { CssResource } from '../../build/webpack/plugins/flight-manifest-plugin'
import { encodeURIPath } from '../../shared/lib/encode-uri-path'
import type { AppRenderContext } from './app-render'
import { getAssetQueryString } from './get-asset-query-string'
import { getInlinedCssResources } from './inlined-css-lookup'

function getAssetHref(path: string, ctx: AppRenderContext) {
  // In dev, Safari and Firefox will cache the resource during HMR:
  // - https://github.com/vercel/next.js/issues/5860
  // - https://bugs.webkit.org/show_bug.cgi?id=187726
  // Because of this, we add a `?v=` query to bypass the cache during
  // development. We need to also make sure that the number is always
  // increasing.
  return `${ctx.assetPrefix}/_next/${encodeURIPath(path)}${getAssetQueryString(
    ctx,
    true
  )}`
}

/**
 * Abstracts the rendering of CSS files based on whether they are inlined or not.
 * For inlined CSS, renders a reference that SSR turns into a <style> tag with
 * the CSS content directly embedded.
 * For external CSS files, renders a <link> tag pointing to the CSS file.
 */
export function renderCssResource(
  entryCssFiles: CssResource[],
  ctx: AppRenderContext,
  preloadStyles?: boolean
) {
  return entryCssFiles.map((entryCssFile, index) => {
    // `Precedence` is an opt-in signal for React to handle resource
    // loading and deduplication, etc. It's also used as the key to sort
    // resources so they will be injected in the correct order.
    // During HMR, it's critical to use different `precedence` values
    // for different stylesheets, so their order will be kept.
    // https://github.com/facebook/react/pull/25060
    const precedence =
      entryCssFile.precedence ||
      (process.env.NODE_ENV === 'development'
        ? 'next_' + entryCssFile.path
        : 'next')

    const fullHref = getAssetHref(entryCssFile.path, ctx)

    if (entryCssFile.inlined) {
      const { InlinedStylesheet } = ctx.componentMod
      if (InlinedStylesheet) {
        // Only a reference (path/href/precedence) goes into the RSC payload.
        // The CSS text is written by SSR into the HTML exactly once, and the
        // browser falls back to a <link> during client navigation. See
        // `client/components/inlined-stylesheet.tsx`.
        return (
          <InlinedStylesheet
            key={index}
            path={entryCssFile.path}
            href={fullHref}
            precedence={precedence}
            crossOrigin={ctx.renderOpts.crossOrigin}
            filtered={entryCssFile.subsettable}
          />
        )
      }
    }

    if (preloadStyles) {
      ctx.componentMod.preloadStyle(fullHref, ctx.renderOpts.crossOrigin)
    }

    return (
      <link
        key={index}
        rel="stylesheet"
        href={fullHref}
        // @ts-ignore
        precedence={precedence}
        crossOrigin={ctx.renderOpts.crossOrigin}
      />
    )
  })
}

/**
 * Layouts are not rendered again on a client navigation. Their inlined
 * stylesheets may hold only the rules of the document the browser loaded, so
 * the page refers to them too: the browser completes them before it shows the
 * page (see `InlinedStylesheet`). `injectedCSS` holds the files of the layouts
 * above the page.
 */
export function renderNavigationStylesheets(
  injectedCSS: Set<string>,
  ctx: AppRenderContext
) {
  const { InlinedStylesheet } = ctx.componentMod
  if (!InlinedStylesheet) return []
  const resources = getInlinedCssResources(ctx.clientReferenceManifest)
  const elements = []
  for (const path of injectedCSS) {
    const resource = resources.get(path)
    if (!resource || !resource.inlined || !resource.subsettable) continue
    elements.push(
      <InlinedStylesheet
        key={'navigation-' + resource.path}
        path={resource.path}
        href={getAssetHref(resource.path, ctx)}
        precedence={resource.precedence || 'next'}
        crossOrigin={ctx.renderOpts.crossOrigin}
        filtered
        navigation
      />
    )
  }
  return elements
}
