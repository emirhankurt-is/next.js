import http from 'http'
import type { AddressInfo } from 'net'
import { brotliCompressSync } from 'zlib'
import setupCompression from 'next/dist/compiled/compression'

import { addNoTransform } from './no-transform'
import { formatRevalidate } from './revalidate'

const BODY = '<p>content</p>'.repeat(200)
const NEVER_CACHED = 'private, no-cache, no-store, max-age=0, must-revalidate'

type Answer = { headers: http.IncomingHttpHeaders; bytes: number }

// What a client gets from a server that calls addNoTransform and then the
// compression on each response, as the router server does
const request = async (
  writeResponse: (res: http.ServerResponse) => void,
  acceptEncoding = 'gzip, deflate, br'
): Promise<Answer> => {
  const compress = setupCompression()
  const server = http.createServer((req, res) => {
    addNoTransform(res)
    // @ts-expect-error not express req/res
    compress(req, res, () => {})
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    writeResponse(res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = server.address() as AddressInfo
    return await new Promise<Answer>((resolve, reject) => {
      const options = {
        port,
        host: '127.0.0.1',
        headers: { 'accept-encoding': acceptEncoding },
      }
      http
        .get(options, (res) => {
          let bytes = 0
          res.on('data', (chunk) => (bytes += chunk.length))
          res.on('end', () => resolve({ headers: res.headers, bytes }))
        })
        .on('error', reject)
    })
  } finally {
    server.close()
  }
}

const sendWith = (cacheControl?: string) => (res: http.ServerResponse) => {
  if (cacheControl) {
    res.setHeader('Cache-Control', cacheControl)
  }
  res.end(BODY)
}

describe('addNoTransform()', () => {
  it.each([
    formatRevalidate({ revalidate: 3600 }),
    formatRevalidate({ revalidate: 60, swrDelta: 30 }),
    formatRevalidate({ revalidate: false }),
    formatRevalidate({ revalidate: 0 }),
  ])('compresses a page, and ends its %j', async (cacheControl) => {
    const { headers, bytes } = await request(sendWith(cacheControl))

    expect(headers['cache-control']).toBe(`${cacheControl}, no-transform`)
    expect(headers['content-encoding']).toBe('gzip')
    expect(bytes).toBeLessThan(BODY.length)
  })

  it('leaves a page that is already compressed as its bytes', async () => {
    const encoded = brotliCompressSync(BODY)
    const { headers, bytes } = await request((res) => {
      res.setHeader('Cache-Control', formatRevalidate({ revalidate: 3600 }))
      res.setHeader('Content-Encoding', 'br')
      res.setHeader('Content-Length', encoded.length)
      res.setHeader('ETag', '"page"')
      res.end(encoded)
    })

    expect(headers['cache-control']).toMatch(/, no-transform$/)
    expect(headers['content-encoding']).toBe('br')
    expect(headers['content-length']).toBe(String(encoded.length))
    expect(headers['etag']).toBe('"page"')
    expect(bytes).toBe(encoded.length)
  })

  it('sends the text to a client that accepts no encoding', async () => {
    const { headers, bytes } = await request(sendWith(NEVER_CACHED), 'identity')

    expect(headers['cache-control']).toBe(`${NEVER_CACHED}, no-transform`)
    expect(headers['content-encoding']).toBeUndefined()
    expect(bytes).toBe(BODY.length)
  })

  it.each(['public, max-age=60', 'private, no-store', 's-maxage=60'])(
    'leaves a Cache-Control that is not of a page as it is: %j',
    async (cacheControl) => {
      const { headers } = await request(sendWith(cacheControl))
      expect(headers['cache-control']).toBe(cacheControl)
      expect(headers['content-encoding']).toBe('gzip')
    }
  )

  it('writes none on a response without one', async () => {
    const { headers } = await request(sendWith())
    expect(headers['cache-control']).toBeUndefined()
    expect(headers['content-encoding']).toBe('gzip')
  })

  // an event stream says it so that no compression holds its events back
  it('leaves a response that says no-transform itself uncompressed', async () => {
    const { headers } = await request(sendWith('no-cache, no-transform'))
    expect(headers['cache-control']).toBe('no-cache, no-transform')
    expect(headers['content-encoding']).toBeUndefined()
  })
})
