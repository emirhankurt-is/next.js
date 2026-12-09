'use client'

const on = true

export function StateBadge() {
  // Built by concatenation: the full class name never appears in the source.
  return (
    <span
      id="state"
      className={'state-' + (on ? 'o' + 'n' : 'off')}
      data-expect-outline="rgb(202, 2, 3)"
    >
      state badge
    </span>
  )
}
