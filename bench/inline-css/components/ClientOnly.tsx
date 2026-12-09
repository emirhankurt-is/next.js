'use client'
import dynamic from 'next/dynamic'

// Rendered only in the browser: its classes are not in the server HTML.
export const ClientOnly = dynamic(() => import('./ClientOnlyProbe'), {
  ssr: false,
})
