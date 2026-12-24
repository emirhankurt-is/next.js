import type { OutgoingHttpHeaders } from 'http'
import type RenderResult from '../render-result'
import type { Revalidate } from '../lib/revalidate'
import type { RouteKind } from '../../server/future/route-kind'

export interface ResponseCacheBase {
  get(
    key: string | null,
    responseGenerator: ResponseGenerator,
    context: {
      isOnDemandRevalidate?: boolean
      isPrefetch?: boolean
      incrementalCache: IncrementalCache
      /**
       * This is a hint to the cache to help it determine what kind of route
       * this is so it knows where to look up the cache entry from. If not
       * provided it will test the filesystem to check.
       */
      routeKind?: RouteKind
    }
  ): Promise<ResponseCacheEntry | null>
}

export interface CachedFetchValue {
  kind: 'FETCH'
  data: {
    headers: { [k: string]: string }
    // The response's bytes for a custom cache handler (`bufferValues`), base64 for the built-in caches
    // (`toBuiltInCacheValue`); an entry written by an older Next.js holds base64 too (`readCachedFetchBody`).
    // unstable_cache keeps its result's JSON text here
    body: string | Buffer
    url: string
    status?: number
  }
  // tags are only present with file-system-cache
  // fetch cache stores tags outside of cache entry
  tags?: string[]
  revalidate: number
}

export interface CachedRedirectValue {
  kind: 'REDIRECT'
  props: Object
}

/**
 * A response body as a cache keeps it, already encoded: the bytes to send as
 * they are when the request accepts `encoding`, and the ETag of the body they
 * encode.
 */
export interface EncodedBody {
  encoding: 'br'
  body: Buffer
  etag: string
}

/**
 * A page's HTML and RSC payload as a custom cache handler keeps them encoded,
 * when it is told it may (`encodedPages` in the context of `get` and `set`).
 * A page served from the cache is then sent as these bytes: no text is decoded,
 * hashed or compressed again for a request that accepts their encoding.
 */
export interface EncodedPageBodies {
  html?: EncodedBody
  pageData?: EncodedBody
}

interface CachedPageValue {
  kind: 'PAGE'
  // this needs to be a RenderResult so since renderResponse
  // expects that type instead of a string
  html: RenderResult
  postponed: string | undefined
  pageData: Object
  status: number | undefined
  headers: OutgoingHttpHeaders | undefined
  encodedBodies?: EncodedPageBodies
}

export interface CachedRouteValue {
  kind: 'ROUTE'
  // this needs to be a RenderResult so since renderResponse
  // expects that type instead of a string
  body: Buffer
  status: number
  headers: OutgoingHttpHeaders
}

export interface CachedImageValue {
  kind: 'IMAGE'
  etag: string
  buffer: Buffer
  extension: string
  isMiss?: boolean
  isStale?: boolean
}

interface IncrementalCachedPageValue {
  kind: 'PAGE'
  // this needs to be a string since the cache expects to store
  // the string value
  html: string
  pageData: Object
  postponed: string | undefined
  headers: OutgoingHttpHeaders | undefined
  status: number | undefined
  // With them, `html` and `pageData` may be read lazily: a page sent as its
  // encoded bytes never reads them
  encodedBodies?: EncodedPageBodies
}

export type IncrementalCacheEntry = {
  curRevalidate?: Revalidate
  // milliseconds to revalidate after
  revalidateAfter: Revalidate
  // -1 here dictates a blocking revalidate should be used
  isStale?: boolean | -1
  value: IncrementalCacheValue | null
}

export type IncrementalCacheValue =
  | CachedRedirectValue
  | IncrementalCachedPageValue
  | CachedImageValue
  | CachedFetchValue
  | CachedRouteValue

export type ResponseCacheValue =
  | CachedRedirectValue
  | CachedPageValue
  | CachedImageValue
  | CachedRouteValue

export type ResponseCacheEntry = {
  revalidate?: Revalidate
  value: ResponseCacheValue | null
  isStale?: boolean | -1
  isMiss?: boolean
}

/**
 * @param hasResolved whether the responseGenerator has resolved it's promise
 * @param previousCacheEntry the previous cache entry if it exists or the current
 */
export type ResponseGenerator = (
  hasResolved: boolean,
  previousCacheEntry?: IncrementalCacheItem,
  isRevalidating?: boolean
) => Promise<ResponseCacheEntry | null>

export type IncrementalCacheItem = {
  revalidateAfter?: number | false
  curRevalidate?: number | false
  revalidate?: number | false
  value: IncrementalCacheValue | null
  isStale?: boolean | -1
  isMiss?: boolean
} | null

export type IncrementalCacheKindHint = 'app' | 'pages' | 'fetch'

export interface IncrementalCache {
  get: (
    key: string,
    ctx?: {
      /**
       * The kind of cache entry to get. If not provided it will try to
       * determine the kind from the filesystem.
       */
      kindHint?: IncrementalCacheKindHint
    }
  ) => Promise<IncrementalCacheItem>
  set: (
    key: string,
    data: IncrementalCacheValue | null,
    ctx: { revalidate: Revalidate }
  ) => Promise<void>
}
