import styles from './loading.module.css'

export default function Loading() {
  return (
    <p className={`${styles.check} ${styles.marker}`} data-check="loading">
      loading…
    </p>
  )
}
