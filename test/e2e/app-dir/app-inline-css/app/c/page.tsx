export const dynamic = 'force-dynamic'

// The class is chosen at request time, after a block taller than the viewport.
export default function Page({ searchParams }) {
  return (
    <>
      <div style={{ height: '200vh' }} />
      <div id="page-c" className={searchParams.cls}>
        Page C
      </div>
    </>
  )
}
