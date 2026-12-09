import styles from './products.module.css'
import './order.css'
import { Card } from '../../../components/Card'
import { Counter } from '../../../components/Counter'

export default function Products() {
  return (
    <main>
      <h1 className={`${styles.check} ${styles.marker}`} data-check="products">
        Products (static)
      </h1>
      <p
        className="order-probe order-check"
        data-check="order"
        id="order-probe"
      >
        cascade order probe
      </p>
      <Card title="shared card" />
      <Counter />
    </main>
  )
}
