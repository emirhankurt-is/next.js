import type {
  ClientReferenceManifest,
  CssResource,
} from '../../build/webpack/plugins/flight-manifest-plugin'
import type { DeepReadonly } from '../../shared/lib/deep-readonly'

// Keyed by the (build-time, immutable) manifest object, so the lookup is built
// once per loaded manifest and never holds request data.
const cache = new WeakMap<object, ReadonlyMap<string, string>>()

const EMPTY: ReadonlyMap<string, string> = new Map()

const resourceCache = new WeakMap<object, ReadonlyMap<string, CssResource>>()

const NO_RESOURCES: ReadonlyMap<string, CssResource> = new Map()

/**
 * `path -> resource` for every inlined file of a manifest
 * (`experimental.inlineCss`).
 */
export function getInlinedCssResources(
  manifest: DeepReadonly<ClientReferenceManifest> | undefined
): ReadonlyMap<string, CssResource> {
  if (!manifest || !manifest.entryCSSFiles) return NO_RESOURCES
  let lookup = resourceCache.get(manifest)
  if (lookup) return lookup
  const map = new Map<string, CssResource>()
  for (const files of Object.values(manifest.entryCSSFiles)) {
    for (const file of files) {
      if (file.inlined && !map.has(file.path)) {
        map.set(file.path, file as CssResource)
      }
    }
  }
  lookup = map
  resourceCache.set(manifest, lookup)
  return lookup
}

/**
 * Returns `path -> CSS text` for every inlined CSS file of a client reference
 * manifest (`experimental.inlineCss`).
 */
export function getInlinedCssLookup(
  manifest: DeepReadonly<ClientReferenceManifest> | undefined
): ReadonlyMap<string, string> {
  if (!manifest || !manifest.entryCSSFiles) return EMPTY

  let lookup = cache.get(manifest)
  if (lookup) return lookup

  const map = new Map<string, string>()
  for (const files of Object.values(manifest.entryCSSFiles)) {
    for (const file of files) {
      if (file.inlined && !map.has(file.path)) {
        map.set(file.path, file.content)
      }
    }
  }
  lookup = map
  cache.set(manifest, lookup)
  return lookup
}
