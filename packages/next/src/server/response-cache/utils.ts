import type {
  IncrementalCacheItem,
  IncrementalCacheValue,
  ResponseCacheEntry,
  ResponseCacheValue,
} from './types'

import RenderResult from '../render-result'

type IncrementalCachedPageValue = Extract<
  IncrementalCacheValue,
  { kind: 'PAGE' }
>

export async function fromResponseCacheEntry(
  cacheEntry: ResponseCacheEntry
): Promise<IncrementalCacheItem> {
  return {
    ...cacheEntry,
    value:
      cacheEntry.value?.kind === 'PAGE'
        ? {
            kind: 'PAGE',
            html: await cacheEntry.value.html.toUnchunkedString(true),
            postponed: cacheEntry.value.postponed,
            pageData: cacheEntry.value.pageData,
            headers: cacheEntry.value.headers,
            status: cacheEntry.value.status,
          }
        : cacheEntry.value,
  }
}

/**
 * A page the cache kept encoded (`encodedBodies`): its HTML is sent as those
 * bytes, and its text and RSC payload are only read from the cache's value if
 * a request needs them (one that does not accept the encoding).
 */
function toEncodedPageValue(
  value: IncrementalCachedPageValue
): ResponseCacheValue {
  const { encodedBodies } = value
  const encodedHtml = encodedBodies?.html
  const pageValue = {
    kind: 'PAGE' as const,
    html: encodedHtml
      ? RenderResult.fromEncoded(encodedHtml, () => value.html)
      : RenderResult.fromStatic(value.html),
    postponed: value.postponed,
    headers: value.headers,
    status: value.status,
    encodedBodies,
    pageData: undefined as unknown as Object,
  }

  // Read when a request asks for it, never on the way to sending the bytes
  Object.defineProperty(pageValue, 'pageData', {
    enumerable: true,
    get: () => value.pageData,
  })

  return pageValue
}

export async function toResponseCacheEntry(
  response: IncrementalCacheItem
): Promise<ResponseCacheEntry | null> {
  if (!response) return null

  if (response.value?.kind === 'FETCH') {
    throw new Error(
      'Invariant: unexpected cachedResponse of kind fetch in response cache'
    )
  }

  if (response.value?.kind === 'PAGE' && response.value.encodedBodies) {
    return {
      isMiss: response.isMiss,
      isStale: response.isStale,
      revalidate: response.revalidate,
      value: toEncodedPageValue(response.value),
    }
  }

  return {
    isMiss: response.isMiss,
    isStale: response.isStale,
    revalidate: response.revalidate,
    value:
      response.value?.kind === 'PAGE'
        ? {
            kind: 'PAGE',
            html: RenderResult.fromStatic(response.value.html),
            pageData: response.value.pageData,
            postponed: response.value.postponed,
            headers: response.value.headers,
            status: response.value.status,
          }
        : response.value,
  }
}
