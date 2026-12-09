/**
 * Minimal, conservative selector scanning used by the inline-css build
 * optimizations. It does not try to understand every selector; it only answers
 * "which class names does this complex selector *require* at the top level?".
 *
 * Classes inside functional pseudo-classes (`:not()`, `:is()`, `:where()`,
 * `:has()`, ...) and attribute selectors are ignored on purpose: `:not(.x)`
 * matches when `.x` is absent, and `:is(.x, .y)` only needs one of them, so
 * treating them as requirements could remove a rule that can still match.
 */

const HEX = /[0-9a-fA-F]/

/** CSS identifier unescaping (`\:` -> `:`, `\31 0` -> `10`). */
export function unescapeCssIdentifier(value: string): string {
  if (!value.includes('\\')) return value
  let result = ''
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch !== '\\') {
      result += ch
      continue
    }
    let hex = ''
    let j = i + 1
    while (j < value.length && hex.length < 6 && HEX.test(value[j])) {
      hex += value[j++]
    }
    if (hex) {
      // A single whitespace after a hex escape belongs to the escape.
      if (j < value.length && /\s/.test(value[j])) j++
      const codePoint = parseInt(hex, 16)
      result +=
        codePoint === 0 || codePoint > 0x10ffff
          ? '�'
          : String.fromCodePoint(codePoint)
      i = j - 1
    } else if (j < value.length) {
      result += value[j]
      i = j
    }
  }
  return result
}

/** Splits a selector list on top-level commas. */
export function splitSelectorList(selector: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: string | null = null
  let start = 0
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1)
    else if (ch === ',' && depth === 0) {
      parts.push(selector.slice(start, i))
      start = i + 1
    }
  }
  parts.push(selector.slice(start))
  return parts.map((part) => part.trim()).filter(Boolean)
}

const IDENT_END = /[\s.#[\]:>+~,()*|"'=]/

/**
 * Class names a complex selector requires outside of any parentheses or
 * attribute brackets, unescaped.
 */
export function getRequiredClasses(complexSelector: string): string[] {
  const classes: string[] = []
  let depth = 0
  let quote: string | null = null
  for (let i = 0; i < complexSelector.length; i++) {
    const ch = complexSelector[i]
    if (ch === '\\') {
      i++
      continue
    }
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '(' || ch === '[') {
      depth++
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1)
    } else if (ch === '.' && depth === 0) {
      let j = i + 1
      let raw = ''
      while (j < complexSelector.length) {
        const c = complexSelector[j]
        if (c === '\\') {
          // Keep escapes (incl. a hex escape's trailing space) in the raw name.
          raw += c
          j++
          let hexLength = 0
          while (
            j < complexSelector.length &&
            hexLength < 6 &&
            HEX.test(complexSelector[j])
          ) {
            raw += complexSelector[j++]
            hexLength++
          }
          if (hexLength) {
            if (j < complexSelector.length && /\s/.test(complexSelector[j])) {
              raw += complexSelector[j++]
            }
          } else if (j < complexSelector.length) {
            raw += complexSelector[j++]
          }
          continue
        }
        if (IDENT_END.test(c)) break
        raw += c
        j++
      }
      if (raw) classes.push(unescapeCssIdentifier(raw))
      i = j - 1
    }
  }
  return classes
}

/**
 * Whether a rule with this selector list can still match, given a predicate
 * telling which class names can never be present in the document.
 *
 * Rules are only ever removed as a whole: dropping single entries of a list
 * could turn a list that browsers reject (e.g. because of an unknown vendor
 * pseudo-element in one entry) into a valid one.
 */
export function selectorListMayMatch(
  selector: string,
  isAbsent: (className: string) => boolean
): boolean {
  for (const complex of splitSelectorList(selector)) {
    if (!getRequiredClasses(complex).some(isAbsent)) return true
  }
  return false
}
