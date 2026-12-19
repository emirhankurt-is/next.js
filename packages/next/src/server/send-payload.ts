import type { IncomingMessage, ServerResponse } from 'http'
import type RenderResult from './render-result'
import type { Revalidate, SwrDelta } from './lib/revalidate'

import { isResSent } from '../shared/lib/utils'
import { generateETag } from './lib/etag'
import { generateHtmlETag } from './lib/html-etag'
import fresh from 'next/dist/compiled/fresh'
import { formatRevalidate } from './lib/revalidate'
import { RSC_CONTENT_TYPE_HEADER } from '../client/components/app-router-headers'

/**
 * The payload's ETag, with the RSC lines or the HTML's flight scripts read
 * sorted. The order of RSC chunks can differ from one render to the next even
 * when their content does not, and an ETag that changed with it would never
 * let a cache keep a response.
 */
function generatePayloadETag(payload: string, type: 'html' | 'json' | 'rsc') {
  if (type === 'rsc') {
    return generateETag(payload.split('\n').sort().join('\n'))
  }

  if (type === 'html' && payload.includes('__next_f')) {
    return generateHtmlETag(payload)
  }

  return generateETag(payload)
}

export function sendEtagResponse(
  req: IncomingMessage,
  res: ServerResponse,
  etag: string | undefined
): boolean {
  if (etag) {
    /**
     * The server generating a 304 response MUST generate any of the
     * following header fields that would have been sent in a 200 (OK)
     * response to the same request: Cache-Control, Content-Location, Date,
     * ETag, Expires, and Vary. https://tools.ietf.org/html/rfc7232#section-4.1
     */
    res.setHeader('ETag', etag)
  }

  if (fresh(req.headers, { etag })) {
    res.statusCode = 304
    res.end()
    return true
  }

  return false
}

export async function sendRenderResult({
  req,
  res,
  result,
  type,
  generateEtags,
  poweredByHeader,
  revalidate,
  swrDelta,
}: {
  req: IncomingMessage
  res: ServerResponse
  result: RenderResult
  type: 'html' | 'json' | 'rsc'
  generateEtags: boolean
  poweredByHeader: boolean
  revalidate: Revalidate | undefined
  swrDelta: SwrDelta | undefined
}): Promise<void> {
  if (isResSent(res)) {
    return
  }

  if (poweredByHeader && type === 'html') {
    res.setHeader('X-Powered-By', 'Next.js')
  }

  // If cache control is already set on the response we don't
  // override it to allow users to customize it via next.config
  if (typeof revalidate !== 'undefined' && !res.getHeader('Cache-Control')) {
    res.setHeader(
      'Cache-Control',
      formatRevalidate({
        revalidate,
        swrDelta,
      })
    )
  }

  const payload = result.isDynamic ? null : result.toUnchunkedString()

  if (payload !== null) {
    // Sorted only when an ETag is generated: without one it was work thrown away
    const etag = generateEtags ? generatePayloadETag(payload, type) : undefined
    if (sendEtagResponse(req, res, etag)) {
      return
    }
  }

  if (!res.getHeader('Content-Type')) {
    res.setHeader(
      'Content-Type',
      result.contentType
        ? result.contentType
        : type === 'rsc'
        ? RSC_CONTENT_TYPE_HEADER
        : type === 'json'
        ? 'application/json'
        : 'text/html; charset=utf-8'
    )
  }

  if (payload) {
    res.setHeader('Content-Length', Buffer.byteLength(payload))
  }

  if (req.method === 'HEAD') {
    res.end(null)
    return
  }

  if (payload !== null) {
    res.end(payload)
    return
  }

  // Pipe the render result to the response after we get a writer for it.
  await result.pipeToNodeResponse(res)
}
