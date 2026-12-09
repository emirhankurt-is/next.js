import styles from './blog.module.css'
import { Card } from '../../components/Card'
import { DynamicChart } from '../../components/DynamicChart'

export default function Blog() {
  return (
    <main>
      <h1
        className={`${styles.check} ${styles.marker} font-bold`}
        data-check="blog"
      >
        Blog (static)
      </h1>
      <Card title="shared card on blog" />
      <DynamicChart />
    </main>
  )
}
