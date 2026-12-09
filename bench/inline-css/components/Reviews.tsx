import styles from './reviews.module.css'

export async function Reviews() {
  // Streams in after the shell (Suspense).
  await new Promise((resolve) => setTimeout(resolve, 300))
  return (
    <div
      className={`${styles.check} ${styles.marker}`}
      data-check="reviews"
      id="reviews"
    >
      reviews
    </div>
  )
}
