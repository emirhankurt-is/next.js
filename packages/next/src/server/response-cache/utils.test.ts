import { brotliCompressSync } from 'zlib'

import { toResponseCacheEntry } from './utils'

const HTML = '<html><body>page</body></html>'
const FLIGHT = '0:["page"]\n'

const toEncodedBody = (text: string) => ({
  encoding: 'br' as const,
  body: brotliCompressSync(text),
  etag: `"${text.length}"`,
})

// A page value as a handler hands it back encoded: its text read only when asked
const toCachedPage = () => {
  const readHtml = jest.fn(() => HTML)
  const readPageData = jest.fn(() => FLIGHT)
  const value = {
    kind: 'PAGE' as const,
    postponed: undefined,
    headers: { 'x-next-cache-tags': 'page' },
    status: 200,
    encodedBodies: {
      html: toEncodedBody(HTML),
      pageData: toEncodedBody(FLIGHT),
    },
    get html() {
      return readHtml()
    },
    get pageData() {
      return readPageData()
    },
  }
  return { value, readHtml, readPageData }
}

describe('toResponseCacheEntry() with encoded bodies', () => {
  it('reads neither text on the way to sending the bytes', async () => {
    const { value, readHtml, readPageData } = toCachedPage()
    const entry = await toResponseCacheEntry({
      isMiss: false,
      isStale: false,
      revalidate: 3600,
      value,
    })

    expect(entry?.value?.kind).toBe('PAGE')
    if (entry?.value?.kind !== 'PAGE') {
      return
    }

    expect(entry.value.html.encodedBody).toBe(value.encodedBodies.html)
    expect(entry.value.encodedBodies).toBe(value.encodedBodies)
    expect(entry.value.headers).toBe(value.headers)
    expect(entry.value.status).toBe(200)
    expect(readHtml).not.toHaveBeenCalled()
    expect(readPageData).not.toHaveBeenCalled()

    expect(entry.value.html.toUnchunkedString()).toBe(HTML)
    expect(entry.value.pageData).toBe(FLIGHT)
    expect(readHtml).toHaveBeenCalledTimes(1)
  })

  it('keeps a page without encoded bodies as before', async () => {
    const entry = await toResponseCacheEntry({
      isMiss: false,
      isStale: false,
      revalidate: 3600,
      value: {
        kind: 'PAGE',
        html: HTML,
        pageData: FLIGHT,
        postponed: undefined,
        headers: undefined,
        status: undefined,
      },
    })

    if (entry?.value?.kind !== 'PAGE') {
      throw new Error('expected a page')
    }

    expect(entry.value.html.encodedBody).toBeUndefined()
    expect(entry.value.html.toUnchunkedString()).toBe(HTML)
    expect(entry.value.pageData).toBe(FLIGHT)
  })
})
