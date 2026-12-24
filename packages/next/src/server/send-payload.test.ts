import type { IncomingMessage, ServerResponse } from 'http'
import { brotliCompressSync } from 'zlib'

import RenderResult from './render-result'
import { sendRenderResult } from './send-payload'
import { generatePayloadETag } from './lib/html-etag'

const HTML = '<!DOCTYPE html><html><body><div>content</div></body></html>'

type SentResponse = {
  statusCode: number
  headers: Record<string, unknown>
  body: unknown
}

const toRequest = (headers: Record<string, string>, method = 'GET') =>
  ({ method, headers } as unknown as IncomingMessage)

// A response that keeps what was sent to it
const toResponse = () => {
  const sent: SentResponse = { statusCode: 200, headers: {}, body: undefined }
  const res = {
    headersSent: false,
    finished: false,
    get statusCode() {
      return sent.statusCode
    },
    set statusCode(value: number) {
      sent.statusCode = value
    },
    setHeader: (name: string, value: unknown) => {
      sent.headers[name.toLowerCase()] = value
    },
    getHeader: (name: string) => sent.headers[name.toLowerCase()],
    end: (body?: unknown) => {
      sent.body = body
      res.finished = true
    },
  }
  return { res: res as unknown as ServerResponse, sent }
}

const toEncodedResult = () => {
  const decode = jest.fn(() => HTML)
  const encodedBody = {
    encoding: 'br' as const,
    body: brotliCompressSync(HTML),
    etag: generatePayloadETag(HTML, 'html'),
  }
  return { result: RenderResult.fromEncoded(encodedBody, decode), decode }
}

const send = async (req: IncomingMessage, result: RenderResult) => {
  const { res, sent } = toResponse()
  await sendRenderResult({
    req,
    res,
    result,
    type: 'html',
    generateEtags: true,
    poweredByHeader: false,
    revalidate: 3600,
    swrDelta: undefined,
  })
  return sent
}

describe('sendRenderResult() with an encoded body', () => {
  it('sends the bytes as they are to a request that accepts them', async () => {
    const { result, decode } = toEncodedResult()
    const sent = await send(
      toRequest({ 'accept-encoding': 'gzip, deflate, br, zstd' }),
      result
    )

    expect(sent.body).toBe(result.encodedBody?.body)
    expect(sent.headers['content-encoding']).toBe('br')
    expect(sent.headers['content-length']).toBe(result.encodedBody?.body.length)
    expect(sent.headers['vary']).toBe('Accept-Encoding')
    expect(sent.headers['etag']).toBe(generatePayloadETag(HTML, 'html'))
    expect(sent.headers['content-type']).toBe('text/html; charset=utf-8')
    expect(decode).not.toHaveBeenCalled()
  })

  it('answers 304 from the stored ETag without decoding', async () => {
    const { result, decode } = toEncodedResult()
    const sent = await send(
      toRequest({
        'accept-encoding': 'br',
        'if-none-match': generatePayloadETag(HTML, 'html'),
      }),
      result
    )

    expect(sent.statusCode).toBe(304)
    expect(sent.body).toBeUndefined()
    expect(decode).not.toHaveBeenCalled()
  })

  it('sends only the headers to a HEAD request', async () => {
    const { result } = toEncodedResult()
    const sent = await send(
      toRequest({ 'accept-encoding': 'br' }, 'HEAD'),
      result
    )

    expect(sent.body).toBeNull()
    expect(sent.headers['content-encoding']).toBe('br')
    expect(sent.headers['content-length']).toBe(result.encodedBody?.body.length)
  })

  it('decodes the text once for a request that does not accept the bytes', async () => {
    const { result, decode } = toEncodedResult()
    const sent = await send(
      toRequest({ 'accept-encoding': 'gzip, br;q=0' }),
      result
    )

    expect(sent.body).toBe(HTML)
    expect(sent.headers['content-encoding']).toBeUndefined()
    expect(sent.headers['content-length']).toBe(Buffer.byteLength(HTML))
    expect(sent.headers['etag']).toBe(generatePayloadETag(HTML, 'html'))
    expect(result.toUnchunkedString()).toBe(HTML)
    expect(decode).toHaveBeenCalledTimes(1)
  })

  it('streams a response chained after the bytes, never the bytes alone', async () => {
    const { result } = toEncodedResult()
    result.chain(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('<p>resumed</p>'))
          controller.close()
        },
      })
    )

    expect(result.encodedBody).toBeUndefined()
    expect(result.isDynamic).toBe(true)
    expect(await result.toUnchunkedString(true)).toBe(`${HTML}<p>resumed</p>`)
  })

  it('sends the text to a request without Accept-Encoding', async () => {
    const { result } = toEncodedResult()
    const sent = await send(toRequest({}), result)

    expect(sent.body).toBe(HTML)
    expect(sent.headers['content-encoding']).toBeUndefined()
  })

  it('keeps a Vary the render set', async () => {
    const { result } = toEncodedResult()
    const { res, sent } = toResponse()
    res.setHeader('Vary', 'RSC, Next-Router-State-Tree')
    await sendRenderResult({
      req: toRequest({ 'accept-encoding': 'br' }),
      res,
      result,
      type: 'html',
      generateEtags: true,
      poweredByHeader: false,
      revalidate: 3600,
      swrDelta: undefined,
    })

    expect(sent.headers['vary']).toBe(
      'RSC, Next-Router-State-Tree, Accept-Encoding'
    )
  })

  it('keeps a Vary set as a list, and names Accept-Encoding once', async () => {
    const { result } = toEncodedResult()
    const { res, sent } = toResponse()
    res.setHeader('Vary', ['RSC', 'accept-encoding'])
    await sendRenderResult({
      req: toRequest({ 'accept-encoding': 'br' }),
      res,
      result,
      type: 'html',
      generateEtags: true,
      poweredByHeader: false,
      revalidate: 3600,
      swrDelta: undefined,
    })

    expect(sent.headers['vary']).toEqual(['RSC', 'accept-encoding'])

    const listed = toResponse()
    listed.res.setHeader('Vary', ['RSC', 'Next-Url'])
    await sendRenderResult({
      req: toRequest({ 'accept-encoding': 'br' }),
      res: listed.res,
      result: toEncodedResult().result,
      type: 'html',
      generateEtags: true,
      poweredByHeader: false,
      revalidate: 3600,
      swrDelta: undefined,
    })

    expect(listed.sent.headers['vary']).toBe('RSC, Next-Url, Accept-Encoding')
  })
})
