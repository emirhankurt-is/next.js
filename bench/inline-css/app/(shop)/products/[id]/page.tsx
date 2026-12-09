import { Suspense } from 'react'
import styles from './product.module.css'
import { Counter } from '../../../../components/Counter'
import { Reviews } from '../../../../components/Reviews'

export const dynamic = 'force-dynamic'

export default function Product({ params }: { params: { id: string } }) {
  return (
    <main>
      <h1 className={`${styles.check} ${styles.marker}`} data-check="product">
        Product {params.id} (dynamic)
      </h1>
      <Counter />
      <Suspense fallback={<p id="reviews-fallback">loading reviews…</p>}>
        <Reviews />
      </Suspense>
    </main>
  )
}
