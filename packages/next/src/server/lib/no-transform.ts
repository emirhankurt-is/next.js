import type { ServerResponse } from 'http'

// What Next.js writes on a page: `formatRevalidate`, and the value of a page
// that is never cached written by hand on an error, a 404 and a preview
const PAGE_CACHE_CONTROL_RE =
  /^(?:s-maxage=\d+, stale-while-revalidate(?:=\d+)?|private, no-cache, no-store, max-age=0, must-revalidate)$/

/**
 * Ends the `Cache-Control` of a page with `no-transform` as its headers leave
 * (`experimental.cacheControlNoTransform`). Any other `Cache-Control` stays as
 * it is.
 *
 * The server's own compression reads the directive too, and leaves a response
 * that has it uncompressed. Called on a response before the compression is,
 * this runs after it: the page is compressed, then says `no-transform`.
 */
export function addNoTransform(res: ServerResponse) {
  const { writeHead } = res

  res.writeHead = function writeHeadWithNoTransform(...args: any[]) {
    const cacheControl = res.getHeader('Cache-Control')
    if (
      typeof cacheControl === 'string' &&
      PAGE_CACHE_CONTROL_RE.test(cacheControl)
    ) {
      res.setHeader('Cache-Control', `${cacheControl}, no-transform`)
    }

    return writeHead.apply(res, args as Parameters<typeof writeHead>)
  }
}
