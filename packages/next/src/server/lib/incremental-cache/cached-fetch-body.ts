import type { IncrementalCacheValue } from '../../response-cache'

/**
 * A cached fetch's body, as it can come back from a cache: bytes from a custom cache handler told it may keep
 * them (`bufferValues`), base64 from the built-in caches and from an entry an older Next.js wrote, or the JSON form
 * of a Buffer (`{ type: 'Buffer', data }`) after the build workers' IPC.
 */
export type CachedFetchBody =
  | string
  | Buffer
  | Uint8Array
  | { type: 'Buffer'; data: number[] }

/** A cached fetch's body as its bytes, whichever form the cache kept it in. */
export function readCachedFetchBody(body: CachedFetchBody): Buffer {
  if (typeof body === 'string') {
    return Buffer.from(body, 'base64')
  }

  if (Buffer.isBuffer(body)) {
    return body
  }

  if (body instanceof Uint8Array) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  }

  return Buffer.from(body.data)
}

/**
 * The value as a built-in cache keeps it (the file system's JSON, the fetch cache, the build workers' IPC): a fetch's
 * body as base64, as Next.js has always written it. Any other value is kept as it is.
 */
export function toBuiltInCacheValue(
  data: IncrementalCacheValue | null
): IncrementalCacheValue | null {
  if (data === null || data.kind !== 'FETCH') {
    return data
  }

  const { body } = data.data
  if (typeof body === 'string') {
    return data
  }

  return {
    ...data,
    data: { ...data.data, body: readCachedFetchBody(body).toString('base64') },
  }
}

/** unstable_cache's JSON text, which a cache keeps as it is written: as text, or as the bytes of that text. */
export function readCachedJsonBody(body: CachedFetchBody): string {
  if (typeof body === 'string') {
    return body
  }

  return readCachedFetchBody(body).toString('utf8')
}
