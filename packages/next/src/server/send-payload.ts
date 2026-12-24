import type { IncomingMessage, ServerResponse } from 'http'
import type RenderResult from './render-result'
import type { EncodedBody } from './response-cache/types'
import type { Revalidate, SwrDelta } from './lib/revalidate'

import { isResSent } from '../shared/lib/utils'
import { generatePayloadETag } from './lib/html-etag'
import fresh from 'next/dist/compiled/fresh'
import { formatRevalidate } from './lib/revalidate'
import { RSC_CONTENT_TYPE_HEADER } from '../client/components/app-router-headers'

type PayloadType = 'html' | 'json' | 'rsc'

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

function readContentType(result: RenderResult, type: PayloadType) {
  if (result.contentType) {
    return result.contentType
  }

  if (type === 'rsc') {
    return RSC_CONTENT_TYPE_HEADER
  }

  return type === 'json' ? 'application/json' : 'text/html; charset=utf-8'
}

/** Whether the request's `Accept-Encoding` names the encoding, at a weight above 0. */
function acceptsEncoding(req: IncomingMessage, encoding: string) {
  const header = req.headers['accept-encoding']
  if (typeof header !== 'string') {
    return false
  }

  return header.split(',').some((part) => {
    const [name, ...paramList] = part.split(';')
    if (name.trim().toLowerCase() !== encoding) {
      return false
    }

    const weight = paramList.map((param) => param.trim()).find(isWeightParam)
    if (!weight) {
      return true
    }

    return parseFloat(weight.slice(2)) > 0
  })
}

function isWeightParam(param: string) {
  return param.startsWith('q=')
}

/** The `Vary` a response has so far, as one value: it may have been set as a list. */
function readVary(res: ServerResponse) {
  const vary = res.getHeader('Vary')
  if (Array.isArray(vary)) {
    return vary.join(', ')
  }

  if (typeof vary === 'undefined') {
    return ''
  }

  return String(vary)
}

/** Adds a header name to `Vary`, once. */
function appendVary(res: ServerResponse, name: string) {
  const vary = readVary(res)
  if (!vary.trim()) {
    res.setHeader('Vary', name)
    return
  }

  const named = vary
    .split(',')
    .some((part) => part.trim().toLowerCase() === name.toLowerCase())
  if (named) {
    return
  }

  res.setHeader('Vary', `${vary}, ${name}`)
}

/**
 * A response the cache kept encoded, sent as those bytes to a request that
 * accepts their encoding: no text decoded, hashed or compressed again. Next's
 * own compression leaves a response with a `Content-Encoding` as it is.
 */
function sendEncodedBody(
  req: IncomingMessage,
  res: ServerResponse,
  encodedBody: EncodedBody,
  generateEtags: boolean,
  contentType: string
) {
  if (generateEtags && sendEtagResponse(req, res, encodedBody.etag)) {
    return
  }

  if (!res.getHeader('Content-Type')) {
    res.setHeader('Content-Type', contentType)
  }

  res.setHeader('Content-Encoding', encodedBody.encoding)
  appendVary(res, 'Accept-Encoding')
  res.setHeader('Content-Length', encodedBody.body.length)

  if (req.method === 'HEAD') {
    res.end(null)
    return
  }

  res.end(encodedBody.body)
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
  type: PayloadType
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

  const { encodedBody } = result
  if (encodedBody && acceptsEncoding(req, encodedBody.encoding)) {
    sendEncodedBody(
      req,
      res,
      encodedBody,
      generateEtags,
      readContentType(result, type)
    )
    return
  }

  const payload = result.isDynamic ? null : result.toUnchunkedString()

  if (payload !== null) {
    // Sorted only when an ETag is generated: without one it was work thrown
    // away. An encoded response carries the ETag of its text already.
    const etag = generateEtags
      ? encodedBody?.etag ?? generatePayloadETag(payload, type)
      : undefined
    if (sendEtagResponse(req, res, etag)) {
      return
    }
  }

  if (!res.getHeader('Content-Type')) {
    res.setHeader('Content-Type', readContentType(result, type))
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
