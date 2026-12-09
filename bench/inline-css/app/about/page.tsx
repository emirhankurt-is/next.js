import styles from './about.module.css'
import { ClientOnly } from '../../components/ClientOnly'

export default function About() {
  return (
    <main>
      <h1 className={`${styles.check} ${styles.marker}`} data-check="about">
        About (static)
      </h1>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-6 lg:grid-cols-8">
        <span className="rounded bg-sky-100 px-2 hover:bg-sky-300">a</span>
        <span className="rounded bg-rose-100 px-2 hover:bg-rose-300">b</span>
      </div>
      <ClientOnly />
    </main>
  )
}
