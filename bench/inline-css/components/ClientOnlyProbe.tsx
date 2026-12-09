'use client'

export default function ClientOnlyProbe() {
  return (
    <span className="client-only-probe" data-expect-outline="rgb(204, 4, 5)">
      client-only component
    </span>
  )
}
