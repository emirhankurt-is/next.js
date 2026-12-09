'use client'

import { getExpectedRequestStore } from '../../../client/components/request-async-storage.external'

export function PreloadCss({ moduleIds }: { moduleIds: string[] | undefined }) {
  // Early return in client compilation and only load requestStore on server side
  if (typeof window !== 'undefined') {
    return null
  }

  const requestStore = getExpectedRequestStore('next/dynamic css')
  const allFiles = new Map<string, string | undefined>()

  // Search the current dynamic call unique key id in react loadable manifest,
  // and find the corresponding CSS files to preload
  if (requestStore.reactLoadableManifest && moduleIds) {
    const manifest = requestStore.reactLoadableManifest
    for (const key of moduleIds) {
      const entry = manifest[key]
      if (!entry) continue
      for (const file of entry.files) {
        if (file.endsWith('.css')) {
          allFiles.set(file, entry.css?.[file] ?? allFiles.get(file))
        }
      }
    }
  }

  if (allFiles.size === 0) {
    return null
  }

  return (
    <>
      {[...allFiles].map(([file, css]) => {
        const href = `${requestStore.assetPrefix}/_next/${encodeURI(file)}`
        if (css !== undefined) {
          return (
            <style
              key={file}
              // Keep each data-href separate for the webpack CSS loader.
              // @ts-ignore React's stylesheet resource props
              precedence={'dynamic_' + file}
              href={href}
              dangerouslySetInnerHTML={{ __html: css }}
            />
          )
        }
        return (
          <link
            key={file}
            // @ts-ignore
            precedence={'dynamic'}
            rel="stylesheet"
            href={href}
            as="style"
          />
        )
      })}
    </>
  )
}
