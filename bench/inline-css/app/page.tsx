import styles from './home.module.css'

export default function Home() {
  return (
    <main>
      <h1
        className={`${styles.check} ${styles.marker} text-2xl`}
        data-check="home"
      >
        Home (static)
      </h1>
      <p className={styles.item1}>Static route with its own CSS module.</p>
    </main>
  )
}
