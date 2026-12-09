'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { requestAsyncStorage } from './request-async-storage.external'

type CrossOrigin = '' | 'anonymous' | 'use-credentials'

type Props = {
  /** Path of the file in the manifest (`static/css/x.css`). */
  path: string
  /** URL of the stylesheet. */
  href: string
  precedence: string
  crossOrigin?: CrossOrigin
  /**
   * The server may inline only the rules the document needs (the build made
   * a rule index of the file). The browser then loads the stylesheet itself.
   */
  filtered?: boolean
  /**
   * Rendered by a page for a stylesheet of its layouts. Layouts are not
   * rendered again on a client navigation, so the page makes sure the
   * document has all of their stylesheet before it shows new content.
   */
  navigation?: boolean
}

// Suffix of the `href` of a <style> that may hold only a part of its file, so
// nothing takes it for the whole stylesheet (React, the webpack CSS loader).
const RENDERED = '#rendered'
// Set by the server on a <style> that does hold only a part of its file.
const LATE_STYLESHEET_ATTRIBUTE = 'data-next-css-late'

function findStyle(href: string) {
  const escaped = href.replace(
    /[\n"\\]/g,
    (char) => '\\' + char.charCodeAt(0).toString(16) + ' '
  )
  return document.querySelector<HTMLStyleElement>(
    `style[data-href~="${escaped}"]`
  )
}

type Sheet = {
  node: HTMLLinkElement
  status: 'loading' | 'ready' | 'failed'
  /** Loaded, failed, or `STYLESHEET_WAIT` is over: new content may render. */
  wait: Promise<void>
  expired?: boolean
}

// How long new content waits for a stylesheet. Same limit as React has for
// the stylesheets that block a commit.
const STYLESHEET_WAIT = 60_000

// Media of a stylesheet nobody waits for: the browser fetches it with a low
// priority and does not apply it to the screen. Not `not all`: React leaves
// elements with that media out when it orders stylesheets, and would insert
// the stylesheets of the next page in front of this one.
const IDLE_MEDIA = 'print'

type Slot = {
  /** The <style> the server wrote for this stylesheet, if any. */
  inline: HTMLStyleElement | null
  /** The document has every rule of the stylesheet. */
  complete: boolean
  /** The stylesheet itself, requested to complete `inline`. */
  sheet?: Sheet
  failed?: boolean
}

const slots = new Map<string, Slot>()

function getSlot(href: string): Slot {
  let slot = slots.get(href)
  if (!slot) {
    const inline = findStyle(href + RENDERED) || findStyle(href)
    slot = {
      inline,
      complete: !!inline && !inline.hasAttribute(LATE_STYLESHEET_ATTRIBUTE),
    }
    slots.set(href, slot)
  }
  return slot
}

/**
 * Requests the stylesheet behind its inlined part and switches it on when it
 * is there. `urgent`: new content is waiting for it. Otherwise it is fetched
 * with a low priority.
 */
function loadSheet(
  slot: Slot,
  href: string,
  precedence: string,
  crossOrigin: CrossOrigin | undefined,
  urgent: boolean
): Sheet {
  if (slot.sheet) return slot.sheet

  const node = document.createElement('link')
  node.rel = 'stylesheet'
  // Part of its precedence group from the start: React inserts the
  // stylesheets of a page behind it, also while it is still loading.
  node.dataset.precedence = precedence
  if (!urgent) node.media = IDLE_MEDIA
  if (crossOrigin !== undefined) node.crossOrigin = crossOrigin
  let settle!: () => void
  const wait = new Promise<void>((resolve) => {
    settle = resolve
  })
  const sheet: Sheet = { node, status: 'loading', wait }
  const timer = setTimeout(() => {
    sheet.expired = true
    settle()
  }, STYLESHEET_WAIT)
  node.onload = () => {
    clearTimeout(timer)
    sheet.status = 'ready'
    completeSlot(slot)
    settle()
  }
  node.onerror = () => {
    clearTimeout(timer)
    sheet.status = 'failed'
    slot.failed = true
    node.remove()
    settle()
  }
  node.href = href

  // Directly behind the inlined part: the same place in the cascade.
  slot.inline!.after(node)
  slot.sheet = sheet
  return sheet
}

/** Switches the loaded stylesheet on in place of its inlined part. */
function completeSlot(slot: Slot) {
  const { node } = slot.sheet!
  if (node.media === IDLE_MEDIA) {
    // The CSSOM sheet is switched on without touching the element: changing
    // the attribute makes some browsers request the stylesheet again.
    if (node.sheet) node.sheet.media.mediaText = 'all'
    else node.media = 'all'
  }
  // Every rule of the inlined part is in the stylesheet behind it.
  if (slot.inline?.sheet) slot.inline.sheet.disabled = true
  slot.complete = true
}

const subscribe = () => () => {}
const clientSnapshot = () => false
const serverSnapshot = () => true

function useRenderMode() {
  const isHydrating = useSyncExternalStore(
    subscribe,
    clientSnapshot,
    serverSnapshot
  )
  const [mode] = useState(() => {
    if (typeof window === 'undefined') return 'server'
    if (isHydrating) return 'hydrate'
    return 'navigate'
  })
  return mode
}

/**
 * A stylesheet of `experimental.inlineCss`. Only this reference is part of the
 * RSC payload. The server writes the CSS text into the HTML once, as a <style>
 * that holds the rules the document needs; the browser completes it with the
 * stylesheet after hydration or, at the latest, before a client navigation
 * shows new content.
 */
export function InlinedStylesheet({
  path,
  href,
  precedence,
  crossOrigin,
  filtered,
  navigation,
}: Props) {
  const mode = useRenderMode()

  let slot: Slot | undefined
  if (mode === 'navigate' && filtered) {
    slot = getSlot(href)
    if (slot.inline && !slot.complete && !slot.failed) {
      const sheet = loadSheet(slot, href, precedence, crossOrigin, true)
      if (sheet.status === 'loading' && !sheet.expired) throw sheet.wait
    }
  }

  useEffect(() => {
    if (mode !== 'hydrate' || navigation || !filtered) return
    const hydrated = getSlot(href)
    if (!hydrated.inline || hydrated.complete || hydrated.failed) return
    loadSheet(hydrated, href, precedence, crossOrigin, false)
  }, [mode, navigation, filtered, href, crossOrigin, precedence])

  if (mode === 'server') {
    if (navigation) return null
    const css = requestAsyncStorage.getStore()?.inlinedCss?.get(path)
    if (css !== undefined) {
      return (
        <style
          // @ts-ignore React's stylesheet resource props
          precedence={precedence}
          href={filtered ? href + RENDERED : href}
          dangerouslySetInnerHTML={{ __html: css }}
        />
      )
    }
  } else if (mode === 'hydrate') {
    // The server wrote this stylesheet into the document.
    if (navigation || filtered || findStyle(href)) return null
  } else if (filtered) {
    if (slot!.inline && !slot!.failed) return null
  } else if (navigation || findStyle(href)) {
    return null
  }

  // Not in the document (first seen on a client navigation, or its request
  // failed): a stylesheet resource that React loads and orders.
  return (
    <link
      rel="stylesheet"
      href={href}
      // @ts-ignore React's stylesheet resource props
      precedence={precedence}
      crossOrigin={crossOrigin}
    />
  )
}
