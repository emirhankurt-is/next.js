import { createHash } from 'crypto'
import { generateETag } from './etag'

const SCRIPT_OPEN = '<script'
const SCRIPT_CLOSE = '</script>'
const SRC_ATTRIBUTE = /\ssrc=/

/**
 * The HTML in the order its ETag reads it: everything but its inline flight
 * scripts (the `<script>` elements without `src` whose content names
 * `__next_f`), then those scripts, sorted. React writes the same flight
 * chunks in an order that can change from one render to the next.
 *
 * One pass over the string: a script's data ends at the first `</script>`,
 * as the HTML parser reads it, and the flight data never holds one (React
 * escapes `<` in it). Parsing the document instead cost about 10ms for a 1MB
 * page, on every response, cache hits included.
 */
export function readFlightSortedParts(html: string): string[] {
  const restList: string[] = []
  const scriptList: string[] = []
  let restStart = 0
  let searchFrom = 0

  while (true) {
    const open = html.indexOf(SCRIPT_OPEN, searchFrom)
    if (open === -1) {
      break
    }

    const openEnd = html.indexOf('>', open)
    if (openEnd === -1) {
      break
    }

    const close = html.indexOf(SCRIPT_CLOSE, openEnd)
    if (close === -1) {
      break
    }

    const end = close + SCRIPT_CLOSE.length
    searchFrom = end

    const attributes = html.slice(open + SCRIPT_OPEN.length, openEnd)
    if (SRC_ATTRIBUTE.test(attributes)) {
      continue
    }

    const content = html.slice(openEnd + 1, close)
    if (!content.includes('__next_f')) {
      continue
    }

    restList.push(html.slice(restStart, open))
    scriptList.push(html.slice(open, end))
    restStart = end
  }

  if (scriptList.length === 0) {
    return [html]
  }

  restList.push(html.slice(restStart))
  scriptList.sort()

  return restList.concat(scriptList)
}

/**
 * The ETag of an HTML response that holds flight scripts: the same whatever
 * their order. The parts are hashed one after the other (SHA-1, native), never
 * joined: a 1MB page takes about 2ms, where joining it and hashing it with
 * `fnv1a52` took about 5ms.
 */
export function generateHtmlETag(html: string): string {
  const hash = createHash('sha1')
  for (const part of readFlightSortedParts(html)) {
    hash.update(part)
  }

  return `"${hash.digest('base64url')}${html.length.toString(36)}"`
}

/**
 * A payload's ETag, with the RSC lines or the HTML's flight scripts read
 * sorted. The order of RSC chunks can differ from one render to the next even
 * when their content does not, and an ETag that changed with it would never
 * let a cache keep a response. A cache handler that keeps a page encoded
 * computes its ETags with it once, when it writes the page (`EncodedBody`).
 */
export function generatePayloadETag(
  payload: string,
  type: 'html' | 'json' | 'rsc'
) {
  if (type === 'rsc') {
    return generateETag(payload.split('\n').sort().join('\n'))
  }

  if (type === 'html' && payload.includes('__next_f')) {
    return generateHtmlETag(payload)
  }

  return generateETag(payload)
}
